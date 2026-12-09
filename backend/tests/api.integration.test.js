/**
 * Integration tests against a REAL, ISOLATED MySQL database.
 *
 * Configure with TEST_DB_HOST / TEST_DB_PORT / TEST_DB_USER / TEST_DB_PASSWORD / TEST_DB_NAME.
 * Safety: the database name MUST end in "_test" and the tests only ever delete
 * rows they can see in that database. Real data in task_db is never touched.
 *
 * - `npm test`              : skipped (and reported as skipped) when TEST_DB_HOST is not set.
 * - `npm run test:integration`: FAILS when TEST_DB_HOST is not set (used by Jenkins).
 *
 * Start a throwaway test database locally with:
 *   docker compose -f docker-compose.test.yml up -d
 */
const { describe, it, before, after } = require('node:test');
const assert = require('node:assert/strict');

const dbHost = process.env.TEST_DB_HOST;
const dbName = process.env.TEST_DB_NAME || 'task_db_test';
const required = process.env.npm_lifecycle_event === 'test:integration' || process.env.REQUIRE_INTEGRATION_TESTS === 'true';

if (!dbHost && required) {
  throw new Error('Integration tests are required but TEST_DB_HOST is not set. Start the test DB: docker compose -f docker-compose.test.yml up -d');
}
if (dbHost && !dbName.endsWith('_test')) {
  throw new Error(`Refusing to run destructive tests against "${dbName}": the test database name must end with "_test".`);
}

process.env.NODE_ENV = 'test';
process.env.LOG_REQUESTS = 'false';
if (dbHost) {
  process.env.DB_HOST = dbHost;
  process.env.DB_PORT = process.env.TEST_DB_PORT || '3306';
  process.env.DB_USER = process.env.TEST_DB_USER || 'taskuser_test';
  process.env.DB_PASSWORD = process.env.TEST_DB_PASSWORD || '';
  process.env.DB_NAME = dbName;
}

const skip = dbHost ? false : 'TEST_DB_HOST not set - integration tests skipped (run `npm run test:integration` with a test DB)';

describe('Task API integration (MySQL)', { skip }, () => {
  let api;
  let getPool;
  let closePool;

  before(async () => {
    const { createApp } = require('../src/app');
    ({ getPool, closePool } = require('../src/config/db'));
    const { migrate } = require('../src/db/migrate');
    const { startTestServer } = require('./helpers');

    // Wait up to ~60s for the test DB (it may still be starting in CI).
    let lastErr;
    for (let i = 0; i < 30; i++) {
      try {
        await migrate({ seedDemoData: false });
        lastErr = null;
        break;
      } catch (err) {
        lastErr = err;
        await new Promise((r) => setTimeout(r, 2000));
      }
    }
    if (lastErr) throw lastErr;

    await getPool().query('DELETE FROM tasks'); // isolated *_test database only
    api = await startTestServer(createApp());
  });

  after(async () => {
    if (api) await api.close();
    if (closePool) await closePool();
  });

  let createdId;

  it('GET /api/ready reports the database as connected', async () => {
    const res = await api.request('GET', '/api/ready');
    assert.equal(res.status, 200);
    assert.equal(res.body.checks.database, 'connected');
  });

  it('POST /api/tasks creates a task with defaults', async () => {
    const res = await api.request('POST', '/api/tasks', { title: '  Integration task  ', description: 'from tests', due_date: '2030-01-15' });
    assert.equal(res.status, 201);
    assert.equal(res.body.task.title, 'Integration task');
    assert.equal(res.body.task.status, 'Pending');
    assert.equal(res.body.task.priority, 'Medium');
    assert.equal(res.body.task.due_date, '2030-01-15', 'DATE must round-trip without timezone shift');
    assert.ok(res.body.task.created_at);
    assert.equal(res.headers.location, `/api/tasks/${res.body.task.id}`);
    createdId = res.body.task.id;
  });

  it('GET /api/tasks/:id retrieves the task', async () => {
    const res = await api.request('GET', `/api/tasks/${createdId}`);
    assert.equal(res.status, 200);
    assert.equal(res.body.task.id, createdId);
  });

  it('GET /api/tasks lists tasks with pagination metadata', async () => {
    await api.request('POST', '/api/tasks', { title: 'Second', priority: 'High', status: 'In Progress' });
    await api.request('POST', '/api/tasks', { title: 'Overdue one', priority: 'Low', due_date: '2020-01-01' });
    const res = await api.request('GET', '/api/tasks?limit=2&page=1');
    assert.equal(res.status, 200);
    assert.equal(res.body.tasks.length, 2);
    assert.deepEqual(res.body.pagination, { page: 1, limit: 2, total: 3, totalPages: 2 });
  });

  it('supports filtering, search and sorting', async () => {
    let res = await api.request('GET', '/api/tasks?status=In%20Progress');
    assert.deepEqual(res.body.tasks.map((t) => t.title), ['Second']);

    res = await api.request('GET', '/api/tasks?search=integration');
    assert.equal(res.body.tasks.length, 1);

    res = await api.request('GET', '/api/tasks?search=%25'); // literal "%" must not match everything
    assert.equal(res.body.tasks.length, 0);

    res = await api.request('GET', '/api/tasks?sort=priority&order=desc');
    assert.deepEqual(res.body.tasks.map((t) => t.priority), ['High', 'Medium', 'Low']);

    res = await api.request('GET', '/api/tasks?overdue=true');
    assert.deepEqual(res.body.tasks.map((t) => t.title), ['Overdue one']);
  });

  it('PUT /api/tasks/:id updates only supplied fields', async () => {
    const res = await api.request('PUT', `/api/tasks/${createdId}`, { title: 'Renamed', priority: 'High', due_date: '' });
    assert.equal(res.status, 200);
    assert.equal(res.body.task.title, 'Renamed');
    assert.equal(res.body.task.priority, 'High');
    assert.equal(res.body.task.description, 'from tests');
    assert.equal(res.body.task.due_date, null);
  });

  it('PATCH /api/tasks/:id/status changes the status', async () => {
    const res = await api.request('PATCH', `/api/tasks/${createdId}/status`, { status: 'Completed' });
    assert.equal(res.status, 200);
    assert.equal(res.body.task.status, 'Completed');
  });

  it('GET /api/dashboard/stats returns real aggregate counts', async () => {
    const res = await api.request('GET', '/api/dashboard/stats');
    assert.equal(res.status, 200);
    const s = res.body.stats;
    assert.equal(s.total, 3);
    assert.equal(s.completed, 1);
    assert.equal(s.inProgress, 1);
    assert.equal(s.pending, 1);
    assert.equal(s.overdue, 1);
    assert.equal(s.recentTasks.length, 3);
  });

  it('DELETE /api/tasks/:id removes the task', async () => {
    const res = await api.request('DELETE', `/api/tasks/${createdId}`);
    assert.equal(res.status, 200);
    const after = await api.request('GET', `/api/tasks/${createdId}`);
    assert.equal(after.status, 404);
  });

  it('returns 404 for nonexistent tasks on every operation', async () => {
    const id = 2147483000;
    assert.equal((await api.request('GET', `/api/tasks/${id}`)).status, 404);
    assert.equal((await api.request('PUT', `/api/tasks/${id}`, { title: 'x' })).status, 404);
    assert.equal((await api.request('PATCH', `/api/tasks/${id}/status`, { status: 'Pending' })).status, 404);
    assert.equal((await api.request('DELETE', `/api/tasks/${id}`)).status, 404);
  });

  it('metrics report task counts from the database', async () => {
    const res = await api.request('GET', '/metrics');
    assert.match(res.body, /app_database_up\{[^}]*\} 1/);
    assert.match(res.body, /app_tasks\{status="In Progress"[^}]*\} 1/);
  });
});
