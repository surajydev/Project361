const { getPool } = require('../config/db');
const logger = require('../utils/logger');

/**
 * Idempotent schema migration. Safe to run on every start and from several
 * replicas at once (Swarm): a MySQL named lock serialises concurrent runs.
 * It never drops or truncates anything.
 */
const SCHEMA_SQL = `
  CREATE TABLE IF NOT EXISTS tasks (
    id INT AUTO_INCREMENT PRIMARY KEY,
    title VARCHAR(255) NOT NULL,
    description TEXT NULL,
    status ENUM('Pending', 'In Progress', 'Completed') NOT NULL DEFAULT 'Pending',
    priority ENUM('Low', 'Medium', 'High') NOT NULL DEFAULT 'Medium',
    due_date DATE NULL,
    created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    INDEX idx_status (status),
    INDEX idx_priority (priority),
    INDEX idx_due_date (due_date),
    INDEX idx_created_at (created_at)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
`;

const DEMO_TASKS = [
  ['Write Dockerfiles for frontend and backend', 'Multi-stage builds, non-root users, health checks', 'Completed', 'High', 1],
  ['Create the Jenkins declarative pipeline', 'Test, build, tag with commit SHA, push, deploy, verify', 'In Progress', 'High', 2],
  ['Provision Prometheus and Grafana', 'Scrape /metrics and provision the dashboard', 'In Progress', 'Medium', 3],
  ['Deploy the Docker Swarm stack', 'Scale backend from 2 to 4 replicas and test rollback', 'Pending', 'High', 5],
  ['Configure CloudWatch alarms on EC2', 'CPU alarm, status check alarm and log group retention', 'Pending', 'Low', 7]
];

async function migrate({ seedDemoData = false } = {}) {
  const conn = await getPool().getConnection();
  try {
    const [[lock]] = await conn.query("SELECT GET_LOCK('taskmgr_migration', 30) AS acquired");
    if (lock.acquired !== 1) throw new Error('Could not acquire migration lock within 30s');
    try {
      await conn.query(SCHEMA_SQL);
      if (seedDemoData) {
        const [[{ count }]] = await conn.query('SELECT COUNT(*) AS count FROM tasks');
        if (count === 0) {
          for (const [title, description, status, priority, days] of DEMO_TASKS) {
            await conn.query(
              'INSERT INTO tasks (title, description, status, priority, due_date) VALUES (?, ?, ?, ?, DATE_ADD(CURRENT_DATE, INTERVAL ? DAY))',
              [title, description, status, priority, days]
            );
          }
          logger.info('Seeded demonstration tasks into an empty database', { count: DEMO_TASKS.length });
        }
      }
    } finally {
      await conn.query("SELECT RELEASE_LOCK('taskmgr_migration')");
    }
  } finally {
    conn.release();
  }
}

module.exports = { migrate, SCHEMA_SQL };
