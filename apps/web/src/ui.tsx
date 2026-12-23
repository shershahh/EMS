import { keepPreviousData, useMutation, useQuery } from '@tanstack/react-query';
import { Badge, Panel } from '@ems/ui';
import type { ReactNode } from 'react';

import { ApiError, type Resp } from './api/client.js';
import { useI18n } from './i18n/index.js';
import { useScope } from './query.js';

export function errText(e: unknown): string {
  if (e instanceof ApiError) {
    const f = e.problem.errors?.map((x) => `${x.path}: ${x.message}`).join('; ');
    return `${e.status} ${e.problem.code ?? e.problem.title ?? ''} ${e.problem.detail ?? ''} ${f ?? ''}`.trim();
  }
  return e instanceof Error ? e.message : String(e);
}

export interface Loaded<T> {
  data: T | undefined;
  error: string | undefined;
  loading: boolean;
  reload: () => void;
}

/**
 * Loads a server resource through TanStack Query (LLD §12). The cache key is `[scope, resource, ...deps]`: `scope` is the
 * tenant id (or `platform`), `resource` names the API call, `deps` are its parameters. Previous data stays on screen
 * while a new key loads; `loading` is true for every fetch, as before.
 */
export function useLoad<T>(
  resource: string,
  loader: () => Promise<Resp<T>>,
  deps: unknown[],
): Loaded<T> {
  const scope = useScope();
  const q = useQuery({
    queryKey: [scope, resource, ...deps],
    queryFn: async () => (await loader()).data,
    placeholderData: keepPreviousData,
  });
  return {
    data: q.data,
    error: q.error ? errText(q.error) : undefined,
    loading: q.isFetching,
    reload: () => void q.refetch(),
  };
}

export function Status<T>({ l }: { l: Loaded<T> }) {
  const { t } = useI18n();
  if (l.loading)
    return (
      <p className="loading" role="status">
        <span className="spinner" aria-hidden="true" />
        {t('app.loading')}
      </p>
    );
  if (l.error)
    return (
      <p className="msg err" role="alert">
        {l.error}
      </p>
    );
  return null;
}

export function Section({ title, children }: { title: string; children: ReactNode }) {
  return <Panel title={title}>{children}</Panel>;
}

function cell(v: unknown): string {
  if (v === null || v === undefined) return '';
  if (typeof v === 'object') return JSON.stringify(v);
  return String(v);
}

const GOOD = /^(ACTIVE|PASS|PASSED|COMPLETED?|ENABLED|SUCCEEDED|APPROVED|PUBLISHED|OK)$/;
const WARN = /^(PROVISIONED|PENDING|DRAFT|PROVISIONING|INVITED|PROBING|RUNNING|QUEUED)$/;
const BAD =
  /^(SUSPENDED|FAILED|FAIL|CLOSED|REJECTED|ARCHIVED|RETIRED|REVOKED|DISABLED|ERROR|OFFBOARDED)$/;
function tone(s: string): 'ok' | 'warn' | 'bad' | 'neutral' {
  if (GOOD.test(s)) return 'ok';
  if (WARN.test(s)) return 'warn';
  if (BAD.test(s)) return 'bad';
  return 'neutral';
}

/** Generic table: columns default to the scalar keys of the first row. */
export function Table({
  rows,
  columns,
  actions,
}: {
  rows: readonly Record<string, unknown>[];
  columns?: string[];
  actions?: (row: Record<string, unknown>) => ReactNode;
}) {
  const { t, tx } = useI18n();
  if (rows.length === 0) return <p className="empty">{t('common.empty')}</p>;
  const cols = columns ?? Object.keys(rows[0]!).slice(0, 8);
  return (
    <div className="table-wrap" role="region" tabIndex={0} aria-label={t('common.table')}>
      <table>
        <thead>
          <tr>
            {cols.map((c) => (
              <th key={c}>{tx('col', c)}</th>
            ))}
            {actions ? <th /> : null}
          </tr>
        </thead>
        <tbody>
          {rows.map((r, i) => (
            <tr key={cell(r['id']) || i}>
              {cols.map((c) => (
                <td key={c} title={cell(r[c])}>
                  {/status/i.test(c) && typeof r[c] === 'string' ? (
                    <Badge tone={tone(String(r[c]))}>{tx('status', String(r[c]))}</Badge>
                  ) : (
                    cell(r[c])
                  )}
                </td>
              ))}
              {actions ? <td className="actions">{actions(r)}</td> : null}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/**
 * One imperative action (create / save / approve ...) as a TanStack Query mutation (LLD §12: server state through
 * TanStack Query). The call-site API is unchanged: `run(fn, okMessage)` never rejects, `busy` while pending, `note` shows
 * the success or the Problem+JSON text, and `after` runs on success (typically a list reload).
 */
export function useAction(after?: () => void) {
  const { t } = useI18n();
  const m = useMutation({
    mutationFn: async (a: { fn: () => Promise<unknown>; ok: string }): Promise<string> => {
      await a.fn();
      return a.ok;
    },
  });
  const run = async (fn: () => Promise<unknown>, ok = t('common.done')): Promise<void> => {
    try {
      await m.mutateAsync({ fn, ok });
      after?.();
    } catch {
      /* surfaced through `m.error` in `note` */
    }
  };
  const busy = m.isPending;
  const msg = m.isSuccess ? m.data : undefined;
  const err = m.isError ? errText(m.error) : undefined;
  const note = (
    <>
      {msg ? (
        <p className="msg ok" role="status">
          {msg}
        </p>
      ) : null}
      {err ? (
        <p className="msg err" role="alert">
          {err}
        </p>
      ) : null}
    </>
  );
  return { run, busy, note };
}

export function Field({
  label,
  value,
  onChange,
  type = 'text',
  placeholder,
}: {
  label: string;
  value: string;
  onChange: (v: string) => void;
  type?: string;
  placeholder?: string;
}) {
  return (
    <label className="field">
      <span>{label}</span>
      <input
        type={type}
        value={value}
        placeholder={placeholder}
        onChange={(e) => onChange(e.target.value)}
      />
    </label>
  );
}

export function Select({
  label,
  value,
  onChange,
  options,
  optionPrefix,
}: {
  label: string;
  value: string;
  onChange: (v: string) => void;
  options: readonly string[];
  /** Translate option values through catalog keys `<prefix>.<value>` (raw value when no key exists). */
  optionPrefix?: string;
}) {
  const { t, tx } = useI18n();
  return (
    <label className="field">
      <span>{label}</span>
      <select value={value} onChange={(e) => onChange(e.target.value)}>
        {options.map((o) => (
          <option key={o} value={o}>
            {o === '' ? t('common.none') : optionPrefix ? tx(optionPrefix, o) : o}
          </option>
        ))}
      </select>
    </label>
  );
}

export function Pager({
  cursor,
  next,
  onCursor,
}: {
  cursor: string | undefined;
  next: string | null | undefined;
  onCursor: (c: string | undefined) => void;
}) {
  const { t } = useI18n();
  return (
    <p className="pager">
      <button disabled={!cursor} onClick={() => onCursor(undefined)}>
        {t('common.firstPage')}
      </button>
      <button disabled={!next} onClick={() => onCursor(next ?? undefined)}>
        {t('common.nextPage')}
      </button>
    </p>
  );
}
