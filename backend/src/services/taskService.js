const { getPool } = require('../config/db');
const { dbQueryDuration } = require('../middleware/metrics');

async function timed(operation, fn) {
  const end = dbQueryDuration.startTimer({ operation });
  try {
    return await fn(getPool());
  } finally {
    end();
  }
}

const SORT_SQL = {
  created_at: 'created_at',
  updated_at: 'updated_at',
  due_date: 'due_date',
  priority: 'priority', // ENUM order: Low < Medium < High
  status: 'status',
  title: 'title'
};

function buildWhere({ status, priority, search, overdue }) {
  const clauses = [];
  const params = [];
  if (status) {
    clauses.push('status = ?');
    params.push(status);
  }
  if (priority) {
    clauses.push('priority = ?');
    params.push(priority);
  }
  if (search) {
    // Escape LIKE wildcards so user input is matched literally.
    const escaped = search.replace(/[\\%_]/g, (c) => `\\${c}`);
    clauses.push('(title LIKE ? OR description LIKE ?)');
    params.push(`%${escaped}%`, `%${escaped}%`);
  }
  if (overdue === true) {
    clauses.push("(due_date < CURRENT_DATE() AND status <> 'Completed')");
  } else if (overdue === false) {
    clauses.push("NOT (due_date IS NOT NULL AND due_date < CURRENT_DATE() AND status <> 'Completed')");
  }
  return { where: clauses.length ? `WHERE ${clauses.join(' AND ')}` : '', params };
}

async function listTasks(filters) {
  const { sort, order, limit, page } = filters;
  const { where, params } = buildWhere(filters);
  const col = SORT_SQL[sort] || 'created_at';
  const dir = order === 'asc' ? 'ASC' : 'DESC';
  // Keep tasks without a due date at the end when sorting by due date.
  const orderBy = col === 'due_date' ? `due_date IS NULL, due_date ${dir}, id DESC` : `${col} ${dir}, id DESC`;
  const offset = (page - 1) * limit;

  return timed('list_tasks', async (pool) => {
    const [rows] = await pool.query(`SELECT * FROM tasks ${where} ORDER BY ${orderBy} LIMIT ? OFFSET ?`, [...params, limit, offset]);
    const [[{ total }]] = await pool.query(`SELECT COUNT(*) AS total FROM tasks ${where}`, params);
    return {
      tasks: rows,
      pagination: { page, limit, total: Number(total), totalPages: Math.max(1, Math.ceil(Number(total) / limit)) }
    };
  });
}

async function getTask(id) {
  return timed('get_task', async (pool) => {
    const [rows] = await pool.query('SELECT * FROM tasks WHERE id = ?', [id]);
    return rows[0] || null;
  });
}

async function createTask({ title, description = '', status = 'Pending', priority = 'Medium', due_date = null }) {
  const insertId = await timed('create_task', async (pool) => {
    const [result] = await pool.query(
      'INSERT INTO tasks (title, description, status, priority, due_date) VALUES (?, ?, ?, ?, ?)',
      [title, description, status, priority, due_date]
    );
    return result.insertId;
  });
  return getTask(insertId);
}

/** Updates only the supplied fields. Returns the updated task, or null if it does not exist. */
async function updateTask(id, fields) {
  const allowed = ['title', 'description', 'status', 'priority', 'due_date'];
  const sets = [];
  const params = [];
  for (const key of allowed) {
    if (fields[key] !== undefined) {
      sets.push(`${key} = ?`);
      params.push(fields[key]);
    }
  }
  const affected = await timed('update_task', async (pool) => {
    if (sets.length === 0) {
      const [rows] = await pool.query('SELECT id FROM tasks WHERE id = ?', [id]);
      return rows.length;
    }
    const [result] = await pool.query(`UPDATE tasks SET ${sets.join(', ')} WHERE id = ?`, [...params, id]);
    return result.affectedRows;
  });
  if (affected === 0) return null;
  return getTask(id);
}

async function deleteTask(id) {
  return timed('delete_task', async (pool) => {
    const [result] = await pool.query('DELETE FROM tasks WHERE id = ?', [id]);
    return result.affectedRows > 0;
  });
}

async function getDashboardStats() {
  return timed('dashboard_stats', async (pool) => {
    const [[c]] = await pool.query(`
      SELECT
        COUNT(*) AS total,
        COALESCE(SUM(status = 'Pending'), 0) AS pending,
        COALESCE(SUM(status = 'In Progress'), 0) AS in_progress,
        COALESCE(SUM(status = 'Completed'), 0) AS completed,
        COALESCE(SUM(due_date < CURRENT_DATE() AND status <> 'Completed'), 0) AS overdue,
        COALESCE(SUM(priority = 'High'), 0) AS high,
        COALESCE(SUM(priority = 'Medium'), 0) AS medium,
        COALESCE(SUM(priority = 'Low'), 0) AS low
      FROM tasks
    `);
    const [recent] = await pool.query('SELECT * FROM tasks ORDER BY created_at DESC, id DESC LIMIT 5');
    const n = (v) => Number(v || 0);
    return {
      total: n(c.total),
      pending: n(c.pending),
      inProgress: n(c.in_progress),
      completed: n(c.completed),
      overdue: n(c.overdue),
      byStatus: [
        { name: 'Pending', count: n(c.pending) },
        { name: 'In Progress', count: n(c.in_progress) },
        { name: 'Completed', count: n(c.completed) }
      ],
      byPriority: [
        { name: 'High', count: n(c.high) },
        { name: 'Medium', count: n(c.medium) },
        { name: 'Low', count: n(c.low) }
      ],
      recentTasks: recent,
      generatedAt: new Date().toISOString()
    };
  });
}

module.exports = { listTasks, getTask, createTask, updateTask, deleteTask, getDashboardStats };
