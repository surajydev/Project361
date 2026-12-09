import { useEffect, useState } from 'react';
import { Pencil, Trash2 } from 'lucide-react';
import Modal from './Modal';
import { Loading, ErrorState } from './StateViews';
import { StatusBadge, PriorityBadge, OverdueBadge } from './Badges';
import { api } from '../api/client';
import { formatDate, formatDateTime, isOverdue } from '../utils/format';

/** Loads a single task from GET /api/tasks/:id and shows all its fields. */
export default function TaskDetail({ taskId, onClose, onEdit, onDelete, refreshKey }) {
  const [task, setTask] = useState(null);
  const [error, setError] = useState(null);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    const ctrl = new AbortController();
    setError(null);
    api
      .getTask(taskId, { signal: ctrl.signal })
      .then(setTask)
      .catch((err) => err.name !== 'AbortError' && setError(err));
    return () => ctrl.abort();
  }, [taskId, refreshKey, attempt]);

  return (
    <Modal
      title={`Task #${taskId}`}
      onClose={onClose}
      labelId="task-detail-title"
      footer={
        task && (
          <>
            <button className="btn btn-danger-outline" onClick={() => onDelete(task)}>
              <Trash2 size={16} aria-hidden="true" /> Delete
            </button>
            <button className="btn btn-primary" onClick={() => onEdit(task)} data-autofocus>
              <Pencil size={16} aria-hidden="true" /> Edit task
            </button>
          </>
        )
      }
    >
      {error ? (
        <ErrorState title={error.status === 404 ? 'Task not found' : 'Could not load task'} message={error.message} onRetry={error.status === 404 ? undefined : () => setAttempt((a) => a + 1)} />
      ) : !task ? (
        <Loading label="Loading task…" />
      ) : (
        <div className="detail">
          <h3 className="detail-title">{task.title}</h3>
          <div className="badge-row">
            <StatusBadge status={task.status} />
            <PriorityBadge priority={task.priority} />
            {isOverdue(task) && <OverdueBadge />}
          </div>
          <p className={task.description ? 'detail-desc' : 'detail-desc muted'}>{task.description || 'No description provided.'}</p>
          <dl className="detail-grid">
            <dt>Due date</dt>
            <dd>{formatDate(task.due_date)}</dd>
            <dt>Created</dt>
            <dd>{formatDateTime(task.created_at)}</dd>
            <dt>Last updated</dt>
            <dd>{formatDateTime(task.updated_at)}</dd>
          </dl>
        </div>
      )}
    </Modal>
  );
}
