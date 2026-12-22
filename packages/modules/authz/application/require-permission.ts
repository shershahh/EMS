// `@RequirePermission` (R0 LLD §5.4.3, §3 request path). Framework-neutral: metadata is stored on the
// handler function under a module-private symbol (NestJS `Reflector` is not needed), so this package has no
// framework dependency. `AuthorizationGuard` reads it back through `getHandler()` / `getClass()`.
import type { PermissionKey, ResourceRef } from '../ports/index.js';

/**
 * How the guard decides the resource of a route:
 * - omitted: the permission must be held at TENANT scope (fail-closed default);
 * - `'ANY'`: held in any scope; the handler/service MUST narrow results by `scopesFor` itself;
 * - a function: builds the `ResourceRef` from the request (params/body already validated upstream).
 */
export type ResourceResolver<Req = unknown> =
  'ANY' | ((req: Req) => ResourceRef | Promise<ResourceRef>);

export interface PermissionRequirement<Req = unknown> {
  readonly permission: PermissionKey;
  readonly resource?: ResourceResolver<Req>;
}

const REQUIREMENT = Symbol.for('ems.authz.requirement');
const NO_PERMISSION = Symbol.for('ems.authz.no-permission');

type Target = object;
type Decorator = (target: Target, key?: string | symbol, descriptor?: PropertyDescriptor) => void;

function mark(symbol: symbol, value: unknown): Decorator {
  return (target, _key, descriptor) => {
    // Method decorator: descriptor.value is the handler. Class decorator: the constructor itself.
    const holder = (descriptor?.value ?? target) as Target;
    Object.defineProperty(holder, symbol, { value, enumerable: false, configurable: true });
  };
}

export function RequirePermission<Req = unknown>(
  permission: PermissionKey,
  options: { readonly resource?: ResourceResolver<Req> } = {},
): Decorator {
  const requirement: PermissionRequirement<Req> = {
    permission,
    ...(options.resource ? { resource: options.resource } : {}),
  };
  return mark(REQUIREMENT, requirement);
}

/**
 * Explicit opt-out for routes that authenticate but need no permission (e.g. "who am I"). Routes with
 * neither decorator are denied by the guard (fail closed).
 */
export function AllowWithoutPermission(): Decorator {
  return mark(NO_PERMISSION, true);
}

export function requirementOf(holder: unknown): PermissionRequirement | undefined {
  if (typeof holder !== 'function' && (typeof holder !== 'object' || holder === null))
    return undefined;
  return (holder as Record<symbol, PermissionRequirement | undefined>)[REQUIREMENT];
}

export function isPermissionExempt(holder: unknown): boolean {
  if (typeof holder !== 'function' && (typeof holder !== 'object' || holder === null)) return false;
  return (holder as Record<symbol, true | undefined>)[NO_PERMISSION] === true;
}
