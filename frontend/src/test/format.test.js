import { describe, it, expect } from 'vitest';
import { formatDuration, isOverdue, todayISO } from '../utils/format';
import { parseHash } from '../hooks/useHashRoute';

describe('format utilities', () => {
  it('detects overdue tasks only when not completed', () => {
    expect(isOverdue({ due_date: '2000-01-01', status: 'Pending' })).toBe(true);
    expect(isOverdue({ due_date: '2000-01-01', status: 'Completed' })).toBe(false);
    expect(isOverdue({ due_date: todayISO(), status: 'Pending' })).toBe(false);
    expect(isOverdue({ due_date: null, status: 'Pending' })).toBe(false);
  });

  it('formats durations', () => {
    expect(formatDuration(42)).toBe('42s');
    expect(formatDuration(125)).toBe('2m 5s');
    expect(formatDuration(3 * 3600 + 60)).toBe('3h 1m');
    expect(formatDuration(90000)).toBe('1d 1h 0m');
  });

  it('parses hash routes', () => {
    const r = parseHash('#/tasks/12?status=Pending');
    expect(r.page).toBe('tasks');
    expect(r.id).toBe('12');
    expect(r.query.get('status')).toBe('Pending');
    expect(parseHash('').page).toBe('dashboard');
  });
});
