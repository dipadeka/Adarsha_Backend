const mongoose = require('mongoose');

const leaveBalanceSchema = new mongoose.Schema({
  userId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
  leaveTypeId: { type: mongoose.Schema.Types.ObjectId, ref: 'LeaveType', required: true },
  year: { type: Number, required: true },
  allotted: { type: Number, required: true },
  used: { type: Number, default: 0 },
  remaining: { type: Number, required: true }
});

module.exports = mongoose.model('LeaveBalance', leaveBalanceSchema);