const mongoose = require('mongoose');

// One attendance document per teacher per calendar day.
// `date` is always stored as UTC midnight for that calendar day — this
// matches exactly how the frontend reads it back (see
// Frontend/src/.../MarkAttendance.js -> getRecordDateKey(), which slices
// the ISO date string directly to avoid any local-timezone shift).
const attendanceSchema = new mongoose.Schema(
  {
    teacher: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: true
    },
    date: {
      type: Date,
      required: true
    },
    status: {
      type: String,
      enum: ['present', 'absent', 'on-leave', 'holiday', 'review', 'fail'],
      default: 'present'
    },
    halfDay: {
      type: Boolean,
      default: false
    },
    checkInTime: {
      type: Date,
      default: null
    },
    lateMinutes: {
      type: Number,
      default: 0
    },
    checkOutTime: {
      type: Date,
      default: null
    },
    totalWorkedSeconds: {
      type: Number,
      default: 0
    },
    checkInSelfiePath: String,
    checkOutSelfiePath: String,
    checkInLocation: {
      latitude: Number,
      longitude: Number
    },
    checkOutLocation: {
      latitude: Number,
      longitude: Number
    },
    checkInDistanceFromSchoolMeters: {
      type: Number,
      default: null
    },
    checkOutDistanceFromSchoolMeters: {
      type: Number,
      default: null
    },
    method: {
      type: String,
      default: 'self-checkin'
    },
    manualRequest: {
      isManual: { type: Boolean, default: false },
      action: { type: String, enum: ['checkin', 'checkout'] },
      reason: String,
      note: String,
      evidencePath: String,
      submittedAt: Date
    },
    reviewResolution: {
      decision: { type: String, enum: ['approved', 'rejected'], default: null },
      remarks: String,
      resolvedAt: Date,
      resolvedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' }
    },
    // The CURRENT appeal on this record (if any). A teacher may only have
    // one active appeal at a time: once this is 'submitted' or
    // 'under_review', POST /:id/appeal rejects a second attempt. A
    // *re*-appeal is only allowed once this one reaches status
    // 'resolved' with outcome 'rejected' — at which point the old appeal
    // is archived into appealHistory below and this object is replaced
    // with the fresh submission. If outcome is 'approved', the record's
    // top-level `status` is no longer appealable anyway (see
    // APPEALABLE_STATUSES in routes/attendance.js), so no re-appeal path
    // is needed for that case.
    appeal: {
      status: { type: String, enum: ['submitted', 'under_review', 'resolved'], default: null },
      reason: String,
      evidencePath: String,
      submittedAt: Date,
      resolvedAt: Date,
      resolvedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
      outcome: { type: String, enum: ['approved', 'rejected'], default: null },
      resolutionNote: String
    },
    // Archive of every PRIOR appeal on this record, oldest first. Only
    // populated once a re-appeal happens — most records will have an
    // empty array here. Kept so a rejected-then-reappealed record still
    // has a full audit trail instead of silently overwriting history.
    appealHistory: {
      type: [
        {
          status: String,
          reason: String,
          evidencePath: String,
          submittedAt: Date,
          resolvedAt: Date,
          resolvedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
          outcome: String,
          resolutionNote: String
        }
      ],
      default: []
    }
  },
  { timestamps: true }
);

attendanceSchema.index(
  { teacher: 1, date: 1 },
  {
    unique: true,
    partialFilterExpression: {
      teacher: { $type: 'objectId' },
      date: { $type: 'date' }
    }
  }
);

module.exports = mongoose.model('Attendance', attendanceSchema);