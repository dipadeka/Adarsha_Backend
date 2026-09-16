const mongoose = require('mongoose');

const leaveApplicationSchema = new mongoose.Schema({
  userId: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'User',
    required: true
  },
  leaveTypeId: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'LeaveType',
    required: true
  },
  fromDate: {
    type: Date,
    required: true
  },
  toDate: {
    type: Date,
    required: true
  },
  days: {
    type: Number,
    required: true // working days requested, calculated server-side before saving
  },
  reason: {
    type: String,
    required: true,
    trim: true
  },
  status: {
    type: String,
    enum: ['pending', 'approved', 'rejected'],
    default: 'pending'
  },
  // The role of whoever SUBMITTED this application, captured at creation
  // time. routes/leave.js uses APPROVER_FOR_APPLICANT_ROLE to resolve who
  // is allowed to see/act on it:
  //   teacher     -> admin
  //   headmaster  -> district_admin (AVS)
  //   admin       -> district_admin (AVS)
  applicantRole: {
    type: String,
    enum: ['teacher', 'admin', 'headmaster'],
    required: true
  },
  appliedOn: {
    type: Date,
    default: Date.now
  },
  actionedBy: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'User',
    default: null // set to the approver's userId when approved/rejected
  },
  actionedOn: {
    type: Date,
    default: null
  },
  adminRemarks: {
    type: String,
    trim: true,
    default: ''
  }
}, { timestamps: true });

// Speeds up the overlap check and the "list my applications" queries
leaveApplicationSchema.index({ userId: 1, status: 1 });
// Speeds up the role-scoped pending/all queries used by /pending and /all
leaveApplicationSchema.index({ applicantRole: 1, status: 1 });

module.exports = mongoose.model('LeaveApplication', leaveApplicationSchema);