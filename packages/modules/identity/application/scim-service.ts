// SCIM 2.0 server — R0 LLD §5.4.2 SCIM paragraph, API-009 (Users list/create), API-010 (User read/replace/patch/
// delete), API-011 (Groups ↔ role mappings). Tenant comes only from the credential mapping (LLD-R0-ADR-005);
// the tenant flag `identity.enterprise_sso` gates every call. Writes are audited (`sourceChannel: SCIM`) and
// emit EVT-005/006/007/008 through the outbox in the same TenantTx.
import { createHash } from 'node:crypto';

import { ProblemError, tenantContext, uuidv7, type TenantContext } from '@ems/kernel';

import {
  endsAccess,
  isValidEmail,
  normalizeEmail,
  type Locale,
  type UserStatus,
} from '../domain/user-account.js';
import {
  SCIM_GROUP_SCHEMA,
  SCIM_LIST_SCHEMA,
  SCIM_USER_SCHEMA,
  ScimError,
  parseEqFilter,
  parsePatchOps,
  scimPaging,
  scimVersion,
  type PatchOperation,
} from '../domain/scim.js';
import type { RoleGrant, ScopeType } from '../ports/index.js';
import { emitRoleChange, emitUserEvent, nowOf, type IdentityDeps } from './deps.js';
import {
  countUsers,
  getUser,
  insertUser,
  selectUsers,
  updateIdentityFields,
  updateStatus,
  type UserRow,
} from './user-repo.js';

export const SCIM_FLAG = 'identity.enterprise_sso';

export interface ScimOptions {
  readonly features: { isEnabled(tenantId: string, flag: string): Promise<boolean> };
}

interface UserModel {
  userName: string;
  displayName: string;
  externalId: string | null;
  active: boolean;
  email: string;
  locale: Locale;
}

interface MappingRow {
  id: string;
  scim_group_id: string;
  display_name: string;
  role_id: string;
  scope_type: ScopeType;
  scope_id: string | null;
  version: number;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const isObj = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v);
const str = (v: unknown, name: string, max = 255): string => {
  if (typeof v !== 'string' || v === '' || v.length > max)
    throw new ScimError(400, 'invalidValue', `${name} must be a non-empty string`);
  return v;
};

export class ScimService {
  constructor(
    private readonly d: IdentityDeps,
    private readonly o: ScimOptions,
  ) {}

  // ----------------------------------------------------------------------------------------- authentication

  /** Bearer secret → tenant context (CREDENTIAL_MAPPING). 401 for unknown / revoked / expired, 403 when the flag is off. */
  async authenticate(bearer: string, correlationId: string): Promise<TenantContext> {
    const hash = createHash('sha256').update(bearer, 'utf8').digest();
    const cred = await this.d.credentials.resolveScim(hash, nowOf(this.d));
    if (!cred) throw new ScimError(401, undefined, 'Authentication failed');
    if (!(await this.o.features.isEnabled(cred.tenantId, SCIM_FLAG)))
      throw new ScimError(403, undefined, 'SCIM provisioning is not enabled for this tenant');
    return tenantContext({
      tenantId: cred.tenantId,
      actor: { type: 'SCIM', id: cred.id },
      source: 'CREDENTIAL_MAPPING',
      correlationId,
      requestId: uuidv7(),
    });
  }

  // ------------------------------------------------------------------------------------------------- users

  async listUsers(
    ctx: TenantContext,
    q: { filter?: string | undefined; startIndex?: string | undefined; count?: string | undefined },
  ) {
    const userName = parseEqFilter(q.filter, 'userName');
    const { startIndex, count } = scimPaging(q);
    let bidx: Buffer | undefined;
    if (userName !== null) {
      if (!isValidEmail(userName)) return this.list([], 0, startIndex);
      bidx = (await this.d.persons.emailIndex(ctx.tenantId, userName)).bidx;
    }
    const { rows, total } = await this.d.tenantTx(ctx, async (tx) => ({
      rows:
        count === 0
          ? []
          : await selectUsers(tx, ctx.tenantId, {
              ...(bidx ? { emailBidx: bidx } : {}),
              limit: count,
              offset: startIndex - 1,
            }),
      total: await countUsers(tx, ctx.tenantId, bidx ? { emailBidx: bidx } : {}),
    }));
    const resources = await Promise.all(rows.map((r) => this.userResource(ctx, r)));
    return this.list(resources, total, startIndex);
  }

  async createUser(ctx: TenantContext, body: unknown) {
    const m = parseUserBody(body);
    if (!m.active)
      // [DERIVED, CONF-IMPL candidate] an account cannot be created disabled: INVITED→SUSPENDED is not a legal
      // transition (§5.2.8) and a never-linked account would otherwise activate on first sign-in.
      throw new ScimError(
        400,
        'invalidValue',
        'active=false is not supported when creating a user',
      );
    const person = await this.d.persons.prepare(ctx, {
      displayName: m.displayName,
      email: m.userName,
      locale: m.locale,
    });
    const piiEmail =
      m.email === m.userName ? null : await this.d.persons.prepareEmail(ctx, m.email);
    const userId = uuidv7();
    const at = nowOf(this.d).toISOString();
    const row = await this.d.tenantTx(ctx, async (tx) => {
      if (m.externalId !== null) {
        const [dupe] = await selectUsers(tx, ctx.tenantId, {
          scimExternalId: m.externalId,
          limit: 1,
        });
        if (dupe)
          throw new ProblemError('CONFLICT_DUPLICATE', { detail: 'externalId already exists' });
      }
      if ((await countUsers(tx, ctx.tenantId, { emailBidx: person.emailBidx })) > 0)
        throw new ProblemError('CONFLICT_DUPLICATE', { detail: 'userName already exists' });
      await this.d.persons.insert(tx, ctx.tenantId, person);
      if (piiEmail) await this.d.persons.upsertPii(tx, ctx.tenantId, person.personId, piiEmail);
      await insertUser(tx, ctx.tenantId, {
        id: userId,
        personId: person.personId,
        idpSubject: null,
        emailBidx: person.emailBidx,
        keyVersion: person.emailKeyVersion,
        status: 'INVITED',
        source: 'SCIM',
        scimExternalId: m.externalId,
      });
      await this.d.audit.record(tx, ctx, {
        action: 'identity.user.provision',
        resourceType: 'user_account',
        resourceId: userId,
        sourceChannel: 'SCIM',
      });
      await emitUserEvent(this.d, tx, ctx, userId, 'identity.user.invited', {
        userId,
        source: 'SCIM',
        at,
      });
      return getUser(tx, ctx.tenantId, userId);
    });
    return this.userResource(ctx, row);
  }

  async getUser(ctx: TenantContext, id: string) {
    const row = await this.d.tenantTx(ctx, (tx) => getUser(tx, ctx.tenantId, this.id(id)));
    return this.userResource(ctx, row);
  }

  async replaceUser(
    ctx: TenantContext,
    id: string,
    body: unknown,
    expected: readonly number[] | null,
  ) {
    const row = await this.d.tenantTx(ctx, (tx) => getUser(tx, ctx.tenantId, this.id(id)));
    this.checkVersion(expected, row.version);
    return this.userResource(
      ctx,
      await this.write(ctx, row, parseUserBody(body), 'identity.user.replace'),
    );
  }

  async patchUser(
    ctx: TenantContext,
    id: string,
    body: unknown,
    expected: readonly number[] | null,
  ) {
    const ops = parsePatchOps(body);
    const row = await this.d.tenantTx(ctx, (tx) => getUser(tx, ctx.tenantId, this.id(id)));
    this.checkVersion(expected, row.version);
    const cur = await this.modelOf(ctx, row);
    const next = applyUserOps(cur, ops);
    return this.userResource(ctx, await this.write(ctx, row, next, 'identity.user.patch'));
  }

  /** API-010 DELETE: deactivate (terminal), end role assignments, EVT-007. Idempotent. */
  async deleteUser(
    ctx: TenantContext,
    id: string,
    expected: readonly number[] | null,
  ): Promise<void> {
    const uid = this.id(id);
    const at = nowOf(this.d).toISOString();
    await this.d.tenantTx(ctx, async (tx) => {
      const cur = await getUser(tx, ctx.tenantId, uid, true);
      this.checkVersion(expected, cur.version);
      if (cur.status === 'DEACTIVATED') return;
      if (await this.d.roles.isLastActiveTenantAdmin(tx, ctx.tenantId, uid))
        throw new ProblemError('DOMAIN_LAST_ADMIN');
      await updateStatus(tx, ctx.tenantId, uid, 'DEACTIVATED', null);
      await this.d.roles.endAll(tx, ctx.tenantId, uid);
      await this.d.audit.record(tx, ctx, {
        action: 'identity.user.deactivate',
        resourceType: 'user_account',
        resourceId: uid,
        reason: `scim delete, status ${cur.status} to DEACTIVATED`,
        sourceChannel: 'SCIM',
      });
      await emitUserEvent(this.d, tx, ctx, uid, 'identity.user.deactivated', {
        userId: uid,
        newStatus: 'DEACTIVATED',
        at,
      });
    });
  }

  private async write(
    ctx: TenantContext,
    read: UserRow,
    m: UserModel,
    action: string,
  ): Promise<UserRow> {
    if (read.personId === null) throw new ScimError(409, 'mutability', 'User has no person record');
    const bidx = await this.d.persons.emailIndex(ctx.tenantId, m.userName);
    const piiEmail = await this.d.persons.prepareEmail(ctx, m.email);
    const nameEnc = await this.d.persons.encryptDisplayName(ctx, m.displayName);
    const at = nowOf(this.d).toISOString();
    return this.d.tenantTx(ctx, async (tx) => {
      const cur = await getUser(tx, ctx.tenantId, read.id, true);
      if (cur.version !== read.version) throw new ProblemError('CONFLICT_VERSION_MISMATCH');
      const others = await selectUsers(tx, ctx.tenantId, { emailBidx: bidx.bidx, limit: 2 });
      if (others.some((u) => u.id !== cur.id))
        throw new ProblemError('CONFLICT_DUPLICATE', { detail: 'userName already exists' });
      if (m.externalId !== null && m.externalId !== cur.scimExternalId) {
        const same = await selectUsers(tx, ctx.tenantId, {
          scimExternalId: m.externalId,
          limit: 1,
        });
        if (same.some((u) => u.id !== cur.id))
          throw new ProblemError('CONFLICT_DUPLICATE', { detail: 'externalId already exists' });
      }
      await this.d.persons.updateDisplayName(tx, ctx.tenantId, cur.personId as string, nameEnc);
      await this.d.persons.upsertPii(tx, ctx.tenantId, cur.personId as string, piiEmail);
      await tx.$executeRaw`
        UPDATE app.persons SET locale = ${m.locale} WHERE tenant_id = ${ctx.tenantId}::uuid AND id = ${cur.personId as string}::uuid`;
      await updateIdentityFields(
        tx,
        ctx.tenantId,
        cur.id,
        { emailBidx: bidx.bidx, keyVersion: bidx.keyVersion, scimExternalId: m.externalId },
        null,
      );
      const target = targetStatus(cur.status, m.active);
      if (target !== null && target !== cur.status) {
        if (
          endsAccess(target) &&
          (await this.d.roles.isLastActiveTenantAdmin(tx, ctx.tenantId, cur.id))
        )
          throw new ProblemError('DOMAIN_LAST_ADMIN');
        await updateStatus(tx, ctx.tenantId, cur.id, target, null);
        if (target === 'DEACTIVATED') await this.d.roles.endAll(tx, ctx.tenantId, cur.id);
        if (endsAccess(target))
          await emitUserEvent(this.d, tx, ctx, cur.id, 'identity.user.deactivated', {
            userId: cur.id,
            newStatus: target,
            at,
          });
      }
      await this.d.audit.record(tx, ctx, {
        action,
        resourceType: 'user_account',
        resourceId: cur.id,
        ...(target !== null && target !== cur.status
          ? { reason: `scim status ${cur.status} to ${target}` }
          : {}),
        sourceChannel: 'SCIM',
      });
      return getUser(tx, ctx.tenantId, cur.id);
    });
  }

  private async modelOf(ctx: TenantContext, r: UserRow): Promise<UserModel> {
    if (r.displayNameEnc === null)
      throw new ScimError(409, 'mutability', 'User has no person record');
    const p = await this.d.persons.decrypt(
      ctx,
      { displayNameEnc: r.displayNameEnc, emailEnc: r.emailEnc },
      true,
    );
    return {
      userName: p.email ?? '',
      displayName: p.displayName,
      externalId: r.scimExternalId,
      active: r.status === 'ACTIVE' || r.status === 'INVITED',
      email: p.email ?? '',
      locale: r.locale ?? 'en',
    };
  }

  private async userResource(ctx: TenantContext, r: UserRow) {
    const m = await this.modelOf(ctx, r);
    return {
      schemas: [SCIM_USER_SCHEMA],
      id: r.id,
      ...(m.externalId === null ? {} : { externalId: m.externalId }),
      userName: m.userName,
      displayName: m.displayName,
      name: { formatted: m.displayName },
      emails: [{ value: m.email, primary: true }],
      locale: m.locale,
      active: m.active,
      meta: {
        resourceType: 'User',
        created: r.createdAt.toISOString(),
        lastModified: r.updatedAt.toISOString(),
        version: scimVersion(r.version),
      },
    };
  }

  // ------------------------------------------------------------------------------------------------ groups

  async listGroups(
    ctx: TenantContext,
    q: { filter?: string | undefined; startIndex?: string | undefined; count?: string | undefined },
  ) {
    const name = parseEqFilter(q.filter, 'displayName');
    const { startIndex, count } = scimPaging(q);
    const { maps, total } = await this.d.tenantTx(ctx, async (tx) => {
      const rows = await tx.$queryRaw<MappingRow[]>`
        SELECT id, scim_group_id, display_name, role_id, scope_type, scope_id, version
          FROM app.scim_group_mappings
         WHERE tenant_id = ${ctx.tenantId}::uuid AND (${name}::text IS NULL OR display_name = ${name})
         ORDER BY id LIMIT ${count}::int OFFSET ${startIndex - 1}::int`;
      const n = await tx.$queryRaw<{ n: number }[]>`
        SELECT count(*)::int AS n FROM app.scim_group_mappings
         WHERE tenant_id = ${ctx.tenantId}::uuid AND (${name}::text IS NULL OR display_name = ${name})`;
      return { maps: count === 0 ? [] : rows, total: Number(n[0]?.n ?? 0) };
    });
    const resources = await this.d.tenantTx(ctx, async (tx) => {
      const out = [];
      for (const m of maps) out.push(await this.groupResource(tx, ctx.tenantId, m));
      return out;
    });
    return this.list(resources, total, startIndex);
  }

  async getGroup(ctx: TenantContext, id: string) {
    return this.d.tenantTx(ctx, async (tx) =>
      this.groupResource(
        tx,
        ctx.tenantId,
        await this.mapping(tx, ctx.tenantId, this.id(id), false),
      ),
    );
  }

  /** POST: bind the pushed group to its pre-configured mapping and apply `members` (no mapping ⇒ 400). */
  async createGroup(ctx: TenantContext, body: unknown) {
    if (!isObj(body)) throw new ScimError(400, 'invalidSyntax', 'Body must be a Group');
    const ext = typeof body['externalId'] === 'string' ? body['externalId'] : null;
    const name = typeof body['displayName'] === 'string' ? body['displayName'] : null;
    const members = parseMembers(body['members']);
    return this.d.tenantTx(ctx, async (tx) => {
      const rows = await tx.$queryRaw<MappingRow[]>`
        SELECT id, scim_group_id, display_name, role_id, scope_type, scope_id, version
          FROM app.scim_group_mappings
         WHERE tenant_id = ${ctx.tenantId}::uuid
           AND (scim_group_id = ${ext}::text OR (${ext}::text IS NULL AND display_name = ${name}::text))
         LIMIT 1 FOR UPDATE`;
      const m = rows[0];
      if (!m)
        throw new ScimError(
          400,
          'invalidValue',
          'Group is not mapped to a role (scim_group_mappings)',
        );
      await this.applyMembers(tx, ctx, m, 'replace', members);
      return this.groupResource(tx, ctx.tenantId, m);
    });
  }

  async replaceGroup(ctx: TenantContext, id: string, body: unknown) {
    if (!isObj(body)) throw new ScimError(400, 'invalidSyntax', 'Body must be a Group');
    const members = parseMembers(body['members']);
    return this.d.tenantTx(ctx, async (tx) => {
      const m = await this.mapping(tx, ctx.tenantId, this.id(id), true);
      await this.applyMembers(tx, ctx, m, 'replace', members);
      return this.groupResource(tx, ctx.tenantId, m);
    });
  }

  async patchGroup(ctx: TenantContext, id: string, body: unknown) {
    const ops = parsePatchOps(body);
    return this.d.tenantTx(ctx, async (tx) => {
      const m = await this.mapping(tx, ctx.tenantId, this.id(id), true);
      for (const op of ops) {
        const path = (op.path ?? '').trim();
        if (path === '' && isObj(op.value)) {
          if ('members' in op.value)
            await this.applyMembers(
              tx,
              ctx,
              m,
              op.op === 'replace' ? 'replace' : 'add',
              parseMembers(op.value['members']),
            );
          continue;
        }
        if (/^members$/i.test(path)) {
          if (op.op === 'remove') await this.applyMembers(tx, ctx, m, 'replace', []);
          else
            await this.applyMembers(
              tx,
              ctx,
              m,
              op.op === 'replace' ? 'replace' : 'add',
              parseMembers(op.value),
            );
        } else {
          const sel = /^members\[value\s+eq\s+"([^"]+)"\]$/i.exec(path);
          if (sel?.[1] && op.op === 'remove')
            await this.applyMembers(tx, ctx, m, 'remove', [sel[1]]);
          else if (/^displayName$/i.test(path))
            continue; // the name is owned by the mapping (admin-configured)
          else throw new ScimError(400, 'invalidPath', `Unsupported path ${path}`);
        }
      }
      return this.groupResource(tx, ctx.tenantId, m);
    });
  }

  /** DELETE: removes every SCIM-sourced member; the admin-configured mapping itself stays. */
  async deleteGroup(ctx: TenantContext, id: string): Promise<void> {
    await this.d.tenantTx(ctx, async (tx) => {
      const m = await this.mapping(tx, ctx.tenantId, this.id(id), true);
      await this.applyMembers(tx, ctx, m, 'replace', []);
    });
  }

  private async mapping(
    tx: Parameters<Parameters<IdentityDeps['tenantTx']>[1]>[0],
    tenantId: string,
    id: string,
    lock: boolean,
  ): Promise<MappingRow> {
    const rows = lock
      ? await tx.$queryRaw<MappingRow[]>`
          SELECT id, scim_group_id, display_name, role_id, scope_type, scope_id, version
            FROM app.scim_group_mappings WHERE tenant_id = ${tenantId}::uuid AND id = ${id}::uuid FOR UPDATE`
      : await tx.$queryRaw<MappingRow[]>`
          SELECT id, scim_group_id, display_name, role_id, scope_type, scope_id, version
            FROM app.scim_group_mappings WHERE tenant_id = ${tenantId}::uuid AND id = ${id}::uuid`;
    const m = rows[0];
    if (!m) throw new ProblemError('NOT_FOUND_RESOURCE');
    return m;
  }

  private async applyMembers(
    tx: Parameters<Parameters<IdentityDeps['tenantTx']>[1]>[0],
    ctx: TenantContext,
    m: MappingRow,
    mode: 'replace' | 'add' | 'remove',
    ids: readonly string[],
  ): Promise<void> {
    const scope = { scopeType: m.scope_type, scopeId: m.scope_id };
    const current = new Set(await this.d.roles.scimMembers(tx, ctx.tenantId, m.role_id, scope));
    const wanted = new Set(ids);
    const toAdd = mode === 'remove' ? [] : [...wanted].filter((x) => !current.has(x));
    const toRemove =
      mode === 'replace'
        ? [...current].filter((x) => !wanted.has(x))
        : mode === 'remove'
          ? [...wanted].filter((x) => current.has(x))
          : [];
    const grant: RoleGrant = { roleId: m.role_id, scopeType: m.scope_type, scopeId: m.scope_id };
    for (const uid of toAdd) {
      if (!UUID.test(uid))
        throw new ScimError(400, 'invalidValue', 'member value must be a user id');
      const [u] = await selectUsers(tx, ctx.tenantId, { id: uid, limit: 1 });
      if (!u || u.status === 'DEACTIVATED')
        throw new ScimError(400, 'invalidValue', `Unknown or deactivated member ${uid}`);
      const a = await this.d.roles.grant(tx, ctx.tenantId, uid, grant, {
        grantedBy: 'SCIM',
        source: 'SCIM',
      });
      if (a.created) await emitRoleChange(this.d, tx, ctx, uid, a.id, m.role_id, 'GRANTED');
    }
    for (const uid of toRemove) {
      if (!UUID.test(uid)) continue;
      for (const aid of await this.d.roles.endScimRole(tx, ctx.tenantId, uid, m.role_id, scope))
        await emitRoleChange(this.d, tx, ctx, uid, aid, m.role_id, 'ENDED');
    }
    if (toAdd.length > 0 || toRemove.length > 0)
      await this.d.audit.record(tx, ctx, {
        action: 'identity.scim_group.update',
        resourceType: 'scim_group_mapping',
        resourceId: m.id,
        sourceChannel: 'SCIM',
      });
  }

  private async groupResource(
    tx: Parameters<Parameters<IdentityDeps['tenantTx']>[1]>[0],
    tenantId: string,
    m: MappingRow,
  ) {
    const members = await this.d.roles.scimMembers(tx, tenantId, m.role_id, {
      scopeType: m.scope_type,
      scopeId: m.scope_id,
    });
    return {
      schemas: [SCIM_GROUP_SCHEMA],
      id: m.id,
      externalId: m.scim_group_id,
      displayName: m.display_name,
      members: members.map((value) => ({ value })),
      meta: { resourceType: 'Group', version: scimVersion(Number(m.version)) },
    };
  }

  // ------------------------------------------------------------------------------------------------ helpers

  private list(resources: readonly unknown[], total: number, startIndex: number) {
    return {
      schemas: [SCIM_LIST_SCHEMA],
      totalResults: total,
      itemsPerPage: resources.length,
      startIndex,
      Resources: resources,
    };
  }
  private id(v: string): string {
    if (!UUID.test(v)) throw new ProblemError('NOT_FOUND_RESOURCE');
    return v;
  }
  private checkVersion(expected: readonly number[] | null, current: number): void {
    if (expected !== null && !expected.includes(current))
      throw new ProblemError('CONFLICT_VERSION_MISMATCH');
  }
}

/** SCIM `active` → target status (null = unchanged). INVITED + active=false revokes (see createUser rationale). */
function targetStatus(cur: UserStatus, active: boolean): UserStatus | null {
  if (cur === 'DEACTIVATED') {
    if (active) throw new ScimError(409, 'mutability', 'A deactivated user cannot be re-activated');
    return null;
  }
  if (active) return cur === 'SUSPENDED' ? 'ACTIVE' : null;
  return cur === 'ACTIVE' ? 'SUSPENDED' : cur === 'INVITED' ? 'DEACTIVATED' : null;
}

function parseMembers(v: unknown): string[] {
  if (v === undefined || v === null) return [];
  if (!Array.isArray(v) || v.length > 5000)
    throw new ScimError(400, 'invalidValue', 'members must be an array');
  return v.map((x) => {
    if (!isObj(x) || typeof x['value'] !== 'string')
      throw new ScimError(400, 'invalidValue', 'member.value required');
    return x['value'];
  });
}

function localeOf(v: unknown): Locale {
  return typeof v === 'string' && v.toLowerCase().startsWith('hi') ? 'hi' : 'en';
}

function composeName(
  given: string | undefined,
  family: string | undefined,
  fallback: string,
): string {
  const [g0, ...rest] = fallback.split(' ');
  const g = given ?? g0 ?? '';
  const f = family ?? rest.join(' ');
  return `${g} ${f}`.trim() || fallback;
}

function parseUserBody(body: unknown): UserModel {
  if (!isObj(body)) throw new ScimError(400, 'invalidSyntax', 'Body must be a User');
  const userNameRaw = str(body['userName'], 'userName', 254);
  if (!isValidEmail(userNameRaw))
    throw new ScimError(400, 'invalidValue', 'userName must be an e-mail address');
  const userName = normalizeEmail(userNameRaw);
  const name = isObj(body['name']) ? body['name'] : {};
  const display =
    typeof body['displayName'] === 'string' && body['displayName'].trim() !== ''
      ? body['displayName'].trim()
      : typeof name['formatted'] === 'string' && name['formatted'].trim() !== ''
        ? name['formatted'].trim()
        : composeName(
            typeof name['givenName'] === 'string' ? name['givenName'] : undefined,
            typeof name['familyName'] === 'string' ? name['familyName'] : undefined,
            userName.split('@')[0] ?? userName,
          );
  if (display.length > 200) throw new ScimError(400, 'invalidValue', 'displayName is too long');
  let email = userName;
  if (Array.isArray(body['emails'])) {
    const emails = body['emails'].filter(isObj);
    const primary = emails.find((e) => e['primary'] === true) ?? emails[0];
    if (primary && typeof primary['value'] === 'string') {
      if (!isValidEmail(primary['value']))
        throw new ScimError(400, 'invalidValue', 'emails.value must be an e-mail address');
      email = normalizeEmail(primary['value']);
    }
  }
  return {
    userName,
    displayName: display,
    externalId:
      typeof body['externalId'] === 'string' && body['externalId'] !== ''
        ? body['externalId'].slice(0, 255)
        : null,
    active: body['active'] === undefined ? true : body['active'] === true,
    email,
    locale: localeOf(body['locale'] ?? body['preferredLanguage']),
  };
}

/** RFC 7644 §3.5.2 on the supported attributes; any other path is 400 invalidPath (never silently ignored). */
function applyUserOps(cur: UserModel, ops: readonly PatchOperation[]): UserModel {
  const m: UserModel & { given?: string; family?: string } = { ...cur };
  const setPath = (path: string, value: unknown, remove: boolean): void => {
    const p = path.toLowerCase();
    if (p === 'active') {
      if (remove) throw new ScimError(400, 'noTarget', 'active cannot be removed');
      m.active = value === true || value === 'true' || value === 'True';
    } else if (p === 'username') {
      if (remove) throw new ScimError(400, 'mutability', 'userName is required');
      const u = str(value, 'userName', 254);
      if (!isValidEmail(u))
        throw new ScimError(400, 'invalidValue', 'userName must be an e-mail address');
      if (m.email === m.userName) m.email = normalizeEmail(u);
      m.userName = normalizeEmail(u);
    } else if (p === 'displayname' || p === 'name.formatted') {
      if (remove) throw new ScimError(400, 'mutability', 'displayName is required');
      m.displayName = str(value, 'displayName', 200).trim();
    } else if (p === 'name.givenname' || p === 'name.familyname') {
      const v = remove ? '' : str(value, path, 100);
      if (p === 'name.givenname') m.given = v;
      else m.family = v;
    } else if (p === 'externalid') {
      m.externalId = remove ? null : str(value, 'externalId');
    } else if (p === 'locale' || p === 'preferredlanguage') {
      m.locale = remove ? 'en' : localeOf(value);
    } else if (p === 'emails' || p === 'emails.value' || p.startsWith('emails[')) {
      if (remove) m.email = m.userName;
      else {
        const v = Array.isArray(value)
          ? (value.filter(isObj).find((e) => e['primary'] === true) ?? value.find(isObj))?.['value']
          : isObj(value)
            ? value['value']
            : value;
        const e = str(v, 'emails.value', 254);
        if (!isValidEmail(e))
          throw new ScimError(400, 'invalidValue', 'emails.value must be an e-mail address');
        m.email = normalizeEmail(e);
      }
    } else {
      throw new ScimError(400, 'invalidPath', `Unsupported path ${path}`);
    }
  };
  for (const op of ops) {
    if (op.path === undefined) {
      if (!isObj(op.value))
        throw new ScimError(400, 'invalidValue', 'value must be an object when path is absent');
      for (const [k, v] of Object.entries(op.value)) {
        if (isObj(v) && k.toLowerCase() === 'name')
          for (const [nk, nv] of Object.entries(v)) setPath(`name.${nk}`, nv, false);
        else setPath(k, v, false);
      }
    } else setPath(op.path, op.value, op.op === 'remove');
  }
  if (m.given !== undefined || m.family !== undefined)
    m.displayName = composeName(m.given, m.family, m.displayName);
  return {
    userName: m.userName,
    displayName: m.displayName,
    externalId: m.externalId,
    active: m.active,
    email: m.email,
    locale: m.locale,
  };
}
