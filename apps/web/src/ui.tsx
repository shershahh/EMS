import { useCallback, useEffect, useId, useState, type ReactNode } from 'react';

import { ApiError, type Resp } from './api/client.js';
import { useI18n } from './i18n/index.js';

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

/** Loads a resource; `deps` changes re-run it. The loader is read through a ref-free closure by design. */
export function useLoad<T>(loader: () => Promise<Resp<T>>, deps: unknown[]): Loaded<T> {
  const [data, setData] = useState<T>();
  const [error, setError] = useState<string>();
  const [loading, setLoading] = useState(true);
  const [tick, setTick] = useState(0);
  // eslint-disable-next-line react-hooks/exhaustive-deps, react-hooks/use-memo
  const run = useCallback(loader, deps);
  useEffect(() => {
    let live = true;
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setLoading(true);
    run().then(
      (r) => {
        if (!live) return;
        setData(r.data);
        setError(undefined);
        setLoading(false);
      },
      (e: unknown) => {
        if (!live) return;
        setError(errText(e));
        setLoading(false);
      },
    );
    return () => {
      live = false;
    };
  }, [run, tick]);
  return { data, error, loading, reload: () => setTick((t) => t + 1) };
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
  const id = useId();
  return (
    <section className="panel" aria-labelledby={id}>
      <h2 id={id}>{title}</h2>
      {children}
    </section>
  );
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
function tone(s: string): string {
  if (GOOD.test(s)) return 'ok';
  if (WARN.test(s)) return 'warn';
  if (BAD.test(s)) return 'bad';
  return '';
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
                    <span className={`badge ${tone(String(r[c]))}`}>
                      {tx('status', String(r[c]))}
                    </span>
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

export function useAction(after?: () => void) {
  const { t } = useI18n();
  const [msg, setMsg] = useState<string>();
  const [err, setErr] = useState<string>();
  const [busy, setBusy] = useState(false);
  const run = async (fn: () => Promise<unknown>, ok = t('common.done')): Promise<void> => {
    setBusy(true);
    setErr(undefined);
    setMsg(undefined);
    try {
      await fn();
      setMsg(ok);
      after?.();
    } catch (e) {
      setErr(errText(e));
    } finally {
      setBusy(false);
    }
  };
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
