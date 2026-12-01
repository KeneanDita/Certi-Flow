import { randomUUID } from 'node:crypto';
import {
  CreateBucketCommand,
  DeleteObjectCommand,
  GetObjectCommand,
  HeadBucketCommand,
  PutObjectCommand,
  S3Client,
} from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';

export const SIGNED_LINK_SECONDS = 300;

export interface StorageConfig {
  endpoint: string;
  region: string;
  bucket: string;
  accessKey: string;
  secretKey: string;
}

const UUID = /^[0-9a-f-]{36}$/;

/** Names are random, so a key reveals nothing and cannot be guessed. */
export function newFileKey(tenantId: string, extension: string): string {
  if (!UUID.test(tenantId)) throw new Error('Invalid tenant ID');
  if (!/^[a-z0-9]{1,8}$/.test(extension)) throw new Error('Invalid file extension');
  return `tenants/${tenantId}/${randomUUID()}.${extension}`;
}

/** Throws unless `key` is exactly a key newFileKey() could have made for this tenant. */
export function assertTenantKey(tenantId: string, key: string): void {
  const [root, tenant, file, ...rest] = key.split('/');
  const ok =
    UUID.test(tenantId) &&
    root === 'tenants' &&
    tenant === tenantId &&
    rest.length === 0 &&
    /^[0-9a-f-]{36}\.[a-z0-9]{1,8}$/.test(file ?? '');
  if (!ok) throw new Error('File does not belong to this tenant');
}

export interface StoredFile {
  body: Uint8Array;
  contentType: string;
  extension: string;
  /** From newFileKey(), when the caller must record it before uploading. */
  key?: string;
}

/** Every operation names the tenant, and refuses keys outside its prefix. */
export function createStorage(config: StorageConfig) {
  const Bucket = config.bucket;
  const client = new S3Client({
    endpoint: config.endpoint,
    region: config.region,
    forcePathStyle: true,
    credentials: { accessKeyId: config.accessKey, secretAccessKey: config.secretKey },
  });
  return {
    async ensureBucket(): Promise<void> {
      try {
        await client.send(new HeadBucketCommand({ Bucket }));
      } catch {
        await client.send(new CreateBucketCommand({ Bucket }));
      }
    },
    async put(tenantId: string, file: StoredFile): Promise<string> {
      const Key = file.key ?? newFileKey(tenantId, file.extension);
      assertTenantKey(tenantId, Key);
      await client.send(
        new PutObjectCommand({ Bucket, Key, Body: file.body, ContentType: file.contentType }),
      );
      return Key;
    },
    async get(tenantId: string, key: string): Promise<Uint8Array> {
      assertTenantKey(tenantId, key);
      const object = await client.send(new GetObjectCommand({ Bucket, Key: key }));
      if (!object.Body) throw new Error('Empty file');
      return object.Body.transformToByteArray();
    },
    async remove(tenantId: string, key: string): Promise<void> {
      assertTenantKey(tenantId, key);
      await client.send(new DeleteObjectCommand({ Bucket, Key: key }));
    },
    /** Callers must have authorized the user first. Always a download, never inline. */
    async signedLink(tenantId: string, key: string, filename: string): Promise<string> {
      assertTenantKey(tenantId, key);
      const safe = filename.replace(/[^A-Za-z0-9._-]/g, '_').slice(0, 100);
      const command = new GetObjectCommand({
        Bucket,
        Key: key,
        ResponseContentDisposition: `attachment; filename="${safe}"`,
      });
      return getSignedUrl(client, command, { expiresIn: SIGNED_LINK_SECONDS });
    },
    close: () => client.destroy(),
  };
}
export type Storage = ReturnType<typeof createStorage>;

/** In memory, with the same tenant checks. Tests only. */
export function createMemoryStorage() {
  const files = new Map<string, Uint8Array>();
  const storage: Storage = {
    ensureBucket: async () => {},
    async put(tenantId, file) {
      const key = file.key ?? newFileKey(tenantId, file.extension);
      assertTenantKey(tenantId, key);
      files.set(key, file.body);
      return key;
    },
    async get(tenantId, key) {
      assertTenantKey(tenantId, key);
      const body = files.get(key);
      if (!body) throw new Error('No such file');
      return body;
    },
    async remove(tenantId, key) {
      assertTenantKey(tenantId, key);
      files.delete(key);
    },
    async signedLink(tenantId, key) {
      assertTenantKey(tenantId, key);
      return `memory:${key}`;
    },
    close: () => {},
  };
  return { ...storage, keys: () => [...files.keys()], clear: () => files.clear() };
}
export type MemoryStorage = ReturnType<typeof createMemoryStorage>;
