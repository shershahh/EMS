// LLD-R0-API-054: GET /healthz (liveness) and GET /readyz (readiness), 200/503, no auth.
// "network-restricted" (R0 LLD §7.1) is a deployment obligation: the ingress must not route these
// paths from the public internet. The responses carry no error details either way.
import { Controller, Get, Header, Inject, Res } from '@nestjs/common';
import type { FastifyReply } from 'fastify';

import { ReadinessService, type ReadinessReport } from './readiness.js';

@Controller()
export class HealthController {
  constructor(@Inject(ReadinessService) private readonly readiness: ReadinessService) {}

  /** Liveness: the process serves HTTP. Never checks dependencies, so a DB outage cannot restart pods. */
  @Get('healthz')
  @Header('Cache-Control', 'no-store')
  liveness(): { status: 'ok' } {
    return { status: 'ok' };
  }

  @Get('readyz')
  @Header('Cache-Control', 'no-store')
  async readinessProbe(@Res({ passthrough: true }) reply: FastifyReply): Promise<ReadinessReport> {
    const report = await this.readiness.evaluate();
    reply.status(report.status === 'ready' ? 200 : 503);
    return report;
  }
}
