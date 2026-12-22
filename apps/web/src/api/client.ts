// Single typed API client for the console. Shapes follow R0 LLD §7.1 rows and the API controllers; where the LLD
// names a DTO without defining it, fields are typed loosely (index signature) and the UI renders generically.
// No business logic lives here: the server decides authorization, validation and state transitions.

export interface Page<T> {
  items: T[];
  nextCursor?: string | null;
}

export interface ProblemJson {
  type?: string;
  title?: string;
  status?: number;
  code?: string;
  detail?: string;
  errors?: { path: string; code: string; message: string }[];
}

export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly problem: ProblemJson,
  ) {
    super(problem.detail ?? problem.title ?? problem.code ?? `HTTP ${status}`);
  }
}

export type Realm = 'tenant' | 'platform';

// ---- token store (access token held in memory only; refresh token is an HttpOnly cookie) ----
const tokens: Record<Realm, string | null> = { tenant: null, platform: null };
const listeners = new Set<() => void>();
export function setToken(realm: Realm, token: string | null): void {
  tokens[realm] = token;
  listeners.forEach((l) => l());
}
export function getToken(realm: Realm): string | null {
  return tokens[realm];
}
export function subscribe(l: () => void): () => void {
  listeners.add(l);
  return () => listeners.delete(l);
}

const BASE = (import.meta.env['VITE_API_BASE_URL'] as string | undefined) ?? '';
const CSRF_COOKIE = '__Host-ems_csrf';
const CSRF_HEADER = 'x-ems-csrf';

function cookie(name: string): string | undefined {
  const m = document.cookie.split('; ').find((c) => c.startsWith(`${name}=`));
  return m ? decodeURIComponent(m.slice(name.length + 1)) : undefined;
}

function newKey(): string {
  return crypto.randomUUID();
}

interface Opts {
  realm?: Realm;
  method?: string;
  body?: unknown;
  query?: Record<string, string | number | undefined>;
  ifMatch?: string | number;
  idempotent?: boolean;
  headers?: Record<string, string>;
  raw?: BodyInit;
  noAuth?: boolean;
}

export interface Resp<T> {
  data: T;
  etag: string | null;
  status: number;
}

let refreshing: Promise<boolean> | null = null;

export async function refreshSession(): Promise<boolean> {
  refreshing ??= (async () => {
    try {
      const csrf = cookie(CSRF_COOKIE);
      const res = await fetch(`${BASE}/api/v1/auth/refresh`, {
        method: 'POST',
        credentials: 'include',
        headers: { 'content-type': 'application/json', ...(csrf ? { [CSRF_HEADER]: csrf } : {}) },
        body: '{}',
      });
      if (!res.ok) {
        setToken('tenant', null);
        return false;
      }
      const j = (await res.json()) as { accessToken: string };
      setToken('tenant', j.accessToken);
      return true;
    } catch {
      return false;
    } finally {
      refreshing = null;
    }
  })();
  return refreshing;
}

export async function request<T>(path: string, o: Opts = {}): Promise<Resp<T>> {
  const realm = o.realm ?? 'tenant';
  const go = async (): Promise<Response> => {
    const headers: Record<string, string> = { ...(o.headers ?? {}) };
    const t = tokens[realm];
    if (t && !o.noAuth) headers['authorization'] = `Bearer ${t}`;
    if (o.body !== undefined) headers['content-type'] = 'application/json';
    if (o.ifMatch !== undefined) headers['if-match'] = `"${String(o.ifMatch)}"`;
    const method = o.method ?? 'GET';
    // LLD §7.1: every non-GET command accepts Idempotency-Key and tenant POSTs require it (428 otherwise), so
    // each POST carries one except the cookie-authenticated /auth routes. PUT/PATCH/DELETE opt in per call.
    const isAuthRoute = path.startsWith('/api/v1/auth/');
    if (method === 'POST' ? !isAuthRoute : o.idempotent === true)
      headers['idempotency-key'] = newKey();
    const qs = o.query
      ? '?' +
        new URLSearchParams(
          Object.entries(o.query)
            .filter((e): e is [string, string | number] => e[1] !== undefined && e[1] !== '')
            .map(([k, v]) => [k, String(v)]),
        ).toString()
      : '';
    const init: RequestInit = { method, headers, credentials: 'include' };
    if (o.raw !== undefined) init.body = o.raw;
    else if (o.body !== undefined) init.body = JSON.stringify(o.body);
    return fetch(`${BASE}${path}${qs}`, init);
  };
  let res = await go();
  if (res.status === 401 && realm === 'tenant' && !o.noAuth && (await refreshSession()))
    res = await go();
  if (!res.ok) {
    let problem: ProblemJson = { status: res.status };
    try {
      problem = { ...(await res.json()) } as ProblemJson;
    } catch {
      /* non-JSON error body */
    }
    throw new ApiError(res.status, problem);
  }
  const etag = res.headers.get('etag');
  const text = res.status === 204 ? '' : await res.text();
  return { data: (text ? JSON.parse(text) : undefined) as T, etag, status: res.status };
}

/** Strips weak/quotes from an ETag header to the bare version used for If-Match. */
export const etagVersion = (etag: string | null): string | undefined =>
  etag?.replace(/^W\//, '').replace(/"/g, '');

// ---- DTO shapes (loose where the LLD does not define them) ----
export type Json = Record<string, unknown>;
type Q<K extends string> = { [P in K]?: string | number | undefined };

export interface MeDto {
  user: { id: string; email?: string | null; displayName?: string | null; [k: string]: unknown };
  person?: Json | null;
  tenant: { id: string; status: string; capabilities?: unknown; [k: string]: unknown };
  permissions: string[];
  entitlements: unknown[];
}
export interface UserDto {
  id: string;
  status: string;
  source: string;
  email: string | null;
  displayName: string | null;
  locale: string | null;
  lastLoginAt: string | null;
  createdAt: string;
  version: number;
}
export interface RoleDto {
  id: string;
  code: string;
  name: string;
  status?: string;
  system?: boolean;
  permissions?: string[];
  version: number;
  [k: string]: unknown;
}
export interface PermissionDto {
  key?: string;
  code?: string;
  module?: string;
  description?: string;
  [k: string]: unknown;
}
export interface AssignmentDto {
  id: string;
  userId: string;
  roleId: string;
  scopeType: string;
  scopeId?: string | null;
  effectiveFrom: string;
  effectiveTo?: string | null;
  version: number;
}
export interface TenantDto {
  id: string;
  slug: string;
  legalName?: string;
  status: string;
  statusVersion: string | number;
  [k: string]: unknown;
}
export interface ApprovalDto {
  id: string;
  status: string;
  version: number;
  [k: string]: unknown;
}
export interface FlagDto {
  key: string;
  description: string;
  valueType: string;
  defaultValue: unknown;
  overrides: { scope: string; ref: string; value: unknown }[];
  [k: string]: unknown;
}

// ---- auth (API-001..004) ----
export const auth = {
  createSession: (b: { code: string; codeVerifier: string; redirectUri: string }) =>
    request<{ accessToken: string; expiresIn: number; user: MeDto }>('/api/v1/auth/session', {
      method: 'POST',
      body: b,
      idempotent: false,
      noAuth: true,
    }),
  logout: () =>
    request<void>('/api/v1/auth/logout', { method: 'POST', body: {}, idempotent: false }),
  me: () => request<MeDto>('/api/v1/me'),
};

// ---- identity (API-005..008) ----
export const users = {
  list: (q: Q<'status' | 'cursor' | 'limit'>) =>
    request<Page<UserDto>>('/api/v1/users', { query: q }),
  invite: (b: { email: string; displayName: string; locale: string; roleAssignments: unknown[] }) =>
    request<UserDto>('/api/v1/users/invitations', { method: 'POST', body: b }),
  patch: (id: string, version: number, b: { status?: string; locale?: string }) =>
    request<UserDto>(`/api/v1/users/${id}`, {
      method: 'PATCH',
      body: b,
      ifMatch: version,
      idempotent: true,
    }),
};

// ---- authz (API-014..019) ----
export const authz = {
  permissions: (module?: string) =>
    request<PermissionDto[]>('/api/v1/authz/permissions', { query: { module } }),
  roles: (q: Q<'status' | 'cursor' | 'limit'> = {}) =>
    request<Page<RoleDto>>('/api/v1/authz/roles', { query: q }),
  createRole: (b: { code: string; name: string; permissions: string[] }) =>
    request<RoleDto>('/api/v1/authz/roles', { method: 'POST', body: b }),
  archiveRole: (id: string, version: number) =>
    request<void>(`/api/v1/authz/roles/${id}`, {
      method: 'DELETE',
      ifMatch: version,
      idempotent: true,
    }),
  assignments: (q: Q<'userId' | 'roleId' | 'activeOn' | 'cursor'> = {}) =>
    request<Page<AssignmentDto>>('/api/v1/authz/role-assignments', { query: q }),
  grant: (b: {
    userId: string;
    roleId: string;
    scopeType: string;
    scopeId?: string;
    effectiveFrom: string;
    effectiveTo?: string;
  }) => request<AssignmentDto>('/api/v1/authz/role-assignments', { method: 'POST', body: b }),
  endAssignment: (id: string, version: number, effectiveTo: string) =>
    request<AssignmentDto>(`/api/v1/authz/role-assignments/${id}/end`, {
      method: 'POST',
      body: { effectiveTo },
      ifMatch: version,
    }),
};

// ---- org (API-025 tree, 020/022 list+create) ----
export const org = {
  tree: (q: Q<'asOf' | 'rootId' | 'depth'>) =>
    request<Json[]>('/api/v1/org/units/tree', { query: q }),
  legalEntities: (q: Q<'cursor'> = {}) =>
    request<Page<Json>>('/api/v1/org/legal-entities', { query: q }),
  units: (q: Q<'kind' | 'legalEntityId' | 'asOf' | 'cursor'> = {}) =>
    request<Page<Json>>('/api/v1/org/units', { query: q }),
  createLegalEntity: (b: Json) =>
    request<Json>('/api/v1/org/legal-entities', { method: 'POST', body: b }),
  locations: (q: Q<'legalEntityId' | 'cursor'> = {}) =>
    request<Page<Json>>('/api/v1/org/locations', { query: q }),
  createLocation: (b: Json) => request<Json>('/api/v1/org/locations', { method: 'POST', body: b }),
  costCentres: (q: Q<'legalEntityId' | 'cursor'> = {}) =>
    request<Page<Json>>('/api/v1/org/cost-centres', { query: q }),
  createCostCentre: (b: Json) =>
    request<Json>('/api/v1/org/cost-centres', { method: 'POST', body: b }),
  patchCostCentre: (id: string, version: number, b: Json) =>
    request<Json>(`/api/v1/org/cost-centres/${id}`, {
      method: 'PATCH',
      body: b,
      ifMatch: version,
      idempotent: true,
    }),
  createUnit: (b: {
    legalEntityId: string;
    kind: string;
    code: string;
    name: string;
    parentId?: string;
    effectiveFrom: string;
  }) => request<Json>('/api/v1/org/units', { method: 'POST', body: b }),
};

// ---- config (API-029, 032) ----
export const config = {
  entitlements: () =>
    request<{
      modules: unknown[];
      quotas: { code: string; limit: string; used: string; pct: number }[];
    }>('/api/v1/entitlements'),
  customFields: (q: Q<'entity' | 'status' | 'cursor'> = {}) =>
    request<Page<Json>>('/api/v1/config/custom-fields', { query: q }),
  createCustomField: (b: Json) =>
    request<Json>('/api/v1/config/custom-fields', { method: 'POST', body: b }),
  publishCustomField: (id: string, version: number) =>
    request<Json>(`/api/v1/config/custom-fields/${id}/publish`, {
      method: 'POST',
      body: {},
      ifMatch: version,
    }),
};

// ---- workflow (API-033), notification (API-042, 044) ----
export const workflow = {
  definitions: (q: Q<'ownerModule' | 'cursor'> = {}) =>
    request<Page<Json>>('/api/v1/workflow/definitions', { query: q }),
};
export const notifications = {
  templates: (q: Q<'key' | 'channel' | 'cursor'> = {}) =>
    request<Page<Json>>('/api/v1/notifications/templates', { query: q }),
  preview: (key: string, b: Json) =>
    request<Json>('/api/v1/notifications/templates/preview', {
      method: 'POST',
      body: { key, ...b },
    }),
};

// ---- workflow definition admin (API-033..038); version ids and versions come from the responses ----
export interface WorkflowVersionDto {
  id: string;
  definitionId: string;
  definitionKey: string;
  versionNo: number;
  status: 'DRAFT' | 'PUBLISHED' | 'RETIRED';
  graph: unknown;
  validationReport?: unknown;
  version: number;
  [k: string]: unknown;
}
export interface ValidationResult {
  valid: boolean;
  issues: Json[];
}
export const workflowAdmin = {
  createDefinition: (b: { key: string; name: string; subjectType: string }) =>
    request<Json>('/api/v1/workflow/definitions', { method: 'POST', body: b }),
  createDraft: (definitionId: string, copyFromVersionId?: string) =>
    request<WorkflowVersionDto>(`/api/v1/workflow/definitions/${definitionId}/versions`, {
      method: 'POST',
      body: copyFromVersionId ? { copyFromVersionId } : {},
    }),
  replaceGraph: (versionId: string, graph: unknown) =>
    request<WorkflowVersionDto>(`/api/v1/workflow/versions/${versionId}`, {
      method: 'PUT',
      body: graph,
      idempotent: true,
    }),
  validate: (versionId: string) =>
    request<ValidationResult>(`/api/v1/workflow/versions/${versionId}/validate`, {
      method: 'POST',
      body: {},
    }),
  publish: (versionId: string, version: number) =>
    request<WorkflowVersionDto>(`/api/v1/workflow/versions/${versionId}/publish`, {
      method: 'POST',
      body: {},
      ifMatch: version,
    }),
  retire: (versionId: string, version: number) =>
    request<WorkflowVersionDto>(`/api/v1/workflow/versions/${versionId}/retire`, {
      method: 'POST',
      body: {},
      ifMatch: version,
    }),
  simulate: (
    versionId: string,
    b: { context: Json; decisions: { nodeId?: string; decision: 'APPROVE' | 'REJECT' }[] },
  ) =>
    request<Json>(`/api/v1/workflow/versions/${versionId}/simulate`, {
      method: 'POST',
      body: b,
    }),
};

// ---- org unit admin (API-023 read, 023 patch/close, 024 move) ----
export const orgAdmin = {
  getUnit: (id: string, asOf?: string) =>
    request<Json>(`/api/v1/org/units/${id}`, { query: { asOf } }),
  closeUnit: (id: string, version: number, effectiveTo: string) =>
    request<Json>(`/api/v1/org/units/${id}`, {
      method: 'PATCH',
      body: { effectiveTo },
      ifMatch: version,
      idempotent: true,
    }),
  moveUnit: (id: string, version: number, b: { newParentId: string; effectiveFrom: string }) =>
    request<Json>(`/api/v1/org/units/${id}/moves`, {
      method: 'POST',
      body: b,
      ifMatch: version,
    }),
};

// ---- identity admin (API-012 SCIM tokens, API-013 SSO) ----
export const identityAdmin = {
  putSso: (
    b: {
      samlMetadataUrl?: string;
      samlMetadataXml?: string;
      enforceSso: boolean;
      mfaRequired: boolean;
    },
    version?: number,
  ) =>
    request<Json>('/api/v1/identity/sso', {
      method: 'PUT',
      body: b,
      idempotent: false,
      ...(version !== undefined ? { ifMatch: version } : {}),
    }),
  issueScimToken: (b: { name: string; expiresAt?: string }) =>
    request<{ id: string; prefix: string; secret: string }>('/api/v1/identity/scim-tokens', {
      method: 'POST',
      body: b,
    }),
  revokeScimToken: (id: string) =>
    request<void>(`/api/v1/identity/scim-tokens/${id}`, { method: 'DELETE', idempotent: true }),
};

// ---- notification template override (API-042) ----
export interface TemplateDto {
  key: string;
  channel: string;
  locale: string;
  version: number;
  variables: string[];
  default: { subject: string | null; body: string };
  override: null | { subject: string | null; body: string; status: string; version: number };
  effective: { source: string; subject: string | null; body: string };
  [k: string]: unknown;
}
export const notificationAdmin = {
  list: () => request<{ items: TemplateDto[] }>('/api/v1/notifications/templates'),
  putChannel: (
    b: { channel: string; enabled: boolean; senderName?: string; replyTo?: string },
    version?: number,
  ) =>
    request<Json>('/api/v1/notifications/channel-config', {
      method: 'PUT',
      body: b,
      idempotent: true,
      ...(version === undefined ? {} : { ifMatch: version }),
    }),
  putOverride: (
    t: { key: string; channel: string; locale: string },
    b: { subject?: string | null; body: string },
    version?: number,
  ) =>
    request<Json>(
      `/api/v1/notifications/templates/${encodeURIComponent(t.key)}/overrides/${encodeURIComponent(t.channel)}/${encodeURIComponent(t.locale)}`,
      {
        method: 'PUT',
        body: b,
        idempotent: false,
        ...(version === undefined ? {} : { ifMatch: version }),
      },
    ),
};

// ---- files (API-047..049) ----
export interface InitiateUploadResp {
  objectId: string;
  upload: { method: string; url: string; headers?: Record<string, string>; expiresAt: string };
}
export const files = {
  initiate: (b: {
    purpose: string;
    fileName: string;
    contentType: string;
    size: number;
    sha256: string;
  }) => request<InitiateUploadResp>('/api/v1/files/uploads', { method: 'POST', body: b }),
  putContent: (objectId: string, data: Blob, contentType: string) =>
    request<void>(`/api/v1/files/uploads/${objectId}/content`, {
      method: 'PUT',
      raw: data,
      headers: { 'content-type': contentType },
      idempotent: false,
    }),
  complete: (objectId: string) =>
    request<Json>(`/api/v1/files/uploads/${objectId}/complete`, {
      method: 'POST',
      body: {},
    }),
};

// ---- platform (API-056..063, 069); platform-realm token ----
const P = { realm: 'platform' as Realm };
export const platform = {
  tenants: (q: Q<'status' | 'cursor' | 'limit'> = {}) =>
    request<Page<TenantDto>>('/api/v1/platform/tenants', { ...P, query: q }),
  tenant: (id: string) => request<TenantDto>(`/api/v1/platform/tenants/${id}`, P),
  createTenant: (b: Json) =>
    request<{ tenant: TenantDto }>('/api/v1/platform/tenants', { ...P, method: 'POST', body: b }),
  transition: (
    id: string,
    b: { target: string; reason: string; emergency?: boolean; expectedStatusVersion: number },
  ) =>
    request<Json>(`/api/v1/platform/tenants/${id}/transitions`, {
      ...P,
      method: 'POST',
      body: b,
      ifMatch: b.expectedStatusVersion,
    }),
  approvals: (q: Q<'status' | 'cursor'> = {}) =>
    request<Page<ApprovalDto>>('/api/v1/platform/approvals', { ...P, query: q }),
  decide: (id: string, version: number, b: { decision: 'APPROVE' | 'REJECT'; comment: string }) =>
    request<ApprovalDto>(`/api/v1/platform/approvals/${id}/decision`, {
      ...P,
      method: 'POST',
      body: b,
      ifMatch: version,
    }),
  setEntitlement: (
    id: string,
    module: string,
    b: { enabled: boolean; source: string; validUntil?: string | null },
  ) =>
    request<Json>(`/api/v1/platform/tenants/${id}/entitlements/${encodeURIComponent(module)}`, {
      ...P,
      method: 'PUT',
      body: b,
    }),
  setQuota: (id: string, quota: string, limit: string) =>
    request<Json>(`/api/v1/platform/tenants/${id}/quotas/${encodeURIComponent(quota)}`, {
      ...P,
      method: 'PUT',
      body: { limit },
    }),
  flags: () => request<{ items: FlagDto[] }>('/api/v1/platform/feature-flags', P),
  setFlagDefault: (key: string, value: boolean | string | number) =>
    request<FlagDto>(`/api/v1/platform/feature-flags/${encodeURIComponent(key)}`, {
      ...P,
      method: 'PUT',
      body: { value },
    }),
  setFlagOverride: (key: string, scope: string, ref: string, value: boolean | string | number) =>
    request<FlagDto>(
      `/api/v1/platform/feature-flags/${encodeURIComponent(key)}/overrides/${encodeURIComponent(scope)}/${encodeURIComponent(ref)}`,
      { ...P, method: 'PUT', body: { value } },
    ),
  storageProviders: () =>
    request<Json[] | { items: Json[] }>('/api/v1/platform/storage-providers', P),
  probeStorageProvider: (id: string) =>
    request<Json>(`/api/v1/platform/storage-providers/${encodeURIComponent(id)}/probe`, {
      ...P,
      method: 'POST',
      body: {},
    }),
  audit: (q: Q<'tenantId' | 'action' | 'from' | 'to' | 'cursor'>) =>
    request<Page<Json>>('/api/v1/platform/audit/events', { ...P, query: q }),
  kmsTelemetry: (month?: string) =>
    request<KmsTelemetryDto>('/api/v1/platform/kms/telemetry', { ...P, query: { month } }),
  dlqList: (q: Q<'queue' | 'cursor' | 'limit'>) =>
    request<Page<DlqItemDto>>('/api/v1/platform/dlq', { ...P, query: q }),
  dlqReplay: (queue: string, jobId: string, b: { reason: string; force?: boolean }) =>
    request<{ queue: string; jobId: string; replayJobId: string; replayCount: number }>(
      `/api/v1/platform/dlq/${encodeURIComponent(queue)}/${encodeURIComponent(jobId)}/replay`,
      { ...P, method: 'POST', body: b },
    ),
};

// ---- platform ops: KMS telemetry (API-066), DLQ (API-067, API-068) ----
export interface KmsTelemetryDto {
  month: string;
  collectedAt: string;
  keys: {
    total: number;
    byRegion: Record<string, number>;
    byClass: { A: number; B: number; C: number; other: number };
    byEnv: Record<string, number>;
  };
  quota: { keyLimit: number | null; keyUsed: number; keyUseRatio: number | null };
  requests: { total: number; throttled: number };
  cost: {
    status: 'ESTIMATED' | 'PRICE_NOT_CONFIGURED';
    currency: string | null;
    estimate: number | null;
    keyMonthlyPrice: number | null;
    requestPrice: number | null;
  };
}
export interface DlqItemDto {
  queue: string;
  jobId: string;
  jobName: string;
  tenantId: string | null;
  errorClass: 'PERMANENT' | 'RETRIES_EXHAUSTED';
  ageSeconds: number;
  replayCount: number;
}

// ---- audit (API-045 search, API-046 chain verification) ----
export interface VerificationDto {
  id: string;
  status: string;
  fromSeq: number;
  toSeq: number;
  rowsChecked: number;
  firstBadSeq?: number;
  headHash?: string;
  error?: string;
  createdAt: string;
}
export const audit = {
  events: (q: Q<'resourceType' | 'resourceId' | 'actorId' | 'from' | 'to' | 'cursor' | 'limit'>) =>
    request<Page<Json>>('/api/v1/audit/events', { query: q }),
  verify: (b: { fromSeq: number; toSeq: number }) =>
    request<{ id: string }>('/api/v1/audit/verifications', { method: 'POST', body: b }),
  verification: (id: string) => request<VerificationDto>(`/api/v1/audit/verifications/${id}`),
};

// ---- config namespaces (API-030 resolve, API-031 set) ----
export const configValues = {
  resolve: (namespace: string, q: Q<'scopeType' | 'scopeId' | 'asOf'> = {}) =>
    request<{ namespace: string; values: Record<string, { value: unknown; source: string }> }>(
      `/api/v1/config/${encodeURIComponent(namespace)}`,
      { query: q },
    ),
  set: (
    namespace: string,
    key: string,
    b: { scopeType: string; scopeId?: string; value: unknown; effectiveFrom: string },
    version?: number,
  ) =>
    request<Json>(`/api/v1/config/${encodeURIComponent(namespace)}/${encodeURIComponent(key)}`, {
      method: 'PUT',
      body: b,
      idempotent: true,
      ...(version !== undefined ? { ifMatch: version } : {}),
    }),
};

// ---- notifications admin (API-043 channel config, API-044 delivery log) ----
export const notificationLog = {
  list: (q: Q<'channel' | 'status' | 'cursor' | 'limit'>) =>
    request<Page<Json>>('/api/v1/notifications', { query: q }),
  channelConfig: () => request<Json>('/api/v1/notifications/channel-config'),
};
