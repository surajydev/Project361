const logger = require('../utils/logger');

const QUIET_PATHS = new Set(['/api/health', '/metrics']);

// Logs method, path (no query string, which may contain search text), status and duration.
function requestLogger(req, res, next) {
  const start = process.hrtime.bigint();
  res.on('finish', () => {
    if (QUIET_PATHS.has(req.path)) return;
    const durationMs = Number(process.hrtime.bigint() - start) / 1e6;
    logger.info('request', {
      method: req.method,
      path: req.path,
      status: res.statusCode,
      durationMs: Math.round(durationMs * 10) / 10
    });
  });
  next();
}

module.exports = requestLogger;
