// Platform DLQ operator API (R0 LLD §7.1): API-067 GET /platform/dlq (SUPER_ADMIN or PLATFORM_SRE; metadata
// only, payloads never returned) and API-068 POST /platform/dlq/{queue}/{jobId}/replay (PLATFORM_SRE,
// `{reason, force?}`, 202, Idempotency-Key, <= 3 replays, platform audit row, metric `dlq.replay.count`).
// Auth mirrors PlatformController: platform JWT (realm "platform", MFA) + an ACTIVE operator row.
import {
  Body,
  Controller,
  Get,
  Headers,
  HttpCode,
  Inject,
  Param,
  Post,
  Query,
  Req,
} from '@nestjs/common';
import type { FastifyRequest } from 'fastify';
import { z } from 'zod';

import type { DlqPage, DlqReplayRequest, DlqReplayResult } from '@ems/eventing';
import {
  bearerToken,
  type PlatformClaims,
  type PlatformOperator,
  type PlatformRole,
} from '@ems/identity';
import { ProblemError } from '@ems/kernel';

export const PLATFORM_DLQ_DEPS = Symbol('PLATFORM_DLQ_DEPS');

export interface PlatformDlqDeps {
  readonly verifier: { verifyPlatform(token: string): Promise<PlatformClaims> };
  readonly directory: { bySubject(subject: string): Promise<PlatformOperator | null> };
  readonly dlq: {
    list(q: { queue?: string; cursor?: string; limit?: number }): Promise<DlqPage>;
    replay(r: DlqReplayRequest): Promise<DlqReplayResult>;
  };
  /** Appends the platform audit row (API-068 "platform W"); see `createDlqReplayAuditor`. */
  readonly auditReplay: (e: {
    operatorId: string;
    result: DlqReplayResult;
    reason: string;
    force: boolean;
    correlationId: string;
    sourceIp: string | null;
  }) => Promise<void>;
  /** `dlq.replay.count` counter hook. */
  readonly onReplay: (queue: string) => void;
  readonly newCorrelationId: () => string;
}

const IK = /^[A-Za-z0-9._~:-]{8,128}$/;
const QUEUE = /^[a-z][a-z0-9_-]{0,63}$/;
const JOB_ID = /^[A-Za-z0-9._~-]{1,200}$/;
// `reason` length bound [DERIVED]: the LLD gives `{reason}` without a limit.
const replayBody = z.strictObject({
  reason: z.string().trim().min(1).max(500),
  force: z.boolean().optional(),
});

function parse<T>(schema: z.ZodType<T>, body: unknown): T {
  const r = schema.safeParse(body);
  if (r.success) return r.data;
  throw new ProblemError(
    r.error.issues.some((i) => i.code === 'unrecognized_keys')
      ? 'VALIDATION_UNKNOWN_FIELD'
      : 'VALIDATION_FAILED',
    {
      errors: r.error.issues.map((i) => ({
        path: i.path.join('.') || '$',
        code: i.code,
        message: i.message,
      })),
    },
  );
}

@Controller('api/v1/platform/dlq')
export class PlatformDlqController {
  constructor(@Inject(PLATFORM_DLQ_DEPS) private readonly d: PlatformDlqDeps) {}

  private async operator(
    headers: Record<string, unknown>,
    allowed: readonly PlatformRole[],
  ): Promise<PlatformOperator> {
    const claims = await this.d.verifier.verifyPlatform(bearerToken(headers['authorization']));
    const op = await this.d.directory.bySubject(claims.sub);
    if (!op) throw new ProblemError('AUTH_TOKEN_INVALID');
    if (!op.roles.some((r) => allowed.includes(r))) throw new ProblemError('AUTHZ_FORBIDDEN');
    return op;
  }

  @Get()
  async list(
    @Headers() h: Record<string, unknown>,
    @Query() q: Record<string, string | undefined>,
  ): Promise<DlqPage> {
    await this.operator(h, ['SUPER_ADMIN', 'PLATFORM_SRE']);
    if (q['queue'] !== undefined && !QUEUE.test(q['queue']))
      throw new ProblemError('VALIDATION_FAILED', { detail: 'invalid queue' });
    const limit = q['limit'] === undefined ? undefined : Number(q['limit']);
    if (limit !== undefined && !Number.isInteger(limit))
      throw new ProblemError('VALIDATION_FAILED', { detail: 'invalid limit' });
    return this.d.dlq.list({
      ...(q['queue'] ? { queue: q['queue'] } : {}),
      ...(q['cursor'] ? { cursor: q['cursor'] } : {}),
      ...(limit !== undefined ? { limit } : {}),
    });
  }

  @Post(':queue/:jobId/replay')
  @HttpCode(202)
  async replay(
    @Headers() h: Record<string, unknown>,
    @Param('queue') queue: string,
    @Param('jobId') jobId: string,
    @Body() body: unknown,
    @Req() req: FastifyRequest,
  ): Promise<{ queue: string; jobId: string; replayJobId: string; replayCount: number }> {
    const op = await this.operator(h, ['PLATFORM_SRE']);
    const key = h['idempotency-key'];
    if (typeof key !== 'string' || !IK.test(key))
      throw new ProblemError('VALIDATION_FAILED', {
        detail: 'Idempotency-Key header (8-128 chars) is required',
      });
    if (!QUEUE.test(queue) || !JOB_ID.test(jobId)) throw new ProblemError('NOT_FOUND_RESOURCE');
    const b = parse(replayBody, body);
    const result = await this.d.dlq.replay({
      queue,
      jobId,
      idempotencyKey: key,
      operatorId: op.id,
      ...(b.force ? { force: true } : {}),
    });
    if (!result.duplicate) {
      this.d.onReplay(queue);
      await this.d.auditReplay({
        operatorId: op.id,
        result,
        reason: b.reason,
        force: b.force === true,
        correlationId: this.d.newCorrelationId(),
        sourceIp: req.ip ?? null,
      });
    }
    return {
      queue: result.queue,
      jobId: result.jobId,
      replayJobId: result.replayJobId,
      replayCount: result.replayCount,
    };
  }
}
