/**
 * Unit / contract tests that need NO database.
 * The DB is deliberately pointed at a closed port so we can also verify how the
 * API behaves when MySQL is unavailable.
 */
process.env.NODE_ENV = 'test';
process.env.DB_HOST = '127.0.0.1';
process.env.DB_PORT = '1'; // nothing listens here -> ECONNREFUSED
process.env.DB_PASSWORD = 'unused';
process.env.DB_CONNECT_TIMEOUT_MS = '1000';
process.env.LOG_REQUESTS = 'false';
process.env.LOG_LEVEL = 'silent'; // the "database down" errors below are expected

const { describe, it, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { createApp } = require('../src/app');
const { closePool } = require('../src/config/db');
const { parseTaskBody, isValidDateString } = require('../src/middleware/validator');
const { startTestServer } = require('./helpers');

let api;

before(async () => {
  api = await startTestServer(createApp());
});

after(async () => {
  await api.close();
  await closePool();
});

describe('health and infrastructure endpoints', () => {
  it('GET /api/health returns 200 without needing the database', async () => {
    const res = await api.request('GET', '/api/health');
    assert.equal(res.status, 200);
    assert.equal(res.body.status, 'healthy');
    assert.equal(typeof res.body.uptimeSeconds, 'number');
    assert.equal(typeof res.body.version, 'string');
    assert.ok(res.headers['x-served-by']);
  });

  it('GET /metrics exposes Prometheus metrics', async () => {
    await api.request('GET', '/api/health');
    const res = await api.request('GET', '/metrics');
    assert.equal(res.status, 200);
    assert.match(res.headers['content-type'], /text\/plain/);
    assert.match(res.body, /http_requests_total/);
    assert.match(res.body, /process_resident_memory_bytes/);
    assert.match(res.body, /app_uptime_seconds/);
    assert.match(res.body, /app_database_up\{[^}]*\} 0/);
  });

  it('metrics use the route pattern, never raw ids, as label', async () => {
    await api.request('GET', '/api/tasks/987654');
    const res = await api.request('GET', '/metrics');
    assert.ok(!res.body.includes('987654'), 'raw task id must not appear in metric labels');
    assert.match(res.body, /route="\/api\/tasks\/:id"/);
  });

  it('unknown routes return a JSON 404', async () => {
    const res = await api.request('GET', '/api/does-not-exist');
    assert.equal(res.status, 404);
    assert.equal(res.body.success, false);
  });
});

describe('behaviour when the database is unavailable', () => {
  it('GET /api/ready returns 503 and reports the database as unreachable', async () => {
    const res = await api.request('GET', '/api/ready');
    assert.equal(res.status, 503);
    assert.equal(res.body.ready, false);
    assert.equal(res.body.checks.database, 'unreachable');
  });

  it('GET /api/tasks returns 503 with a friendly message (no internals leaked)', async () => {
    const res = await api.request('GET', '/api/tasks');
    assert.equal(res.status, 503);
    assert.equal(res.body.success, false);
    assert.match(res.body.error, /Database is currently unavailable/);
    assert.ok(!/ECONNREFUSED|127\.0\.0\.1/.test(JSON.stringify(res.body)));
  });

  it('GET /api/dashboard/stats returns 503', async () => {
    const res = await api.request('GET', '/api/dashboard/stats');
    assert.equal(res.status, 503);
  });

  it('GET /api/devops/status still answers and marks the database disconnected', async () => {
    const res = await api.request('GET', '/api/devops/status');
    assert.equal(res.status, 200);
    assert.equal(res.body.database.connected, false);
    assert.equal(res.body.integrations.prometheus.configured, false);
    assert.equal(JSON.stringify(res.body).includes('unused'), false, 'password must never be returned');
    assert.equal(res.body.integrations.jenkins.configured, false);
    assert.equal(res.body.integrations.cloudwatch.configured, false);
  });
});

describe('CloudWatch integration links', () => {
  const { cloudWatchStatus } = require('../src/services/systemService');

  it('is not configured without both region and log group', () => {
    assert.equal(cloudWatchStatus('ap-south-1', '').configured, false);
    assert.equal(cloudWatchStatus('', '/taskmgr/app').configured, false);
  });

  it('links to the log group and alarms in the right region', () => {
    const cw = cloudWatchStatus('ap-south-1', '/taskmgr/app');
    assert.equal(cw.configured, true);
    assert.equal(cw.reachable, null, 'CloudWatch is not probed, only linked');
    const [logs, alarms] = cw.links;
    assert.equal(
      logs.url,
      'https://ap-south-1.console.aws.amazon.com/cloudwatch/home?region=ap-south-1#logsV2:log-groups/log-group/$252Ftaskmgr$252Fapp'
    );
    assert.match(alarms.url, /^https:\/\/ap-south-1\.console\.aws\.amazon\.com\/cloudwatch\/home\?region=ap-south-1#alarmsV2:/);
  });
});

describe('request validation (rejected before touching the database)', () => {
  const cases = [
    ['missing title', { description: 'x' }, /Title is required/],
    ['blank title', { title: '   ' }, /Title is required/],
    ['title too long', { title: 'a'.repeat(256) }, /at most 255/],
    ['invalid status', { title: 'T', status: 'Done' }, /Invalid status/],
    ['invalid priority', { title: 'T', priority: 'Urgent' }, /Invalid priority/],
    ['invalid due date', { title: 'T', due_date: '2026-02-30' }, /Due date/],
    ['non-string description', { title: 'T', description: 42 }, /Description must be text/]
  ];
  for (const [name, body, pattern] of cases) {
    it(`POST /api/tasks rejects ${name} with 400`, async () => {
      const res = await api.request('POST', '/api/tasks', body);
      assert.equal(res.status, 400);
      assert.equal(res.body.success, false);
      assert.match(res.body.error, pattern);
    });
  }

  it('rejects malformed JSON with 400', async () => {
    const res = await api.request('POST', '/api/tasks', undefined, { raw: '{"title": ' });
    assert.equal(res.status, 400);
    assert.match(res.body.error, /Malformed JSON/);
  });

  it('rejects non-numeric task ids with 400', async () => {
    for (const path of ['/api/tasks/abc', '/api/tasks/-1', '/api/tasks/0', '/api/tasks/1.5']) {
      const res = await api.request('GET', path);
      assert.equal(res.status, 400, path);
    }
  });

  it('PUT with no updatable fields returns 400', async () => {
    const res = await api.request('PUT', '/api/tasks/1', { unknown: 'x' });
    assert.equal(res.status, 400);
  });

  it('PATCH status rejects an invalid status', async () => {
    const res = await api.request('PATCH', '/api/tasks/1/status', { status: 'Archived' });
    assert.equal(res.status, 400);
  });

  it('rejects invalid list query parameters', async () => {
    for (const q of ['status=Done', 'priority=Urgent', 'sort=password', 'order=sideways', 'limit=0', 'limit=500', 'page=0']) {
      const res = await api.request('GET', `/api/tasks?${q}`);
      assert.equal(res.status, 400, q);
    }
  });
});

describe('validator helpers', () => {
  it('isValidDateString accepts real dates only', () => {
    assert.equal(isValidDateString('2026-12-31'), true);
    assert.equal(isValidDateString('2024-02-29'), true);
    assert.equal(isValidDateString('2026-02-29'), false);
    assert.equal(isValidDateString('31-12-2026'), false);
    assert.equal(isValidDateString('2026-1-1'), false);
  });

  it('parseTaskBody trims and keeps only known fields', () => {
    const clean = parseTaskBody({ title: '  Hello ', priority: 'High', extra: 'drop me' }, { partial: false });
    assert.deepEqual(clean, { title: 'Hello', priority: 'High' });
  });

  it('parseTaskBody converts an empty due date to null (clears it)', () => {
    assert.deepEqual(parseTaskBody({ due_date: '' }, { partial: true }), { due_date: null });
  });
});
