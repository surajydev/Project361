const os = require('node:os');
const config = require('../config');
const { testConnection } = require('../config/db');

const startedAt = new Date();

function uptimeSeconds() {
  return Math.floor((Date.now() - startedAt.getTime()) / 1000);
}

/** Probes an internal URL with a short timeout. Returns a status object, never throws. */
async function probe(url, timeoutMs = 1500) {
  if (!url) return { configured: false, reachable: null };
  const started = Date.now();
  try {
    const res = await fetch(url, { signal: AbortSignal.timeout(timeoutMs) });
    return { configured: true, reachable: res.ok, httpStatus: res.status, latencyMs: Date.now() - started };
  } catch (err) {
    return { configured: true, reachable: false, error: err.name === 'TimeoutError' ? 'timeout' : 'unreachable' };
  }
}

function health() {
  return {
    status: 'healthy',
    service: 'taskmgr-backend',
    version: config.deployment.appVersion,
    environment: config.nodeEnv,
    uptimeSeconds: uptimeSeconds(),
    timestamp: new Date().toISOString()
  };
}

async function readiness() {
  const databaseConnected = await testConnection();
  return {
    ready: databaseConnected,
    status: databaseConnected ? 'ready' : 'not_ready',
    checks: { database: databaseConnected ? 'connected' : 'unreachable' },
    timestamp: new Date().toISOString()
  };
}

/**
 * Everything the DevOps page shows. Values that were not provided by a real
 * pipeline or integration are returned as null with `configured: false`, so
 * the UI can say "not configured" instead of inventing data.
 */
async function devopsStatus() {
  const d = config.deployment;
  const m = config.monitoring;
  const [databaseConnected, prometheus, grafana, jenkinsProbe] = await Promise.all([
    testConnection(),
    probe(m.prometheusInternalUrl ? `${m.prometheusInternalUrl.replace(/\/$/, '')}/-/ready` : ''),
    probe(m.grafanaInternalUrl ? `${m.grafanaInternalUrl.replace(/\/$/, '')}/api/health` : ''),
    // /login answers 200 without credentials, so it works with security enabled.
    probe(m.jenkinsInternalUrl ? `${m.jenkinsInternalUrl.replace(/\/$/, '')}/login` : '')
  ]);
  // A public URL alone means "link only"; an internal URL adds a real reachability check.
  const jenkins = m.jenkinsInternalUrl
    ? jenkinsProbe
    : { configured: Boolean(m.jenkinsPublicUrl), reachable: null };
  const mem = process.memoryUsage();

  return {
    service: 'taskmgr-backend',
    generatedAt: new Date().toISOString(),
    runtime: {
      version: d.appVersion,
      environment: config.nodeEnv,
      nodeVersion: process.version,
      hostname: os.hostname(), // container ID in Docker; shows which replica answered
      pid: process.pid,
      startedAt: startedAt.toISOString(),
      uptimeSeconds: uptimeSeconds(),
      memoryRssMB: Math.round(mem.rss / 1048576),
      heapUsedMB: Math.round(mem.heapUsed / 1048576)
    },
    database: {
      connected: databaseConnected,
      engine: 'MySQL',
      host: config.db.host,
      name: config.db.database,
      tls: Boolean(config.db.ssl)
    },
    deployment: {
      configured: Boolean(d.buildNumber || d.imageTag || d.gitCommit),
      gitCommit: d.gitCommit || null,
      buildNumber: d.buildNumber || null,
      imageTag: d.imageTag || null,
      deployedAt: d.deployedAt || null,
      deployedBy: d.deployedBy || null,
      platform: d.platform || null
    },
    integrations: {
      metricsEndpoint: { configured: true, path: '/metrics' },
      prometheus: { ...prometheus, publicUrl: m.prometheusPublicUrl || null },
      grafana: { ...grafana, publicUrl: m.grafanaPublicUrl || null },
      jenkins: { ...jenkins, publicUrl: m.jenkinsPublicUrl || null },
      cloudwatch: cloudWatchStatus(config.aws.region, config.aws.cloudWatchLogGroup)
    }
  };
}

/**
 * CloudWatch has no unauthenticated health endpoint to probe, so the card is
 * "configured" (not "reachable") and links straight to the AWS console pages
 * for the log group and the alarms. The console asks the viewer to sign in.
 */
function cloudWatchStatus(region, logGroup) {
  if (!region || !logGroup) return { configured: false, reachable: null, region: region || null, logGroup: logGroup || null };
  const base = `https://${region}.console.aws.amazon.com/cloudwatch/home?region=${region}`;
  // The console's hash router expects "/" in the log group name as "$252F".
  const encodedGroup = encodeURIComponent(logGroup).replace(/%/g, '$25');
  return {
    configured: true,
    reachable: null,
    region,
    logGroup,
    links: [
      { label: 'Open log group', url: `${base}#logsV2:log-groups/log-group/${encodedGroup}` },
      { label: 'Open alarms', url: `${base}#alarmsV2:` }
    ]
  };
}

module.exports = { health, readiness, devopsStatus, cloudWatchStatus };
