// Every error response of the api is an RFC 9457 problem (R0 LLD §7.4, [BP §11.1]) built by the
// kernel's `toProblem`, which emits only envelope fields and never a message, stack, SQL or cause
// from a non-ProblemError. Two entry points cover all paths:
//   * Nest global filter — controller/guard/interceptor errors and Nest's own HttpExceptions;
//   * Fastify error + not-found handlers — failures before Nest runs (body parsing, size limit,
//     content type, unmatched route).
// Framework errors are mapped onto the FROZEN catalog — no code is added. [DERIVED] mappings (no
// catalog code exists for HTTP 400/413/415): 404/405 → NOT_FOUND_RESOURCE; malformed body, body too
// large, unsupported media type → VALIDATION_FAILED (422) with a fixed detail; everything else →
// SYSTEM_INTERNAL with the kernel's fixed detail. Server-side causes go to the masking logger only.
import { Catch, type ArgumentsHost, type ExceptionFilter } from '@nestjs/common';
import type { FastifyError, FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';

import { ProblemError, isProblemError, problemHeaders, toProblem } from '@ems/kernel';
import { currentRequestContext, type Logger } from '@ems/observability';

const BODY_DETAIL: Readonly<Record<number, string>> = {
  400: 'The request body could not be parsed.',
  413: 'The request body is too large.',
  415: 'The request content type is not supported.',
};

function statusOf(error: unknown): number | undefined {
  if (typeof error !== 'object' || error === null) return undefined;
  const e = error as { statusCode?: unknown; getStatus?: unknown; status?: unknown };
  if (typeof e.getStatus === 'function') {
    const s: unknown = (e.getStatus as () => unknown).call(error);
    return typeof s === 'number' ? s : undefined;
  }
  return typeof e.statusCode === 'number' ? e.statusCode : undefined;
}

/** Maps any thrown value onto a catalog ProblemError (or leaves it for SYSTEM_INTERNAL). */
export function toCatalogError(error: unknown): unknown {
  if (isProblemError(error)) return error;
  const status = statusOf(error);
  if (status === 404 || status === 405) return new ProblemError('NOT_FOUND_RESOURCE');
  const detail = status === undefined ? undefined : BODY_DETAIL[status];
  if (detail !== undefined) return new ProblemError('VALIDATION_FAILED', { detail });
  return error; // → SYSTEM_INTERNAL, fixed detail
}

export function sendProblem(
  request: FastifyRequest,
  reply: FastifyReply,
  thrown: unknown,
  logger: Logger,
): FastifyReply {
  const error = toCatalogError(thrown);
  const doc = toProblem(error, {
    instance: request.url,
    correlationId: currentRequestContext()?.correlation_id ?? '',
  });
  if (doc.status >= 500)
    logger.error({ err: thrown, problem: { code: doc.code } }, 'request failed');
  return reply.code(doc.status).headers(problemHeaders(error)).send(JSON.stringify(doc));
}

@Catch()
export class ProblemExceptionFilter implements ExceptionFilter {
  constructor(private readonly logger: Logger) {}

  catch(exception: unknown, host: ArgumentsHost): void {
    const http = host.switchToHttp();
    void sendProblem(
      http.getRequest<FastifyRequest>(),
      http.getResponse<FastifyReply>(),
      exception,
      this.logger,
    );
  }
}

export function installProblemHandlers(fastify: FastifyInstance, logger: Logger): void {
  fastify.setErrorHandler((error: FastifyError, request, reply) =>
    sendProblem(request, reply, error, logger),
  );
  fastify.setNotFoundHandler((request, reply) =>
    sendProblem(request, reply, new ProblemError('NOT_FOUND_RESOURCE'), logger),
  );
}
