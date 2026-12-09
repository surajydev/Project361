const taskService = require('../services/taskService');
const HttpError = require('../utils/httpError');

const notFound = (id) => new HttpError(404, `Task #${id} not found.`);

async function list(req, res) {
  const result = await taskService.listTasks(req.filters);
  res.json({ success: true, ...result });
}

async function get(req, res) {
  const task = await taskService.getTask(req.taskId);
  if (!task) throw notFound(req.taskId);
  res.json({ success: true, task });
}

async function create(req, res) {
  const task = await taskService.createTask(req.validBody);
  res.status(201).location(`/api/tasks/${task.id}`).json({ success: true, task, message: 'Task created.' });
}

async function update(req, res) {
  const task = await taskService.updateTask(req.taskId, req.validBody);
  if (!task) throw notFound(req.taskId);
  res.json({ success: true, task, message: 'Task updated.' });
}

async function updateStatus(req, res) {
  const task = await taskService.updateTask(req.taskId, req.validBody);
  if (!task) throw notFound(req.taskId);
  res.json({ success: true, task, message: `Status changed to ${task.status}.` });
}

async function remove(req, res) {
  const deleted = await taskService.deleteTask(req.taskId);
  if (!deleted) throw notFound(req.taskId);
  res.json({ success: true, message: `Task #${req.taskId} deleted.` });
}

async function stats(req, res) {
  const data = await taskService.getDashboardStats();
  res.json({ success: true, stats: data });
}

module.exports = { list, get, create, update, updateStatus, remove, stats };
