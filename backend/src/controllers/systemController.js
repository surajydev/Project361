const systemService = require('../services/systemService');
const { register } = require('../middleware/metrics');

function health(req, res) {
  res.json(systemService.health());
}

async function ready(req, res) {
  const result = await systemService.readiness();
  res.status(result.ready ? 200 : 503).json(result);
}

async function devopsStatus(req, res) {
  res.json(await systemService.devopsStatus());
}

async function metrics(req, res) {
  res.set('Content-Type', register.contentType);
  res.send(await register.metrics());
}

module.exports = { health, ready, devopsStatus, metrics };
