import { describe, it, expect, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import TaskForm from '../components/TaskForm';
import { ApiError } from '../api/client';

describe('TaskForm', () => {
  it('blocks submission and shows an error when the title is empty', async () => {
    const onSubmit = vi.fn();
    render(<TaskForm onSubmit={onSubmit} onCancel={() => {}} />);
    await userEvent.click(screen.getByRole('button', { name: 'Create task' }));
    expect(screen.getByText('Title is required.')).toBeInTheDocument();
    expect(onSubmit).not.toHaveBeenCalled();
  });

  it('submits trimmed values', async () => {
    const onSubmit = vi.fn().mockResolvedValue();
    render(<TaskForm onSubmit={onSubmit} onCancel={() => {}} />);
    await userEvent.type(screen.getByLabelText(/Title/), '  Deploy to EC2  ');
    await userEvent.selectOptions(screen.getByLabelText('Priority'), 'High');
    await userEvent.click(screen.getByRole('button', { name: 'Create task' }));
    expect(onSubmit).toHaveBeenCalledWith(expect.objectContaining({ title: 'Deploy to EC2', priority: 'High', status: 'Pending' }));
  });

  it('pre-fills values when editing', () => {
    render(
      <TaskForm
        initialTask={{ id: 3, title: 'Existing', description: 'd', status: 'Completed', priority: 'Low', due_date: '2030-05-01' }}
        onSubmit={vi.fn()}
        onCancel={() => {}}
      />
    );
    expect(screen.getByLabelText(/Title/)).toHaveValue('Existing');
    expect(screen.getByLabelText('Status')).toHaveValue('Completed');
    expect(screen.getByLabelText('Due date')).toHaveValue('2030-05-01');
    expect(screen.getByRole('button', { name: 'Save changes' })).toBeInTheDocument();
  });

  it('shows server-side validation errors next to the field', async () => {
    const onSubmit = vi.fn().mockRejectedValue(new ApiError('Title must be at most 255 characters.', { status: 400, details: [{ field: 'title', message: 'Title must be at most 255 characters.' }] }));
    render(<TaskForm onSubmit={onSubmit} onCancel={() => {}} />);
    await userEvent.type(screen.getByLabelText(/Title/), 'x');
    await userEvent.click(screen.getByRole('button', { name: 'Create task' }));
    expect(await screen.findAllByText('Title must be at most 255 characters.')).toHaveLength(2);
  });
});
