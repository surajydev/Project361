import { AlertTriangle } from 'lucide-react';

const statusClass = { Pending: 'pending', 'In Progress': 'progress', Completed: 'done' };
const priorityClass = { High: 'high', Medium: 'medium', Low: 'low' };

export function StatusBadge({ status }) {
  return <span className={`badge badge-status-${statusClass[status] || 'neutral'}`}>{status}</span>;
}

export function PriorityBadge({ priority }) {
  return (
    <span className={`badge badge-priority-${priorityClass[priority] || 'neutral'}`}>
      <span className="dot" aria-hidden="true" />
      {priority}
    </span>
  );
}

export function OverdueBadge() {
  return (
    <span className="badge badge-overdue">
      <AlertTriangle size={12} aria-hidden="true" /> Overdue
    </span>
  );
}

/** state: 'ok' | 'down' | 'warn' | 'off' | 'unknown' */
export function StatePill({ state, children }) {
  return (
    <span className={`pill pill-${state}`}>
      <span className="pill-dot" aria-hidden="true" />
      {children}
    </span>
  );
}
