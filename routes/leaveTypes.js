const express = require('express');
const LeaveType = require('../models/LeaveType');
const { verifyToken } = require('../middleware/auth');

const router = express.Router();

// GET /api/leave-types
// Returns all leave types that exist, regardless of whether the logged-in user has a balance record yet
router.get('/', verifyToken, async (req, res) => {
  try {
    const types = await LeaveType.find({}).sort({ name: 1 });
    res.json(types);
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Server error fetching leave types' });
  }
});

module.exports = router;