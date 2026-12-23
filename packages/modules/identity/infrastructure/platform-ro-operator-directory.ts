// `control.platform_operators` read through `platform_ro` (R0 LLD §5.4.2 PlatformOperator, DB-007): the
// platform-realm `sub` maps to exactly one operator; DISABLED operators are refused. Roles are EMS-side
// (SUPER_ADMIN, PLATFORM_SRE, PLATFORM_READONLY), never taken from the token.
import type pg from 'pg';

export const PLATFORM_ROLES = ['SUPER_ADMIN', 'PLATFORM_SRE', 'PLATFORM_READONLY'] as const;
export type PlatformRole = (typeof PLATFORM_ROLES)[number];

export interface PlatformOperator {
  readonly id: string;
  readonly displayName: string;
  readonly roles: readonly PlatformRole[];
}

export interface PlatformOperatorDirectory {
  /** ACTIVE operator for a platform-realm subject, or `null`. */
  bySubject(subject: string): Promise<PlatformOperator | null>;
}

export class PlatformRoOperatorDirectory implements PlatformOperatorDirectory {
  constructor(private readonly pool: pg.Pool) {}

  async bySubject(subject: string): Promise<PlatformOperator | null> {
    const { rows } = await this.pool.query<{ id: string; display_name: string; roles: string[] }>(
      `SELECT id, display_name, roles FROM control.platform_operators WHERE idp_subject = $1 AND status = 'ACTIVE'`,
      [subject],
    );
    const r = rows[0];
    if (!r) return null;
    return {
      id: r.id,
      displayName: r.display_name,
      roles: r.roles.filter((x): x is PlatformRole =>
        (PLATFORM_ROLES as readonly string[]).includes(x),
      ),
    };
  }
}
