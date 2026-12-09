const os = require('node:os');
const express = require('express');
const cors = require('cors');
const rateLimit = require('express-rate-limit');

const config = require('./config');
const taskRoutes = require('./routes/tasks');
const taskController = require('./controllers/taskController');
const system = require('./controllers/systemController');
const asyncHandler = require('./utils/asyncHandler');
const requestLogger = require('./middleware/requestLogger');
const { metricsMiddleware, captureMountPath } = require('./middleware/metrics');
const { notFound, errorHandler } = require('./middleware/errorHandler');

function createApp() {
  const app = express();

  app.disable('x-powered-by');
  // Behind Nginx (one proxy hop): use X-Forwarded-For for client IPs / rate limiting.
  app.set('trust proxy', 1);

  // Identifies which container answered; useful to see Swarm load balancing.
  const hostname = os.hostname();
  app.use((req, res, next) => {
    res.set('X-Served-By', hostname);
    next();
  });

  if (config.corsOrigin) {
    // Only needed when the UI is served from a different origin than the API.
    app.use(cors({ origin: config.corsOrigin.split(',').map((o) => o.trim()) }));
  }

  app.use(express.json({ limit: '100kb' }));
  app.use(metricsMiddleware);
  if (config.logRequests) app.use(requestLogger);

  // Infrastructure endpoints (not rate-limited: used by Docker, Nginx, Prometheus).
  app.get('/api/health', system.health);
  app.get('/api/ready', asyncHandler(system.ready));
  app.get('/metrics', asyncHandler(system.metrics));

  // Public API endpoints are rate limited per client IP.
  const limiter = rateLimit({
    windowMs: 60 * 1000,
    limit: config.rateLimitPerMinute,
    standardHeaders: 'draft-7',
    legacyHeaders: false,
    message: { success: false, error: 'Too many requests. Please slow down and try again in a minute.' }
  });

  app.use('/api', limiter);
  app.get('/api/devops/status', asyncHandler(system.devopsStatus));
  app.get('/api/dashboard/stats', asyncHandler(taskController.stats));
  app.use('/api/tasks', captureMountPath, taskRoutes);

  app.use(notFound);
  app.use(errorHandler);
  return app;
}

module.exports = { createApp };
