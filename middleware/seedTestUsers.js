require('dotenv').config();
const mongoose = require('mongoose');
const bcrypt = require('bcryptjs');
const User = require('../models/User');
const School = require('../models/School');

// Role values must match the enum in models/User.js:
// 'teacher'        -> applies for leave, approved by 'admin'
// 'admin'          -> school admin/office staff; approves teacher leave
// 'headmaster'     -> applies for leave, approved by 'district_admin' (AVS)
// 'district_admin' -> Adarsha Vidyalaya Sangathan; approves headmaster/admin leave
const TEST_USERS = [
  // Teachers
  { name: 'Teacher One',   email: 'teacher1@test.com',   password: 'teacher1pass',   role: 'teacher' },
  { name: 'Teacher Two',   email: 'teacher2@test.com',   password: 'teacher2pass',   role: 'teacher' },
  { name: 'Teacher Three', email: 'teacher3@test.com',   password: 'teacher3pass',   role: 'teacher' },
  { name: 'Teacher Four',  email: 'teacher4@test.com',   password: 'teacher4pass',   role: 'teacher' },
  { name: 'Teacher Five',  email: 'teacher5@test.com',   password: 'teacher5pass',   role: 'teacher' },

  // Headmasters
  { name: 'Headmaster One',   email: 'headmaster1@test.com', password: 'headmaster1pass', role: 'headmaster' },
  { name: 'Headmaster Two',   email: 'headmaster2@test.com', password: 'headmaster2pass', role: 'headmaster' },
  { name: 'Headmaster Three', email: 'headmaster3@test.com', password: 'headmaster3pass', role: 'headmaster' },

  // Admin
  { name: 'Test Admin', email: 'admin@test.com', password: 'adminpass123', role: 'admin' },

  // District Admin (AVS) — no schoolId, oversees all schools
  { name: 'Adarsha Vidyalaya Sangathan', email: 'avs1@test.com', password: 'avspass123', role: 'district_admin' },
];

// School.js requires: schoolName, udiseCode (unique), cbseAffiliationNo,
// district, address. "name" has a default so it's safe to omit.
const TEST_SCHOOL = {
  schoolName: 'Test School (Seed)',
  udiseCode: 'TEST-UDISE-0001',
  cbseAffiliationNo: 'TEST-CBSE-0001',
  district: 'Kamrup',
  address: 'Test Address, Guwahati, Assam',
};

async function seed() {
  await mongoose.connect(process.env.MONGO_URI);
  console.log('Connected to MongoDB');
  console.log(`  DB name: ${mongoose.connection.name}`);
  console.log(`  Host:    ${mongoose.connection.host}`);

  // Prefer an existing school if one's already in the DB (likely, since
  // this is a real app already in use). Only create a new one if there
  // truly isn't one yet — and this time with every required field filled
  // in, so it won't throw a validation error.
  let school = await School.findOne({});
  if (school) {
    console.log(`Using existing school: ${school.schoolName} (${school._id})`);
  } else {
    school = await School.create(TEST_SCHOOL);
    console.log(`Created new school: ${school.schoolName} (${school._id})`);
  }

  let successCount = 0;
  let failCount = 0;

  for (const u of TEST_USERS) {
    const normalizedEmail = u.email.trim().toLowerCase();

    try {
      const hashed = await bcrypt.hash(u.password, 10);

      // district_admin is not scoped to a school; everyone else gets
      // the school's id.
      const schoolId = u.role === 'district_admin' ? null : school._id;

      const result = await User.collection.updateOne(
        { email: normalizedEmail },
        {
          $set: {
            name: u.name,
            email: normalizedEmail,
            password: hashed,
            role: u.role,
            schoolId,
          },
        },
        { upsert: true }
      );

      if (result.upsertedCount > 0) {
        console.log(`Created new user: ${normalizedEmail} (${u.role}) schoolId=${schoolId}`);
      } else {
        console.log(`Updated existing user: ${normalizedEmail} (${u.role}) schoolId=${schoolId}`);
      }

      const stored = await User.collection.findOne({ email: normalizedEmail });
      const matches = stored && (await bcrypt.compare(u.password, stored.password));

      if (!matches) {
        console.error(`  ⚠️  VERIFY FAILED for ${normalizedEmail} — stored hash does NOT match plaintext password!`);
        failCount++;
      } else {
        successCount++;
      }
    } catch (err) {
      console.error(`  ❌ Failed to seed ${normalizedEmail}:`, err.message);
      failCount++;
    }
  }

  const seededAdmin = await User.findOne({ email: 'admin@test.com', role: 'admin' });
  const seededHeadmaster = await User.findOne({ email: 'headmaster1@test.com', role: 'headmaster' });
  await School.updateOne(
    { _id: school._id },
    {
      $set: {
        adminId: seededAdmin?._id || null,
        headmasterId: seededHeadmaster?._id || null,
      },
    }
  );

  console.log(`\nSeed summary: ${successCount} verified OK, ${failCount} failed.`);
  console.log('\nCredentials:');
  TEST_USERS.forEach(u => console.log(`  ${u.role.padEnd(15)} -> ${u.email} / ${u.password}`));

  await mongoose.disconnect();
  process.exit(failCount > 0 ? 1 : 0);
}

seed().catch(err => {
  console.error('Seed failed:', err);
  process.exit(1);
});