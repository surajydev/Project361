const config = require('./config');
const logger = require('./utils/logger');
const { createApp } = require('./app');
const { testConnection, closePool } = require('./config/db');
const { migrate } = require('./db/migrate');

const MIGRATION_RETRY_MS = 5000;
let server;
let retryTimer;

/**
 * Applies the schema as soon as the database is reachable. The HTTP server
 * starts immediately regardless, so /api/health works and /api/ready reports
 * 503 until MySQL is available (instead of the container crash-looping).
 */
async function ensureSchema() {
  if (await testConnection()) {
    try {
      await migrate({ seedDemoData: config.seedDemoData });
      logger.info('Database schema is up to date', { host: config.db.host, database: config.db.database });
      return;
    } catch (err) {
      logger.error('Schema migration failed; will retry', { code: err.code, error: err.message });
    }
  } else {
    logger.warn('Database not reachable yet; will retry', { host: config.db.host, retryMs: MIGRATION_RETRY_MS });
  }
  retryTimer = setTimeout(ensureSchema, MIGRATION_RETRY_MS);
}

function start() {
  const app = createApp();
  server = app.listen(config.port, '0.0.0.0', () => {
    logger.info('Backend listening', { port: config.port, environment: config.nodeEnv, version: config.deployment.appVersion });
  });
  // Keep-alive slightly longer than Nginx's upstream keepalive timeout.
  server.keepAliveTimeout = 65000;
  server.headersTimeout = 66000;
  ensureSchema();
}

async function shutdown(signal) {
  logger.info('Shutdown signal received, draining connections', { signal });
  clearTimeout(retryTimer);
  const forceExit = setTimeout(() => {
    logger.error('Forced exit after 10s shutdown timeout');
    process.exit(1);
  }, 10000);
  forceExit.unref();

  if (server) await new Promise((resolve) => server.close(resolve));
  await closePool().catch(() => {});
  logger.info('Shutdown complete');
  process.exit(0);
}

process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('SIGINT', () => shutdown('SIGINT'));
process.on('unhandledRejection', (reason) => {
  logger.error('Unhandled promise rejection', { error: String(reason) });
});

start();
