# Implementation Plan: CertiFlow Multi-Tenant Credentialing and Compliance Platform

**Branch**: `001-credentialing-platform` (not created) | **Date**: 2026-12-01 | **Spec**: [spec.md](spec.md)

**Input**: Feature specification plus the user's "CertiFlow: Full System Specification" v1.0

## Summary

Isolated tenants turn training material into human-approved assessments and issue PDF credentials whose signed QR codes resolve to live status. PostgreSQL row-level security provides isolation, and background workers handle ingestion, AI, PDF rendering, and email.

## Technical Context

**Language/Version**: TypeScript on Node.js 24 LTS (npm workspaces)

**Primary Dependencies**: NestJS, Zod, Drizzle, BullMQ, Playwright, React, Vite, Tailwind, TanStack Query, Anthropic SDK

**Storage**: PostgreSQL with pgvector, Redis, S3-compatible storage (MinIO locally)

**Testing**: Vitest, Testcontainers, Playwright

**Target Platform**: Linux containers; responsive web browsers

**Project Type**: Web application with API, worker, and web client

**Performance Goals**: API p95 < 300 ms (non-AI); verification p95 < 200 ms; certificate < 3 s; 500 certificates < 10 min with 4 workers

**Constraints**: Zero cross-tenant leaks; verification works without JavaScript; WCAG 2.1 AA; OWASP ASVS Level 2 baseline; 80% coverage of business logic

**Scale/Scope**: 100 tenants, 1,000 active learners each

## Constitution Check

Checked against constitution v1.0.0 after design:

| Principle | Design evidence |
|-----------|-----------------|
| I. Tenant isolation | Forced RLS, restricted roles, and route-enumerating tests (R4, R20) |
| II. Verifiable credentials | Live status, required signatures, earned results (R7-R11, R18-R22) |
| III. Responsible AI | Validation, approval, human review, evaluation gate (R3, R12) |
| IV. Reliable background work | Outbox, idempotent jobs, one domain path (R23, R24, R26, R27) |
| V. Test-first verification | Story tests first; unit, integration, security, and E2E in CI |
| VI. Privacy and accountability | Audit, retention, erasure including stored files (R25) |

## Project Structure

### Documentation (this feature)

```text
specs/001-credentialing-platform/
├── plan.md
├── system-spec.md   # User's source document, verbatim
├── research.md
├── data-model.md
├── quickstart.md
├── contracts/api.md
└── tasks.md
```

### Source Code (repository root)

```text
apps/api/src/{common,modules}/       # NestJS REST API and server-rendered verification page
apps/api/test/{integration,security}/
apps/worker/src/{processors,schedules}/
apps/web/src/{app,components,features}/
packages/domain/src/                 # Issuance, finalization, quota, audit, erasure (API and workers)
packages/shared/src/                 # Zod schemas, permissions, pure domain rules
packages/db/{src,migrations}/        # Schema, tenant transactions, SQL migrations
packages/ai/{src,prompts,eval}/      # Providers, pipelines, versioned prompts, evaluation
packages/pdf/{src,templates}/        # Rendering, charts, QR
packages/platform/src/               # Storage, queues, email, telemetry
e2e/
infra/
```

**Structure Decision**: An npm-workspace monorepo lets the API and workers share domain rules and tenant-scoped data access.

## Complexity Tracking

No constitution violations to justify. Where system-spec.md differs from spec.md or research.md, the latter two win.
