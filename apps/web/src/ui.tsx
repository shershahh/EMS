import { useCallback, useEffect, useState, type ReactNode } from 'react';

import { ApiError, type Resp } from './api/client.js';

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
  if (l.loading) return <p className="muted">Loading...</p>;
  if (l.error) return <p className="err">{l.error}</p>;
  return null;
}

export function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section>
      <h2>{title}</h2>
      {children}
    </section>
  );
}

function cell(v: unknown): string {
  if (v === null || v === undefined) return '';
  if (typeof v === 'object') return JSON.stringify(v);
  return String(v);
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
  if (rows.length === 0) return <p className="muted">No rows.</p>;
  const cols = columns ?? Object.keys(rows[0]!).slice(0, 8);
  return (
    <table>
      <thead>
        <tr>
          {cols.map((c) => (
            <th key={c}>{c}</th>
          ))}
          {actions ? <th /> : null}
        </tr>
      </thead>
      <tbody>
        {rows.map((r, i) => (
          <tr key={cell(r['id']) || i}>
            {cols.map((c) => (
              <td key={c}>{cell(r[c])}</td>
            ))}
            {actions ? <td>{actions(r)}</td> : null}
          </tr>
        ))}
      </tbody>
    </table>
  );
}

export function useAction(after?: () => void) {
  const [msg, setMsg] = useState<string>();
  const [err, setErr] = useState<string>();
  const [busy, setBusy] = useState(false);
  const run = async (fn: () => Promise<unknown>, ok = 'Done'): Promise<void> => {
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
      {msg ? <p className="ok">{msg}</p> : null}
      {err ? <p className="err">{err}</p> : null}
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

export function Pager({
  cursor,
  next,
  onCursor,
}: {
  cursor: string | undefined;
  next: string | null | undefined;
  onCursor: (c: string | undefined) => void;
}) {
  return (
    <p>
      <button disabled={!cursor} onClick={() => onCursor(undefined)}>
        First page
      </button>{' '}
      <button disabled={!next} onClick={() => onCursor(next ?? undefined)}>
        Next page
      </button>
    </p>
  );
}
