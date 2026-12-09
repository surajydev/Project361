import { describe, it, expect } from 'vitest';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import TasksPage from '../pages/TasksPage';
import { ToastProvider } from '../components/Toast';
import { parseHash } from '../hooks/useHashRoute';
import { mockFetch, sampleTask } from './fetchMock';

function renderPage(hash = '#/tasks') {
  return render(
    <ToastProvider>
      <TasksPage route={parseHash(hash)} />
    </ToastProvider>
  );
}

const listResponse = (tasks) => ({ body: { success: true, tasks, pagination: { page: 1, limit: 10, total: tasks.length, totalPages: 1 } } });

describe('TasksPage', () => {
  it('renders tasks returned by the API', async () => {
    mockFetch({ 'GET /api/tasks': listResponse([sampleTask(), sampleTask({ id: 2, title: 'Scale Swarm', status: 'Completed' })]) });
    renderPage();
    expect(await screen.findByText('Write the Jenkinsfile')).toBeInTheDocument();
    expect(screen.getByText('Scale Swarm')).toBeInTheDocument();
    expect(screen.getByRole('navigation', { name: 'Task list pages' }).textContent).toMatch(/Showing 1–2 of 2/);
  });

  it('applies filters from the URL hash', async () => {
    const { calls } = mockFetch({ 'GET /api/tasks': listResponse([]) });
    renderPage('#/tasks?status=Completed&overdue=true');
    await waitFor(() => expect(calls.length).toBeGreaterThan(0));
    expect(calls.at(-1).url).toContain('status=Completed');
    expect(calls.at(-1).url).toContain('overdue=true');
    expect(await screen.findByText('No matching tasks')).toBeInTheDocument();
  });

  it('shows an error state with retry when the database is unavailable', async () => {
    mockFetch({ 'GET /api/tasks': { status: 503, body: { success: false, error: 'Database is currently unavailable. Please try again shortly.' } } });
    renderPage();
    expect(await screen.findByText('Database unavailable')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Try again/ })).toBeInTheDocument();
  });

  it('creates a task through the modal and reloads the list', async () => {
    let tasks = [];
    const { calls } = mockFetch({
      'GET /api/tasks': () => listResponse(tasks),
      'POST /api/tasks': (url, init) => {
        const created = sampleTask({ id: 7, ...JSON.parse(init.body) });
        tasks = [created];
        return { status: 201, body: { success: true, task: created } };
      }
    });
    renderPage();
    await screen.findByText('No tasks yet');
    await userEvent.click(screen.getAllByRole('button', { name: /New task/ })[0]);
    const dialog = screen.getByRole('dialog');
    await userEvent.type(within(dialog).getByLabelText(/Title/), 'Configure Grafana');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Create task' }));

    expect(await screen.findByText('Task #7 created.')).toBeInTheDocument();
    expect(await screen.findByText('Configure Grafana')).toBeInTheDocument();
    expect(calls.find((c) => c.method === 'POST').body.title).toBe('Configure Grafana');
  });

  it('asks for confirmation before deleting', async () => {
    let tasks = [sampleTask()];
    const { calls } = mockFetch({
      'GET /api/tasks': () => listResponse(tasks),
      'DELETE /api/tasks/1': () => {
        tasks = [];
        return { body: { success: true } };
      }
    });
    renderPage();
    await userEvent.click(await screen.findByRole('button', { name: 'Delete task 1' }));
    expect(screen.getByRole('dialog', { name: 'Delete task?' })).toBeInTheDocument();
    expect(calls.some((c) => c.method === 'DELETE')).toBe(false);

    await userEvent.click(screen.getByRole('button', { name: 'Delete task' }));
    expect(await screen.findByText('Task #1 deleted.')).toBeInTheDocument();
    expect(calls.some((c) => c.method === 'DELETE')).toBe(true);
  });
});
