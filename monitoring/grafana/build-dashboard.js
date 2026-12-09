// Generates dashboards/taskmgr-overview.json (keeps the JSON readable to review).
// Usage: node monitoring/grafana/build-dashboard.js
const fs = require('node:fs');
const path = require('node:path');

const ds = { type: 'prometheus', uid: 'prometheus' };
let id = 0;

function target(expr, legendFormat, refId) {
  return { datasource: ds, expr, legendFormat, refId, range: true };
}

function panel(type, title, gridPos, targets, { unit, description, decimals, min, max, thresholds, mappings, options, stack } = {}) {
  id += 1;
  const fieldConfig = { defaults: { unit: unit || 'short' }, overrides: [] };
  if (decimals !== undefined) fieldConfig.defaults.decimals = decimals;
  if (min !== undefined) fieldConfig.defaults.min = min;
  if (max !== undefined) fieldConfig.defaults.max = max;
  if (thresholds) fieldConfig.defaults.thresholds = { mode: 'absolute', steps: thresholds };
  if (mappings) fieldConfig.defaults.mappings = mappings;
  if (type === 'timeseries') {
    fieldConfig.defaults.custom = { lineWidth: 2, fillOpacity: stack ? 30 : 10, showPoints: 'never', stacking: { mode: stack ? 'normal' : 'none' } };
  }
  return {
    id,
    type,
    title,
    description,
    datasource: ds,
    gridPos,
    targets: targets.map((t, i) => target(t[0], t[1], String.fromCharCode(65 + i))),
    fieldConfig,
    options: options || (type === 'timeseries' ? { legend: { displayMode: 'list', placement: 'bottom' }, tooltip: { mode: 'multi' } } : { reduceOptions: { calcs: ['lastNotNull'] }, colorMode: 'background', graphMode: 'none' })
  };
}

function row(title, y) {
  id += 1;
  return { id, type: 'row', title, collapsed: false, gridPos: { h: 1, w: 24, x: 0, y }, panels: [] };
}

const upMapping = [{ type: 'value', options: { 0: { text: 'DOWN', color: 'red' }, 1: { text: 'UP', color: 'green' } } }];
const redGreen = [{ color: 'red', value: null }, { color: 'green', value: 1 }];

const panels = [
  row('Service health', 0),
  panel('stat', 'Backend scrape status', { h: 4, w: 4, x: 0, y: 1 }, [['min(up{job="taskmgr-backend"})', '']], { mappings: upMapping, thresholds: redGreen, description: 'up = 1 when Prometheus can scrape /metrics on the backend.' }),
  panel('stat', 'Database reachable', { h: 4, w: 4, x: 4, y: 1 }, [['min(app_database_up)', '']], { mappings: upMapping, thresholds: redGreen, description: 'app_database_up: backend ran SELECT 1 against MySQL at scrape time.' }),
  panel('stat', 'Backend uptime', { h: 4, w: 4, x: 8, y: 1 }, [['max(app_uptime_seconds)', '']], { unit: 's', thresholds: [{ color: 'blue', value: null }] }),
  panel('stat', 'Requests / second', { h: 4, w: 4, x: 12, y: 1 }, [['sum(rate(http_requests_total[1m]))', '']], { unit: 'reqps', decimals: 2, thresholds: [{ color: 'blue', value: null }] }),
  panel('stat', '5xx error ratio (5m)', { h: 4, w: 4, x: 16, y: 1 }, [['sum(rate(http_requests_total{status_code=~"5.."}[5m])) / clamp_min(sum(rate(http_requests_total[5m])), 0.001)', '']], { unit: 'percentunit', decimals: 1, thresholds: [{ color: 'green', value: null }, { color: 'orange', value: 0.01 }, { color: 'red', value: 0.05 }] }),
  panel('stat', 'p95 latency (5m)', { h: 4, w: 4, x: 20, y: 1 }, [['histogram_quantile(0.95, sum by (le) (rate(http_request_duration_seconds_bucket[5m])))', '']], { unit: 's', decimals: 3, thresholds: [{ color: 'green', value: null }, { color: 'orange', value: 0.5 }, { color: 'red', value: 1 }] }),

  row('HTTP traffic', 5),
  panel('timeseries', 'Request rate by route', { h: 8, w: 12, x: 0, y: 6 }, [['sum by (method, route) (rate(http_requests_total[1m]))', '{{method}} {{route}}']], { unit: 'reqps', description: 'Labels are route patterns (e.g. /api/tasks/:id), never raw URLs.' }),
  panel('timeseries', 'Responses by status code', { h: 8, w: 12, x: 12, y: 6 }, [['sum by (status_code) (rate(http_requests_total[1m]))', '{{status_code}}']], { unit: 'reqps', stack: true }),
  panel('timeseries', 'Request latency percentiles', { h: 8, w: 12, x: 0, y: 14 }, [
    ['histogram_quantile(0.50, sum by (le) (rate(http_request_duration_seconds_bucket[5m])))', 'p50'],
    ['histogram_quantile(0.95, sum by (le) (rate(http_request_duration_seconds_bucket[5m])))', 'p95'],
    ['histogram_quantile(0.99, sum by (le) (rate(http_request_duration_seconds_bucket[5m])))', 'p99']
  ], { unit: 's' }),
  panel('timeseries', 'Database query p95 by operation', { h: 8, w: 12, x: 12, y: 14 }, [['histogram_quantile(0.95, sum by (le, operation) (rate(db_query_duration_seconds_bucket[5m])))', '{{operation}}']], { unit: 's' }),

  row('Application data & Node.js process', 22),
  panel('timeseries', 'Tasks by status (from MySQL)', { h: 8, w: 8, x: 0, y: 23 }, [['sum by (status) (max by (status, instance) (app_tasks))', '{{status}}']], { unit: 'short', decimals: 0 }),
  panel('timeseries', 'Backend memory', { h: 8, w: 8, x: 8, y: 23 }, [
    ['sum(process_resident_memory_bytes{job="taskmgr-backend"})', 'RSS'],
    ['sum(nodejs_heap_size_used_bytes{job="taskmgr-backend"})', 'Heap used']
  ], { unit: 'bytes' }),
  panel('timeseries', 'Backend CPU & event-loop lag', { h: 8, w: 8, x: 16, y: 23 }, [
    ['sum(rate(process_cpu_seconds_total{job="taskmgr-backend"}[1m]))', 'CPU cores used'],
    ['max(nodejs_eventloop_lag_p99_seconds{job="taskmgr-backend"})', 'Event loop lag p99 (s)']
  ], { unit: 'short', decimals: 3 }),

  row('Host (node-exporter) & containers (cAdvisor)', 31),
  panel('timeseries', 'Host CPU usage', { h: 8, w: 8, x: 0, y: 32 }, [['100 - (avg by (instance) (rate(node_cpu_seconds_total{mode="idle"}[1m])) * 100)', 'CPU %']], { unit: 'percent', min: 0, max: 100 }),
  panel('timeseries', 'Host memory usage', { h: 8, w: 8, x: 8, y: 32 }, [['(1 - node_memory_MemAvailable_bytes / node_memory_MemTotal_bytes) * 100', 'Memory %']], { unit: 'percent', min: 0, max: 100 }),
  panel('bargauge', 'Disk usage by mount', { h: 8, w: 8, x: 16, y: 32 }, [['(1 - node_filesystem_avail_bytes{fstype!~"tmpfs|overlay|squashfs|nsfs"} / node_filesystem_size_bytes{fstype!~"tmpfs|overlay|squashfs|nsfs"}) * 100', '{{mountpoint}}']], { unit: 'percent', min: 0, max: 100, thresholds: [{ color: 'green', value: null }, { color: 'orange', value: 75 }, { color: 'red', value: 90 }], options: { reduceOptions: { calcs: ['lastNotNull'] }, orientation: 'horizontal', displayMode: 'gradient' } }),
  panel('timeseries', 'Container CPU (cores)', { h: 8, w: 12, x: 0, y: 40 }, [['sum by (container_label_com_docker_compose_service) (rate(container_cpu_usage_seconds_total{container_label_com_docker_compose_project="taskmgr"}[1m]))', '{{container_label_com_docker_compose_service}}']], { unit: 'short', decimals: 3, description: 'Requires cAdvisor. Empty if cAdvisor cannot read container stats on this platform.' }),
  panel('timeseries', 'Container memory (working set)', { h: 8, w: 12, x: 12, y: 40 }, [['sum by (container_label_com_docker_compose_service) (container_memory_working_set_bytes{container_label_com_docker_compose_project="taskmgr"})', '{{container_label_com_docker_compose_service}}']], { unit: 'bytes' })
];

const dashboard = {
  uid: 'taskmgr-overview',
  title: 'DevOps Task Manager - Overview',
  description: 'Application, process, host and container metrics for the DevOps Task Management System.',
  tags: ['taskmgr', 'devops', 'int361'],
  timezone: 'browser',
  editable: false,
  schemaVersion: 39,
  version: 1,
  refresh: '15s',
  time: { from: 'now-30m', to: 'now' },
  panels,
  templating: { list: [] },
  annotations: { list: [] }
};

const out = path.join(__dirname, 'dashboards', 'taskmgr-overview.json');
fs.writeFileSync(out, JSON.stringify(dashboard, null, 2) + '\n');
console.log(`Wrote ${out} (${panels.length} panels)`);
