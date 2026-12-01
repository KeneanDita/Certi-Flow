import { metrics, SpanStatusCode, trace, type Attributes } from '@opentelemetry/api';
import { OTLPMetricExporter } from '@opentelemetry/exporter-metrics-otlp-http';
import { OTLPTraceExporter } from '@opentelemetry/exporter-trace-otlp-http';
import { PeriodicExportingMetricReader } from '@opentelemetry/sdk-metrics';
import { NodeSDK } from '@opentelemetry/sdk-node';
import { pino, type DestinationStream, type Logger } from 'pino';

const SECRETS = ['password', 'token', 'secret', 'authorization', 'cookie', 'accessToken'];
/** Field names redacted at the top level and up to three levels down. */
const redactPaths = ['', '*.', '*.*.', '*.*.*.'].flatMap((prefix) =>
  SECRETS.map((name) => `${prefix}${name}`),
);

/** JSON logs. Lines inside a span carry its IDs. */
export function createLogger(
  service: string,
  level: string,
  destination?: DestinationStream,
): Logger {
  const options = {
    level,
    base: { service },
    redact: { paths: redactPaths, censor: '[redacted]' },
    mixin: () => {
      const context = trace.getActiveSpan()?.spanContext();
      return context ? { traceId: context.traceId, spanId: context.spanId } : {};
    },
  };
  return destination ? pino(options, destination) : pino(options);
}
export type { Logger };

/** Exports only when an endpoint is set; otherwise the OpenTelemetry API is a no-op. */
export function startTelemetry(service: string, endpoint?: string): () => Promise<void> {
  if (!endpoint) return async () => {};
  const base = endpoint.replace(/\/$/, '');
  const sdk = new NodeSDK({
    serviceName: service,
    traceExporter: new OTLPTraceExporter({ url: `${base}/v1/traces` }),
    metricReaders: [
      new PeriodicExportingMetricReader({
        exporter: new OTLPMetricExporter({ url: `${base}/v1/metrics` }),
      }),
    ],
  });
  sdk.start();
  return () => sdk.shutdown();
}

/**
 * Runs `fn` in a span and records its duration, for one request or job. Attributes must have few
 * distinct values and no personal data: use route templates, never URLs.
 */
export async function measured<T>(
  kind: 'http.server' | 'job',
  name: string,
  attributes: Attributes,
  fn: () => Promise<T>,
): Promise<T> {
  const started = performance.now();
  return trace.getTracer('certiflow').startActiveSpan(`${kind} ${name}`, async (span) => {
    let outcome = 'ok';
    try {
      return await fn();
    } catch (error) {
      outcome = 'error';
      span.setStatus({ code: SpanStatusCode.ERROR });
      throw error;
    } finally {
      span.setAttributes({ ...attributes, outcome });
      span.end();
      metrics
        .getMeter('certiflow')
        .createHistogram(`certiflow.${kind}.duration`, { unit: 'ms' })
        .record(performance.now() - started, { ...attributes, name, outcome });
    }
  });
}
