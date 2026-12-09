import { vi } from 'vitest';

/**
 * Installs a fetch mock routed by "METHOD path" (query string ignored).
 * Each handler returns { status, body } or a function(url, init) returning it.
 */
export function mockFetch(routes) {
  const calls = [];
  const fn = vi.fn(async (url, init = {}) => {
    const method = (init.method || 'GET').toUpperCase();
    const path = String(url).split('?')[0];
    calls.push({ method, url: String(url), body: init.body ? JSON.parse(init.body) : undefined });
    const handler = routes[`${method} ${path}`];
    if (!handler) return new Response(JSON.stringify({ success: false, error: `No mock for ${method} ${path}` }), { status: 404 });
    const { status = 200, body, headers = {} } = typeof handler === 'function' ? handler(String(url), init) : handler;
    return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json', ...headers } });
  });
  vi.stubGlobal('fetch', fn);
  return { fn, calls };
}

export const sampleTask = (over = {}) => ({
  id: 1,
  title: 'Write the Jenkinsfile',
  description: 'Declarative pipeline',
  status: 'Pending',
  priority: 'High',
  due_date: '2099-01-10',
  created_at: '2026-12-01T10:00:00.000Z',
  updated_at: '2026-12-01T10:00:00.000Z',
  ...over
});
