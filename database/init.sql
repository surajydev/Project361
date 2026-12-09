-- =============================================================================
-- DevOps Task Management System - database schema
-- =============================================================================
-- The backend applies this same schema automatically and idempotently at
-- startup (backend/src/db/migrate.js), so with Docker Compose you do NOT need
-- to run this file. It is provided for:
--   * manual initialisation of AWS RDS or another external MySQL server
--   * reference / viva explanation of the data model
--
-- Usage (RDS example, from the EC2 host):
--   mysql -h <rds-endpoint> -u admin -p < database/init.sql
--
-- It never drops or truncates data.
-- =============================================================================

CREATE DATABASE IF NOT EXISTS task_db CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
USE task_db;

CREATE TABLE IF NOT EXISTS tasks (
    id          INT AUTO_INCREMENT PRIMARY KEY,
    title       VARCHAR(255) NOT NULL,
    description TEXT NULL,
    status      ENUM('Pending', 'In Progress', 'Completed') NOT NULL DEFAULT 'Pending',
    priority    ENUM('Low', 'Medium', 'High') NOT NULL DEFAULT 'Medium',
    due_date    DATE NULL,
    created_at  TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at  TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    INDEX idx_status (status),
    INDEX idx_priority (priority),
    INDEX idx_due_date (due_date),
    INDEX idx_created_at (created_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Application user for RDS (run as the RDS master user; choose your own password):
--   CREATE USER IF NOT EXISTS 'taskuser'@'%' IDENTIFIED BY '<strong-password>';
--   GRANT SELECT, INSERT, UPDATE, DELETE, CREATE, INDEX ON task_db.* TO 'taskuser'@'%';
