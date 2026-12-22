// Read-only feature-flag evaluation (R0 LLD §5.4.8, API-063 reads). Writes live in control-plane.
import { ProblemError } from '@ems/kernel';

import {
  resolveFlag,
  type FeatureFlagDefinition,
  type FeatureFlagOverride,
  type FlagEvaluationContext,
  type FlagValue,
  type ResolvedFlag,
} from '../domain/feature-flag.js';
import type { FeatureFlagSource } from '../ports/index.js';

export interface FeatureFlagView {
  readonly definition: FeatureFlagDefinition;
  readonly overrides: readonly FeatureFlagOverride[];
}

export interface FeatureFlagFacade {
  list(): Promise<readonly FeatureFlagView[]>;
  get(key: string): Promise<FeatureFlagView>;
  /** Resolved value for `ctx` (default -> GLOBAL -> PLAN_TIER -> TENANT). */
  evaluate(key: string, ctx?: FlagEvaluationContext): Promise<ResolvedFlag>;
  isEnabled(key: string, ctx?: FlagEvaluationContext): Promise<boolean>;
}

export class FeatureFlagService implements FeatureFlagFacade {
  constructor(private readonly source: FeatureFlagSource) {}

  async list(): Promise<readonly FeatureFlagView[]> {
    const [flags, overrides] = await Promise.all([
      this.source.listFlags(),
      this.source.listOverrides(),
    ]);
    return flags.map((definition) => ({
      definition,
      overrides: overrides.filter((o) => o.flagKey === definition.key),
    }));
  }

  async get(key: string): Promise<FeatureFlagView> {
    const definition = await this.source.getFlag(key);
    if (!definition) throw new ProblemError('NOT_FOUND_RESOURCE');
    return { definition, overrides: await this.source.listOverrides(key) };
  }

  async evaluate(key: string, ctx: FlagEvaluationContext = {}): Promise<ResolvedFlag> {
    const v = await this.get(key);
    return resolveFlag(v.definition, v.overrides, ctx);
  }

  async isEnabled(key: string, ctx: FlagEvaluationContext = {}): Promise<boolean> {
    const r = await this.evaluate(key, ctx);
    return (r.value as FlagValue) === true;
  }
}
