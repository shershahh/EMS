// Integration (needs Docker): locations (API-026/027, EVT-011, DB-034). The address is Class A: encrypted
// OUTSIDE the TenantTx before the write, decrypted after the read, masked unless includeClassA, and an
// unmasked read emits a sensitive-read audit (REQ-R0-030). Real PostgreSQL 16, runtime role app_rw.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { MASKED_ADDRESS, OrgFacade } from '../public/index.js';
import { codeOf, startOrgStack, type OrgStack } from './support/stack.js';

describe('locations (real SQL)', () => {
  let s: OrgStack;
  beforeAll(async () => {
    s = await startOrgStack();
  }, 180_000);
  afterAll(async () => {
    await s?.stop();
  });

  const setup = async () => {
    const ctx = s.ctx();
    const le = await s.facade.createLegalEntity(ctx, {
      code: 'LE',
      legalName: 'Legal',
      effectiveFrom: '2025-01-01',
    });
    return { ctx, le: le.id };
  };
  const ADDRESS = { line1: '221B Baker Street', city: 'Bengaluru', pin: '560001' };
  const rawEnc = (tenantId: string, id: string) =>
    s.asTenant(
      tenantId,
      async (c) =>
        (
          await c.query<{ address_enc: Buffer | null }>(
            `SELECT address_enc FROM app.locations WHERE id = $1`,
            [id],
          )
        ).rows[0]!.address_enc,
    );

  it('create: defaults, EVT-011 CREATED, audit never contains plaintext address', async () => {
    const { ctx, le } = await setup();
    const before = s.audits.length;
    const loc = await s.facade.createLocation(ctx, {
      legalEntityId: le,
      code: 'BLR',
      name: 'Bengaluru',
    });
    expect(loc).toMatchObject({
      timeZone: 'Asia/Kolkata',
      countryCode: 'IN',
      stateCode: null,
      address: null,
      effectiveFrom: '2026-06-15', // defaults to today
      effectiveTo: null,
      version: 1,
    });
    const ev = await s.outbox(ctx.tenantId, loc.id);
    expect(ev).toHaveLength(1);
    expect(ev[0]).toMatchObject({
      aggregate_type: 'location',
      event_type: 'org.location.changed',
      event_version: 1,
      payload: { locationId: loc.id, change: 'CREATED' },
    });
    expect(s.audits.slice(before).map((a) => a.entry.action)).toEqual(['org.location.create']);
  });

  it('address is stored encrypted (no plaintext at rest), encrypt runs outside the transaction', async () => {
    const { ctx, le } = await setup();
    s.cipherCalls.length = 0;
    const loc = await s.facade.createLocation(ctx, {
      legalEntityId: le,
      code: 'HQ',
      name: 'HQ',
      address: ADDRESS,
      timeZone: 'Asia/Kolkata',
      stateCode: 'KA',
    });
    const enc = await rawEnc(ctx.tenantId, loc.id);
    expect(enc).not.toBeNull();
    expect(enc!.toString('utf8')).not.toContain('Baker');
    expect(enc!.toString('utf8')).not.toContain('Bengaluru');
    expect(s.cipherCalls).toEqual([{ op: 'encrypt', tenantId: ctx.tenantId, insideTx: false }]);
    // audit / outbox carry no address
    const auditJson = JSON.stringify(s.audits.filter((a) => a.entry.resourceId === loc.id));
    expect(auditJson).not.toContain('Baker');
    expect(JSON.stringify(await s.outbox(ctx.tenantId, loc.id))).not.toContain('Baker');
  });

  it('read without Class A clearance is masked; with clearance it decrypts (outside tx) and audits the read', async () => {
    const { ctx, le } = await setup();
    const created = await s.facade.createLocation(
      ctx,
      { legalEntityId: le, code: 'HQ', name: 'HQ', address: ADDRESS },
      { includeClassA: true },
    );
    expect(created.address).toEqual(ADDRESS);

    s.cipherCalls.length = 0;
    const auditBefore = s.audits.length;
    const masked = await s.facade.getLocation(ctx, created.id);
    expect(masked.address).toEqual(MASKED_ADDRESS);
    expect(JSON.stringify(masked)).not.toContain('Baker');
    expect(s.cipherCalls).toHaveLength(0);
    expect(s.audits.length).toBe(auditBefore);

    const clear = await s.facade.getLocation(ctx, created.id, { includeClassA: true });
    expect(clear.address).toEqual(ADDRESS);
    expect(s.cipherCalls).toEqual([{ op: 'decrypt', tenantId: ctx.tenantId, insideTx: false }]);
    const reads = s.audits.slice(auditBefore);
    expect(reads).toHaveLength(1);
    expect(reads[0]).toMatchObject({
      kind: 'sensitive-read',
      tenantId: ctx.tenantId,
      entry: {
        action: 'org.location.read',
        resourceType: 'location',
        resourceId: created.id,
        fieldsRead: ['address'],
      },
    });
  });

  it('list masks by default; Class A list decrypts each address and audits each', async () => {
    const { ctx, le } = await setup();
    await s.facade.createLocation(ctx, {
      legalEntityId: le,
      code: 'A',
      name: 'A',
      address: ADDRESS,
    });
    await s.facade.createLocation(ctx, { legalEntityId: le, code: 'B', name: 'B' });
    await s.facade.createLocation(ctx, {
      legalEntityId: le,
      code: 'C',
      name: 'C',
      address: 'plain string address',
    });
    const masked = await s.facade.listLocations(ctx);
    expect(masked.items.map((l) => l.address)).toEqual([MASKED_ADDRESS, null, MASKED_ADDRESS]);
    const before = s.audits.length;
    const clear = await s.facade.listLocations(ctx, {}, { includeClassA: true });
    expect(clear.items.map((l) => l.address)).toEqual([ADDRESS, null, 'plain string address']);
    expect(s.audits.slice(before).filter((a) => a.kind === 'sensitive-read')).toHaveLength(2);
  });

  it('address too large (>4096 bytes) -> VALIDATION_FAILED; no cipher call, no row', async () => {
    const { ctx, le } = await setup();
    s.cipherCalls.length = 0;
    expect(
      await codeOf(
        s.facade.createLocation(ctx, {
          legalEntityId: le,
          code: 'BIG',
          name: 'x',
          address: 'x'.repeat(5000),
        }),
      ),
    ).toBe('VALIDATION_FAILED');
    expect(s.cipherCalls).toHaveLength(0);
    expect((await s.facade.listLocations(ctx)).items).toHaveLength(0);
  });

  it('no cipher configured + address -> CRYPTO_UNAVAILABLE (fail closed); no address -> still works', async () => {
    const { ctx, le } = await setup();
    const { addressCipher: _omit, ...rest } = s.deps;
    void _omit;
    const noCrypto = new OrgFacade(rest);
    expect(
      await codeOf(
        noCrypto.createLocation(ctx, { legalEntityId: le, code: 'X', name: 'x', address: ADDRESS }),
      ),
    ).toBe('CRYPTO_UNAVAILABLE');
    await expect(
      noCrypto.createLocation(ctx, { legalEntityId: le, code: 'Y', name: 'y' }),
    ).resolves.toMatchObject({ address: null });
    // a stored address cannot be decrypted without the cipher either
    const withAddr = await s.facade.createLocation(ctx, {
      legalEntityId: le,
      code: 'Z',
      name: 'z',
      address: ADDRESS,
    });
    expect(await codeOf(noCrypto.getLocation(ctx, withAddr.id, { includeClassA: true }))).toBe(
      'CRYPTO_UNAVAILABLE',
    );
    expect((await noCrypto.getLocation(ctx, withAddr.id)).address).toEqual(MASKED_ADDRESS);
  });

  it('cipher failure on write aborts before any DB write', async () => {
    const { ctx, le } = await setup();
    const failing = new OrgFacade({
      ...s.deps,
      addressCipher: {
        encrypt: () => Promise.reject(new Error('kms down')),
        decrypt: () => Promise.reject(new Error('kms down')),
      },
    });
    await expect(
      failing.createLocation(ctx, { legalEntityId: le, code: 'F', name: 'f', address: ADDRESS }),
    ).rejects.toThrow('kms down');
    expect((await s.facade.listLocations(ctx)).items).toHaveLength(0);
    expect(await s.outbox(ctx.tenantId)).toHaveLength(1); // legal entity only
  });

  it('update: address replace / keep / clear; version bump; UPDATED then CLOSED events', async () => {
    const { ctx, le } = await setup();
    const loc = await s.facade.createLocation(ctx, {
      legalEntityId: le,
      code: 'U',
      name: 'U',
      address: ADDRESS,
    });
    const kept = await s.facade.updateLocation(ctx, loc.id, { name: 'U2' }, 1, {
      includeClassA: true,
    });
    expect(kept).toMatchObject({ name: 'U2', version: 2, address: ADDRESS });
    const replaced = await s.facade.updateLocation(ctx, loc.id, { address: { line1: 'new' } }, 2, {
      includeClassA: true,
    });
    expect(replaced.address).toEqual({ line1: 'new' });
    const cleared = await s.facade.updateLocation(ctx, loc.id, { address: null }, 3, {
      includeClassA: true,
    });
    expect(cleared.address).toBeNull();
    expect(await rawEnc(ctx.tenantId, loc.id)).toBeNull();
    const closed = await s.facade.updateLocation(ctx, loc.id, { effectiveTo: '2026-12-31' }, 4);
    expect(closed.effectiveTo).toBe('2026-12-31');
    const ev = await s.outbox(ctx.tenantId, loc.id);
    expect(ev.map((e) => e.payload.change)).toEqual([
      'CREATED',
      'UPDATED',
      'UPDATED',
      'UPDATED',
      'CLOSED',
    ]);
  });

  it('update rules: stale version 412, bad zone, effectiveTo before start, unknown field, unknown id', async () => {
    const { ctx, le } = await setup();
    const loc = await s.facade.createLocation(ctx, { legalEntityId: le, code: 'R', name: 'R' });
    expect(await codeOf(s.facade.updateLocation(ctx, loc.id, { name: 'x' }, 5))).toBe(
      'CONFLICT_VERSION_MISMATCH',
    );
    expect(await codeOf(s.facade.updateLocation(ctx, loc.id, { timeZone: 'Mars/Base' }, 1))).toBe(
      'VALIDATION_FAILED',
    );
    expect(
      await codeOf(s.facade.updateLocation(ctx, loc.id, { effectiveTo: '2026-06-15' }, 1)),
    ).toBe('VALIDATION_FAILED');
    expect(await codeOf(s.facade.updateLocation(ctx, loc.id, { code: 'NEW' } as never, 1))).toBe(
      'VALIDATION_FAILED',
    );
    expect(
      await codeOf(
        s.facade.updateLocation(ctx, '00000000-0000-7000-8000-00000000f00d', { name: 'x' }, 1),
      ),
    ).toBe('NOT_FOUND_RESOURCE');
    expect((await s.facade.getLocation(ctx, loc.id)).version).toBe(1);
  });

  it('create rules: bad IANA zone / country / state, duplicate code, unknown legal entity', async () => {
    const { ctx, le } = await setup();
    const base = { legalEntityId: le, code: 'K', name: 'k' };
    expect(await codeOf(s.facade.createLocation(ctx, { ...base, timeZone: 'Nope/Zone' }))).toBe(
      'VALIDATION_FAILED',
    );
    expect(await codeOf(s.facade.createLocation(ctx, { ...base, countryCode: 'india' }))).toBe(
      'VALIDATION_FAILED',
    );
    expect(await codeOf(s.facade.createLocation(ctx, { ...base, stateCode: 'x'.repeat(9) }))).toBe(
      'VALIDATION_FAILED',
    );
    await s.facade.createLocation(ctx, {
      ...base,
      timeZone: 'America/New_York',
      countryCode: 'US',
    });
    expect(await codeOf(s.facade.createLocation(ctx, base))).toBe('CONFLICT_DUPLICATE');
    expect(
      await codeOf(
        s.facade.createLocation(ctx, {
          ...base,
          code: 'K2',
          legalEntityId: '00000000-0000-7000-8000-00000000beef',
        }),
      ),
    ).toBe('NOT_FOUND_RESOURCE');
  });

  it('list: legalEntityId filter and keyset paging', async () => {
    const { ctx, le } = await setup();
    const le2 = (
      await s.facade.createLegalEntity(ctx, {
        code: 'LE2',
        legalName: 'x',
        effectiveFrom: '2025-01-01',
      })
    ).id;
    for (const c of ['A', 'B', 'C'])
      await s.facade.createLocation(ctx, { legalEntityId: le, code: c, name: c });
    await s.facade.createLocation(ctx, { legalEntityId: le2, code: 'D', name: 'D' });
    expect(
      (await s.facade.listLocations(ctx, { legalEntityId: le2 })).items.map((l) => l.code),
    ).toEqual(['D']);
    const p1 = await s.facade.listLocations(ctx, { limit: 3 });
    expect(p1.items.map((l) => l.code)).toEqual(['A', 'B', 'C']);
    const p2 = await s.facade.listLocations(ctx, { limit: 3, cursor: p1.nextCursor! });
    expect(p2.items.map((l) => l.code)).toEqual(['D']);
    expect(p2.nextCursor).toBeNull();
  });

  it("cross-tenant: tenant B cannot read A's location nor decrypt A's ciphertext", async () => {
    const a = await setup();
    const b = await setup();
    const loc = await s.facade.createLocation(a.ctx, {
      legalEntityId: a.le,
      code: 'HQ',
      name: 'HQ',
      address: ADDRESS,
    });
    expect(await codeOf(s.facade.getLocation(b.ctx, loc.id, { includeClassA: true }))).toBe(
      'NOT_FOUND_RESOURCE',
    );
    expect(await codeOf(s.facade.updateLocation(b.ctx, loc.id, { name: 'pwn' }, 1))).toBe(
      'NOT_FOUND_RESOURCE',
    );
    expect((await s.facade.listLocations(b.ctx)).items).toEqual([]);
    expect((await s.facade.getLocation(a.ctx, loc.id)).name).toBe('HQ');
    // B cannot attach a location to A's legal entity
    expect(
      await codeOf(s.facade.createLocation(b.ctx, { legalEntityId: a.le, code: 'X', name: 'x' })),
    ).toBe('NOT_FOUND_RESOURCE');
  });
});
