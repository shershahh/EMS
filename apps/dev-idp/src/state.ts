// Persistent state of the dev IdP: identities, organizations, invitations, blocked subjects, recorded SAML / MFA
// settings. One JSON file under the data dir, written atomically (tmp + rename) after every mutation. Refresh tokens
// and authorization codes stay in process memory (LocalIdentityProvider): a restart logs sessions out, nothing else.
import { randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';

export type IdentityKind = 'tenant' | 'platform';

export interface DevIdentity {
  readonly sub: string;
  readonly kind: IdentityKind;
  /** Tenant UUID (tenant kind only). */
  readonly tid?: string;
  /** IdP organization external id (tenant kind only). */
  readonly orgId?: string;
  readonly email: string;
  readonly name?: string;
}

export interface DevOrg {
  readonly orgExternalId: string;
  readonly tenantId: string;
  readonly displayName: string;
  mfaRequired: boolean;
  saml?: { metadataUrl?: string; metadataProvided: boolean; enforce: boolean };
}

export interface DevInvitation {
  readonly invitationId: string;
  readonly orgExternalId: string;
  readonly email: string;
  readonly locale: string;
  readonly redirectUri: string;
  readonly at: string;
}

export interface DevState {
  identities: DevIdentity[];
  orgs: Record<string, DevOrg>;
  invitations: DevInvitation[];
  blocked: string[];
}

const EMPTY = (): DevState => ({ identities: [], orgs: {}, invitations: [], blocked: [] });

export class StateStore {
  readonly state: DevState;

  constructor(private readonly file: string) {
    this.state = existsSync(file)
      ? { ...EMPTY(), ...(JSON.parse(readFileSync(file, 'utf8')) as Partial<DevState>) }
      : EMPTY();
  }

  save(): void {
    mkdirSync(dirname(this.file), { recursive: true });
    const tmp = `${this.file}.${randomUUID()}.tmp`;
    writeFileSync(tmp, JSON.stringify(this.state, null, 2), { mode: 0o600 });
    renameSync(tmp, this.file);
  }

  /** Adds identities that are not present yet (by realm kind + sub); returns whether anything was added. */
  seed(identities: readonly DevIdentity[]): boolean {
    let changed = false;
    for (const i of identities) {
      if (this.state.identities.some((x) => x.kind === i.kind && x.sub === i.sub)) continue;
      this.state.identities.push(i);
      changed = true;
    }
    return changed;
  }
}
