import { useCallback, useEffect, useState } from 'react';
import { api } from '../api/client';

/** Polls GET /api/health so every page can show real backend connectivity. */
export function useBackendHealth(intervalMs = 15000) {
  const [state, setState] = useState({ online: false, checking: true, lastChecked: null, version: null, error: null });

  const check = useCallback(async () => {
    setState((s) => ({ ...s, checking: true }));
    try {
      const h = await api.health();
      setState({ online: h.status === 'healthy', checking: false, lastChecked: new Date(), version: h.version, error: null });
    } catch (err) {
      setState((s) => ({ ...s, online: false, checking: false, lastChecked: new Date(), error: err.message }));
    }
  }, []);

  useEffect(() => {
    check();
    const id = setInterval(check, intervalMs);
    window.addEventListener('online', check);
    return () => {
      clearInterval(id);
      window.removeEventListener('online', check);
    };
  }, [check, intervalMs]);

  return { ...state, recheck: check };
}
