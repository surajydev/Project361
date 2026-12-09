const fs = require('node:fs');
const dotenv = require('dotenv');

dotenv.config();

/**
 * Reads a secret either from an environment variable or from a file whose path
 * is given in `<NAME>_FILE` (Docker / Swarm secrets convention).
 */
function readSecret(name) {
  const filePath = process.env[`${name}_FILE`];
  if (filePath) {
    try {
      return fs.readFileSync(filePath, 'utf8').trim();
    } catch (err) {
      throw new Error(`Unable to read secret file for ${name}: ${err.message}`, { cause: err });
    }
  }
  return process.env[name] || '';
}

function toInt(value, fallback) {
  const n = parseInt(value, 10);
  return Number.isNaN(n) ? fallback : n;
}

function toBool(value) {
  return ['1', 'true', 'yes', 'on'].includes(String(value || '').toLowerCase());
}

/**
 * TLS for MySQL (e.g. AWS RDS). DB_SSL=true enables verified TLS. For RDS,
 * download Amazon's CA bundle (global-bundle.pem) and point DB_SSL_CA_FILE to it,
 * because Node.js does not trust the RDS root CA by default.
 */
function buildSsl() {
  if (!toBool(process.env.DB_SSL)) return undefined;
  const ssl = { rejectUnauthorized: true, minVersion: 'TLSv1.2' };
  if (process.env.DB_SSL_CA_FILE) {
    try {
      ssl.ca = fs.readFileSync(process.env.DB_SSL_CA_FILE, 'utf8');
    } catch (err) {
      throw new Error(`Unable to read DB_SSL_CA_FILE: ${err.message}`, { cause: err });
    }
  }
  return ssl;
}

const config = {
  port: toInt(process.env.PORT, 5000),
  nodeEnv: process.env.NODE_ENV || 'development',
  corsOrigin: process.env.CORS_ORIGIN || '',
  rateLimitPerMinute: toInt(process.env.RATE_LIMIT_PER_MINUTE, 300),
  seedDemoData: toBool(process.env.SEED_DEMO_DATA),
  logRequests: process.env.LOG_REQUESTS !== 'false',

  // Deployment metadata injected by Jenkins / docker compose. "unset" means the
  // value was not provided by any pipeline, and the UI says so.
  deployment: {
    appVersion: process.env.APP_VERSION || '1.0.0',
    gitCommit: process.env.GIT_COMMIT || '',
    buildNumber: process.env.BUILD_NUMBER || '',
    imageTag: process.env.IMAGE_TAG || '',
    deployedAt: process.env.DEPLOYED_AT || '',
    deployedBy: process.env.DEPLOYED_BY || '',
    platform: process.env.DEPLOY_PLATFORM || ''
  },

  // Optional monitoring links shown on the DevOps page. Internal URLs are used
  // by the backend to probe reachability; public URLs are what the browser opens.
  monitoring: {
    prometheusInternalUrl: process.env.PROMETHEUS_INTERNAL_URL || '',
    prometheusPublicUrl: process.env.PROMETHEUS_PUBLIC_URL || '',
    grafanaInternalUrl: process.env.GRAFANA_INTERNAL_URL || '',
    grafanaPublicUrl: process.env.GRAFANA_PUBLIC_URL || '',
    jenkinsPublicUrl: process.env.JENKINS_PUBLIC_URL || '',
    jenkinsInternalUrl: process.env.JENKINS_INTERNAL_URL || ''
  },

  aws: {
    region: process.env.AWS_REGION || '',
    cloudWatchLogGroup: process.env.CLOUDWATCH_LOG_GROUP || ''
  },

  db: {
    host: process.env.DB_HOST || 'localhost',
    port: toInt(process.env.DB_PORT, 3306),
    user: process.env.DB_USER || 'taskuser',
    password: readSecret('DB_PASSWORD'),
    database: process.env.DB_NAME || 'task_db',
    ssl: buildSsl(),
    connectionLimit: toInt(process.env.DB_CONNECTION_LIMIT, 10),
    connectTimeout: toInt(process.env.DB_CONNECT_TIMEOUT_MS, 5000)
  }
};

module.exports = config;
