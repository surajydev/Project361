const mysql = require('mysql2/promise');
const config = require('./index');
const logger = require('../utils/logger');

let pool = null;

function getPool() {
  if (!pool) {
    pool = mysql.createPool({
      host: config.db.host,
      port: config.db.port,
      user: config.db.user,
      password: config.db.password,
      database: config.db.database,
      ssl: config.db.ssl,
      connectionLimit: config.db.connectionLimit,
      connectTimeout: config.db.connectTimeout,
      waitForConnections: true,
      queueLimit: 0,
      // Keep idle pooled connections alive. In Docker Swarm, service traffic goes
      // through the IPVS load balancer, which silently drops TCP connections that
      // are idle for ~15 minutes; the next query on such a connection fails with
      // ECONNRESET. TCP keep-alive probes stop that, and surplus idle connections
      // are closed after a minute.
      enableKeepAlive: true,
      keepAliveInitialDelay: 10000,
      maxIdle: 2,
      idleTimeout: 60000,
      // Return DATE columns as 'YYYY-MM-DD' strings so due dates never shift
      // across time zones between MySQL, Node.js and the browser.
      dateStrings: ['DATE'],
      timezone: 'Z'
    });
  }
  return pool;
}

async function testConnection() {
  try {
    const [rows] = await getPool().query('SELECT 1 AS ok');
    return rows[0].ok === 1;
  } catch (err) {
    logger.warn('Database connectivity check failed', { code: err.code, error: err.message });
    return false;
  }
}

async function closePool() {
  if (pool) {
    const p = pool;
    pool = null;
    await p.end();
  }
}

module.exports = { getPool, testConnection, closePool };
