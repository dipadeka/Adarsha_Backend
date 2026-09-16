const express = require('express');
const multer = require('multer');
const path = require('path');
const fs = require('fs');
const mongoose = require('mongoose');
const Attendance = require('../models/Attendance');
const LeaveApplication = require('../models/LeaveApplication');
const { verifyToken, isAdmin } = require('../middleware/auth');

const router = express.Router();

const UPLOAD_DIR = path.join(__dirname, '..', 'uploads', 'selfies');
fs.mkdirSync(UPLOAD_DIR, { recursive: true });

const storage = multer.diskStorage({
  destination: (req, file, cb) => cb(null, UPLOAD_DIR),
  filename: (req, file, cb) => {
    const ext = path.extname(file.originalname) || '.jpg';
    cb(null, `${req.user.userId}-${Date.now()}${ext}`);
  }
});

const upload = multer({
  storage,
  limits: { fileSize: 5 * 1024 * 1024 },
  fileFilter: (req, file, cb) => {
    if (!file.mimetype.startsWith('image/')) {
      return cb(new Error('Only image files are allowed'));
    }
    cb(null, true);
  }
});

function handleSelfieUpload(req, res, next) {
  upload.single('selfie')(req, res, (err) => {
    if (err) {
      return res.status(400).json({ error: err.message || 'Upload failed' });
    }
    next();
  });
}

function handleEvidenceUpload(req, res, next) {
  upload.single('evidence')(req, res, (err) => {
    if (err) {
      return res.status(400).json({ error: err.message || 'Upload failed' });
    }
    next();
  });
}

function getTodayUTCDateOnly() {
  const now = new Date();
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
}

function distanceInMeters(lat1, lon1, lat2, lon2) {
  const R = 6371000;
  const toRad = (deg) => (deg * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLon = toRad(lon2 - lon1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLon / 2) ** 2;
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return R * c;
}

const SCHOOL_LAT = process.env.SCHOOL_LAT ? Number(process.env.SCHOOL_LAT) : null;
const SCHOOL_LNG = process.env.SCHOOL_LNG ? Number(process.env.SCHOOL_LNG) : null;
const GEOFENCE_RADIUS_METERS = process.env.GEOFENCE_RADIUS_METERS
  ? Number(process.env.GEOFENCE_RADIUS_METERS)
  : 200;
const ENFORCE_GEOFENCE = process.env.ENFORCE_GEOFENCE === 'true';

const MANUAL_REQUEST_REASONS = new Set([
  'camera_failure',
  'poor_lighting',
  'network_issue',
  'religious_attire',
  'other'
]);

const APPEALABLE_STATUSES = new Set(['absent', 'fail']);

// Same late-arrival cutoff as Frontend/src/pages/teacher/MarkAttendance.jsx
// uses client-side (SCHOOL_START_HOUR / SCHOOL_START_MINUTE there).
// Kept in sync here so /summary's "late" bucket always matches what the
// calendar view marks as late for the same record.
const SCHOOL_START_HOUR = 10;
const SCHOOL_START_MINUTE = 0;

function getLateMinutes(checkInTime) {
  if (!checkInTime) return 0;
  const t = new Date(checkInTime);
  const minutesSinceMidnight = t.getHours() * 60 + t.getMinutes();
  const cutoff = SCHOOL_START_HOUR * 60 + SCHOOL_START_MINUTE;
  return minutesSinceMidnight > cutoff ? minutesSinceMidnight - cutoff : 0;
}

function dateKeyUTC(date) {
  const d = new Date(date);
  const year = d.getUTCFullYear();
  const month = String(d.getUTCMonth() + 1).padStart(2, '0');
  const day = String(d.getUTCDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

function getUserAttendanceFilter(userId, date) {
  return { teacher: userId, date };
}

// Every attendance operation must be owned by the authenticated Mongo user.
// Keep this value separate from request body/form fields so one teacher can
// never submit attendance under another teacher's identity.
function getAttendanceUserId(req) {
  const userId = req.user?.userId;
  if (!userId || !mongoose.isValidObjectId(userId)) {
    const error = new Error('Authenticated user identity is invalid');
    error.statusCode = 401;
    throw error;
  }
  return userId;
}

// GET /api/attendance/today
router.get('/today', verifyToken, async (req, res) => {
  try {
    const userId = getAttendanceUserId(req);
    const today = getTodayUTCDateOnly();
    const record = await Attendance.findOne(getUserAttendanceFilter(userId, today));
    const sessionOpen = !!record?.checkInTime && !record.checkOutTime;
    res.json({
      checkedIn: sessionOpen,
      status: record?.status || null,
      checkInTime: sessionOpen ? record.checkInTime : null,
      checkOutTime: record?.checkOutTime || null
    });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Server error checking attendance status' });
  }
});

// GET /api/attendance/session-status
router.get('/session-status', verifyToken, async (req, res) => {
  try {
    const userId = getAttendanceUserId(req);
    const today = getTodayUTCDateOnly();
    const record = await Attendance.findOne(getUserAttendanceFilter(userId, today));

    if (!record) {
      return res.json({ sessionOpen: false, checkInTime: null, totalWorkedSeconds: 0 });
    }

    const sessionOpen = !!record.checkInTime && !record.checkOutTime;

    res.json({
      sessionOpen,
      checkInTime: sessionOpen ? record.checkInTime : null,
      totalWorkedSeconds: record.totalWorkedSeconds || 0
    });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Server error loading today\u2019s attendance session status' });
  }
});

// GET /api/attendance/month?year=2026&month=7
router.get('/month', verifyToken, async (req, res) => {
  try {
    const userId = getAttendanceUserId(req);
    const now = new Date();
    const year = Number(req.query.year) || now.getUTCFullYear();
    const month = Number(req.query.month) || now.getUTCMonth() + 1;

    if (month < 1 || month > 12) {
      return res.status(400).json({ error: 'Month must be between 1 and 12' });
    }

    const start = new Date(Date.UTC(year, month - 1, 1));
    const end = new Date(Date.UTC(year, month, 1));
    const records = await Attendance.find({
      teacher: userId,
      date: { $gte: start, $lt: end }
    }).sort({ date: 1 });

    res.json({ year, month, records });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Server error loading attendance register' });
  }
});

// GET /api/attendance/summary?months=6
// Powers the "Monthly Attendance" chart in Frontend/src/pages/teacher/Analytics.jsx.
// Returns an array of { label, present, late, absent, onLeave } for the
// last `months` calendar months (oldest first, current month last),
// derived directly from this teacher's real Attendance + LeaveApplication
// records so it always reflects whatever's actually saved -- there is no
// separately-maintained summary table to fall out of sync.
//
// Classification per calendar day (Sundays and days from "today" onward
// are skipped entirely, matching the weekly-off/future/pending handling
// in MarkAttendance.jsx's buildMonthDays()):
//   - Attendance record with status 'present'   -> 'present' or 'late'
//       (split using getLateMinutes, same cutoff as the calendar view)
//   - Attendance record with status 'absent'/'fail' -> 'absent'
//   - Attendance record with status 'on-leave'  -> 'onLeave'
//   - No Attendance record for that day:
//       - if covered by an APPROVED LeaveApplication for this teacher -> 'onLeave'
//       - otherwise -> 'absent'
//   - Attendance record with status 'review'/'holiday'/'weekly-off'
//     -> excluded from all counts (not yet a settled outcome)
router.get('/summary', verifyToken, async (req, res) => {
  try {
    const userId = getAttendanceUserId(req);
    const monthsBack = Math.min(Math.max(Number(req.query.months) || 6, 1), 12);
    const now = new Date();
    const todayKey = dateKeyUTC(getTodayUTCDateOnly());

    // Build the list of {year, month} pairs, oldest first, ending at the
    // current month.
    const monthList = [];
    for (let i = monthsBack - 1; i >= 0; i -= 1) {
      const d = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - i, 1));
      monthList.push({ year: d.getUTCFullYear(), month: d.getUTCMonth() + 1 });
    }

    const overallStart = new Date(Date.UTC(monthList[0].year, monthList[0].month - 1, 1));
    const overallEnd = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 1));

    const [attendanceRecords, approvedLeaves] = await Promise.all([
      Attendance.find({
        teacher: userId,
        date: { $gte: overallStart, $lt: overallEnd }
      }),
      LeaveApplication.find({
        userId,
        status: 'approved',
        fromDate: { $lt: overallEnd },
        toDate: { $gte: overallStart }
      })
    ]);

    const attendanceByDateKey = new Map(attendanceRecords.map((r) => [dateKeyUTC(r.date), r]));

    function isDateOnApprovedLeave(date) {
      const time = date.getTime();
      return approvedLeaves.some((lv) => {
        const from = new Date(lv.fromDate);
        const to = new Date(lv.toDate);
        const fromUTC = new Date(Date.UTC(from.getUTCFullYear(), from.getUTCMonth(), from.getUTCDate())).getTime();
        const toUTC = new Date(Date.UTC(to.getUTCFullYear(), to.getUTCMonth(), to.getUTCDate())).getTime();
        return time >= fromUTC && time <= toUTC;
      });
    }

    const summary = monthList.map(({ year, month }) => {
      const daysInMonth = new Date(Date.UTC(year, month, 0)).getUTCDate();
      const counts = { present: 0, late: 0, absent: 0, onLeave: 0 };

      for (let day = 1; day <= daysInMonth; day += 1) {
        const date = new Date(Date.UTC(year, month - 1, day));
        if (date.getUTCDay() === 0) continue; // weekly-off, matches frontend

        const key = dateKeyUTC(date);
        if (key >= todayKey) continue; // today (still pending) and future days excluded

        const record = attendanceByDateKey.get(key);

        if (record) {
          if (record.status === 'present') {
            if (getLateMinutes(record.checkInTime) > 0) counts.late += 1;
            else counts.present += 1;
          } else if (record.status === 'absent' || record.status === 'fail') {
            counts.absent += 1;
          } else if (record.status === 'on-leave') {
            counts.onLeave += 1;
          }
          // 'review' and 'holiday' records are intentionally left out of
          // every bucket -- not yet a settled attendance outcome.
        } else if (isDateOnApprovedLeave(date)) {
          counts.onLeave += 1;
        } else {
          counts.absent += 1;
        }
      }

      const label = new Date(Date.UTC(year, month - 1, 1)).toLocaleDateString('en-US', {
        month: 'short',
        year: 'numeric',
        timeZone: 'UTC'
      });

      return { label, ...counts };
    });

    res.json(summary);
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Server error loading attendance summary' });
  }
});

// GET /api/attendance/me?limit=7&relevantOnly=true
// Powers the "Recent attendance & appeals" panel in SelfieCheckIn.jsx.
//
// relevantOnly=true restricts results to records that are actually
// appeal-relevant: status 'absent'/'fail' (APPEALABLE_STATUSES) OR any
// record that already has an appeal on it (submitted / under_review /
// resolved) — so a routine 'present' day never shows up here just
// because it happens to be recent. Without this param the endpoint
// behaves exactly as before (all recent records), so nothing else that
// calls GET /me is affected.
router.get('/me', verifyToken, async (req, res) => {
  try {
    const userId = getAttendanceUserId(req);
    const limit = Math.min(Number(req.query.limit) || 10, 60);
    const relevantOnly = req.query.relevantOnly === 'true';

    const query = { teacher: userId };
    if (relevantOnly) {
      query.$or = [
        { status: { $in: Array.from(APPEALABLE_STATUSES) } },
        { 'appeal.status': { $ne: null } }
      ];
    }

    const records = await Attendance.find(query)
      .sort({ date: -1 })
      .limit(limit);

    res.json({
      records: records.map((r) => ({
        id: r._id,
        date: r.date,
        status: r.status,
        checkInTime: r.checkInTime,
        checkOutTime: r.checkOutTime,
        method: r.method,
        failureReason: r.manualRequest?.reason || null,
        manualNote: r.manualRequest?.note || null,
        appeal:
          r.appeal && r.appeal.status
            ? {
                id: r._id,
                status: r.appeal.status,
                outcome: r.appeal.outcome || null,
                resolutionNote: r.appeal.resolutionNote || null,
                submittedAt: r.appeal.submittedAt
              }
            : null,
        canReappeal:
          APPEALABLE_STATUSES.has(r.status) &&
          !!r.appeal &&
          r.appeal.status === 'resolved' &&
          r.appeal.outcome === 'rejected'
      }))
    });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Server error loading attendance history' });
  }
});

// GET /api/attendance/admin/pending-review
router.get('/admin/pending-review', verifyToken, isAdmin, async (req, res) => {
  try {
    const records = await Attendance.find({
      status: 'review',
      'reviewResolution.decision': null
    })
      .populate('teacher', 'name email')
      .sort({ 'manualRequest.submittedAt': -1, date: -1 });

    res.json({
      records: records.map((r) => ({
        id: r._id,
        teacherName: r.teacher?.name || 'Unknown',
        teacherEmail: r.teacher?.email || '',
        action: r.manualRequest?.action || (r.checkOutTime ? 'checkout' : 'checkin'),
        date: r.date,
        checkInTime: r.checkInTime,
        checkOutTime: r.checkOutTime,
        reason: r.manualRequest?.reason || null,
        note: r.manualRequest?.note || null,
        evidencePath: r.manualRequest?.evidencePath || null
      }))
    });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Server error loading pending review queue' });
  }
});

// GET /api/attendance/admin/pending-appeals
router.get('/admin/pending-appeals', verifyToken, isAdmin, async (req, res) => {
  try {
    const records = await Attendance.find({
      'appeal.status': { $in: ['submitted', 'under_review'] }
    })
      .populate('teacher', 'name email')
      .sort({ 'appeal.submittedAt': -1, date: -1 });

    res.json({
      records: records.map((r) => ({
        id: r._id,
        teacherName: r.teacher?.name || 'Unknown',
        teacherEmail: r.teacher?.email || '',
        date: r.date,
        recordStatus: r.status,
        reason: r.appeal?.reason || '',
        evidencePath: r.appeal?.evidencePath || null,
        submittedAt: r.appeal?.submittedAt || null,
        priorAppealCount: r.appealHistory?.length || 0
      }))
    });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Server error loading pending appeals queue' });
  }
});

// POST /api/attendance/checkin
router.post('/checkin', verifyToken, handleSelfieUpload, async (req, res) => {
  try {
    const userId = getAttendanceUserId(req);
    const { latitude, longitude } = req.body;

    if (!req.file) {
      return res.status(400).json({ error: 'Selfie image is required' });
    }
    if (!latitude || !longitude) {
      return res.status(400).json({ error: 'Location is required' });
    }

    const lat = Number(latitude);
    const lng = Number(longitude);

    if (Number.isNaN(lat) || Number.isNaN(lng)) {
      fs.unlink(req.file.path, () => {});
      return res.status(400).json({ error: 'Invalid location data' });
    }

    const today = getTodayUTCDateOnly();
    let attendance = await Attendance.findOne(getUserAttendanceFilter(userId, today));
    if (attendance?.checkInTime && !attendance.checkOutTime) {
      fs.unlink(req.file.path, () => {});
      return res.status(200).json({
        message: 'You are already checked in for today',
        attendance: { ...attendance.toObject(), result: 'pass' }
      });
    }
    if (attendance?.checkOutTime) {
      fs.unlink(req.file.path, () => {});
      return res.status(400).json({ error: 'You have already checked out today.' });
    }

    let distance = null;
    if (SCHOOL_LAT !== null && SCHOOL_LNG !== null) {
      distance = distanceInMeters(lat, lng, SCHOOL_LAT, SCHOOL_LNG);
      if (distance > GEOFENCE_RADIUS_METERS && ENFORCE_GEOFENCE) {
        fs.unlink(req.file.path, () => {});
        return res.status(400).json({
          error: `You appear to be ${Math.round(distance)}m from school, outside the allowed ${GEOFENCE_RADIUS_METERS}m radius`
        });
      }
    }

    if (!attendance) {
      attendance = new Attendance({ teacher: userId, date: today });
    }
    attendance.status = 'present';
    attendance.checkInTime = new Date();
    attendance.lateMinutes = getLateMinutes(attendance.checkInTime);
    attendance.checkInLocation = { latitude: lat, longitude: lng };
    attendance.checkInDistanceFromSchoolMeters = distance;
    attendance.checkInSelfiePath = `uploads/selfies/${req.file.filename}`;
    attendance.method = 'self-checkin';
    await attendance.save();

    res.status(201).json({
      message: 'Attendance marked successfully',
      attendance: { ...attendance.toObject(), result: 'pass' }
    });
  } catch (err) {
    console.error(err);
    if (req.file) fs.unlink(req.file.path, () => {});
    if (err.code === 11000) {
      return res.status(400).json({ error: 'Attendance already marked for today' });
    }
    res.status(500).json({ error: 'Server error marking attendance' });
  }
});

// POST /api/attendance/checkout
router.post('/checkout', verifyToken, handleSelfieUpload, async (req, res) => {
  try {
    const userId = getAttendanceUserId(req);
    const { latitude, longitude } = req.body;

    if (!req.file) {
      return res.status(400).json({ error: 'Selfie image is required' });
    }
    if (!latitude || !longitude) {
      return res.status(400).json({ error: 'Location is required' });
    }

    const lat = Number(latitude);
    const lng = Number(longitude);

    if (Number.isNaN(lat) || Number.isNaN(lng)) {
      fs.unlink(req.file.path, () => {});
      return res.status(400).json({ error: 'Invalid location data' });
    }

    const today = getTodayUTCDateOnly();
    const existing = await Attendance.findOne(getUserAttendanceFilter(userId, today));

    if (!existing || !existing.checkInTime) {
      fs.unlink(req.file.path, () => {});
      return res.status(400).json({ error: 'You don\u2019t have an open check-in today. Use Check In instead.' });
    }
    if (existing.checkOutTime) {
      fs.unlink(req.file.path, () => {});
      return res.status(400).json({ error: 'You have already checked out today.' });
    }

    let distance = null;
    if (SCHOOL_LAT !== null && SCHOOL_LNG !== null) {
      distance = distanceInMeters(lat, lng, SCHOOL_LAT, SCHOOL_LNG);
      if (distance > GEOFENCE_RADIUS_METERS && ENFORCE_GEOFENCE) {
        fs.unlink(req.file.path, () => {});
        return res.status(400).json({
          error: `You appear to be ${Math.round(distance)}m from school, outside the allowed ${GEOFENCE_RADIUS_METERS}m radius`
        });
      }
    }

    const checkOutTime = new Date();
    const elapsedSeconds = Math.max(
      0,
      (checkOutTime.getTime() - new Date(existing.checkInTime).getTime()) / 1000
    );

    existing.checkOutTime = checkOutTime;
    existing.totalWorkedSeconds = (existing.totalWorkedSeconds || 0) + elapsedSeconds;
    existing.checkOutLocation = { latitude: lat, longitude: lng };
    existing.checkOutDistanceFromSchoolMeters = distance;
    existing.checkOutSelfiePath = `uploads/selfies/${req.file.filename}`;

    await existing.save();

    res.status(200).json({
      message: 'Checked out successfully',
      attendance: { ...existing.toObject(), result: 'pass' }
    });
  } catch (err) {
    console.error(err);
    if (req.file) fs.unlink(req.file.path, () => {});
    res.status(500).json({ error: 'Server error checking out' });
  }
});

// POST /api/attendance/manual-request
router.post('/manual-request', verifyToken, handleEvidenceUpload, async (req, res) => {
  try {
    const userId = getAttendanceUserId(req);
    const { action, reason, note, latitude, longitude } = req.body;

    if (action !== 'checkin' && action !== 'checkout') {
      if (req.file) fs.unlink(req.file.path, () => {});
      return res.status(400).json({ error: 'action must be "checkin" or "checkout"' });
    }
    if (!reason || !MANUAL_REQUEST_REASONS.has(reason)) {
      if (req.file) fs.unlink(req.file.path, () => {});
      return res.status(400).json({ error: 'Please select a valid reason.' });
    }
    if (!note || !note.trim()) {
      if (req.file) fs.unlink(req.file.path, () => {});
      return res.status(400).json({ error: "Please add a short note describing what happened." });
    }

    const today = getTodayUTCDateOnly();
    let existing = await Attendance.findOne(getUserAttendanceFilter(userId, today));

    const lat = latitude !== undefined && latitude !== '' ? Number(latitude) : null;
    const lng = longitude !== undefined && longitude !== '' ? Number(longitude) : null;
    const hasLocation = lat !== null && lng !== null && !Number.isNaN(lat) && !Number.isNaN(lng);
    let distance = null;
    if (hasLocation && SCHOOL_LAT !== null && SCHOOL_LNG !== null) {
      distance = distanceInMeters(lat, lng, SCHOOL_LAT, SCHOOL_LNG);
    }

    const manualRequest = {
      isManual: true,
      action,
      reason,
      note: note.trim(),
      evidencePath: req.file ? `uploads/selfies/${req.file.filename}` : null,
      submittedAt: new Date()
    };

    if (action === 'checkin') {
      if (existing && existing.checkInTime) {
        if (req.file) fs.unlink(req.file.path, () => {});
        return res.status(400).json({ error: 'Attendance already marked for today.' });
      }
      if (!existing) {
        existing = new Attendance({
          teacher: userId,
          date: today
        });
      }
      existing.status = 'review';
      existing.checkInTime = new Date();
      existing.method = 'manual-request';
      existing.manualRequest = manualRequest;
      if (hasLocation) {
        existing.checkInLocation = { latitude: lat, longitude: lng };
        existing.checkInDistanceFromSchoolMeters = distance;
      }
    } else {
      if (!existing || !existing.checkInTime) {
        if (req.file) fs.unlink(req.file.path, () => {});
        return res.status(400).json({ error: "You don't have an open check-in today to check out from." });
      }
      if (existing.checkOutTime) {
        if (req.file) fs.unlink(req.file.path, () => {});
        return res.status(400).json({ error: 'You have already checked out today.' });
      }
      existing.status = 'review';
      existing.checkOutTime = new Date();
      existing.method = 'manual-request';
      existing.manualRequest = manualRequest;
      if (hasLocation) {
        existing.checkOutLocation = { latitude: lat, longitude: lng };
        existing.checkOutDistanceFromSchoolMeters = distance;
      }
    }

    await existing.save();

    res.status(200).json({
      message: 'Manual request submitted for review',
      attendance: { ...existing.toObject(), result: 'review', reason }
    });
  } catch (err) {
    console.error(err);
    if (req.file) fs.unlink(req.file.path, () => {});
    if (err.code === 11000) {
      return res.status(400).json({ error: 'Attendance already marked for today' });
    }
    res.status(500).json({ error: 'Server error submitting manual request' });
  }
});

// POST /api/attendance/:id/resolve-review
router.post('/:id/resolve-review', verifyToken, isAdmin, async (req, res) => {
  try {
    const userId = getAttendanceUserId(req);
    const { decision, remarks, workedSeconds } = req.body;

    if (decision !== 'approve' && decision !== 'reject') {
      return res.status(400).json({ error: 'decision must be "approve" or "reject"' });
    }
    if (decision === 'reject' && (!remarks || !remarks.trim())) {
      return res.status(400).json({ error: 'Remarks are required when rejecting.' });
    }

    const record = await Attendance.findById(req.params.id);
    if (!record) {
      return res.status(404).json({ error: 'Attendance record not found' });
    }
    if (record.status !== 'review') {
      return res.status(400).json({ error: 'This record is not awaiting review.' });
    }

    record.status = decision === 'approve' ? 'present' : 'absent';
    record.reviewResolution = {
      decision: decision === 'approve' ? 'approved' : 'rejected',
      remarks: remarks || '',
      resolvedAt: new Date(),
      resolvedBy: userId
    };

    if (
      decision === 'approve' &&
      workedSeconds !== undefined &&
      workedSeconds !== null &&
      workedSeconds !== ''
    ) {
      const secs = Number(workedSeconds);
      if (!Number.isNaN(secs) && secs >= 0) {
        record.totalWorkedSeconds = secs;
      }
    }

    await record.save();

    res.status(200).json({
      message: `Review ${decision === 'approve' ? 'approved' : 'rejected'}`,
      attendance: record
    });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Server error resolving review' });
  }
});

// POST /api/attendance/:id/appeal
router.post('/:id/appeal', verifyToken, handleEvidenceUpload, async (req, res) => {
  try {
    const userId = getAttendanceUserId(req);
    const { reason } = req.body;

    if (!reason || !reason.trim()) {
      if (req.file) fs.unlink(req.file.path, () => {});
      return res.status(400).json({ error: "Please describe why you're appealing this record." });
    }

    const record = await Attendance.findOne({ _id: req.params.id, teacher: userId });
    if (!record) {
      if (req.file) fs.unlink(req.file.path, () => {});
      return res.status(404).json({ error: 'Attendance record not found' });
    }
    if (!APPEALABLE_STATUSES.has(record.status)) {
      if (req.file) fs.unlink(req.file.path, () => {});
      return res.status(400).json({ error: 'This record type cannot be appealed.' });
    }

    if (record.appeal && record.appeal.status) {
      const isStillOpen = record.appeal.status === 'submitted' || record.appeal.status === 'under_review';
      if (isStillOpen) {
        if (req.file) fs.unlink(req.file.path, () => {});
        return res.status(400).json({ error: 'An appeal is already pending for this record.' });
      }
      if (record.appeal.outcome !== 'rejected') {
        if (req.file) fs.unlink(req.file.path, () => {});
        return res.status(400).json({ error: 'This record has already been resolved and cannot be re-appealed.' });
      }
      record.appealHistory.push(record.appeal.toObject());
    }
    record.appeal = {
      status: 'submitted',
      reason: reason.trim(),
      evidencePath: req.file ? `uploads/selfies/${req.file.filename}` : null,
      submittedAt: new Date(),
      resolvedAt: null,
      resolvedBy: null,
      outcome: null,
      resolutionNote: null
    };
    await record.save();

    res.status(201).json({
      message: record.appealHistory.length > 0 ? 'Re-appeal submitted' : 'Appeal submitted',
      appeal: {
        id: record._id,
        status: record.appeal.status,
        submittedAt: record.appeal.submittedAt
      }
    });
  } catch (err) {
    console.error(err);
    if (req.file) fs.unlink(req.file.path, () => {});
    res.status(500).json({ error: 'Server error submitting appeal' });
  }
});

// POST /api/attendance/:id/resolve-appeal
router.post('/:id/resolve-appeal', verifyToken, isAdmin, async (req, res) => {
  try {
    const userId = getAttendanceUserId(req);
    const { decision, remarks } = req.body;

    if (decision !== 'approve' && decision !== 'reject') {
      return res.status(400).json({ error: 'decision must be "approve" or "reject"' });
    }

    const record = await Attendance.findById(req.params.id);
    if (!record) {
      return res.status(404).json({ error: 'Attendance record not found' });
    }
    if (!record.appeal || (record.appeal.status !== 'submitted' && record.appeal.status !== 'under_review')) {
      return res.status(400).json({ error: 'This record has no open appeal to resolve.' });
    }

    record.appeal.status = 'resolved';
    record.appeal.outcome = decision === 'approve' ? 'approved' : 'rejected';
    record.appeal.resolutionNote = remarks || '';
    record.appeal.resolvedAt = new Date();
    record.appeal.resolvedBy = userId;

    if (decision === 'approve') {
      record.status = 'present';
    }

    await record.save();

    res.status(200).json({
      message: `Appeal ${decision === 'approve' ? 'approved' : 'rejected'}`,
      attendance: record
    });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Server error resolving appeal' });
  }
});

module.exports = router;