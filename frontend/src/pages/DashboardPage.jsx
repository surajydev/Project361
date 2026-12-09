import { useCallback, useEffect, useState } from 'react';
import { ListTodo, Clock, Loader, CheckCircle2, AlertTriangle, RefreshCw, ArrowRight } from 'lucide-react';
import { PieChart, Pie, Cell, Tooltip, ResponsiveContainer, BarChart, Bar, XAxis, YAxis, CartesianGrid } from 'recharts';
import { api } from '../api/client';
import { Loading, ErrorState, EmptyState } from '../components/StateViews';
import { StatusBadge, PriorityBadge, OverdueBadge, StatePill } from '../components/Badges';
import { formatDate, formatDateTime, formatDuration, isOverdue } from '../utils/format';

const STATUS_COLORS = { Pending: '#d97706', 'In Progress': '#2563eb', Completed: '#059669' };
const PRIORITY_COLORS = { High: '#dc2626', Medium: '#d97706', Low: '#0d9488' };

function StatCard({ label, value, icon: Icon, tone, href, hint }) {
  return (
    <a className={`stat-card tone-${tone}`} href={href}>
      <div className="stat-top">
        <span className="stat-label">{label}</span>
        <span className="stat-icon" aria-hidden="true">
          <Icon size={18} />
        </span>
      </div>
      <div className="stat-value">{value}</div>
      <div className="stat-hint">{hint}</div>
    </a>
  );
}

function ChartLegend({ data, colors }) {
  return (
    <ul className="legend">
      {data.map((d) => (
        <li key={d.name}>
          <span className="legend-swatch" style={{ background: colors[d.name] }} aria-hidden="true" />
          {d.name}
          <strong>{d.count}</strong>
        </li>
      ))}
    </ul>
  );
}

export default function DashboardPage({ backend }) {
  const [stats, setStats] = useState(null);
  const [error, setError] = useState(null);
  const [loading, setLoading] = useState(true);
  const [health, setHealth] = useState(null);

  const load = useCallback(async () => {
    setLoading(true);
    const [statsRes, healthRes] = await Promise.allSettled([api.dashboardStats(), api.health()]);
    if (statsRes.status === 'fulfilled') {
      setStats(statsRes.value);
      setError(null);
    } else {
      setError(statsRes.reason);
    }
    setHealth(healthRes.status === 'fulfilled' ? healthRes.value : null);
    setLoading(false);
  }, []);

  useEffect(() => {
    load();
    const id = setInterval(load, 30000);
    window.addEventListener('tasks:changed', load);
    return () => {
      clearInterval(id);
      window.removeEventListener('tasks:changed', load);
    };
  }, [load]);

  const dbState = error ? 'down' : stats ? 'ok' : 'unknown';
  const dbLabel = error ? (error.status === 503 ? 'Unavailable' : 'Unknown') : stats ? 'Connected' : 'Checking…';

  return (
    <div className="page">
      <header className="page-header">
        <div>
          <h1>Dashboard</h1>
          <p className="muted">Live task statistics from MySQL and backend health. Refreshes every 30 seconds.</p>
        </div>
        <button className="btn btn-secondary" onClick={load} disabled={loading}>
          <RefreshCw size={16} className={loading ? 'spin' : ''} aria-hidden="true" /> Refresh
        </button>
      </header>

      <section className="health-strip" aria-label="System health">
        <div className="health-item">
          <span className="muted">Backend</span>
          <StatePill state={health ? 'ok' : backend.lastChecked ? 'down' : 'unknown'}>{health ? 'Healthy' : backend.lastChecked ? 'Unreachable' : 'Checking…'}</StatePill>
        </div>
        <div className="health-item">
          <span className="muted">Database</span>
          <StatePill state={dbState}>{dbLabel}</StatePill>
        </div>
        <div className="health-item">
          <span className="muted">Uptime</span>
          <strong>{health ? formatDuration(health.uptimeSeconds) : '—'}</strong>
        </div>
        <div className="health-item">
          <span className="muted">Version · env</span>
          <strong>{health ? `v${health.version} · ${health.environment}` : '—'}</strong>
        </div>
        <div className="health-item">
          <span className="muted">Stats updated</span>
          <strong>{stats ? formatDateTime(stats.generatedAt) : '—'}</strong>
        </div>
      </section>

      {error && !stats ? (
        <div className="card">
          <ErrorState title={error.status === 503 ? 'Database unavailable' : 'Cannot load dashboard'} message={error.message} onRetry={load} />
        </div>
      ) : !stats ? (
        <div className="card">
          <Loading label="Loading statistics…" />
        </div>
      ) : (
        <>
          {error && (
            <div className="alert alert-error" role="alert">
              Showing the last loaded data. The latest refresh failed: {error.message}
            </div>
          )}
          <section className="stat-grid" aria-label="Task counts">
            <StatCard label="Total tasks" value={stats.total} icon={ListTodo} tone="neutral" href="#/tasks" hint="All tasks in the database" />
            <StatCard label="Pending" value={stats.pending} icon={Clock} tone="pending" href="#/tasks?status=Pending" hint="Not started yet" />
            <StatCard label="In progress" value={stats.inProgress} icon={Loader} tone="progress" href="#/tasks?status=In%20Progress" hint="Being worked on" />
            <StatCard label="Completed" value={stats.completed} icon={CheckCircle2} tone="done" href="#/tasks?status=Completed" hint="Finished" />
            <StatCard label="Overdue" value={stats.overdue} icon={AlertTriangle} tone="danger" href="#/tasks?overdue=true" hint="Past due, not completed" />
          </section>

          {stats.total === 0 ? (
            <div className="card">
              <EmptyState
                title="No tasks yet"
                message="Create your first task to see the status and priority charts."
                action={
                  <a className="btn btn-primary" href="#/tasks?new=1">
                    Create a task
                  </a>
                }
              />
            </div>
          ) : (
            <section className="chart-grid">
              <div className="card">
                <h2 className="card-title">Status distribution</h2>
                <div className="chart-wrap" role="img" aria-label={`Status distribution: ${stats.byStatus.map((d) => `${d.name} ${d.count}`).join(', ')}`}>
                  <ResponsiveContainer width="100%" height={220}>
                    <PieChart>
                      <Pie data={stats.byStatus} dataKey="count" nameKey="name" innerRadius={58} outerRadius={88} paddingAngle={2} stroke="none" isAnimationActive={false}>
                        {stats.byStatus.map((d) => (
                          <Cell key={d.name} fill={STATUS_COLORS[d.name]} />
                        ))}
                      </Pie>
                      <Tooltip />
                    </PieChart>
                  </ResponsiveContainer>
                </div>
                <ChartLegend data={stats.byStatus} colors={STATUS_COLORS} />
              </div>
              <div className="card">
                <h2 className="card-title">Priority distribution</h2>
                <div className="chart-wrap" role="img" aria-label={`Priority distribution: ${stats.byPriority.map((d) => `${d.name} ${d.count}`).join(', ')}`}>
                  <ResponsiveContainer width="100%" height={220}>
                    <BarChart data={stats.byPriority} margin={{ top: 8, right: 8, left: -16, bottom: 0 }}>
                      <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#e5e7eb" />
                      <XAxis dataKey="name" tickLine={false} axisLine={false} />
                      <YAxis allowDecimals={false} tickLine={false} axisLine={false} />
                      <Tooltip cursor={{ fill: 'rgba(15,23,42,0.04)' }} />
                      <Bar dataKey="count" name="Tasks" radius={[6, 6, 0, 0]} maxBarSize={56} isAnimationActive={false}>
                        {stats.byPriority.map((d) => (
                          <Cell key={d.name} fill={PRIORITY_COLORS[d.name]} />
                        ))}
                      </Bar>
                    </BarChart>
                  </ResponsiveContainer>
                </div>
                <ChartLegend data={stats.byPriority} colors={PRIORITY_COLORS} />
              </div>
            </section>
          )}

          {stats.recentTasks.length > 0 && (
            <section className="card">
              <div className="card-header">
                <h2 className="card-title">Recently created</h2>
                <a className="link" href="#/tasks">
                  View all tasks <ArrowRight size={14} aria-hidden="true" />
                </a>
              </div>
              <ul className="recent-list">
                {stats.recentTasks.map((t) => (
                  <li key={t.id}>
                    <a href={`#/tasks/${t.id}`} className="recent-item">
                      <span className="recent-id">#{t.id}</span>
                      <span className="recent-title">{t.title}</span>
                      <span className="recent-meta">
                        {isOverdue(t) && <OverdueBadge />}
                        <StatusBadge status={t.status} />
                        <PriorityBadge priority={t.priority} />
                        <span className="muted nowrap">Due {formatDate(t.due_date)}</span>
                      </span>
                    </a>
                  </li>
                ))}
              </ul>
            </section>
          )}
        </>
      )}
    </div>
  );
}
