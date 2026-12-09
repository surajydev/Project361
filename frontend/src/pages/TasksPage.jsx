import { useCallback, useEffect, useState } from 'react';
import { Plus, Search, Pencil, Trash2, X, RefreshCw } from 'lucide-react';
import { api, emitTasksChanged } from '../api/client';
import { useToast } from '../components/Toast';
import Modal from '../components/Modal';
import ConfirmDialog from '../components/ConfirmDialog';
import TaskForm from '../components/TaskForm';
import TaskDetail from '../components/TaskDetail';
import Pagination from '../components/Pagination';
import { Loading, ErrorState, EmptyState } from '../components/StateViews';
import { PriorityBadge, OverdueBadge } from '../components/Badges';
import { PRIORITIES, STATUSES, formatDate, isOverdue } from '../utils/format';

const SORT_OPTIONS = [
  { value: 'created_at:desc', label: 'Newest first' },
  { value: 'created_at:asc', label: 'Oldest first' },
  { value: 'due_date:asc', label: 'Due date (soonest)' },
  { value: 'due_date:desc', label: 'Due date (latest)' },
  { value: 'priority:desc', label: 'Priority (high → low)' },
  { value: 'priority:asc', label: 'Priority (low → high)' },
  { value: 'updated_at:desc', label: 'Recently updated' }
];
const PAGE_SIZE = 10;

function useDebounced(value, delay) {
  const [v, setV] = useState(value);
  useEffect(() => {
    const id = setTimeout(() => setV(value), delay);
    return () => clearTimeout(id);
  }, [value, delay]);
  return v;
}

export default function TasksPage({ route }) {
  const toast = useToast();
  const q = route.query;

  const [search, setSearch] = useState(q.get('search') || '');
  const [status, setStatus] = useState(STATUSES.includes(q.get('status')) ? q.get('status') : '');
  const [priority, setPriority] = useState(PRIORITIES.includes(q.get('priority')) ? q.get('priority') : '');
  const [overdueOnly, setOverdueOnly] = useState(q.get('overdue') === 'true');
  const [sort, setSort] = useState('created_at:desc');
  const [page, setPage] = useState(1);
  const debouncedSearch = useDebounced(search.trim(), 350);

  const [data, setData] = useState(null);
  const [error, setError] = useState(null);
  const [loading, setLoading] = useState(true);
  const [reloadKey, setReloadKey] = useState(0);

  const [editor, setEditor] = useState(q.get('new') === '1' ? { mode: 'create' } : null);
  const [detailId, setDetailId] = useState(route.id);
  const [toDelete, setToDelete] = useState(null);

  useEffect(() => setDetailId(route.id), [route.id]);

  // Reset to page 1 whenever filters change.
  useEffect(() => setPage(1), [debouncedSearch, status, priority, overdueOnly, sort]);

  useEffect(() => {
    const ctrl = new AbortController();
    const [sortField, order] = sort.split(':');
    setLoading(true);
    api
      .listTasks(
        { search: debouncedSearch, status, priority, overdue: overdueOnly ? 'true' : '', sort: sortField, order, page, limit: PAGE_SIZE },
        { signal: ctrl.signal }
      )
      .then((res) => {
        setData(res);
        setError(null);
        // If the last item on a page was deleted, step back a page.
        if (res.tasks.length === 0 && page > 1 && res.pagination.total > 0) setPage(res.pagination.totalPages);
      })
      .catch((err) => err.name !== 'AbortError' && setError(err))
      .finally(() => !ctrl.signal.aborted && setLoading(false));
    return () => ctrl.abort();
  }, [debouncedSearch, status, priority, overdueOnly, sort, page, reloadKey]);

  const reload = useCallback(() => setReloadKey((k) => k + 1), []);

  const afterChange = useCallback(() => {
    reload();
    emitTasksChanged();
  }, [reload]);

  function closeDetail() {
    setDetailId(null);
    if (route.id) window.history.replaceState(null, '', '#/tasks');
  }

  function closeEditor() {
    setEditor(null);
    if (q.get('new')) window.history.replaceState(null, '', '#/tasks');
  }

  async function handleSave(values) {
    if (editor.mode === 'edit') {
      const updated = await api.updateTask(editor.task.id, values);
      toast.success(`Task #${updated.id} updated.`);
    } else {
      const created = await api.createTask(values);
      toast.success(`Task #${created.id} created.`);
    }
    closeEditor();
    afterChange();
  }

  async function handleStatusChange(task, newStatus) {
    try {
      await api.updateStatus(task.id, newStatus);
      toast.success(`Task #${task.id} moved to ${newStatus}.`);
      afterChange();
    } catch (err) {
      toast.error(`Could not change status: ${err.message}`);
    }
  }

  async function handleDelete() {
    try {
      await api.deleteTask(toDelete.id);
      toast.success(`Task #${toDelete.id} deleted.`);
      if (detailId === toDelete.id || Number(detailId) === toDelete.id) closeDetail();
      setToDelete(null);
      afterChange();
    } catch (err) {
      toast.error(`Could not delete task: ${err.message}`);
      setToDelete(null);
    }
  }

  const hasFilters = Boolean(search || status || priority || overdueOnly);
  function clearFilters() {
    setSearch('');
    setStatus('');
    setPriority('');
    setOverdueOnly(false);
  }

  return (
    <div className="page">
      <header className="page-header">
        <div>
          <h1>Tasks</h1>
          <p className="muted">Create, edit, filter and track tasks. Every change is saved to MySQL.</p>
        </div>
        <button className="btn btn-primary" onClick={() => setEditor({ mode: 'create' })}>
          <Plus size={16} aria-hidden="true" /> New task
        </button>
      </header>

      <section className="card toolbar" aria-label="Search and filters">
        <div className="search-box">
          <Search size={16} aria-hidden="true" />
          <label htmlFor="task-search" className="sr-only">
            Search tasks
          </label>
          <input id="task-search" type="search" placeholder="Search title or description…" value={search} onChange={(e) => setSearch(e.target.value)} maxLength={100} />
        </div>
        <div className="toolbar-filters">
          <label className="sr-only" htmlFor="filter-status">
            Filter by status
          </label>
          <select id="filter-status" value={status} onChange={(e) => setStatus(e.target.value)}>
            <option value="">All statuses</option>
            {STATUSES.map((s) => (
              <option key={s}>{s}</option>
            ))}
          </select>
          <label className="sr-only" htmlFor="filter-priority">
            Filter by priority
          </label>
          <select id="filter-priority" value={priority} onChange={(e) => setPriority(e.target.value)}>
            <option value="">All priorities</option>
            {PRIORITIES.map((p) => (
              <option key={p}>{p}</option>
            ))}
          </select>
          <label className="sr-only" htmlFor="sort-by">
            Sort by
          </label>
          <select id="sort-by" value={sort} onChange={(e) => setSort(e.target.value)}>
            {SORT_OPTIONS.map((o) => (
              <option key={o.value} value={o.value}>
                {o.label}
              </option>
            ))}
          </select>
          <label className="checkbox">
            <input type="checkbox" checked={overdueOnly} onChange={(e) => setOverdueOnly(e.target.checked)} /> Overdue only
          </label>
          {hasFilters && (
            <button className="btn btn-ghost btn-sm" onClick={clearFilters}>
              <X size={14} aria-hidden="true" /> Clear
            </button>
          )}
          <button className="icon-btn" onClick={reload} aria-label="Reload tasks" title="Reload">
            <RefreshCw size={16} className={loading ? 'spin' : ''} />
          </button>
        </div>
      </section>

      <section className="card table-card" aria-busy={loading}>
        {error && !data ? (
          <ErrorState title={error.status === 503 ? 'Database unavailable' : 'Could not load tasks'} message={error.message} onRetry={reload} />
        ) : !data ? (
          <Loading label="Loading tasks…" />
        ) : data.tasks.length === 0 ? (
          hasFilters ? (
            <EmptyState
              title="No matching tasks"
              message="Try a different search or clear the filters."
              action={
                <button className="btn btn-secondary" onClick={clearFilters}>
                  Clear filters
                </button>
              }
            />
          ) : (
            <EmptyState
              title="No tasks yet"
              message="Create your first task to get started."
              action={
                <button className="btn btn-primary" onClick={() => setEditor({ mode: 'create' })}>
                  <Plus size={16} aria-hidden="true" /> New task
                </button>
              }
            />
          )
        ) : (
          <>
            {error && (
              <div className="alert alert-error" role="alert">
                Refresh failed: {error.message}
              </div>
            )}
            <table className="task-table">
              <thead>
                <tr>
                  <th scope="col">Task</th>
                  <th scope="col">Status</th>
                  <th scope="col">Priority</th>
                  <th scope="col">Due</th>
                  <th scope="col" className="align-right">
                    Actions
                  </th>
                </tr>
              </thead>
              <tbody>
                {data.tasks.map((task) => (
                  <tr key={task.id} className={isOverdue(task) ? 'row-overdue' : undefined}>
                    <td data-label="Task">
                      <button className="task-link" onClick={() => setDetailId(task.id)}>
                        <span className="task-id">#{task.id}</span> {task.title}
                      </button>
                      {task.description && <div className="task-desc">{task.description}</div>}
                    </td>
                    <td data-label="Status">
                      <select
                        className={`status-select status-${task.status.replace(' ', '-').toLowerCase()}`}
                        value={task.status}
                        onChange={(e) => handleStatusChange(task, e.target.value)}
                        aria-label={`Status of task ${task.id}`}
                      >
                        {STATUSES.map((s) => (
                          <option key={s}>{s}</option>
                        ))}
                      </select>
                    </td>
                    <td data-label="Priority">
                      <PriorityBadge priority={task.priority} />
                    </td>
                    <td data-label="Due" className="nowrap">
                      {formatDate(task.due_date)} {isOverdue(task) && <OverdueBadge />}
                    </td>
                    <td data-label="Actions" className="align-right">
                      <div className="row-actions">
                        <button className="icon-btn" onClick={() => setEditor({ mode: 'edit', task })} aria-label={`Edit task ${task.id}`} title="Edit">
                          <Pencil size={16} />
                        </button>
                        <button className="icon-btn icon-btn-danger" onClick={() => setToDelete(task)} aria-label={`Delete task ${task.id}`} title="Delete">
                          <Trash2 size={16} />
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            <Pagination {...data.pagination} onChange={setPage} />
          </>
        )}
      </section>

      {editor && (
        <Modal title={editor.mode === 'edit' ? `Edit task #${editor.task.id}` : 'New task'} onClose={closeEditor} labelId="editor-title">
          <TaskForm initialTask={editor.task} onSubmit={handleSave} onCancel={closeEditor} />
        </Modal>
      )}

      {detailId && !editor && !toDelete && (
        <TaskDetail
          taskId={detailId}
          refreshKey={reloadKey}
          onClose={closeDetail}
          onEdit={(task) => setEditor({ mode: 'edit', task })}
          onDelete={(task) => setToDelete(task)}
        />
      )}

      {toDelete && (
        <ConfirmDialog
          title="Delete task?"
          message={`"${toDelete.title}" (#${toDelete.id}) will be permanently deleted. This cannot be undone.`}
          confirmLabel="Delete task"
          onConfirm={handleDelete}
          onCancel={() => setToDelete(null)}
        />
      )}
    </div>
  );
}
