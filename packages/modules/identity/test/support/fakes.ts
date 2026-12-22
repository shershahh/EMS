// Test doubles shared by the unit and integration suites. Nothing here is production code.
import { createHash, createHmac, randomBytes } from 'node:crypto';

import { ProblemError, tenantContext, uuidv7, type TenantContext } from '@ems/kernel';

import type {
  AuditEntryInput,
  AuditRecorder,
  BlindIndexer,
  CredentialStore,
  DedupeStore,
  FieldCrypto,
  IdentityProviderPort,
  IdentityTx,
  OutboxAppender,
  ScimCredentialRecord,
  TenantTokenVerifier,
  TokenSet,
} from '../../ports/index.js';

/** Reversible, purpose-bound fake of the field crypto facade (the real one needs KMS). */
export class FakeCrypto implements FieldCrypto {
  readonly calls: { op: 'enc' | 'dec'; cls: string; purpose: string; tenantId: string }[] = [];
  encryptField(ctx: TenantContext, cls: 'A' | 'B', purpose: string, plaintext: Buffer) {
    this.calls.push({ op: 'enc', cls, purpose, tenantId: ctx.tenantId });
    return Promise.resolve(Buffer.concat([Buffer.from(`${ctx.tenantId}|${purpose}|`), plaintext]));
  }
  decryptField(ctx: TenantContext, cls: 'A' | 'B', purpose: string, ciphertext: Buffer) {
    this.calls.push({ op: 'dec', cls, purpose, tenantId: ctx.tenantId });
    const prefix = Buffer.from(`${ctx.tenantId}|${purpose}|`);
    if (!ciphertext.subarray(0, prefix.length).equals(prefix))
      return Promise.reject(new Error('fake crypto: wrong tenant or purpose context'));
    return Promise.resolve(ciphertext.subarray(prefix.length));
  }
}

/** HMAC-SHA256(tenant|field|value): tenant- and field-bound 32-byte index, like the real HMAC-A. */
export class FakeBlindIndexer implements BlindIndexer {
  index(tenantId: string, field: string, normalized: string) {
    return Promise.resolve({
      bidx: createHmac('sha256', 'test-key').update(`${tenantId}|${field}|${normalized}`).digest(),
      keyVersion: 1,
    });
  }
}

export interface RecordedAudit {
  entry: AuditEntryInput;
  actorId: string;
  tenantId: string;
}
export class RecordingAudit implements AuditRecorder {
  readonly entries: RecordedAudit[] = [];
  failNext = false;
  record(_tx: IdentityTx, ctx: TenantContext, entry: AuditEntryInput): Promise<string> {
    if (this.failNext) {
      this.failNext = false;
      return Promise.reject(new Error('audit down'));
    }
    this.entries.push({ entry, actorId: ctx.actor.id, tenantId: ctx.tenantId });
    return Promise.resolve(uuidv7());
  }
  recordSensitiveRead(): Promise<string> {
    return Promise.resolve(uuidv7());
  }
  actions(): string[] {
    return this.entries.map((e) => e.entry.action);
  }
}

export interface RecordedEvent {
  tenantId: string;
  aggregateType: string;
  aggregateId: string;
  eventType: string;
  payload: Record<string, unknown>;
}
export class RecordingOutbox implements OutboxAppender {
  readonly events: RecordedEvent[] = [];
  append(
    _tx: IdentityTx,
    ctx: { tenantId: string },
    e: { aggregateType: string; aggregateId: string; eventType: string; payload: unknown },
  ): Promise<string> {
    this.events.push({
      tenantId: ctx.tenantId,
      aggregateType: e.aggregateType,
      aggregateId: e.aggregateId,
      eventType: e.eventType,
      payload: e.payload as Record<string, unknown>,
    });
    return Promise.resolve(uuidv7());
  }
  types(): string[] {
    return this.events.map((e) => e.eventType);
  }
}

export class MemoryDedupe implements DedupeStore {
  readonly keys = new Map<string, number>();
  claim(key: string, ttl: number): Promise<boolean> {
    if (this.keys.has(key)) return Promise.resolve(false);
    this.keys.set(key, ttl);
    return Promise.resolve(true);
  }
}

/** Decodes the (already trusted, locally minted) token payload instead of verifying a signature. */
export const decodingVerifier: TenantTokenVerifier = {
  verifyTenant(token: string) {
    const p = token.split('.')[1];
    if (!p) return Promise.reject(new Error('bad token'));
    const c = JSON.parse(Buffer.from(p, 'base64url').toString('utf8')) as Record<string, unknown>;
    return Promise.resolve({
      sub: c['sub'] as string,
      tid: c['tid'] as string,
      orgId: c['org_id'] as string,
      amr: c['amr'] as string[],
      authTime: c['auth_time'] as number,
      sid: c['sid'] as string,
      exp: c['exp'] as number,
    });
  },
};

export interface FakeIdentity {
  readonly sub: string;
  readonly tid: string;
  readonly orgId: string;
  readonly email: string;
  readonly emailVerified?: boolean;
  readonly amr?: readonly string[];
}
/**
 * Unsigned in-memory IdP with the same observable contract as `LocalIdentityProvider` (one-shot PKCE codes, rotating
 * refresh tokens, block / revoke). Used for the service tests so they do not depend on the local IdP's key setup
 * (see the LocalIdentityProvider constructor defect reported with these tests).
 */
export class FakeIdp implements IdentityProviderPort {
  readonly vendor = 'fake';
  readonly calls = {
    invitations: [] as {
      orgExternalId: string;
      email: string;
      locale: string;
      redirectUri: string;
    }[],
    blocked: new Map<string, boolean>(),
    revokedUsers: [] as { orgExternalId: string; subject: string }[],
    saml: [] as unknown[],
    mfa: [] as { orgExternalId: string; required: boolean }[],
  };
  failInvite = false;
  private readonly codes = new Map<
    string,
    { id: FakeIdentity; challenge: string; redirectUri: string }
  >();
  private readonly refreshes = new Map<string, { id: FakeIdentity; sid: string }>();
  static challengeOf(v: string): string {
    return createHash('sha256').update(v, 'ascii').digest('base64url');
  }
  issueCode(id: FakeIdentity, p: { codeChallenge: string; redirectUri: string }): string {
    const code = randomBytes(18).toString('base64url');
    this.codes.set(code, { id, challenge: p.codeChallenge, redirectUri: p.redirectUri });
    return code;
  }
  mint(id: FakeIdentity, sid = 'sid-1', authTime = Math.floor(Date.now() / 1000)): string {
    const b = (o: object) => Buffer.from(JSON.stringify(o)).toString('base64url');
    return `${b({ alg: 'none' })}.${b({
      sub: id.sub,
      tid: id.tid,
      org_id: id.orgId,
      amr: id.amr ?? ['pwd'],
      auth_time: authTime,
      sid,
      exp: authTime + 300,
    })}.sig`;
  }
  private issue(id: FakeIdentity, sid: string): TokenSet {
    const rt = randomBytes(24).toString('base64url');
    this.refreshes.set(rt, { id, sid });
    return {
      accessToken: this.mint(id, sid),
      refreshToken: rt,
      expiresIn: 300,
      email: id.email,
      emailVerified: id.emailVerified ?? true,
    };
  }
  exchangeCode(c: { code: string; codeVerifier: string; redirectUri: string }): Promise<TokenSet> {
    const e = this.codes.get(c.code);
    this.codes.delete(c.code);
    if (
      !e ||
      e.redirectUri !== c.redirectUri ||
      FakeIdp.challengeOf(c.codeVerifier) !== e.challenge ||
      this.calls.blocked.get(e.id.sub) === true
    )
      return Promise.reject(new ProblemError('AUTH_TOKEN_INVALID'));
    return Promise.resolve(this.issue(e.id, `sid-${randomBytes(4).toString('hex')}`));
  }
  refresh(r: { refreshToken: string }): Promise<TokenSet> {
    const e = this.refreshes.get(r.refreshToken);
    this.refreshes.delete(r.refreshToken);
    if (!e || this.calls.blocked.get(e.id.sub) === true)
      return Promise.reject(new ProblemError('AUTH_TOKEN_INVALID'));
    return Promise.resolve(this.issue(e.id, e.sid));
  }
  revokeRefreshToken(r: { refreshToken: string }): Promise<void> {
    this.refreshes.delete(r.refreshToken);
    return Promise.resolve();
  }
  jwks() {
    return Promise.resolve({ keys: [] });
  }
  createOrganization(t: { tenantId: string }) {
    return Promise.resolve({ orgExternalId: `org_${t.tenantId}` });
  }
  inviteUser(i: {
    orgExternalId: string;
    email: string;
    locale: 'en' | 'hi';
    redirectUri: string;
  }) {
    if (this.failInvite) return Promise.reject(new Error('idp invite down'));
    this.calls.invitations.push(i);
    return Promise.resolve({ invitationId: `inv_${String(this.calls.invitations.length)}` });
  }
  setUserBlocked(u: { orgExternalId: string; subject: string; blocked: boolean }) {
    this.calls.blocked.set(u.subject, u.blocked);
    return Promise.resolve();
  }
  revokeUserSessions(u: { orgExternalId: string; subject: string }) {
    this.calls.revokedUsers.push(u);
    for (const [t, e] of this.refreshes) if (e.id.sub === u.subject) this.refreshes.delete(t);
    return Promise.resolve();
  }
  revokeTenantSessions() {
    return Promise.resolve();
  }
  configureSamlFederation(f: unknown) {
    this.calls.saml.push(f);
    return Promise.resolve();
  }
  setMfaPolicy(p: { orgExternalId: string; required: boolean }) {
    this.calls.mfa.push(p);
    return Promise.resolve();
  }
}

/** In-memory `CredentialStore` for unit tests of the services that do not touch SQL. */
export class MemoryCredentialStore implements CredentialStore {
  readonly created: Parameters<CredentialStore['create']>[0][] = [];
  readonly revoked: string[] = [];
  org: string | null = 'org_1';
  webhookTenant: string | null = null;
  scim: { id: string; tenantId: string } | null = null;
  create(c: Parameters<CredentialStore['create']>[0]) {
    this.created.push(c);
    return Promise.resolve();
  }
  resolveScim() {
    return Promise.resolve(this.scim);
  }
  revoke(tenantId: string, id: string, now: Date): Promise<ScimCredentialRecord | null> {
    this.revoked.push(id);
    const c = this.created.find((x) => x.id === id && x.tenantId === tenantId);
    if (!c) return Promise.resolve(null);
    return Promise.resolve({
      id,
      tenantId,
      prefix: c.prefix,
      subjectRef: c.name,
      status: 'REVOKED',
      expiresAt: c.expiresAt,
      createdAt: now,
    });
  }
  list() {
    return Promise.resolve([]);
  }
  resolveWebhookTenant() {
    return Promise.resolve(this.webhookTenant);
  }
  orgExternalId() {
    return Promise.resolve(this.org);
  }
}

export const makeCtx = (
  tenantId: string,
  actor: { type: 'USER' | 'SCIM' | 'WEBHOOK'; id: string } = { type: 'USER', id: uuidv7() },
  source: 'JWT' | 'CREDENTIAL_MAPPING' | 'WEBHOOK_MAPPING' = 'JWT',
): TenantContext =>
  tenantContext({ tenantId, actor, source, correlationId: 'corr-test', requestId: uuidv7() });
