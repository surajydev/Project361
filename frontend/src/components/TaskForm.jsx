import { useState } from 'react';
import { PRIORITIES, STATUSES, todayISO } from '../utils/format';

const EMPTY = { title: '', description: '', status: 'Pending', priority: 'Medium', due_date: '' };

export function validateTask(values) {
  const errors = {};
  if (!values.title.trim()) errors.title = 'Title is required.';
  else if (values.title.trim().length > 255) errors.title = 'Title must be at most 255 characters.';
  if (values.description.length > 5000) errors.description = 'Description must be at most 5000 characters.';
  if (values.due_date && !/^\d{4}-\d{2}-\d{2}$/.test(values.due_date)) errors.due_date = 'Use a valid date.';
  return errors;
}

/**
 * Create / edit form. `onSubmit(values)` must return a promise; server-side
 * validation errors are shown inline next to the matching field.
 */
export default function TaskForm({ initialTask, onSubmit, onCancel, formId = 'task-form' }) {
  const [values, setValues] = useState(() =>
    initialTask
      ? {
          title: initialTask.title || '',
          description: initialTask.description || '',
          status: initialTask.status,
          priority: initialTask.priority,
          due_date: initialTask.due_date ? String(initialTask.due_date).slice(0, 10) : ''
        }
      : { ...EMPTY, due_date: todayISO(7) }
  );
  const [errors, setErrors] = useState({});
  const [submitError, setSubmitError] = useState(null);
  const [submitting, setSubmitting] = useState(false);

  const set = (field) => (e) => {
    setValues((v) => ({ ...v, [field]: e.target.value }));
    if (errors[field]) setErrors((er) => ({ ...er, [field]: undefined }));
  };

  async function handleSubmit(e) {
    e.preventDefault();
    const found = validateTask(values);
    setErrors(found);
    setSubmitError(null);
    if (Object.keys(found).length) return;

    setSubmitting(true);
    try {
      await onSubmit({ ...values, title: values.title.trim(), description: values.description.trim() });
    } catch (err) {
      const fieldErrors = {};
      for (const d of err.details || []) if (d.field) fieldErrors[d.field] = d.message;
      setErrors(fieldErrors);
      setSubmitError(err.message);
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <form id={formId} onSubmit={handleSubmit} noValidate className="form">
      {submitError && (
        <div className="alert alert-error" role="alert">
          {submitError}
        </div>
      )}

      <div className="field">
        <label htmlFor="task-title">
          Title <span aria-hidden="true">*</span>
        </label>
        <input
          id="task-title"
          type="text"
          value={values.title}
          onChange={set('title')}
          maxLength={255}
          placeholder="e.g. Configure Prometheus scrape targets"
          aria-invalid={Boolean(errors.title)}
          aria-describedby={errors.title ? 'task-title-error' : undefined}
          data-autofocus
        />
        {errors.title && (
          <span id="task-title-error" className="field-error">
            {errors.title}
          </span>
        )}
      </div>

      <div className="field">
        <label htmlFor="task-description">Description</label>
        <textarea
          id="task-description"
          rows={4}
          value={values.description}
          onChange={set('description')}
          maxLength={5000}
          placeholder="Details, acceptance criteria, links…"
          aria-invalid={Boolean(errors.description)}
        />
        {errors.description && <span className="field-error">{errors.description}</span>}
      </div>

      <div className="field-row">
        <div className="field">
          <label htmlFor="task-status">Status</label>
          <select id="task-status" value={values.status} onChange={set('status')}>
            {STATUSES.map((s) => (
              <option key={s}>{s}</option>
            ))}
          </select>
        </div>
        <div className="field">
          <label htmlFor="task-priority">Priority</label>
          <select id="task-priority" value={values.priority} onChange={set('priority')}>
            {PRIORITIES.map((p) => (
              <option key={p}>{p}</option>
            ))}
          </select>
        </div>
        <div className="field">
          <label htmlFor="task-due">Due date</label>
          <input id="task-due" type="date" value={values.due_date} onChange={set('due_date')} aria-invalid={Boolean(errors.due_date)} />
          {errors.due_date && <span className="field-error">{errors.due_date}</span>}
        </div>
      </div>

      <div className="form-actions">
        <button type="button" className="btn btn-secondary" onClick={onCancel} disabled={submitting}>
          Cancel
        </button>
        <button type="submit" className="btn btn-primary" disabled={submitting}>
          {submitting ? 'Saving…' : initialTask ? 'Save changes' : 'Create task'}
        </button>
      </div>
    </form>
  );
}
