import { createHash } from 'node:crypto';
import {
  Controller,
  Get,
  Header,
  HttpCode,
  Inject,
  Param,
  Post,
  Query,
  Req,
  Res,
} from '@nestjs/common';
import type { Response } from 'express';
import multer from 'multer';
import { z } from 'zod';
import { AppError } from '@certiflow/shared';
import { CREDENTIAL_STATUSES } from '@certiflow/shared/credentials';
import { API, type AppRequest } from '../../common/context.js';
import { Api } from '../../common/http.module.js';
import { RateLimit } from '../../common/rate-limit.guard.js';
import { Public } from '../../common/rbac.guard.js';
import { notVerified, VerifyService } from './verify.service.js';
import { filePage, lookupPage, statusPage } from './verify.view.js';

const MAX_FILE = 25 * 1024 * 1024;
/** Files are held in memory, never on disk, so few may be in flight at once. */
const MAX_UPLOADS = 4;
const readFile = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: MAX_FILE, files: 1, fields: 0, parts: 2 },
}).single('file');

const params = z.object({ publicId: z.string().max(200) });
// A repeated or malformed parameter is the same as none.
const signedQuery = z.object({ sig: z.string().max(200).optional().catch(undefined) });
const pageQuery = z.object({ id: z.string().max(200).optional().catch(undefined) });
const credential = z.object({
  status: z.enum(CREDENTIAL_STATUSES),
  linkVerified: z.boolean(),
  credentialId: z.string(),
  holderName: z.string().nullable(),
  program: z.string(),
  issuer: z.string(),
  issuedAt: z.string(),
  expiresAt: z.string().nullable(),
});
type Sig = z.infer<typeof signedQuery>;

@Controller()
export class VerifyController {
  private uploads = 0;
  constructor(@Inject(VerifyService) private readonly verify: VerifyService) {}

  @Get(`${API}/public/verify/:publicId`)
  @Public('Anyone may check a credential; the signature proves the link is genuine')
  @RateLimit('verification')
  @Api({ summary: 'Verify a signed link', params, query: signedQuery, response: credential })
  async json(@Req() req: AppRequest, @Param('publicId') id: string, @Query() { sig }: Sig) {
    const { matches: _, ...result } = await this.verify.signed(req, id, sig);
    return result;
  }

  @Get(`${API}/public/lookup/:publicId`)
  @Public('Anyone may look up an ID; the answer says the link was not verified')
  @RateLimit('lookup')
  @Api({ summary: 'Look up a typed ID, unverified', params, response: credential })
  lookup(@Req() req: AppRequest, @Param('publicId') id: string) {
    return this.verify.lookup(req, id);
  }

  @Post(`${API}/public/verify/:publicId/file-check`)
  @HttpCode(200)
  @Public('Anyone holding a genuine link may confirm that a file is unaltered')
  @RateLimit('upload')
  @Api({
    summary: 'Compare an uploaded PDF (multipart field "file", 25 MB) with the issued one',
    params,
    query: signedQuery,
    response: credential.extend({ matches: z.boolean() }),
  })
  async fileCheck(
    @Req() req: AppRequest,
    @Res({ passthrough: true }) res: Response,
    @Param('publicId') id: string,
    @Query() { sig }: Sig,
  ) {
    // Before reading anything: without a correct signature there is nothing to compare with.
    if (!this.verify.couldMatch(id, sig)) throw notVerified();
    const file = await this.receive(req, res);
    const hash = createHash('sha256').update(file).digest('hex');
    const result = await this.verify.signed(req, id, sig, hash);
    const body = { ...result, matches: result.matches === true };
    if (req.accepts(['json', 'html']) !== 'html') return body;
    res.type('html');
    return filePage(body);
  }

  @Get('v/:publicId')
  @Public('The page a QR code opens')
  @RateLimit('verification')
  @Header('content-type', 'text/html; charset=utf-8')
  @Api({ summary: 'Verification page (HTML)', params, query: signedQuery })
  async page(@Req() req: AppRequest, @Param('publicId') id: string, @Query() { sig }: Sig) {
    return statusPage(await this.verify.signed(req, id, sig), sig);
  }

  @Get('verify')
  @Public('The page for typing an ID')
  @RateLimit('lookup')
  @Header('content-type', 'text/html; charset=utf-8')
  @Api({ summary: 'Lookup page (HTML)', query: pageQuery })
  async form(@Req() req: AppRequest, @Query() { id }: z.infer<typeof pageQuery>) {
    if (!id) return lookupPage();
    return statusPage(await this.verify.lookup(req, id));
  }

  private async receive(req: AppRequest, res: Response): Promise<Buffer> {
    if (this.uploads >= MAX_UPLOADS) {
      throw new AppError(503, 'busy', 'Too many files are being checked. Try again shortly.');
    }
    this.uploads += 1;
    try {
      await new Promise<void>((resolve, reject) =>
        readFile(req, res, (error: unknown) => {
          if (!error) return resolve();
          const tooLarge = error instanceof multer.MulterError && error.code === 'LIMIT_FILE_SIZE';
          reject(
            tooLarge
              ? new AppError(413, 'too_large', 'Files may be at most 25 MB.')
              : new AppError(400, 'bad_request', 'The file could not be read.'),
          );
        }),
      );
    } finally {
      this.uploads -= 1;
    }
    if (!req.file?.buffer.length) throw new AppError(400, 'file_missing', 'Choose a PDF file.');
    return req.file.buffer;
  }
}
