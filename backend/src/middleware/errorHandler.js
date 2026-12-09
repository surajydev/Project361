const logger = require('../utils/logger');

// MySQL / network error codes that mean "the database is not reachable".
const DB_UNAVAILABLE_CODES = new Set([
  'ECONNREFUSED', 'ECONNRESET', 'ETIMEDOUT', 'ENOTFOUND', 'EAI_AGAIN', 'EHOSTUNREACH',
  'PROTOCOL_CONNECTION_LOST', 'ER_ACCESS_DENIED_ERROR', 'ER_BAD_DB_ERROR', 'ER_NO_SUCH_TABLE',
  'ER_CON_COUNT_ERROR', 'POOL_CLOSED'
]);

function notFound(req, res) {
  res.status(404).json({ success: false, error: `Route not found: ${req.method} ${req.path}` });
}

function errorHandler(err, req, res, next) {
  // Malformed JSON from express.json()
  if (err.type === 'entity.parse.failed') {
    return res.status(400).json({ success: false, error: 'Malformed JSON in request body.' });
  }
  if (err.type === 'entity.too.large') {
    return res.status(413).json({ success: false, error: 'Request body too large.' });
  }
  if (err.expose && err.status && err.status < 500) {
    return res.status(err.status).json({ success: false, error: err.message, details: err.details });
  }
  if (err.code && DB_UNAVAILABLE_CODES.has(err.code)) {
    logger.error('Database unavailable', { code: err.code, method: req.method, path: req.path });
    return res.status(503).json({
      success: false,
      error: 'Database is currently unavailable. Please try again shortly.'
    });
  }

  // Unknown failure: log details server-side, return a generic message.
  logger.error('Unhandled error', { method: req.method, path: req.path, code: err.code, error: err.message, stack: err.stack });
  res.status(500).json({ success: false, error: 'Internal server error.' });
}

module.exports = { notFound, errorHandler, DB_UNAVAILABLE_CODES };
