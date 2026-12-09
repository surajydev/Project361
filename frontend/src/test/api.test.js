import { describe, it, expect, vi } from 'vitest';
import { api, ApiError } from '../api/client';
import { mockFetch } from './fetchMock';

describe('api client', () => {
  it('builds list queries and omits empty parameters', async () => {
    const { calls } = mockFetch({ 'GET /api/tasks': { body: { success: true, tasks: [], pagination: {} } } });
    await api.listTasks({ status: 'Pending', search: '', page: 2, limit: 10 });
    expect(calls[0].url).toBe('/api/tasks?status=Pending&page=2&limit=10');
  });

  it('surfaces the server error message and status', async () => {
    mockFetch({ 'POST /api/tasks': { status: 400, body: { success: false, error: 'Title is required.', details: [{ field: 'title' }] } } });
    const err = await api.createTask({}).catch((e) => e);
    expect(err).toBeInstanceOf(ApiError);
    expect(err.status).toBe(400);
    expect(err.message).toBe('Title is required.');
    expect(err.details[0].field).toBe('title');
  });

  it('reports an unreachable backend as a network error with status 0', async () => {
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new TypeError('Failed to fetch')));
    const err = await api.health().catch((e) => e);
    expect(err.status).toBe(0);
    expect(err.message).toMatch(/Cannot reach the backend API/);
  });

  it('explains proxy errors (502) without a JSON body', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response('<html>Bad Gateway</html>', { status: 502 })));
    const err = await api.dashboardStats().catch((e) => e);
    expect(err.status).toBe(502);
    expect(err.message).toMatch(/reverse proxy could not reach the backend/);
  });
});
