// RegexEngine adapter over `re2-wasm@1.0.2` (D-08, custom-field validation CF1). RE2 guarantees linear
// time, so tenant-authored patterns cannot cause catastrophic backtracking. The package is CommonJS
// with its own typings; it is loaded through `createRequire` so that no ESM/CJS interop is assumed.
import { createRequire } from 'node:module';

import type { RE2 as RE2Class } from 're2-wasm';

import type { RegexEngine } from '../ports/index.js';

const require = createRequire(import.meta.url);
const { RE2 } = require('re2-wasm') as { RE2: typeof RE2Class };

const MAX_PATTERN_LENGTH = 256;
const MAX_CACHED = 256;

export class Re2RegexEngine implements RegexEngine {
  private readonly compiled = new Map<string, RE2Class>();

  validate(pattern: string): string | null {
    if (pattern.length === 0) return 'pattern is empty';
    if (pattern.length > MAX_PATTERN_LENGTH)
      return `pattern exceeds ${String(MAX_PATTERN_LENGTH)} characters`;
    try {
      this.compile(pattern);
      return null;
    } catch (e) {
      return `not a valid RE2 pattern: ${String((e as Error).message).slice(0, 200)}`;
    }
  }

  test(pattern: string, input: string): boolean {
    return this.compile(pattern).test(input);
  }

  private compile(pattern: string): RE2Class {
    const hit = this.compiled.get(pattern);
    if (hit) return hit;
    const re = new RE2(pattern, 'u');
    if (this.compiled.size >= MAX_CACHED) this.compiled.clear();
    this.compiled.set(pattern, re);
    return re;
  }
}
