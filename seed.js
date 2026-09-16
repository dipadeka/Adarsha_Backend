require('dotenv').config();
const mongoose = require('mongoose');
const LeaveType = require('./models/LeaveType');
const LeaveBalance = require('./models/LeaveBalance');
const User = require('./models/User');

async function seed() {
  console.log('MONGO_URI loaded:', process.env.MONGO_URI ? 'yes' : 'NO');

  await mongoose.connect(process.env.MONGO_URI);
  console.log('MongoDB connected for seeding');

  const leaveTypesData = [
    { name: 'Casual Leave', defaultQuota: 12 },
    { name: 'Earned Leave', defaultQuota: 15 },
    { name: 'Maternity Leave', defaultQuota: 180 },
 { name: 'Special Leave', defaultQuota: 180 },
  ];

  const leaveTypes = [];
  for (const lt of leaveTypesData) {
    let existing = await LeaveType.findOne({ name: lt.name });
    if (!existing) {
      existing = await LeaveType.create(lt);
      console.log('Created leave type: ' + lt.name);
    } else {
      console.log('Leave type already exists: ' + lt.name);
    }
    leaveTypes.push(existing);
  }

  const year = new Date().getFullYear();
  const demoEmail = 'teacher2@test.com';
  const demoPassword = 'teacher2pass';
  let demoTeacher = await User.findOne({ email: demoEmail });
  const demoPasswordHash = await require('bcryptjs').hash(demoPassword, 10);

  if (!demoTeacher) {
    demoTeacher = await User.create({
      name: 'Teacher 2',
      email: demoEmail,
      password: demoPasswordHash,
      role: 'teacher'
    });
    console.log(`Created demo teacher: ${demoEmail} (password: ${demoPassword})`);
  } else {
    demoTeacher.password = demoPasswordHash;
    demoTeacher.role = 'teacher';
    await demoTeacher.save();
    console.log(`Reset demo teacher password: ${demoEmail} (password: ${demoPassword})`);
  }

  const users = await User.find({});
  console.log('Found ' + users.length + ' user(s)');

  for (const user of users) {
    for (const leaveType of leaveTypes) {
      const existingBalance = await LeaveBalance.findOne({
        userId: user._id,
        leaveTypeId: leaveType._id,
        year
      });

      if (!existingBalance) {
        await LeaveBalance.create({
          userId: user._id,
          leaveTypeId: leaveType._id,
          year,
          allotted: leaveType.defaultQuota,
          used: 0,
          remaining: leaveType.defaultQuota
        });
        console.log('Created ' + leaveType.name + ' balance for ' + user.email);
      } else {
        console.log('Balance already exists: ' + leaveType.name + ' for ' + user.email);
      }
    }
  }

  console.log('Seeding complete');
  await mongoose.disconnect();
  process.exit(0);
}

seed().catch((err) => {
  console.error('SEEDING FAILED:', err.message);
  process.exit(1);
});
