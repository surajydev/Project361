import { useEffect, useState } from 'react';

/**
 * Tiny hash router: "#/tasks/12?status=Pending" -> { page: 'tasks', id: '12', query: URLSearchParams }.
 * Hash routing survives page refresh with any static file server (no rewrite rules needed).
 */
export function parseHash(hash) {
  const raw = (hash || '').replace(/^#/, '') || '/';
  const [pathPart, queryPart = ''] = raw.split('?');
  const segments = pathPart.split('/').filter(Boolean);
  return {
    page: segments[0] || 'dashboard',
    id: segments[1] || null,
    query: new URLSearchParams(queryPart)
  };
}

export function navigate(path) {
  window.location.hash = path;
}

export function useHashRoute() {
  const [route, setRoute] = useState(() => parseHash(window.location.hash));
  useEffect(() => {
    const onChange = () => setRoute(parseHash(window.location.hash));
    window.addEventListener('hashchange', onChange);
    return () => window.removeEventListener('hashchange', onChange);
  }, []);
  return route;
}
