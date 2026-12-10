import { useCallback, useEffect, useState } from 'react';
import { RefreshCw, Server, Database, GitCommit, Gauge, ExternalLink, Network, Play } from 'lucide-react';
import { api, API_BASE_URL } from '../api/client';
import { Loading, ErrorState } from '../components/StateViews';
import { StatePill } from '../components/Badges';
import { formatDateTime, formatDuration } from '../utils/format';

function Row({ label, children, mono }) {
  return (
    <div className="kv-row">
      <dt>{label}</dt>
      <dd className={mono ? 'mono' : undefined}>{children ?? <span className="muted">Not provided</span>}</dd>
    </div>
  );
}

function integrationState(i) {
  if (!i.configured) return ['off', 'Not configured'];
  if (i.reachable === true) return ['ok', 'Reachable'];
  if (i.reachable === false) return ['down', 'Unreachable'];
  // Configured with console links but no probe-able health endpoint (CloudWatch).
  if (i.links?.length) return ['info', 'Configured'];
  return ['warn', 'Link only'];
}

function IntegrationCard({ name, info, description, howTo, extra }) {
  const [state, label] = integrationState(info);
  return (
    <div className="integration">
      <div className="integration-head">
        <strong>{name}</strong>
        <StatePill state={state}>{label}</StatePill>
      </div>
      <p className="muted small">{description}</p>
      {extra}
      {info.publicUrl && (
        <a className="link small" href={info.publicUrl} target="_blank" rel="noreferrer">
          Open {name} <ExternalLink size={13} aria-hidden="true" />
        </a>
      )}
      {info.links?.map((l) => (
        <a key={l.url} className="link small" href={l.url} target="_blank" rel="noreferrer">
          {l.label} <ExternalLink size={13} aria-hidden="true" />
        </a>
      ))}
      {!info.configured && <p className="small hint">{howTo}</p>}
    </div>
  );
}

/** Calls an endpoint and records real status code and latency. */
async function timedCheck(fn) {
  const started = performance.now();
  try {
    const res = await fn();
    return { ok: true, status: res.status, ms: Math.round(performance.now() - started) };
  } catch (err) {
    return { ok: false, status: err.status || 0, ms: Math.round(performance.now() - started), error: err.message };
  }
}

export default function DevOpsPage() {
  const [status, setStatus] = useState(null);
  const [error, setError] = useState(null);
  const [loading, setLoading] = useState(true);
  const [checks, setChecks] = useState(null);
  const [lb, setLb] = useState(null);
  const [lbRunning, setLbRunning] = useState(false);

  const refresh = useCallback(async () => {
    setLoading(true);
    try {
      const health = await timedCheck(() => api.healthRaw());
      const ready = await timedCheck(() => api.ready());
      let statusRes;
      const statusCheck = await timedCheck(async () => {
        statusRes = await api.devopsStatus();
        return statusRes;
      });
      setChecks({ health, ready, status: statusCheck, at: new Date() });
      if (!statusRes) throw new Error(statusCheck.error || 'Status endpoint failed');
      setStatus(statusRes.data);
      setError(null);
    } catch (err) {
      setError(err);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    refresh();
  }, [refresh]);

  async function runLoadBalanceProbe() {
    setLbRunning(true);
    const counts = {};
    let failures = 0;
    for (let i = 0; i < 12; i++) {
      try {
        const res = await fetch(`${API_BASE_URL}/health`, { cache: 'no-store' });
        const who = res.headers.get('X-Served-By') || 'unknown';
        counts[who] = (counts[who] || 0) + 1;
      } catch {
        failures++;
      }
    }
    setLb({ counts, failures, at: new Date() });
    setLbRunning(false);
  }

  const r = status?.runtime;
  const db = status?.database;
  const dep = status?.deployment;
  const integ = status?.integrations;

  return (
    <div className="page">
      <header className="page-header">
        <div>
          <h1>DevOps Status</h1>
          <p className="muted">Live data from the backend&apos;s status endpoints. Anything not configured is shown as such, never simulated.</p>
        </div>
        <button className="btn btn-secondary" onClick={refresh} disabled={loading}>
          <RefreshCw size={16} className={loading ? 'spin' : ''} aria-hidden="true" /> Refresh
        </button>
      </header>

      {checks && (
        <section className="card">
          <h2 className="card-title">Live endpoint checks</h2>
          <div className="check-grid">
            {[
              ['GET /api/health', checks.health, 'Liveness (Docker HEALTHCHECK)'],
              ['GET /api/ready', checks.ready, 'Readiness (includes MySQL)'],
              ['GET /api/devops/status', checks.status, 'Runtime and integration status']
            ].map(([name, c, desc]) => (
              <div key={name} className="check">
                <code>{name}</code>
                <StatePill state={c.ok ? 'ok' : 'down'}>{c.status ? `HTTP ${c.status}` : 'No response'}</StatePill>
                <span className="muted small">
                  {desc} · {c.ms} ms
                </span>
              </div>
            ))}
          </div>
          <p className="muted small">Checked {formatDateTime(checks.at)} from this browser.</p>
        </section>
      )}

      {error && !status ? (
        <div className="card">
          <ErrorState title="Backend status unavailable" message={error.message} onRetry={refresh} />
        </div>
      ) : !status ? (
        <div className="card">
          <Loading label="Loading DevOps status…" />
        </div>
      ) : (
        <>
          <section className="info-grid">
            <div className="card">
              <h2 className="card-title with-icon">
                <Server size={18} aria-hidden="true" /> Backend runtime
              </h2>
              <dl className="kv">
                <Row label="Health">
                  <StatePill state="ok">Running</StatePill>
                </Row>
                <Row label="Version" mono>
                  v{r.version}
                </Row>
                <Row label="Environment" mono>
                  {r.environment}
                </Row>
                <Row label="Uptime">{formatDuration(r.uptimeSeconds)}</Row>
                <Row label="Started">{formatDateTime(r.startedAt)}</Row>
                <Row label="Node.js" mono>
                  {r.nodeVersion}
                </Row>
                <Row label="Container / host" mono>
                  {r.hostname}
                </Row>
                <Row label="Memory (RSS / heap)">
                  {r.memoryRssMB} MB / {r.heapUsedMB} MB
                </Row>
              </dl>
            </div>

            <div className="card">
              <h2 className="card-title with-icon">
                <Database size={18} aria-hidden="true" /> Database
              </h2>
              <dl className="kv">
                <Row label="Connectivity">
                  <StatePill state={db.connected ? 'ok' : 'down'}>{db.connected ? 'Connected' : 'Disconnected'}</StatePill>
                </Row>
                <Row label="Engine">{db.engine}</Row>
                <Row label="Host" mono>
                  {db.host}
                </Row>
                <Row label="Database" mono>
                  {db.name}
                </Row>
                <Row label="TLS">{db.tls ? 'Enabled' : 'Disabled (private network)'}</Row>
              </dl>
            </div>

            <div className="card">
              <h2 className="card-title with-icon">
                <GitCommit size={18} aria-hidden="true" /> Deployment metadata
              </h2>
              {dep.configured ? (
                <dl className="kv">
                  <Row label="Image tag" mono>
                    {dep.imageTag}
                  </Row>
                  <Row label="Git commit" mono>
                    {dep.gitCommit}
                  </Row>
                  <Row label="Jenkins build" mono>
                    {dep.buildNumber && `#${dep.buildNumber}`}
                  </Row>
                  <Row label="Deployed at">{dep.deployedAt && formatDateTime(dep.deployedAt)}</Row>
                  <Row label="Deployed by">{dep.deployedBy}</Row>
                  <Row label="Platform">{dep.platform}</Row>
                </dl>
              ) : (
                <div className="notice">
                  <StatePill state="off">No pipeline metadata</StatePill>
                  <p className="small">
                    This instance was not deployed by the Jenkins pipeline. The pipeline sets <code>IMAGE_TAG</code>, <code>GIT_COMMIT</code>, <code>BUILD_NUMBER</code> and <code>DEPLOYED_AT</code> automatically. See <code>docs/JENKINS_CICD.md</code>.
                  </p>
                </div>
              )}
            </div>
          </section>

          <section className="card">
            <div className="card-header">
              <h2 className="card-title with-icon">
                <Network size={18} aria-hidden="true" /> Load-balancing probe
              </h2>
              <button className="btn btn-secondary btn-sm" onClick={runLoadBalanceProbe} disabled={lbRunning}>
                <Play size={14} aria-hidden="true" /> {lbRunning ? 'Sending…' : 'Send 12 requests'}
              </button>
            </div>
            <p className="muted small">
              Each backend response carries an <code>X-Served-By</code> header with the container hostname. The Docker Compose deployment runs
              three backend replicas (Swarm runs two, scalable), and the Nginx proxy spreads requests across them.
            </p>
            {lb && (
              <ul className="lb-list">
                {Object.entries(lb.counts).map(([host, n]) => (
                  <li key={host}>
                    <code>{host}</code>
                    <span className="lb-bar" style={{ width: `${(n / 12) * 100}%` }} aria-hidden="true" />
                    <strong>{n}</strong>
                  </li>
                ))}
                {lb.failures > 0 && <li className="text-danger">{lb.failures} request(s) failed</li>}
                <li className="muted small">
                  {Object.keys(lb.counts).length} distinct backend container(s) answered · {formatDateTime(lb.at)}
                </li>
              </ul>
            )}
          </section>

          <section className="card">
            <h2 className="card-title with-icon">
              <Gauge size={18} aria-hidden="true" /> Monitoring &amp; CI/CD integrations
            </h2>
            <div className="integration-grid">
              <IntegrationCard
                name="Prometheus"
                info={integ.prometheus}
                description="Scrapes /metrics: request rate, latency, status codes, memory, CPU, task counts."
                howTo="Start the monitoring stack: docker compose -f docker-compose.yml -f docker-compose.monitoring.yml up -d"
              />
              <IntegrationCard
                name="Grafana"
                info={integ.grafana}
                description="Provisioned dashboard 'DevOps Task Manager' using Prometheus as data source."
                howTo="Starts together with Prometheus (monitoring compose file)."
              />
              <IntegrationCard
                name="Jenkins"
                info={integ.jenkins}
                description="Declarative pipeline: test → build → tag → push → deploy → verify."
                howTo="Set JENKINS_PUBLIC_URL (and JENKINS_INTERNAL_URL for a live check) in .env to link your Jenkins server here."
              />
              <IntegrationCard
                name="CloudWatch"
                info={integ.cloudwatch}
                description="EC2 metrics, container logs and alarms on AWS deployments. Links open the AWS console (sign-in required)."
                howTo="Configured only on AWS: set AWS_REGION and CLOUDWATCH_LOG_GROUP. See docs/AWS_DEPLOYMENT.md."
                extra={
                  integ.cloudwatch.configured && (
                    <p className="small mono">
                      {integ.cloudwatch.region} · {integ.cloudwatch.logGroup}
                    </p>
                  )
                }
              />
            </div>
            <p className="muted small">Status generated by the backend at {formatDateTime(status.generatedAt)}.</p>
          </section>
        </>
      )}
    </div>
  );
}
