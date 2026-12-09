const client = require('prom-client');
const config = require('../config');

const register = new client.Registry();
register.setDefaultLabels({ app: 'taskmgr-backend' });

// Node.js process metrics: CPU seconds, resident memory, heap, event-loop lag, GC...
client.collectDefaultMetrics({ register });

// Label values are bounded: method, matched route *pattern* (never the raw URL,
// task ids or user text) and status code.
const httpRequestDuration = new client.Histogram({
  name: 'http_request_duration_seconds',
  help: 'Duration of HTTP requests in seconds',
  labelNames: ['method', 'route', 'status_code'],
  buckets: [0.005, 0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1, 2.5, 5],
  registers: [register]
});

const httpRequestsTotal = new client.Counter({
  name: 'http_requests_total',
  help: 'Total number of HTTP requests',
  labelNames: ['method', 'route', 'status_code'],
  registers: [register]
});

const dbQueryDuration = new client.Histogram({
  name: 'db_query_duration_seconds',
  help: 'Duration of database queries in seconds',
  labelNames: ['operation'],
  buckets: [0.001, 0.005, 0.01, 0.05, 0.1, 0.5, 1, 2],
  registers: [register]
});

const startTime = Date.now();
new client.Gauge({
  name: 'app_uptime_seconds',
  help: 'Seconds since the backend process started',
  registers: [register],
  collect() {
    this.set((Date.now() - startTime) / 1000);
  }
});

const appInfo = new client.Gauge({
  name: 'app_info',
  help: 'Static build information (value is always 1)',
  labelNames: ['version', 'image_tag'],
  registers: [register]
});
appInfo.set({ version: config.deployment.appVersion, image_tag: config.deployment.imageTag || 'unset' }, 1);

const dbUp = new client.Gauge({
  name: 'app_database_up',
  help: '1 if the database answered a check at scrape time, 0 otherwise',
  registers: [register],
  async collect() {
    const { getPool } = require('../config/db');
    try {
      await getPool().query('SELECT 1');
      this.set(1);
    } catch {
      this.set(0);
    }
  }
});

const tasksGauge = new client.Gauge({
  name: 'app_tasks',
  help: 'Current number of tasks per status (read from MySQL at scrape time)',
  labelNames: ['status'],
  registers: [register],
  async collect() {
    // Lazy require avoids a circular dependency at load time.
    const { getPool } = require('../config/db');
    try {
      const [rows] = await getPool().query('SELECT status, COUNT(*) AS count FROM tasks GROUP BY status');
      this.reset();
      for (const s of ['Pending', 'In Progress', 'Completed']) this.set({ status: s }, 0);
      for (const r of rows) this.set({ status: r.status }, Number(r.count));
    } catch {
      // Database unavailable: app_database_up reports it; keep the last values out.
      this.reset();
    }
  }
});

// Express resets req.baseUrl when an error leaves a router, so the mount path is
// captured explicitly (see captureMountPath) while the request is inside it.
function routeLabel(req) {
  if (req.route && req.route.path) return `${req.metricsMountPath || req.baseUrl || ''}${req.route.path}`;
  return 'unmatched';
}

function captureMountPath(req, res, next) {
  req.metricsMountPath = req.baseUrl;
  next();
}

function metricsMiddleware(req, res, next) {
  if (req.path === '/metrics') return next();
  const end = httpRequestDuration.startTimer();
  res.on('finish', () => {
    const labels = { method: req.method, route: routeLabel(req), status_code: String(res.statusCode) };
    httpRequestsTotal.inc(labels);
    end(labels);
  });
  next();
}

module.exports = { register, metricsMiddleware, captureMountPath, dbQueryDuration, dbUp, tasksGauge };
