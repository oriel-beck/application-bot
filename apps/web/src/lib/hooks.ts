'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { ApiError, get } from './api';

/** GET a path and keep the result; `reload()` fetches it again. A null path fetches nothing. */
export function useApi<T>(path: string | null) {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<ApiError | null>(null);
  const [loading, setLoading] = useState(path !== null);
  const pathRef = useRef(path);
  pathRef.current = path;

  const load = useCallback(async (signal?: AbortSignal) => {
    const current = pathRef.current;
    if (current === null) return;
    setLoading(true);
    try {
      const result = await get<T>(current, signal);
      if (pathRef.current === current) {
        setData(result);
        setError(null);
      }
    } catch (err) {
      if (signal?.aborted) return;
      if (pathRef.current === current) {
        setError(
          err instanceof ApiError
            ? err
            : new ApiError(0, 'network', 'Can’t reach the server. Check your connection and try again.')
        );
      }
    } finally {
      if (!signal?.aborted && pathRef.current === current) setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (path === null) {
      setData(null);
      setLoading(false);
      return;
    }
    const controller = new AbortController();
    void load(controller.signal);
    return () => controller.abort();
  }, [path, load]);

  return { data, error, loading, reload: () => load(), setData };
}

/** A value that follows `value` after it stops changing for `ms`. */
export function useDebounced<T>(value: T, ms = 300): T {
  const [debounced, setDebounced] = useState(value);
  useEffect(() => {
    const timer = setTimeout(() => setDebounced(value), ms);
    return () => clearTimeout(timer);
  }, [value, ms]);
  return debounced;
}
