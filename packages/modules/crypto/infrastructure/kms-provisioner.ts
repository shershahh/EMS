// PV-01 KMS side (R0 LLD §5.2.2, §5.4.9.1 "KMS lifecycle"): per-tenant KEK-A / KEK-B as symmetric
// customer-managed MULTI-REGION keys (primary ap-south-1, replica ap-south-2, ADR-010), tags tenant_id /
// class / env, alias `alias/ems/{env}/t/{tenant_id}/kek-{a|b}`, automatic annual rotation.
// Idempotent: the alias is checked first (a found alias returns its key and still re-asserts rotation and
// the replica, both idempotent); the alias is created immediately after the key so a crash leaves at most
// one untagged-alias orphan window, never a duplicate KEK for the tenant.
import {
  AlreadyExistsException,
  NotFoundException,
  type KMS,
  type ReplicateKeyCommandInput,
} from '@aws-sdk/client-kms';

import type { TenantKeyClass } from '../domain/encryption-context.js';

export const DR_REGION = 'ap-south-2';

export class KmsKeyProvisioner {
  constructor(
    private readonly kms: Pick<
      KMS,
      'describeKey' | 'createKey' | 'createAlias' | 'enableKeyRotation' | 'replicateKey'
    >,
    private readonly env: string,
    private readonly drRegion: string = DR_REGION,
  ) {}

  alias(tenantId: string, cls: TenantKeyClass): string {
    return `alias/ems/${this.env}/t/${tenantId}/kek-${cls.toLowerCase()}`;
  }

  /** Returns the primary key ARN of the tenant's KEK for `cls`, creating it when absent. */
  async ensureKek(tenantId: string, cls: TenantKeyClass): Promise<string> {
    if (cls !== 'A' && cls !== 'B') throw new TypeError('tenant key class must be A or B');
    const alias = this.alias(tenantId, cls);
    let arn = await this.lookup(alias);
    if (!arn) {
      const created = await this.kms.createKey({
        KeyUsage: 'ENCRYPT_DECRYPT',
        KeySpec: 'SYMMETRIC_DEFAULT',
        Origin: 'AWS_KMS',
        MultiRegion: true,
        Description: `EMS tenant KEK-${cls} ${tenantId}`,
        Tags: [
          { TagKey: 'tenant_id', TagValue: tenantId },
          { TagKey: 'class', TagValue: cls },
          { TagKey: 'env', TagValue: this.env },
        ],
      });
      arn = created.KeyMetadata?.Arn;
      if (!arn) throw new Error('KMS CreateKey returned no ARN');
      try {
        await this.kms.createAlias({ AliasName: alias, TargetKeyId: arn });
      } catch (e) {
        // A concurrent provisioner won the alias: use its key (ours is an unaliased orphan, left for the
        // reconcile job; never used for data).
        if (!(e instanceof AlreadyExistsException)) throw e;
        const winner = await this.lookup(alias);
        if (!winner) throw e;
        arn = winner;
      }
    }
    await this.kms.enableKeyRotation({ KeyId: arn });
    const replica: ReplicateKeyCommandInput = { KeyId: arn, ReplicaRegion: this.drRegion };
    try {
      await this.kms.replicateKey(replica);
    } catch (e) {
      if (!(e instanceof AlreadyExistsException)) throw e;
    }
    return arn;
  }

  private async lookup(alias: string): Promise<string | undefined> {
    try {
      return (await this.kms.describeKey({ KeyId: alias })).KeyMetadata?.Arn;
    } catch (e) {
      if (e instanceof NotFoundException) return undefined;
      throw e;
    }
  }
}
