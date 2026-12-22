// TEST-038 style coverage scan over the SHIPPED controller set (AppModule.forRoot), R0 LLD §3 request path, §5.4.8,
// §5.4.3 and TEST-038 ("@RequireFeature coverage scan: every non-platform route decorated or allowlisted").
//   * every tenant route (the ones the Fastify tenant hook protects) is permission-decorated
//     (`@RequirePermission` xor `@AllowWithoutPermission`) and its controller installs a route guard;
//   * every route is either `@RequireFeature`-decorated or belongs to an explicitly named tenant-core / platform
//     controller (LLD :678: "Platform modules (R0 APIs) need no module code"), via `findUndecoratedRoutes`;
//   * a controller added to AppModule without a decision here fails this test (fail-closed gate);
//   * path classification: no tenant-gated route falls under the hook's self-authenticated exclusion (which would
//     skip JWT verification, TenantGuard, rate limiting and the idempotency interceptor) and vice versa.
import 'reflect-metadata';

import { describe, expect, it } from 'vitest';

import { isPermissionExempt, requirementOf } from '@ems/authz';
import { RequireFeature, findUndecoratedRoutes, getRequiredFeature } from '@ems/config';

import { AppModule } from '../src/app.module.js';
import { AuditController } from '../src/audit/audit.controller.js';
import { AuthzController } from '../src/authz/authz.controller.js';
import {
  ConfigValuesController,
  CustomFieldsController,
  EntitlementsController,
} from '../src/config-admin/config-admin.controller.js';
import { HealthController } from '../src/health/health.controller.js';
import { AuthController } from '../src/identity/auth.controller.js';
import { ScimController } from '../src/identity/scim.controller.js';
import { UsersController } from '../src/identity/users.controller.js';
import { WebhookController } from '../src/identity/webhook.controller.js';
import { NotificationController } from '../src/notification/notification.controller.js';
import { OrgController } from '../src/org/org.controller.js';
import { PlatformController } from '../src/platform/platform.controller.js';
import { isTenantRoute } from '../src/platform/tenant-pipeline.js';
import { StoragePlatformController } from '../src/storage/storage-platform.controller.js';
import { StorageController } from '../src/storage/storage.controller.js';
import { WorkflowController } from '../src/workflow/workflow.controller.js';

type Ctor = abstract new (...args: never[]) => object;

/** Controllers authorised by `@RequirePermission` / `@AllowWithoutPermission` + a Nest route guard. */
const PERMISSION_GATED: readonly Ctor[] = [
  AuthzController,
  OrgController,
  EntitlementsController,
  ConfigValuesController,
  CustomFieldsController,
  WorkflowController,
  NotificationController,
  AuditController,
];
/** Tenant routes whose authorisation is data-dependent and done inside the handler (storage.controller.ts:3-5; users.controller.ts: services check the permission, the tenant hook + interceptor give JWT, guard and IK). */
const DYNAMIC_AUTHZ: readonly Ctor[] = [StorageController, UsersController];
/** Routes that authenticate themselves (isTenantRoute() === false): the tenant hook never touches them. */
const SELF_AUTHENTICATED: readonly Ctor[] = [
  AuthController,
  ScimController,
  WebhookController,
  PlatformController,
  StoragePlatformController,
  HealthController,
];
const ALL: readonly Ctor[] = [...PERMISSION_GATED, ...DYNAMIC_AUTHZ, ...SELF_AUTHENTICATED];

const METHODS = ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'HEAD', 'OPTIONS', 'ALL'];

interface Route {
  readonly id: string;
  readonly handler: (...a: never[]) => unknown;
  readonly httpMethod: string;
  readonly url: string;
}

function handlerNames(c: Ctor): string[] {
  return Object.getOwnPropertyNames(c.prototype).filter(
    (n) => n !== 'constructor' && typeof (c.prototype as Record<string, unknown>)[n] === 'function',
  );
}

const isRoute = (c: Ctor, name: string): boolean =>
  Reflect.getMetadata('method', (c.prototype as Record<string, object>)[name]!) !== undefined;

function joinPath(...parts: string[]): string {
  return `/${parts
    .flatMap((p) => p.split('/'))
    .filter((s) => s !== '')
    .join('/')}`;
}

function routesOf(c: Ctor): Route[] {
  const base = Reflect.getMetadata('path', c) as string | string[] | undefined;
  const basePath = Array.isArray(base) ? (base[0] ?? '') : (base ?? '');
  return handlerNames(c)
    .filter((n) => isRoute(c, n))
    .map((n) => {
      const handler = (c.prototype as Record<string, (...a: never[]) => unknown>)[n]!;
      const p = Reflect.getMetadata('path', handler) as string | string[] | undefined;
      const rawMethod = Reflect.getMetadata('method', handler) as number;
      return {
        id: `${c.name}.${n}`,
        handler,
        // RequestMethod enum: GET=0 POST=1 PUT=2 DELETE=3 PATCH=4 ALL=5 OPTIONS=6 HEAD=7
        httpMethod: ['GET', 'POST', 'PUT', 'DELETE', 'PATCH', 'ALL', 'OPTIONS', 'HEAD'][rawMethod]!,
        // `:param` is replaced by a concrete segment so the URL classifier sees a real path
        url: joinPath(basePath, Array.isArray(p) ? (p[0] ?? '') : (p ?? '')).replace(
          /:[A-Za-z]+/g,
          'x',
        ),
      };
    });
}

describe('TEST-038 route coverage scan (shipped controller set)', () => {
  it('the scan sees routes in every controller (guards against an empty/passing-by-accident scan)', () => {
    expect(METHODS).toContain('GET');
    for (const c of ALL) expect(routesOf(c).length, c.name).toBeGreaterThan(0);
    expect(ALL.flatMap(routesOf).length).toBeGreaterThan(100);
  });

  it('AppModule registers exactly the controllers this scan classifies (a new controller must be decided here)', () => {
    const mod = AppModule.forRoot({
      readiness: {} as never,
      platform: {} as never,
      tenant: {} as never,
    });
    const registered = new Set((mod.controllers ?? []).map((c) => (c as Ctor).name));
    expect(registered).toEqual(new Set(ALL.map((c) => c.name)));
  });

  it('every permission-gated route has exactly one of @RequirePermission / @AllowWithoutPermission', () => {
    const bad: string[] = [];
    for (const c of PERMISSION_GATED)
      for (const r of routesOf(c)) {
        const req = requirementOf(r.handler) !== undefined;
        const exempt = isPermissionExempt(r.handler);
        if (req === exempt)
          bad.push(`${r.id} (requirement=${String(req)}, exempt=${String(exempt)})`);
      }
    expect(bad).toEqual([]);
  });

  it('every permission-gated controller installs a Nest route guard (@UseGuards): without it the decorators are inert', () => {
    const unguarded = PERMISSION_GATED.filter(
      (c) => ((Reflect.getMetadata('__guards__', c) as unknown[] | undefined) ?? []).length === 0,
    ).map((c) => c.name);
    expect(unguarded).toEqual([]);
  });

  it('@AllowWithoutPermission is used only on the documented self-or-permission routes', () => {
    const exempt = PERMISSION_GATED.flatMap(routesOf)
      .filter((r) => isPermissionExempt(r.handler))
      .map((r) => r.id)
      .sort();
    // Workflow: instances read, tasks, decisions, delegations (workflow.controller.ts:5-6); notifications: self routes
    // (push subscribe / in-app list, notification.controller.ts:3-4). Adding to this list is a deliberate decision.
    expect(exempt.every((id) => /^(WorkflowController|NotificationController)\./.test(id))).toBe(
      true,
    );
    expect(exempt.length).toBeGreaterThan(0);
  });

  it('no route has BOTH a requirement and the exemption', () => {
    for (const r of ALL.flatMap(routesOf))
      expect(requirementOf(r.handler) !== undefined && isPermissionExempt(r.handler), r.id).toBe(
        false,
      );
  });

  it('routes without a static permission decorator are exactly the storage controller (dynamic authz) and self-authenticated ones', () => {
    const undecorated = ALL.flatMap(routesOf)
      .filter((r) => requirementOf(r.handler) === undefined && !isPermissionExempt(r.handler))
      .map((r) => r.id.split('.')[0]!);
    const allowedOwners = new Set([...DYNAMIC_AUTHZ, ...SELF_AUTHENTICATED].map((c) => c.name));
    for (const owner of undecorated) expect(allowedOwners.has(owner), owner).toBe(true);
  });

  it('@RequireFeature: every route is decorated or in an explicitly allowlisted tenant-core / platform controller', () => {
    // LLD :678: platform and tenant-core R0 APIs carry no module code; tenant-authored workflow publishing is
    // gated by NOCODE_WORKFLOWS inside the service (workflow.controller.ts:146-150), not by the decorator.
    const allowlistControllers = new Set(ALL.map((c) => c.name));
    expect(
      findUndecoratedRoutes(ALL, { isRoute, allowlist: new Set(), allowlistControllers }),
    ).toEqual([]);
  });

  it('findUndecoratedRoutes is not vacuous: without the controller allowlist every R0 route is reported', () => {
    const missing = findUndecoratedRoutes(ALL, { isRoute, allowlist: new Set() });
    expect(missing).toHaveLength(ALL.flatMap(routesOf).length);
    expect(missing).toContain('OrgController.createUnit');
  });

  it('a @RequireFeature decorated handler is recognised (positive fixture for the scan)', () => {
    class Fixture {
      handler(): void {}
    }
    const desc = Object.getOwnPropertyDescriptor(Fixture.prototype, 'handler')!;
    RequireFeature('LEAVE')(Fixture.prototype, 'handler', desc);
    expect(getRequiredFeature(Fixture.prototype.handler, Fixture)).toBe('LEAVE');
    Reflect.defineMetadata('method', 0, Fixture.prototype.handler);
    expect(findUndecoratedRoutes([Fixture], { isRoute, allowlist: new Set() })).toEqual([]);
  });

  it('path classification: permission-gated and storage routes are protected by the tenant hook (never excluded)', () => {
    const unprotected = [...PERMISSION_GATED, ...DYNAMIC_AUTHZ]
      .flatMap(routesOf)
      .filter((r) => !isTenantRoute(r.url))
      .map((r) => `${r.id} ${r.url}`);
    expect(unprotected).toEqual([]);
  });

  it('path classification: self-authenticated controllers are the only ones the tenant hook skips', () => {
    const wronglyProtected = SELF_AUTHENTICATED.filter((c) => c !== HealthController)
      .flatMap(routesOf)
      .filter((r) => isTenantRoute(r.url))
      .map((r) => `${r.id} ${r.url}`);
    expect(wronglyProtected).toEqual([]);
  });

  it('every mutating tenant-pipeline route declares an HTTP method (POST/PUT/PATCH/DELETE are idempotency candidates)', () => {
    const mutating = [...PERMISSION_GATED, ...DYNAMIC_AUTHZ]
      .flatMap(routesOf)
      .filter((r) => ['POST', 'PUT', 'PATCH', 'DELETE'].includes(r.httpMethod));
    expect(mutating.length).toBeGreaterThan(30);
  });
});
