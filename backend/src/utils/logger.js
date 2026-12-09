/**
 * Minimal structured (JSON-lines) logger. JSON output is easy to search in
 * `docker logs`, CloudWatch Logs Insights and similar tools.
 * Never pass secrets or request bodies to this logger.
 */
const LEVELS = { debug: 10, info: 20, warn: 30, error: 40, silent: 100 };
const minLevel = LEVELS[process.env.LOG_LEVEL] || (process.env.NODE_ENV === 'test' ? LEVELS.warn : LEVELS.info);

function write(level, message, meta = {}) {
  if (LEVELS[level] < minLevel) return;
  const entry = { time: new Date().toISOString(), level, msg: message, ...meta };
  const line = JSON.stringify(entry);
  if (level === 'error' || level === 'warn') {
    process.stderr.write(line + '\n');
  } else {
    process.stdout.write(line + '\n');
  }
}

module.exports = {
  debug: (msg, meta) => write('debug', msg, meta),
  info: (msg, meta) => write('info', msg, meta),
  warn: (msg, meta) => write('warn', msg, meta),
  error: (msg, meta) => write('error', msg, meta)
};
