require('dotenv').config();
const mongoose = require('mongoose');
const LeaveType = require('./models/LeaveType');
const LeaveBalance = require('./models/LeaveBalance');
const LeaveApplication = require('./models/LeaveApplication');
const User = require('./models/User');

async function migrate() {
  await mongoose.connect(process.env.MONGO_URI);
  console.log('MongoDB connected\n');

  // --- Step 1: Rename/adjust existing types IN PLACE (preserves _id, so
  // every LeaveApplication and LeaveBalance that already points to the old
  // name automatically follows along — no orphaned references). ---
  const renameMap = [
    { from: 'Casual Leave', to: 'Casual Leave', quota: 12 },
    { from: 'Sick Leave', to: 'Sick Leave', quota: 10 },
    { from: 'Earned Leave', to: 'Special Leave', quota: 5 },
    { from: 'Maternity Leave', to: 'Maternity Leave', quota: 180 }
  ];

  const canonicalTypes = {};

  for (const entry of renameMap) {
    let type = await LeaveType.findOne({ name: entry.from });

    if (!type) {
      // Maybe it was already renamed in an earlier attempt — check the target name too
      type = await LeaveType.findOne({ name: entry.to });
    }

    if (type) {
      const oldName = type.name;
      const oldQuota = type.defaultQuota;
      type.name = entry.to;
      type.defaultQuota = entry.quota;
      await type.save();
      console.log(`Updated: "${oldName}" (quota ${oldQuota}) -> "${entry.to}" (quota ${entry.quota})`);
    } else {
      type = await LeaveType.create({ name: entry.to, defaultQuota: entry.quota });
      console.log(`Created new: "${entry.to}" (quota ${entry.quota}) — no existing match found`);
    }

    canonicalTypes[entry.to] = type;

    // Fix every balance record tied to this type: update allotted to the new
    // quota and recompute remaining, but keep 'used' exactly as it was —
    // this is what preserves your real approved-leave history correctly.
    const balances = await LeaveBalance.find({ leaveTypeId: type._id });
    for (const bal of balances) {
      const newAllotted = entry.quota;
      const newRemaining = Math.max(0, newAllotted - bal.used);
      if (bal.allotted !== newAllotted || bal.remaining !== newRemaining) {
        bal.allotted = newAllotted;
        bal.remaining = newRemaining;
        await bal.save();
        console.log(`  Fixed balance for user ${bal.userId}: allotted=${newAllotted}, used=${bal.used}, remaining=${newRemaining}`);
      }
    }
  }

  // --- Step 2: Remove types that are no longer allowed (Paternity Leave, Leave Without Pay) ---
  // Only delete if NO application history references them, to avoid destroying real data.
  const removeNames = ['Paternity Leave', 'Leave Without Pay'];

  for (const name of removeNames) {
    const type = await LeaveType.findOne({ name });
    if (!type) {
      console.log(`\n"${name}" — not found, nothing to remove`);
      continue;
    }

    const appCount = await LeaveApplication.countDocuments({ leaveTypeId: type._id });
    if (appCount > 0) {
      console.log(`\nWARNING: "${name}" has ${appCount} application(s) linked to it — NOT deleting to avoid data loss. Review manually.`);
      continue;
    }

    await LeaveBalance.deleteMany({ leaveTypeId: type._id });
    await LeaveType.deleteOne({ _id: type._id });
    console.log(`\nRemoved "${name}" and its unused balance records`);
  }

  // --- Step 3: Make sure every user has a balance for every canonical type ---
  const year = new Date().getFullYear();
  const users = await User.find({});
  console.log(`\nEnsuring balances exist for ${users.length} user(s)...`);

  for (const user of users) {
    for (const typeName of Object.keys(canonicalTypes)) {
      const type = canonicalTypes[typeName];
      const existing = await LeaveBalance.findOne({ userId: user._id, leaveTypeId: type._id, year });
      if (!existing) {
        await LeaveBalance.create({
          userId: user._id,
          leaveTypeId: type._id,
          year,
          allotted: type.defaultQuota,
          used: 0,
          remaining: type.defaultQuota
        });
        console.log(`  Created missing ${typeName} balance for ${user.email}`);
      }
    }
  }

  console.log('\nMigration complete. Your existing leave applications and their');
  console.log('history are preserved and correctly linked — no manual Compass edits needed.');

  await mongoose.disconnect();
  process.exit(0);
}

migrate().catch((err) => {
  console.error('MIGRATION FAILED:', err.message);
  process.exit(1);
});