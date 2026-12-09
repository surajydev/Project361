const express = require('express');
const c = require('../controllers/taskController');
const asyncHandler = require('../utils/asyncHandler');
const {
  validateCreateTask,
  validateUpdateTask,
  validateStatusBody,
  validateIdParam,
  validateListQuery
} = require('../middleware/validator');

const router = express.Router();

router.get('/', validateListQuery, asyncHandler(c.list));
router.post('/', validateCreateTask, asyncHandler(c.create));
router.get('/:id', validateIdParam, asyncHandler(c.get));
router.put('/:id', validateIdParam, validateUpdateTask, asyncHandler(c.update));
router.patch('/:id/status', validateIdParam, validateStatusBody, asyncHandler(c.updateStatus));
router.delete('/:id', validateIdParam, asyncHandler(c.remove));

module.exports = router;
