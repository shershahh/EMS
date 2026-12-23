import { Module, type DynamicModule, type Provider } from '@nestjs/common';
import { APP_INTERCEPTOR } from '@nestjs/core';

import { AUTHZ_DEPS, AuthzController, AuthzNestGuard } from './authz/authz.controller.js';
import {
  CONFIG_ADMIN_CONTROLLERS,
  CONFIG_ADMIN_DEPS,
  ConfigAdminNestGuard,
} from './config-admin/index.js';
import { PLATFORM_DLQ_DEPS, PlatformDlqController } from './platform-ops/dlq/dlq.controller.js';
import {
  KMS_TELEMETRY_DEPS,
  KmsTelemetryController,
} from './platform-ops/kms/kms-telemetry.controller.js';
import { AUDIT_CONTROLLERS, AUDIT_DEPS, AuditNestGuard } from './audit/index.js';
import { HealthController } from './health/health.controller.js';
import { ReadinessService } from './health/readiness.js';
import { IDENTITY_CONTROLLERS, IDENTITY_DEPS } from './identity/index.js';
import {
  NOTIFICATION_CONTROLLERS,
  NOTIFICATION_DEPS,
  NotificationNestGuard,
} from './notification/index.js';
import { ORG_CONTROLLERS, ORG_DEPS, OrgNestGuard } from './org/index.js';
import type { PlatformDeps } from './platform/platform-deps.js';
import { PLATFORM_DEPS, PlatformController } from './platform/platform.controller.js';
import type { TenantApiDeps } from './platform/tenant-compose.js';
import { TenantPipelineInterceptor } from './platform/tenant-pipeline.js';
import { STORAGE_CONTROLLERS, STORAGE_DEPS, STORAGE_PLATFORM_DEPS } from './storage/index.js';
import { WORKFLOW_CONTROLLERS, WORKFLOW_DEPS, WorkflowNestGuard } from './workflow/index.js';

@Module({})
export class AppModule {
  /** Dependencies are built by the composition root (main.ts / tests) and passed in, not discovered. */
  static forRoot(deps: {
    readiness: ReadinessService;
    platform?: PlatformDeps;
    /** Tenant-facing API (identity, authz, org, config, workflow, notification, storage) + request pipeline. */
    tenant?: TenantApiDeps;
  }): DynamicModule {
    const controllers: unknown[] = [HealthController];
    const providers: Provider[] = [{ provide: ReadinessService, useValue: deps.readiness }];

    if (deps.platform) {
      controllers.push(PlatformController);
      providers.push({ provide: PLATFORM_DEPS, useValue: deps.platform });
      if (deps.platform.ops) {
        controllers.push(PlatformDlqController, KmsTelemetryController);
        providers.push(
          { provide: PLATFORM_DLQ_DEPS, useValue: deps.platform.ops.dlq },
          { provide: KMS_TELEMETRY_DEPS, useValue: deps.platform.ops.kmsTelemetry },
        );
      }
    }
    if (deps.tenant) {
      const t = deps.tenant;
      controllers.push(
        ...IDENTITY_CONTROLLERS,
        AuthzController,
        ...ORG_CONTROLLERS,
        ...CONFIG_ADMIN_CONTROLLERS,
        ...WORKFLOW_CONTROLLERS,
        ...NOTIFICATION_CONTROLLERS,
        ...STORAGE_CONTROLLERS,
        ...AUDIT_CONTROLLERS,
      );
      providers.push(
        { provide: IDENTITY_DEPS, useValue: t.identity },
        { provide: AUTHZ_DEPS, useValue: t.authz },
        { provide: ORG_DEPS, useValue: t.org },
        { provide: CONFIG_ADMIN_DEPS, useValue: t.configAdmin },
        { provide: WORKFLOW_DEPS, useValue: t.workflow },
        { provide: NOTIFICATION_DEPS, useValue: t.notification },
        { provide: STORAGE_DEPS, useValue: t.storage },
        { provide: STORAGE_PLATFORM_DEPS, useValue: t.storagePlatform },
        { provide: AUDIT_DEPS, useValue: t.audit },
        AuditNestGuard,
        AuthzNestGuard,
        OrgNestGuard,
        ConfigAdminNestGuard,
        WorkflowNestGuard,
        NotificationNestGuard,
        // Entitlement guard + idempotency, after the route-level AuthorizationGuard (LLD §7/§13 order).
        { provide: APP_INTERCEPTOR, useValue: new TenantPipelineInterceptor(t.pipeline) },
      );
    }
    return {
      module: AppModule,
      controllers: controllers as never,
      providers,
    };
  }
}
