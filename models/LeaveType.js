const mongoose = require('mongoose');

const leaveTypeSchema = new mongoose.Schema({
  name: { type: String, required: true, unique: true },
  defaultQuota: { type: Number, required: true },
  requiresApproval: { type: Boolean, default: true }, // per AVS order, all types are "subject to approval"
  requiresDocument: { type: Boolean, default: false }, // e.g. Medical Leave needs an authentic medical report
  countAllDays: { type: Boolean, default: false }, // true = counts Sundays/holidays too (e.g. Maternity: "180 days including Sunday & Holidays")
  description: { type: String, default: '' }
}, { timestamps: true });

module.exports = mongoose.model('LeaveType', leaveTypeSchema);