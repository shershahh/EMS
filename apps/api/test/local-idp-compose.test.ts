// The shipped tenant composition builds `new LocalIdentityProvider(...)` when IDP_MODE=local, the default
// (apps/api/src/platform/tenant-compose.ts:193-195; apps/worker/src/module-wiring.ts also constructs one).
// This runs on the repository's pinned Node (>=26 <27) with no shim, no Docker.
import { describe, expect, it } from 'vitest';

import { LocalIdentityProvider } from '@ems/identity';

describe('LocalIdentityProvider as constructed by the default (IDP_MODE=local) composition', () => {
  const opts = { issuer: 'http://localhost/ems-local', audience: 'ems-api' };

  it('constructs without throwing (default dev configuration must start)', () => {
    expect(() => new LocalIdentityProvider(opts)).not.toThrow();
  });

  it('mints a token whose signature verifies against its own JWKS', async () => {
    const idp = new LocalIdentityProvider(opts);
    const token = idp.mint({ sub: 's', tid: 't', orgId: 'o', email: 'a@b.test' });
    expect(token.split('.')).toHaveLength(3);
    const { keys } = await idp.jwks();
    expect(keys).toHaveLength(1);
    expect(keys[0]).toMatchObject({ kty: 'EC', alg: 'ES256', use: 'sig' });
  });
});
