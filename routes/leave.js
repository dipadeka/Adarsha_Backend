const express = require('express');
const LeaveApplication = require('../models/LeaveApplication');
const LeaveBalance = require('../models/LeaveBalance');
const LeaveType = require('../models/LeaveType');
const Attendance = require('../models/Attendance');
const { verifyToken, isApprover } = require('../middleware/auth');
const { sendLeaveAppliedMail, sendLeaveDecisionMail } = require('../models/utils/email');

const router = express.Router();

const FALLBACK_DEFAULT_ALLOTMENT = 12;

// Who approves whose leave.
//   teacher     -> admin            (school admin)
//   headmaster  -> district_admin   (Adarsha Vidyalaya Sangathan / AVS)
//   admin       -> district_admin   (AVS also covers the school admin's own leave)
const APPROVER_FOR_APPLICANT_ROLE = {
  teacher: 'admin',
  headmaster: 'district_admin',
  admin: 'district_admin',
};

// Human-readable name for error messages, keyed by approver role.
const APPROVER_LABEL = {
  admin: 'the school admin',
  district_admin: 'Adarsha Vidyalaya Sangathan',
};

// Given an approver's role (e.g. 'district_admin'), return the list of
// applicantRole values that route to them (e.g. ['headmaster', 'admin']).
// Built from APPROVER_FOR_APPLICANT_ROLE so the two never drift apart.
function applicantRolesRoutedTo(approverRole) {
  return Object.entries(APPROVER_FOR_APPLICANT_ROLE)
    .filter(([, approver]) => approver === approverRole)
    .map(([applicantRole]) => applicantRole);
}

function calculateWorkingDays(fromDate, toDate) {
  let count = 0;
  let current = new Date(fromDate);
  const end = new Date(toDate);
  while (current <= end) {
    if (current.getDay() !== 0) count++;
    current.setDate(current.getDate() + 1);
  }
  return count;
}

async function getOrCreateBalance(userId, leaveTypeId, year) {
  let balance = await LeaveBalance.findOne({ userId, leaveTypeId, year });
  if (balance) return { balance, wasCreated: false };

  const leaveType = await LeaveType.findById(leaveTypeId);
  const allotted = (leaveType && leaveType.defaultQuota) || FALLBACK_DEFAULT_ALLOTMENT;

  balance = await LeaveBalance.create({
    userId,
    leaveTypeId,
    year,
    allotted,
    used: 0,
    remaining: allotted,
  });

  return { balance, wasCreated: true };
}

// Filters out applications whose populated userId or leaveTypeId came back
// null (i.e. the referenced document was deleted). Instead of showing a
// broken "ghost" card with blank name/badge, we drop it from what approvers
// see and log it so it can be cleaned up in the DB.
function dropOrphanedApplications(applications) {
  const valid = [];
  for (const app of applications) {
    if (!app.userId || !app.leaveTypeId) {
      console.warn(
        `[leave] Orphaned application ${app._id} has a missing ${!app.userId ? 'userId' : 'leaveTypeId'} reference — hidden from queue. Clean up in DB.`
      );
      continue;
    }
    valid.push(app);
  }
  return valid;
}

// GET /api/leave/balance
router.get('/balance', verifyToken, async (req, res) => {
  try {
    const year = new Date().getFullYear();
    const balances = await LeaveBalance.find({ userId: req.user.userId, year })
      .populate('leaveTypeId', 'name');
    res.json(balances);
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Server error fetching balance' });
  }
});

// POST /api/leave/apply
router.post('/apply', verifyToken, async (req, res) => {
  try {
    const { leaveTypeId, fromDate, toDate, reason } = req.body;
    const userId = req.user.userId;
    const applicantRole = req.user.role;

    if (!APPROVER_FOR_APPLICANT_ROLE[applicantRole]) {
      return res.status(400).json({
        error: 'No approving authority is configured above your role. Contact your system administrator.'
      });
    }

    if (!leaveTypeId || !fromDate || !toDate || !reason) {
      return res.status(400).json({ error: 'All fields are required' });
    }

    const from = new Date(fromDate);
    const to = new Date(toDate);

    if (to < from) {
      return res.status(400).json({ error: 'To date cannot be before From date' });
    }

    const days = calculateWorkingDays(from, to);
    if (days <= 0) {
      return res.status(400).json({ error: 'Selected range has no working days' });
    }

    const year = from.getFullYear();

    const { balance, wasCreated } = await getOrCreateBalance(userId, leaveTypeId, year);

    if (days > balance.remaining) {
      return res.status(400).json({
        error: `Insufficient balance. Remaining: ${balance.remaining}, Requested: ${days}`
      });
    }

    const overlap = await LeaveApplication.findOne({
      userId,
      status: { $in: ['pending', 'approved'] },
      fromDate: { $lte: to },
      toDate: { $gte: from }
    });
    if (overlap) {
      return res.status(400).json({ error: 'You already have an application overlapping these dates' });
    }

    const application = await LeaveApplication.create({
      userId, leaveTypeId, fromDate: from, toDate: to, days, reason, status: 'pending', applicantRole
    });

    const populatedApplication = await LeaveApplication.findById(application._id)
      .populate('userId', 'name email')
      .populate('leaveTypeId', 'name');

    await sendLeaveAppliedMail({
      employeeName: populatedApplication.userId.name,
      leaveType: populatedApplication.leaveTypeId.name,
      fromDate: populatedApplication.fromDate,
      toDate: populatedApplication.toDate,
      days: populatedApplication.days,
      reason: populatedApplication.reason,
    });

    res.status(201).json({
      message: wasCreated
        ? `Leave application submitted. A default balance of ${balance.allotted} days was set up for this leave type.`
        : 'Leave application submitted',
      application,
      balanceAutoCreated: wasCreated,
    });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Server error submitting application' });
  }
});

// GET /api/leave/my
router.get('/my', verifyToken, async (req, res) => {
  try {
    const applications = await LeaveApplication.find({ userId: req.user.userId })
      .populate('leaveTypeId', 'name')
      .sort({ appliedOn: -1 });
    res.json(applications);
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Server error fetching applications' });
  }
});

// GET /api/leave/pending
router.get('/pending', verifyToken, isApprover, async (req, res) => {
  try {
    const applicantRoles = applicantRolesRoutedTo(req.user.role);

    const applications = await LeaveApplication.find({
      status: 'pending',
      applicantRole: { $in: applicantRoles }
    })
      .populate('userId', 'name email')
      .populate('leaveTypeId', 'name')
      .sort({ appliedOn: 1 });

    res.json(dropOrphanedApplications(applications));
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Server error fetching pending applications' });
  }
});

// GET /api/leave/all
router.get('/all', verifyToken, isApprover, async (req, res) => {
  try {
    const applicantRoles = applicantRolesRoutedTo(req.user.role);

    const applications = await LeaveApplication.find({
      applicantRole: { $in: applicantRoles }
    })
      .populate('userId', 'name email')
      .populate('leaveTypeId', 'name')
      .sort({ appliedOn: -1 });

    res.json(dropOrphanedApplications(applications));
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Server error fetching all applications' });
  }
});

// POST /api/leave/:id/approve
router.post('/:id/approve', verifyToken, isApprover, async (req, res) => {
  try {
    const application = await LeaveApplication.findById(req.params.id)
      .populate('userId', 'name email')
      .populate('leaveTypeId', 'name');

    if (!application) {
      return res.status(404).json({ error: 'Application not found' });
    }

    if (!application.userId || !application.leaveTypeId) {
      return res.status(400).json({
        error: 'This application references a user or leave type that no longer exists. It cannot be approved — please contact an administrator to resolve the underlying record.'
      });
    }

    const requiredApproverRole = APPROVER_FOR_APPLICANT_ROLE[application.applicantRole];
    if (req.user.role !== requiredApproverRole) {
      return res.status(403).json({
        error: `This application must be approved by ${APPROVER_LABEL[requiredApproverRole] || requiredApproverRole}.`
      });
    }

    if (application.status !== 'pending') {
      return res.status(400).json({ error: `Application already ${application.status}` });
    }

    const year = application.fromDate.getFullYear();

    const { balance } = await getOrCreateBalance(
      application.userId._id, application.leaveTypeId._id, year
    );

    if (application.days > balance.remaining) {
      return res.status(400).json({
        error: `Cannot approve: insufficient balance now. Remaining: ${balance.remaining}`
      });
    }

    balance.used += application.days;
    balance.remaining -= application.days;
    await balance.save();

    let current = new Date(application.fromDate);
    const end = new Date(application.toDate);
    while (current <= end) {
      if (current.getDay() !== 0) {
        await Attendance.findOneAndUpdate(
          { teacher: application.userId._id, date: new Date(current) },
          {
            teacher: application.userId._id, date: new Date(current),
            status: 'on-leave'
          },
          { upsert: true, new: true, setDefaultsOnInsert: true }
        );
      }
      current.setDate(current.getDate() + 1);
    }

    application.status = 'approved';
    application.actionedBy = req.user.userId;
    application.actionedOn = new Date();
    application.adminRemarks = req.body.remarks || '';
    await application.save();

    await sendLeaveDecisionMail({
      to: application.userId.email,
      employeeName: application.userId.name,
      leaveType: application.leaveTypeId.name,
      fromDate: application.fromDate,
      toDate: application.toDate,
      status: 'approved',
      remarks: application.adminRemarks,
    });

    res.json({ message: 'Leave approved and balance updated', application });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Server error approving application' });
  }
});

// POST /api/leave/:id/reject
router.post('/:id/reject', verifyToken, isApprover, async (req, res) => {
  try {
    const application = await LeaveApplication.findById(req.params.id)
      .populate('userId', 'name email')
      .populate('leaveTypeId', 'name');

    if (!application) {
      return res.status(404).json({ error: 'Application not found' });
    }

    if (!application.userId || !application.leaveTypeId) {
      return res.status(400).json({
        error: 'This application references a user or leave type that no longer exists. It cannot be rejected via this flow — please contact an administrator to resolve the underlying record.'
      });
    }

    const requiredApproverRole = APPROVER_FOR_APPLICANT_ROLE[application.applicantRole];
    if (req.user.role !== requiredApproverRole) {
      return res.status(403).json({
        error: `This application must be actioned by ${APPROVER_LABEL[requiredApproverRole] || requiredApproverRole}.`
      });
    }

    if (application.status !== 'pending') {
      return res.status(400).json({ error: `Application already ${application.status}` });
    }

    application.status = 'rejected';
    application.actionedBy = req.user.userId;
    application.actionedOn = new Date();
    application.adminRemarks = req.body.remarks || '';
    await application.save();

    await sendLeaveDecisionMail({
      to: application.userId.email,
      employeeName: application.userId.name,
      leaveType: application.leaveTypeId.name,
      fromDate: application.fromDate,
      toDate: application.toDate,
      status: 'rejected',
      remarks: application.adminRemarks,
    });

    res.json({ message: 'Leave rejected', application });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Server error rejecting application' });
  }
});

module.exports = router;