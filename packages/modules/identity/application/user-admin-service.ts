// User administration — R0 LLD API-005 list, API-006 invite, API-007 detail, API-008 status/locale patch.
// Authorization (`identity.user.read|invite|manage`, step-up for DEACTIVATED, `data.class_a.read` for the
// unmasked e-mail) is the caller's AuthorizationGuard; this service receives the outcome as `unmasked`.
import { ProblemError, uuidv7, type TenantContext } from '@ems/kernel';

import {
  assertAdminTransition,
  endsAccess,
  isUserStatus,
  maskEmail,
  requireDisplayName,
  requireEmail,
  requireLocale,
  validationFailed,
  type Locale,
  type UserSource,
  type UserStatus,
} from '../domain/user-account.js';
import type { RoleGrant } from '../ports/index.js';
import {
  emitRoleGranted,
  emitUserEvent,
  nowOf,
  reportBackground,
  type IdentityDeps,
} from './deps.js';
import {
  countUsers,
  decodeCursor,
  encodeCursor,
  getUser,
  insertUser,
  selectUsers,
  updateStatus,
  type UserRow,
} from './user-repo.js';

export interface UserDto {
  readonly id: string;
  readonly personId: string | null;
  readonly status: UserStatus;
  readonly source: UserSource;
  /** Masked unless the caller holds `data.class_a.read`. */
  readonly email: string | null;
  readonly displayName: string | null;
  readonly locale: Locale | null;
  readonly lastLoginAt: string | null;
  readonly createdAt: string;
  readonly updatedAt: string;
  readonly version: number;
}
export interface UserPage {
  readonly items: readonly UserDto[];
  readonly nextCursor: string | null;
  /** Number of items whose e-mail was returned unmasked (the caller audits a sensitive read when > 0). */
  readonly unmaskedCount: number;
}

export interface RequestMeta {
  readonly sourceChannel: 'WEB' | 'API' | 'SCIM' | 'WEBHOOK' | 'WORKER' | 'CONSOLE';
  readonly clientIp?: string;
  readonly userAgent?: string;
}
const audit = (m: RequestMeta) => ({
  sourceChannel: m.sourceChannel,
  ...(m.clientIp === undefined ? {} : { clientIp: m.clientIp }),
  ...(m.userAgent === undefined ? {} : { userAgent: m.userAgent }),
});

export interface InviteInput {
  readonly email: unknown;
  readonly displayName: unknown;
  readonly locale: unknown;
  readonly roleAssignments?: unknown;
}
export interface UserPatch {
  readonly status?: unknown;
  readonly locale?: unknown;
}

export const DEFAULT_PAGE_LIMIT = 50;
export const MAX_PAGE_LIMIT = 200; // [DERIVED] the SCIM EMS limit applied to the REST list; LLD gives none for API-005

const SCOPES = [
  'TENANT',
  'LEGAL_ENTITY',
  'ORG_UNIT',
  'LOCATION',
  'COST_CENTRE',
  'SELF',
  'REPORTS',
] as const;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const DATE = /^\d{4}-\d{2}-\d{2}$/;

export class UserAdminService {
  constructor(private readonly d: IdentityDeps) {}

  /** `true` when applying `patch` needs a step-up (`status = DEACTIVATED`, API-008). */
  static patchRequiresStepUp(patch: UserPatch): boolean {
    return patch.status === 'DEACTIVATED';
  }

  async list(
    ctx: TenantContext,
    q: { status?: string | undefined; cursor?: string | undefined; limit?: number | undefined },
    unmasked: boolean,
  ): Promise<UserPage> {
    if (q.status !== undefined && !isUserStatus(q.status))
      throw validationFailed(
        'status',
        'invalid',
        'status must be INVITED, ACTIVE, SUSPENDED or DEACTIVATED',
      );
    const limit = Math.min(Math.max(q.limit ?? DEFAULT_PAGE_LIMIT, 1), MAX_PAGE_LIMIT);
    const afterId = decodeCursor(q.cursor);
    const rows = await this.d.tenantTx(
      ctx,
      (tx) =>
        selectUsers(tx, ctx.tenantId, {
          limit: limit + 1,
          ...(q.status === undefined ? {} : { status: q.status as UserStatus }),
          ...(afterId === undefined ? {} : { afterId }),
        }),
      // read-only is not requested: the §5.4.5 sensitive-read audit is written separately
    );
    const page = rows.slice(0, limit);
    const items = await Promise.all(page.map((r) => this.toDto(ctx, r, unmasked)));
    const last = page[page.length - 1];
    return {
      items,
      nextCursor: rows.length > limit && last ? encodeCursor(last.id) : null,
      unmaskedCount: unmasked ? items.filter((i) => i.email !== null).length : 0,
    };
  }

  async get(ctx: TenantContext, id: string, unmasked: boolean): Promise<UserDto> {
    if (!UUID.test(id)) throw new ProblemError('NOT_FOUND_RESOURCE');
    const row = await this.d.tenantTx(ctx, (tx) => getUser(tx, ctx.tenantId, id));
    return this.toDto(ctx, row, unmasked);
  }

  /** API-006. Returns the created (INVITED) user with a masked e-mail. */
  async invite(ctx: TenantContext, input: InviteInput, meta: RequestMeta): Promise<UserDto> {
    const email = requireEmail(input.email);
    const displayName = requireDisplayName(input.displayName);
    const locale = requireLocale(input.locale);
    const grants = parseGrants(input.roleAssignments);

    const person = await this.d.persons.prepare(ctx, { displayName, email, locale });
    const userId = uuidv7();
    const at = nowOf(this.d).toISOString();

    const row = await this.d.tenantTx(ctx, async (tx) => {
      if ((await countUsers(tx, ctx.tenantId, { emailBidx: person.emailBidx })) > 0)
        throw new ProblemError('CONFLICT_DUPLICATE', {
          detail: 'A user with this e-mail already exists.',
        });
      await this.d.roles.assertRolesExist(tx, ctx.tenantId, [
        ...new Set(grants.map((g) => g.roleId)),
      ]);
      await this.d.persons.insert(tx, ctx.tenantId, person);
      await insertUser(tx, ctx.tenantId, {
        id: userId,
        personId: person.personId,
        idpSubject: null,
        emailBidx: person.emailBidx,
        keyVersion: person.emailKeyVersion,
        status: 'INVITED',
        source: 'INVITE',
        scimExternalId: null,
      });
      for (const g of grants) {
        const a = await this.d.roles.grant(tx, ctx.tenantId, userId, g, {
          grantedBy: ctx.actor.id,
          source: 'ADMIN',
        });
        if (a.created) await emitRoleGranted(this.d, tx, ctx, userId, a.id, g.roleId);
      }
      await this.d.audit.record(tx, ctx, {
        action: 'identity.user.invite',
        resourceType: 'user_account',
        resourceId: userId,
        ...audit(meta),
      });
      await emitUserEvent(this.d, tx, ctx, userId, 'identity.user.invited', {
        userId,
        source: 'INVITE',
        at,
      });
      // The IdP invitation is external I/O: after commit, best effort (a failed invite is re-sent by an admin).
      tx.afterCommit(async () => {
        try {
          const org = await this.d.credentials.orgExternalId(ctx.tenantId);
          if (org === null) return;
          await this.d.idp.inviteUser({
            orgExternalId: org,
            email,
            locale,
            redirectUri: this.d.inviteRedirectUri,
          });
        } catch (e) {
          reportBackground(this.d, 'idp.inviteUser', e);
        }
      });
      return getUser(tx, ctx.tenantId, userId);
    });
    return this.toDto(ctx, row, false);
  }

  /** API-008 merge-patch. `expected` = versions accepted by `If-Match`. */
  async patch(
    ctx: TenantContext,
    id: string,
    patch: UserPatch,
    expected: readonly number[],
    meta: RequestMeta,
  ): Promise<UserDto> {
    if (!UUID.test(id)) throw new ProblemError('NOT_FOUND_RESOURCE');
    const unknown = Object.keys(patch).filter((k) => k !== 'status' && k !== 'locale');
    if (unknown.length > 0)
      throw new ProblemError('VALIDATION_UNKNOWN_FIELD', {
        errors: unknown.map((k) => ({
          path: k,
          code: 'unknown',
          message: 'field is not patchable',
        })),
      });
    if (patch.status === undefined && patch.locale === undefined)
      throw validationFailed('', 'empty', 'status or locale is required');
    let target: UserStatus | undefined;
    if (patch.status !== undefined) {
      if (!isUserStatus(patch.status))
        throw validationFailed('status', 'invalid', 'unknown status');
      target = patch.status;
    }
    const locale = patch.locale === undefined ? undefined : requireLocale(patch.locale);
    const at = nowOf(this.d).toISOString();

    const row = await this.d.tenantTx(ctx, async (tx) => {
      const cur = await getUser(tx, ctx.tenantId, id, true);
      if (!expected.includes(cur.version)) throw new ProblemError('CONFLICT_VERSION_MISMATCH');
      if (target !== undefined && target !== cur.status) {
        assertAdminTransition(cur.status, target);
        if (
          endsAccess(target) &&
          (await this.d.roles.isLastActiveTenantAdmin(tx, ctx.tenantId, id))
        )
          throw new ProblemError('DOMAIN_LAST_ADMIN');
        const v = await updateStatus(tx, ctx.tenantId, id, target, expected);
        if (v === null) throw new ProblemError('CONFLICT_VERSION_MISMATCH');
        if (target === 'DEACTIVATED') await this.d.roles.endAll(tx, ctx.tenantId, id);
        // [DERIVED] §13.4 requires a reason for status transitions; API-008 carries none, so it is the transition.
        await this.d.audit.record(tx, ctx, {
          action: 'identity.user.update',
          resourceType: 'user_account',
          resourceId: id,
          reason: `status ${cur.status} to ${target}`,
          ...audit(meta),
        });
        if (endsAccess(target))
          await emitUserEvent(this.d, tx, ctx, id, 'identity.user.deactivated', {
            userId: id,
            newStatus: target,
            at,
          });
        if (target === 'ACTIVE' && cur.status === 'SUSPENDED')
          tx.afterCommit(() => this.unblock(ctx, id));
      }
      if (locale !== undefined) {
        if (cur.personId === null)
          throw new ProblemError('CONFLICT_STATE', { detail: 'User has no person yet.' });
        await tx.$executeRaw`
          UPDATE app.persons SET locale = ${locale}, updated_at = now(), version = version + 1
           WHERE tenant_id = ${ctx.tenantId}::uuid AND id = ${cur.personId}::uuid`;
        if (target === undefined || target === cur.status) {
          const v = await updateStatus(tx, ctx.tenantId, id, cur.status, expected);
          if (v === null) throw new ProblemError('CONFLICT_VERSION_MISMATCH');
          await this.d.audit.record(tx, ctx, {
            action: 'identity.user.update',
            resourceType: 'user_account',
            resourceId: id,
            ...audit(meta),
          });
        }
      }
      return getUser(tx, ctx.tenantId, id);
    });
    return this.toDto(ctx, row, false);
  }

  /** JOB-020 body for one user (EVT-007 consumer `identity.revoke_sessions`): idempotent IdP revoke + block. */
  async revokeUserSessions(ctx: TenantContext, userId: string): Promise<void> {
    const row = await this.d.tenantTx(ctx, (tx) => getUser(tx, ctx.tenantId, userId));
    if (row.idpSubject === null) return;
    const org = await this.d.credentials.orgExternalId(ctx.tenantId);
    if (org === null) return;
    await this.d.idp.revokeUserSessions({ orgExternalId: org, subject: row.idpSubject });
    if (row.status === 'SUSPENDED' || row.status === 'DEACTIVATED')
      await this.d.idp.setUserBlocked({
        orgExternalId: org,
        subject: row.idpSubject,
        blocked: true,
      });
  }

  private async unblock(ctx: TenantContext, userId: string): Promise<void> {
    try {
      const row = await this.d.tenantTx(ctx, (tx) => getUser(tx, ctx.tenantId, userId));
      const org = await this.d.credentials.orgExternalId(ctx.tenantId);
      if (row.idpSubject !== null && org !== null)
        await this.d.idp.setUserBlocked({
          orgExternalId: org,
          subject: row.idpSubject,
          blocked: false,
        });
    } catch (e) {
      reportBackground(this.d, 'idp.setUserBlocked', e);
    }
  }

  async toDto(ctx: TenantContext, r: UserRow, unmasked: boolean): Promise<UserDto> {
    let displayName: string | null = null;
    let email: string | null = null;
    if (r.displayNameEnc !== null) {
      const p = await this.d.persons.decrypt(
        ctx,
        { displayNameEnc: r.displayNameEnc, emailEnc: r.emailEnc },
        true,
      );
      displayName = p.displayName;
      email = p.email === null ? null : unmasked ? p.email : maskEmail(p.email);
    }
    return {
      id: r.id,
      personId: r.personId,
      status: r.status,
      source: r.source,
      email,
      displayName,
      locale: r.locale,
      lastLoginAt: r.lastLoginAt ? r.lastLoginAt.toISOString() : null,
      createdAt: r.createdAt.toISOString(),
      updatedAt: r.updatedAt.toISOString(),
      version: r.version,
    };
  }
}

function parseGrants(v: unknown): RoleGrant[] {
  if (v === undefined) return [];
  if (!Array.isArray(v) || v.length > 50)
    throw validationFailed('roleAssignments', 'invalid', 'at most 50 role assignments');
  return v.map((g: unknown, i): RoleGrant => {
    const p = `roleAssignments[${String(i)}]`;
    if (typeof g !== 'object' || g === null)
      throw validationFailed(p, 'invalid', 'object expected');
    const o = g as Record<string, unknown>;
    const scopeType = o['scopeType'];
    if (typeof o['roleId'] !== 'string' || !UUID.test(o['roleId']))
      throw validationFailed(`${p}.roleId`, 'invalid', 'roleId must be a uuid');
    if (typeof scopeType !== 'string' || !(SCOPES as readonly string[]).includes(scopeType))
      throw validationFailed(`${p}.scopeType`, 'invalid', 'unknown scopeType');
    const scopeId = o['scopeId'] ?? null;
    const tenantLike = scopeType === 'TENANT' || scopeType === 'SELF' || scopeType === 'REPORTS';
    if (
      tenantLike !== (scopeId === null) ||
      (scopeId !== null && (typeof scopeId !== 'string' || !UUID.test(scopeId)))
    )
      throw validationFailed(
        `${p}.scopeId`,
        'invalid',
        'scopeId is required for scoped types and forbidden otherwise',
      );
    for (const k of ['effectiveFrom', 'effectiveTo'] as const) {
      const x = o[k];
      if (x !== undefined && x !== null && (typeof x !== 'string' || !DATE.test(x)))
        throw validationFailed(`${p}.${k}`, 'invalid', 'ISO date expected');
    }
    return {
      roleId: o['roleId'],
      scopeType: scopeType as RoleGrant['scopeType'],
      scopeId: scopeId as string | null,
      ...(typeof o['effectiveFrom'] === 'string' ? { effectiveFrom: o['effectiveFrom'] } : {}),
      ...(typeof o['effectiveTo'] === 'string' ? { effectiveTo: o['effectiveTo'] } : {}),
    };
  });
}
