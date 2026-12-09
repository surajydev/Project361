import { AlertCircle, Inbox, Loader2, RefreshCw } from 'lucide-react';

export function Loading({ label = 'Loading…' }) {
  return (
    <div className="state-view" role="status">
      <Loader2 className="spin" size={22} aria-hidden="true" />
      <span>{label}</span>
    </div>
  );
}

export function ErrorState({ title = 'Something went wrong', message, onRetry }) {
  return (
    <div className="state-view state-error" role="alert">
      <AlertCircle size={24} aria-hidden="true" />
      <strong>{title}</strong>
      {message && <span>{message}</span>}
      {onRetry && (
        <button className="btn btn-secondary btn-sm" onClick={onRetry}>
          <RefreshCw size={14} aria-hidden="true" /> Try again
        </button>
      )}
    </div>
  );
}

export function EmptyState({ title, message, action }) {
  return (
    <div className="state-view">
      <Inbox size={26} aria-hidden="true" />
      <strong>{title}</strong>
      {message && <span>{message}</span>}
      {action}
    </div>
  );
}
