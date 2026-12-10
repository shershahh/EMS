// Object key layout (R0 LLD §5.4.10 / §11.3 "Object keys"; [BP] §3.4.3).
//
// Frozen text, reconciled without changing any of it:
//   [BP] §3.4.3 text      key = `{class}/{tenant_id}/{yyyy}/{mm}/{object_id}`
//   [BP] §3.4.3 example   `r2://ems-prod-a/{tenant_id}/2026/12/{object_id}` (class = the bucket)
//   R0 LLD §5.4.10        `{tenant_id}/{yyyy}/{mm}/{object_id}` inside the class bucket;
//                         quarantine `{class}/{tenant_id}/{object_id}` in the quarantine bucket
// [DERIVED, CONF-IMPL-R0-07] The port (`IStorageProvider`, [BP] §3.4.2) takes a key but no bucket, and
// `copyObject(srcKey, dstKey)` must move quarantine → class bucket. So a key passed to the port is a
// LOGICAL key `{bucketRole}/{physical key}`: the first segment picks the bucket from `bucket_map`
// (DB-016 keys A, B, PUBLIC, QUARANTINE, WORM) and the rest is the physical key in that bucket. A final
// key `A/{tenant}/{yyyy}/{mm}/{id}` is the [BP] text form and lands at `{tenant}/{yyyy}/{mm}/{id}` in
// the A bucket (the [BP] example and the LLD form).

export const BUCKET_ROLES = ['A', 'B', 'PUBLIC', 'QUARANTINE', 'WORM'] as const;
export type BucketRole = (typeof BUCKET_ROLES)[number];
/** `app.storage_objects.class` (DB-042). */
export type ObjectClass = 'A' | 'B' | 'PUBLIC';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const CLASSES: readonly string[] = ['A', 'B', 'PUBLIC'];
// Physical keys are server-generated; refuse anything that is not a plain '/'-separated path.
const PHYSICAL = /^[A-Za-z0-9._-]+(?:\/[A-Za-z0-9._-]+)*\/?$/;

export class StorageKeyError extends TypeError {}

function uuid(name: string, v: string): string {
  if (!UUID.test(v)) throw new StorageKeyError(`${name} must be a lowercase UUID`);
  return v;
}

function objectClass(cls: string): ObjectClass {
  if (!CLASSES.includes(cls)) throw new StorageKeyError('object class must be A, B or PUBLIC');
  return cls as ObjectClass;
}

/** Final (promoted) object key: `{class}/{tenant_id}/{yyyy}/{mm}/{object_id}`, UTC year/month. */
export function finalObjectKey(
  cls: ObjectClass,
  tenantId: string,
  objectId: string,
  at: Date,
): string {
  if (Number.isNaN(at.getTime())) throw new StorageKeyError('at must be a valid date');
  const yyyy = String(at.getUTCFullYear()).padStart(4, '0');
  const mm = String(at.getUTCMonth() + 1).padStart(2, '0');
  return `${objectClass(cls)}/${uuid('tenantId', tenantId)}/${yyyy}/${mm}/${uuid('objectId', objectId)}`;
}

/** Quarantine key: `QUARANTINE/{class}/{tenant_id}/{object_id}` (physical `{class}/{tenant_id}/{object_id}`). */
export function quarantineObjectKey(cls: ObjectClass, tenantId: string, objectId: string): string {
  return `QUARANTINE/${objectClass(cls)}/${uuid('tenantId', tenantId)}/${uuid('objectId', objectId)}`;
}

export interface ResolvedKey {
  role: BucketRole;
  physicalKey: string;
}

/** Splits a logical key into its bucket role and physical key; rejects unknown roles and odd paths. */
export function parseLogicalKey(key: string, { prefix = false } = {}): ResolvedKey {
  const slash = key.indexOf('/');
  const role = slash < 0 ? key : key.slice(0, slash);
  if (!(BUCKET_ROLES as readonly string[]).includes(role))
    throw new StorageKeyError(`unknown bucket role in key: ${role}`);
  const physicalKey = slash < 0 ? '' : key.slice(slash + 1);
  if (physicalKey === '' ? !prefix : !PHYSICAL.test(physicalKey) || physicalKey.includes('..'))
    throw new StorageKeyError('invalid physical key');
  if (!prefix && physicalKey.endsWith('/'))
    throw new StorageKeyError('object key cannot end with /');
  return { role: role as BucketRole, physicalKey };
}
