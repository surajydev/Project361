/**
 * API client. The base URL defaults to the same-origin path "/api", which works
 * behind the Nginx reverse proxy (Compose / Swarm / EC2) and with the Vite dev
 * proxy. Set VITE_API_BASE_URL at build time only if the API lives elsewhere.
 */
export const API_BASE_URL = (import.meta.env.VITE_API_BASE_URL || '/api').replace(/\/$/, '');

export class ApiError extends Error {
  constructor(message, { status = 0, details } = {}) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.details = details;
  }
}

const NETWORK_MESSAGE = 'Cannot reach the backend API. Check that the backend service is running.';

async function request(path, { method = 'GET', body, signal } = {}) {
  let response;
  try {
    response = await fetch(`${API_BASE_URL}${path}`, {
      method,
      signal,
      headers: body !== undefined ? { 'Content-Type': 'application/json' } : undefined,
      body: body !== undefined ? JSON.stringify(body) : undefined
    });
  } catch (err) {
    if (err.name === 'AbortError') throw err;
    throw new ApiError(NETWORK_MESSAGE, { status: 0 });
  }

  let data = null;
  const text = await response.text();
  if (text) {
    try {
      data = JSON.parse(text);
    } catch {
      data = null;
    }
  }

  if (!response.ok) {
    let message = data?.error;
    if (!message) {
      message =
        response.status === 502 || response.status === 504
          ? 'The reverse proxy could not reach the backend service.'
          : `Request failed with HTTP ${response.status}.`;
    }
    throw new ApiError(message, { status: response.status, details: data?.details });
  }
  return { data, headers: response.headers, status: response.status };
}

function toQuery(params) {
  const qs = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) {
    if (v !== undefined && v !== null && v !== '') qs.set(k, String(v));
  }
  const s = qs.toString();
  return s ? `?${s}` : '';
}

export const api = {
  health: (opts) => request('/health', opts).then((r) => r.data),
  healthRaw: (opts) => request('/health', opts),
  ready: (opts) => request('/ready', opts),
  devopsStatus: (opts) => request('/devops/status', opts),
  dashboardStats: (opts) => request('/dashboard/stats', opts).then((r) => r.data.stats),
  listTasks: (params, opts) => request(`/tasks${toQuery(params)}`, opts).then((r) => r.data),
  getTask: (id, opts) => request(`/tasks/${id}`, opts).then((r) => r.data.task),
  createTask: (task) => request('/tasks', { method: 'POST', body: task }).then((r) => r.data.task),
  updateTask: (id, task) => request(`/tasks/${id}`, { method: 'PUT', body: task }).then((r) => r.data.task),
  updateStatus: (id, status) => request(`/tasks/${id}/status`, { method: 'PATCH', body: { status } }).then((r) => r.data.task),
  deleteTask: (id) => request(`/tasks/${id}`, { method: 'DELETE' }).then((r) => r.data)
};

/** Notifies other views (e.g. the dashboard) that task data changed. */
export function emitTasksChanged() {
  window.dispatchEvent(new Event('tasks:changed'));
}
