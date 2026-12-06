import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react';

/** One shared clock for every countdown on the page, so they tick together. */
const tickListeners = new Set<() => void>();
let now = Date.now();
let timer: number | null = null;

function ensureTicking(): void {
  if (timer !== null) return;
  timer = window.setInterval(() => {
    now = Date.now();
    for (const l of tickListeners) l();
  }, 1000);
}

export function useNow(): number {
  return useSyncExternalStore(
    (cb) => {
      tickListeners.add(cb);
      ensureTicking();
      return () => {
        tickListeners.delete(cb);
        if (!tickListeners.size && timer !== null) {
          clearInterval(timer);
          timer = null;
        }
      };
    },
    () => now,
  );
}

export interface AsyncState<T> {
  data: T | null;
  error: Error | null;
  loading: boolean;
  reload: () => void;
}

/** Fetches on mount and whenever `deps` change; aborts stale requests. */
export function useAsync<T>(load: (signal: AbortSignal) => Promise<T>, deps: unknown[]): AsyncState<T> {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<Error | null>(null);
  const [loading, setLoading] = useState(true);
  const [nonce, setNonce] = useState(0);
  const loadRef = useRef(load);
  loadRef.current = load;

  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    setError(null);
    loadRef
      .current(controller.signal)
      .then((d) => {
        if (!controller.signal.aborted) setData(d);
      })
      .catch((e: Error) => {
        if (!controller.signal.aborted && e.name !== 'AbortError') setError(e);
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => controller.abort();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [...deps, nonce]);

  const reload = useCallback(() => setNonce((n) => n + 1), []);
  return { data, error, loading, reload };
}

/** Global single-key shortcuts that stay out of the way while typing in a field. */
export function useKeys(bindings: Record<string, (e: KeyboardEvent) => void>, enabled = true): void {
  const ref = useRef(bindings);
  ref.current = bindings;
  useEffect(() => {
    if (!enabled) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      const target = e.target as HTMLElement | null;
      if (target && (target.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName))) {
        if (e.key !== 'Escape') return;
      }
      const fn = ref.current[e.key];
      if (fn) {
        fn(e);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [enabled]);
}

/** Keeps the browser tab honest: a count of calls waiting for a person. */
export function useDocumentTitle(title: string, waiting: number): void {
  useEffect(() => {
    document.title = waiting > 0 ? `(${waiting}) ${title} · Proctor` : `${title} · Proctor`;
  }, [title, waiting]);
}
