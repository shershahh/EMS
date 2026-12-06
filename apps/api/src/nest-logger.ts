// Routes NestJS framework logs through the EMS masking logger, so no framework message reaches a
// sink unmasked (R0 LLD §14.1; TEST-055 covers the logger itself).
import type { LoggerService } from '@nestjs/common';

import type { Logger } from '@ems/observability';

function split(params: unknown[]): { context?: string; rest: unknown[] } {
  const last = params.at(-1);
  return typeof last === 'string' ? { context: last, rest: params.slice(0, -1) } : { rest: params };
}

export class NestLoggerAdapter implements LoggerService {
  constructor(private readonly logger: Logger) {}

  private emit(
    level: 'fatal' | 'error' | 'warn' | 'info' | 'debug' | 'trace',
    message: unknown,
    params: unknown[],
  ) {
    const { context, rest } = split(params);
    const fields: Record<string, unknown> = { nest_context: context };
    if (rest.length > 0) fields['detail'] = rest;
    if (message instanceof Error) {
      this.logger[level]({ ...fields, err: message }, message.message);
    } else if (typeof message === 'string') {
      this.logger[level](fields, message);
    } else {
      this.logger[level]({ ...fields, value: message }, 'framework log');
    }
  }

  log(message: unknown, ...params: unknown[]): void {
    this.emit('info', message, params);
  }
  error(message: unknown, ...params: unknown[]): void {
    this.emit('error', message, params);
  }
  warn(message: unknown, ...params: unknown[]): void {
    this.emit('warn', message, params);
  }
  debug(message: unknown, ...params: unknown[]): void {
    this.emit('debug', message, params);
  }
  verbose(message: unknown, ...params: unknown[]): void {
    this.emit('trace', message, params);
  }
  fatal(message: unknown, ...params: unknown[]): void {
    this.emit('fatal', message, params);
  }
}
