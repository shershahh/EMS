// Tenant files API: API-047 POST /files/uploads, 048 PUT /files/uploads/{id}/content, 049 POST .../complete,
// 050 GET /files/{id}, 051 GET /files/{id}/content, 052 DELETE /files/{id} (R0 LLD §7.1, §11.3).
// Authorization is per-route and data-dependent (purpose `required_permission`, creator, owning-module hook), so it
// is done here against `permissions`/`UploadService` rather than with a static `@RequirePermission`. The idempotency
// interceptor (IK rows 047/052) wraps the write routes in the tenant pipeline (P10), not here.
import {
  Body,
  Controller,
  Delete,
  Get,
  Headers,
  HttpCode,
  Inject,
  Param,
  Post,
  Put,
  Req,
  Res,
  StreamableFile,
} from '@nestjs/common';
import type { FastifyInstance, FastifyReply } from 'fastify';
import type { Readable } from 'node:stream';
import { z } from 'zod';

import { UploadError, type ByteRange } from '@ems/storage';
import { ProblemError, type TenantContext } from '@ems/kernel';

import { STORAGE_DEPS } from './storage-token.js';
import type { StorageApiDeps } from './storage-deps.js';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const CONTENT_PATH = /^\/api\/v1\/files\/uploads\/[^/?]+\/content(\?.*)?$/;

const initiateBody = z.strictObject({
  purpose: z.string(),
  fileName: z.string(),
  contentType: z.string(),
  size: z.number(),
  sha256: z.string(),
});

/**
 * API-048 sends a raw binary body with the declared content type. Fastify only knows JSON/text, so a catch-all
 * parser hands the request stream to the controller (the route enforces the length). Other paths keep Fastify's
 * normal 415 behaviour. The integrator calls this at bootstrap and must raise the Fastify `bodyLimit` to the
 * largest purpose `max_bytes` (Fastify enforces `bodyLimit` on `Content-Length` before this parser runs).
 */
export function registerStorageContentParser(app: FastifyInstance): void {
  app.addContentTypeParser('*', (req, payload, done) => {
    if (req.method === 'PUT' && CONTENT_PATH.test(req.url)) done(null, payload);
    else {
      payload.resume();
      done(
        Object.assign(new Error('Unsupported Media Type'), {
          statusCode: 415,
          code: 'FST_ERR_CTP_INVALID_MEDIA_TYPE',
        }),
        undefined,
      );
    }
  });
}

/** Maps the module's `UploadError` to the Problem catalog (the module does not import the kernel). */
function problem(e: unknown): never {
  if (e instanceof UploadError)
    throw new ProblemError(e.code, {
      detail: e.message,
      params: { ...e.params },
      ...(e.code === 'VALIDATION_FAILED'
        ? { errors: [{ path: '$', code: 'invalid', message: e.message }] }
        : {}),
    });
  throw e;
}

function objectId(raw: string): string {
  if (!UUID.test(raw)) throw new ProblemError('NOT_FOUND_OBJECT');
  return raw.toLowerCase();
}

/** `Range: bytes=a-b` / `bytes=a-`. Suffix and multi-range forms are not supported (ignored -> full body). */
function parseRange(h: unknown): ByteRange | undefined {
  if (typeof h !== 'string') return undefined;
  const m = /^bytes=(\d+)-(\d*)$/.exec(h.trim());
  if (!m) return undefined;
  const start = Number(m[1]);
  const end = m[2] === '' ? Number.MAX_SAFE_INTEGER : Number(m[2]);
  return Number.isSafeInteger(start) && start <= end ? { start, end } : undefined;
}

@Controller('api/v1/files')
export class StorageController {
  constructor(@Inject(STORAGE_DEPS) private readonly d: StorageApiDeps) {}

  private ctx(req: unknown): TenantContext {
    const ctx = this.d.principal.contextOf(req);
    if (!ctx) throw new ProblemError('AUTH_TOKEN_MISSING');
    return ctx;
  }

  @Post('uploads')
  @HttpCode(201)
  async initiate(@Req() req: unknown, @Body() body: unknown) {
    const ctx = this.ctx(req);
    const parsed = initiateBody.safeParse(body);
    if (!parsed.success)
      throw new ProblemError(
        parsed.error.issues.some((i) => i.code === 'unrecognized_keys')
          ? 'VALIDATION_UNKNOWN_FIELD'
          : 'VALIDATION_FAILED',
        {
          errors: parsed.error.issues.map((i) => ({
            path: i.path.join('.') || '$',
            code: i.code,
            message: i.message,
          })),
        },
      );
    const b = parsed.data;
    const purpose = await this.d.lookupPurpose(ctx, b.purpose);
    if (!purpose)
      throw new ProblemError('VALIDATION_FAILED', {
        errors: [{ path: 'purpose', code: 'unknown', message: 'unknown upload purpose' }],
      });
    if (!(await this.d.permissions.has(ctx, purpose.requiredPermission)))
      throw new ProblemError('AUTHZ_FORBIDDEN');
    await this.d.assertModuleEntitled(ctx, purpose.ownerModule);
    try {
      const r = await this.d.services.uploads.initiate(ctx, b);
      return {
        objectId: r.objectId,
        upload: { ...r.upload, expiresAt: r.upload.expiresAt.toISOString() },
      };
    } catch (e) {
      return problem(e);
    }
  }

  @Put('uploads/:objectId/content')
  @HttpCode(204)
  async content(
    @Req() req: unknown,
    @Param('objectId') id: string,
    @Headers() h: Record<string, unknown>,
    @Body() body: unknown,
  ): Promise<void> {
    const ctx = this.ctx(req);
    const oid = objectId(id);
    const len = h['content-length'];
    const stream = body as Readable | undefined;
    if (
      typeof len !== 'string' ||
      !/^\d+$/.test(len) ||
      typeof stream?.[Symbol.asyncIterator] !== 'function'
    )
      throw new ProblemError('VALIDATION_FAILED', {
        detail: 'a binary body with Content-Length is required',
      });
    const ct = h['content-type'];
    try {
      await this.d.services.content.put(ctx, oid, stream, {
        contentLength: Number(len),
        contentType: typeof ct === 'string' ? ct : undefined,
      });
    } catch (e) {
      return problem(e);
    }
  }

  @Post('uploads/:objectId/complete')
  @HttpCode(200)
  async complete(@Req() req: unknown, @Param('objectId') id: string) {
    const ctx = this.ctx(req);
    try {
      return await this.d.services.uploads.complete(ctx, objectId(id));
    } catch (e) {
      return problem(e);
    }
  }

  @Get(':objectId')
  async metadata(@Req() req: unknown, @Param('objectId') id: string) {
    const ctx = this.ctx(req);
    try {
      return await this.d.services.access.metadata(ctx, objectId(id));
    } catch (e) {
      return problem(e);
    }
  }

  @Get(':objectId/content')
  async download(
    @Req() req: unknown,
    @Param('objectId') id: string,
    @Headers('range') range: string | undefined,
    @Res({ passthrough: true }) reply: FastifyReply,
  ): Promise<StreamableFile | undefined> {
    const ctx = this.ctx(req);
    let r;
    try {
      r = await this.d.services.access.download(ctx, objectId(id), parseRange(range));
    } catch (e) {
      return problem(e);
    }
    if (r.kind === 'redirect') {
      reply.status(302).header('location', r.url).header('cache-control', 'private, no-store');
      return undefined;
    }
    for (const [k, v] of Object.entries(r.headers)) reply.header(k, v);
    reply.header('content-type', r.contentType).header('content-length', String(r.length));
    if (r.range) {
      reply
        .status(206)
        .header('content-range', `bytes ${r.range.start}-${r.range.end}/${r.range.total}`);
    }
    return new StreamableFile(r.body);
  }

  @Delete(':objectId')
  @HttpCode(204)
  async remove(@Req() req: unknown, @Param('objectId') id: string): Promise<void> {
    const ctx = this.ctx(req);
    const canDeleteAny = await this.d.permissions.has(ctx, 'storage.object.delete');
    try {
      await this.d.services.lifecycle.requestDelete(ctx, objectId(id), { canDeleteAny });
    } catch (e) {
      return problem(e);
    }
  }
}
