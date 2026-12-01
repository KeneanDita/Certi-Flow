import { Inject, Injectable } from '@nestjs/common';
import type { Verification, VerifierDb } from '@certiflow/db';
import type { Logger } from '@certiflow/platform';
import { AppError } from '@certiflow/shared';
import {
  matchingVersions,
  normalizePublicId,
  type SigningKeys,
} from '@certiflow/shared/credentials';
import { LOGGER, SIGNING_KEYS, VERIFIER_DB, type AppRequest } from '../../common/context.js';

export interface VerifiedCredential {
  status: 'valid' | 'expired' | 'revoked';
  /** False when someone typed the ID: nothing proves their document is the genuine one. */
  linkVerified: boolean;
  credentialId: string;
  holderName: string | null;
  program: string;
  issuer: string;
  issuedAt: string;
  expiresAt: string | null;
}

/** One answer for missing, altered, and foreign signatures and unknown IDs. */
export const notVerified = () =>
  new AppError(404, 'not_verified', 'This credential cannot be verified.');
const unknownId = () => new AppError(404, 'not_found', 'A credential with this ID was not found.');
const unavailable = () =>
  new AppError(503, 'unavailable', 'This cannot be checked right now. Try again shortly.');

@Injectable()
export class VerifyService {
  constructor(
    @Inject(VERIFIER_DB) private readonly db: VerifierDb,
    @Inject(SIGNING_KEYS) private readonly keys: SigningKeys,
    @Inject(LOGGER) private readonly log: Logger,
  ) {}

  /** Cheap test used before accepting an upload. Passing it does not mean the link is genuine. */
  couldMatch(publicId: string, sig: string | undefined): boolean {
    return matchingVersions(publicId, sig, this.keys).length > 0;
  }

  async signed(
    req: AppRequest,
    publicId: string,
    sig: string | undefined,
    fileHash?: string,
  ): Promise<VerifiedCredential & { matches: boolean | null }> {
    const matching = matchingVersions(publicId, sig, this.keys);
    const result = await this.ask(req, publicId, matching, false, fileHash);
    if (!('publicId' in result)) throw notVerified();
    return { ...this.present(result, true), matches: result.fileMatches };
  }

  async lookup(req: AppRequest, typed: string): Promise<VerifiedCredential> {
    const id = normalizePublicId(typed);
    if (!id) throw unknownId();
    const result = await this.ask(req, id, [], true);
    if (!('publicId' in result)) throw unknownId();
    return this.present(result, false);
  }

  /** Any failure is a temporary error. There is no path from an error to a status. */
  private async ask(
    req: AppRequest,
    publicId: string,
    matching: number[],
    unsigned: boolean,
    fileHash?: string,
  ): Promise<Verification> {
    try {
      return await this.db.verify({
        publicId: publicId.slice(0, 64).replaceAll('\0', ''),
        knownVersions: [...this.keys.keys()],
        matchingVersions: matching,
        unsigned,
        ...(fileHash !== undefined && { fileHash }),
        ipHash: req.ctx.ipHash,
        userAgent: (req.get('user-agent') ?? '').slice(0, 200),
      });
    } catch (err) {
      this.log.error({ err }, 'verification unavailable');
      throw unavailable();
    }
  }

  private present(
    r: Exclude<Verification, { status: 'invalid' | 'not_found' }>,
    linkVerified: boolean,
  ): VerifiedCredential {
    return {
      status: r.status,
      linkVerified,
      credentialId: r.publicId,
      holderName: r.holderName,
      program: r.program,
      issuer: r.issuer,
      issuedAt: new Date(r.issuedAt).toISOString(),
      expiresAt: r.expiresAt ? new Date(r.expiresAt).toISOString() : null,
    };
  }
}
