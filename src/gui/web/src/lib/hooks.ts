import { useCallback, useEffect, useRef, useState } from 'react';
import { api } from './api';
import { useStore } from './store';

/** GET a JSON endpoint; refetches on demand and whenever the pipeline emits a relevant event. */
export function useApi<T>(url: string | null, opts: { refreshOn?: RegExp; intervalMs?: number } = {}) {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const reload = useCallback(async () => {
    if (!url) return;
    setLoading(true);
    try {
      setData(await api.get<T>(url));
      setError(null);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setLoading(false);
    }
  }, [url]);
  useEffect(() => {
    reload();
  }, [reload]);
  // Re-fetch (debounced) when matching events stream in.
  const timer = useRef<number | null>(null);
  useEffect(() => {
    if (!opts.refreshOn) return;
    let lastLen = useStore.getState().logs.length;
    return useStore.subscribe((s) => {
      if (s.logs.length === lastLen) return;
      const fresh = s.logs.slice(lastLen);
      lastLen = s.logs.length;
      if (fresh.some((l) => opts.refreshOn!.test(l.msg) || opts.refreshOn!.test(l.scope))) {
        if (timer.current) clearTimeout(timer.current);
        timer.current = window.setTimeout(reload, 600);
      }
    });
  }, [opts.refreshOn, reload]);
  useEffect(() => {
    if (!opts.intervalMs) return;
    const i = setInterval(reload, opts.intervalMs);
    return () => clearInterval(i);
  }, [opts.intervalMs, reload]);
  return { data, error, loading, reload, setData };
}

export function useNow(active: boolean, ms = 1000) {
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    if (!active) return;
    const i = setInterval(() => setNow(Date.now()), ms);
    return () => clearInterval(i);
  }, [active, ms]);
  return now;
}

export type AnyConfig = Record<string, any>;
export function useConfig() {
  const r = useApi<{ config: AnyConfig; defaults: AnyConfig | null }>('/api/config');
  const save = async (config: AnyConfig) => {
    await api.put('/api/config', config);
    await r.reload();
  };
  return { ...r, config: r.data?.config ?? null, defaults: r.data?.defaults ?? null, save };
}
