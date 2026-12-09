const HttpError = require('../utils/httpError');

const STATUSES = ['Pending', 'In Progress', 'Completed'];
const PRIORITIES = ['Low', 'Medium', 'High'];
const SORT_FIELDS = ['created_at', 'updated_at', 'due_date', 'priority', 'status', 'title'];
const TITLE_MAX = 255;
const DESCRIPTION_MAX = 5000;

function isValidDateString(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const [y, m, d] = value.split('-').map(Number);
  const date = new Date(Date.UTC(y, m - 1, d));
  return date.getUTCFullYear() === y && date.getUTCMonth() === m - 1 && date.getUTCDate() === d;
}

/**
 * Validates and normalises a task body. `partial` allows missing fields (PUT
 * performs a partial update of the supplied fields).
 * Returns a clean object containing only known fields.
 */
function parseTaskBody(body, { partial }) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    throw new HttpError(400, 'Request body must be a JSON object.');
  }
  const errors = [];
  const clean = {};
  const { title, description, status, priority, due_date: dueDate } = body;

  if (title === undefined) {
    if (!partial) errors.push({ field: 'title', message: 'Title is required.' });
  } else if (typeof title !== 'string' || title.trim().length === 0) {
    errors.push({ field: 'title', message: 'Title is required.' });
  } else if (title.trim().length > TITLE_MAX) {
    errors.push({ field: 'title', message: `Title must be at most ${TITLE_MAX} characters.` });
  } else {
    clean.title = title.trim();
  }

  if (description !== undefined && description !== null) {
    if (typeof description !== 'string') {
      errors.push({ field: 'description', message: 'Description must be text.' });
    } else if (description.length > DESCRIPTION_MAX) {
      errors.push({ field: 'description', message: `Description must be at most ${DESCRIPTION_MAX} characters.` });
    } else {
      clean.description = description.trim();
    }
  } else if (description === null) {
    clean.description = '';
  }

  if (status !== undefined) {
    if (!STATUSES.includes(status)) {
      errors.push({ field: 'status', message: `Invalid status. Must be one of: ${STATUSES.join(', ')}.` });
    } else {
      clean.status = status;
    }
  }

  if (priority !== undefined) {
    if (!PRIORITIES.includes(priority)) {
      errors.push({ field: 'priority', message: `Invalid priority. Must be one of: ${PRIORITIES.join(', ')}.` });
    } else {
      clean.priority = priority;
    }
  }

  if (dueDate !== undefined) {
    if (dueDate === null || dueDate === '') {
      clean.due_date = null;
    } else if (!isValidDateString(dueDate)) {
      errors.push({ field: 'due_date', message: 'Due date must be a valid date in YYYY-MM-DD format.' });
    } else {
      clean.due_date = dueDate;
    }
  }

  if (errors.length > 0) {
    throw new HttpError(400, errors[0].message, errors);
  }
  if (partial && Object.keys(clean).length === 0) {
    throw new HttpError(400, 'No updatable fields supplied (title, description, status, priority, due_date).');
  }
  return clean;
}

function validateCreateTask(req, res, next) {
  try {
    req.validBody = parseTaskBody(req.body, { partial: false });
    next();
  } catch (err) {
    next(err);
  }
}

function validateUpdateTask(req, res, next) {
  try {
    req.validBody = parseTaskBody(req.body, { partial: true });
    next();
  } catch (err) {
    next(err);
  }
}

function validateStatusBody(req, res, next) {
  const status = req.body && req.body.status;
  if (!STATUSES.includes(status)) {
    return next(new HttpError(400, `Invalid status. Must be one of: ${STATUSES.join(', ')}.`, [{ field: 'status' }]));
  }
  req.validBody = { status };
  next();
}

function validateIdParam(req, res, next) {
  const raw = req.params.id;
  if (!/^\d+$/.test(raw) || Number(raw) <= 0 || Number(raw) > 2147483647) {
    return next(new HttpError(400, 'Task ID must be a positive integer.'));
  }
  req.taskId = Number(raw);
  next();
}

function validateListQuery(req, res, next) {
  const q = req.query;
  const errors = [];
  const filters = {};

  if (q.status) {
    if (!STATUSES.includes(q.status)) errors.push(`Invalid status filter. Must be one of: ${STATUSES.join(', ')}.`);
    else filters.status = q.status;
  }
  if (q.priority) {
    if (!PRIORITIES.includes(q.priority)) errors.push(`Invalid priority filter. Must be one of: ${PRIORITIES.join(', ')}.`);
    else filters.priority = q.priority;
  }
  if (q.search) {
    if (typeof q.search !== 'string' || q.search.length > 100) errors.push('Search text must be at most 100 characters.');
    else filters.search = q.search.trim();
  }
  if (q.overdue !== undefined) {
    if (!['true', 'false'].includes(q.overdue)) errors.push('overdue must be true or false.');
    else filters.overdue = q.overdue === 'true';
  }

  filters.sort = q.sort || 'created_at';
  if (!SORT_FIELDS.includes(filters.sort)) errors.push(`Invalid sort field. Must be one of: ${SORT_FIELDS.join(', ')}.`);

  const order = String(q.order || 'desc').toLowerCase();
  if (!['asc', 'desc'].includes(order)) errors.push('Order must be asc or desc.');
  filters.order = order;

  const limit = q.limit === undefined ? 10 : Number(q.limit);
  if (!Number.isInteger(limit) || limit < 1 || limit > 100) errors.push('limit must be an integer between 1 and 100.');
  filters.limit = limit;

  const page = q.page === undefined ? 1 : Number(q.page);
  if (!Number.isInteger(page) || page < 1) errors.push('page must be a positive integer.');
  filters.page = page;

  if (errors.length) return next(new HttpError(400, errors[0], errors.map((message) => ({ message }))));
  req.filters = filters;
  next();
}

module.exports = {
  STATUSES,
  PRIORITIES,
  SORT_FIELDS,
  isValidDateString,
  parseTaskBody,
  validateCreateTask,
  validateUpdateTask,
  validateStatusBody,
  validateIdParam,
  validateListQuery
};
