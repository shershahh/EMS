import { Module, type DynamicModule } from '@nestjs/common';

import { HealthController } from './health/health.controller.js';
import { ReadinessService } from './health/readiness.js';

@Module({})
export class AppModule {
  /** Dependencies are built by the composition root (main.ts / tests) and passed in, not discovered. */
  static forRoot(deps: { readiness: ReadinessService }): DynamicModule {
    return {
      module: AppModule,
      controllers: [HealthController],
      providers: [{ provide: ReadinessService, useValue: deps.readiness }],
    };
  }
}
