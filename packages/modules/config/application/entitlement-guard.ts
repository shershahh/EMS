// `@RequireFeature('LEAVE')` + EntitlementGuard (R0 LLD §5.4.8, §10, request pipeline step "@RequireFeature",
// TEST-038 coverage scan). Framework-agnostic: the decorator records the module code in a WeakMap keyed
// by the handler / class function (works for TS 5 standard decorators and legacy `experimentalDecorators`),
// and the guard only needs `getHandler()` / `getClass()` like a NestJS ExecutionContext.
//   * A route with no code never reaches the guard's deny path: platform and tenant-core APIs carry no
//     module code (LLD :678). The coverage scan (`findUndecoratedRoutes`) proves every non-platform route
//     is either decorated or explicitly allowlisted.
//   * Fail closed: unknown tenant, disabled module, or Redis+DB down => ENTITLEMENT_MODULE_DISABLED (403).
import { ProblemError } from '@ems/kernel';

import type { EntitlementFacade } from './entitlement-service.js';

export type ControllerClass = abstract new (...args: never[]) => object;
const required = new WeakMap<object, string>();

const MODULE_CODE = /^[A-Z_]+$/; // ref.modules.code CHECK

/** Marks a controller class or a route handler as requiring the entitlement for `moduleCode`. */
export function RequireFeature(moduleCode: string) {
  if (!MODULE_CODE.test(moduleCode)) throw new TypeError(`invalid module code: ${moduleCode}`);
  return (target: object, _contextOrKey?: unknown, descriptor?: PropertyDescriptor): void => {
    if (descriptor !== undefined && typeof descriptor.value === 'function') {
      required.set(descriptor.value as object, moduleCode); // legacy method decorator
      return;
    }
    if (typeof target === 'function') {
      // standard method/class decorators (target is the function) and legacy class decorators
      required.set(target, moduleCode);
      return;
    }
    throw new TypeError('RequireFeature must decorate a class or a method');
  };
}

/** Module code required by the handler, else by its class; `undefined` = none. */
export function getRequiredFeature(handler?: unknown, controller?: unknown): string | undefined {
  const own = typeof handler === 'function' ? required.get(handler) : undefined;
  if (own !== undefined) return own;
  return typeof controller === 'function' ? required.get(controller) : undefined;
}

export interface FeatureGuardContext {
  getHandler(): unknown;
  getClass(): unknown;
}

export interface EntitlementGuardOptions {
  readonly entitlements: EntitlementFacade;
  /** Tenant of the request, from the verified TenantContext (never client input); undefined = none. */
  readonly tenantIdOf: (context: never) => string | undefined;
}

export class EntitlementGuard {
  constructor(private readonly options: EntitlementGuardOptions) {}

  async canActivate(context: FeatureGuardContext): Promise<boolean> {
    const code = getRequiredFeature(context.getHandler(), context.getClass());
    if (code === undefined) return true;
    const tenantId = this.options.tenantIdOf(context as never);
    if (tenantId === undefined) throw new ProblemError('ENTITLEMENT_MODULE_DISABLED');
    const enabled = await this.options.entitlements.isEnabled(tenantId, code).catch(() => false); // fail closed
    if (!enabled) throw new ProblemError('ENTITLEMENT_MODULE_DISABLED');
    return true;
  }
}

// ---- coverage scan (TEST-038 exit gate) -----------------------------------------------------------

export interface CoverageScanOptions {
  /** True when `handler` of `controller` is an HTTP route (e.g. has Nest route metadata). */
  readonly isRoute: (controller: ControllerClass, handlerName: string) => boolean;
  /** `Controller.handler` names that need no module code (tenant-core and platform routes). */
  readonly allowlist: ReadonlySet<string>;
  /** Whole controllers that are platform / tenant-core (e.g. `/api/v1/platform/**`). */
  readonly allowlistControllers?: ReadonlySet<string>;
}

/**
 * Lists `Controller.handler` names that are routes but neither carry `@RequireFeature` (on the handler
 * or the class) nor are allowlisted. The exit-gate test asserts the result is empty.
 */
export function findUndecoratedRoutes(
  controllers: readonly ControllerClass[],
  options: CoverageScanOptions,
): string[] {
  const missing: string[] = [];
  for (const controller of controllers) {
    if (options.allowlistControllers?.has(controller.name)) continue;
    const proto = controller.prototype as Record<string, unknown>;
    for (const name of Object.getOwnPropertyNames(proto)) {
      if (name === 'constructor') continue;
      const handler = Object.getOwnPropertyDescriptor(proto, name)?.value as unknown;
      if (typeof handler !== 'function' || !options.isRoute(controller, name)) continue;
      const id = `${controller.name}.${name}`;
      if (options.allowlist.has(id)) continue;
      if (getRequiredFeature(handler, controller) === undefined) missing.push(id);
    }
  }
  return missing.sort();
}
