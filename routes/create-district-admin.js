/**
 * One-off script to create the single district_admin account.
 * Run from your backend project root with:
 *
 *   node create-district-admin.js "Full Name" district@example.com somePassword123
 *
 * Safe to run only once per intended account -- it will refuse to create
 * a duplicate if the email already exists. Delete this file (or keep it
 * somewhere safe, not in your deployed app) once you're done using it.
 */

require('dotenv').config();
const mongoose = require('mongoose');
const bcrypt = require('bcryptjs');
const User = require('./models/User'); // adjust path if this script lives elsewhere

const [, , nameArg, emailArg, passwordArg] = process.argv;

if (!nameArg || !emailArg || !passwordArg) {
  console.log('Usage: node create-district-admin.js "Full Name" email@example.com password');
  process.exit(1);
}

if (passwordArg.length < 8) {
  console.error('Password must be at least 8 characters.');
  process.exit(1);
}

async function main() {
  const mongoUri = process.env.MONGO_URI || process.env.MONGODB_URI;
  if (!mongoUri) {
    console.error('No MONGO_URI / MONGODB_URI found in your .env file.');
    process.exit(1);
  }

  await mongoose.connect(mongoUri);
  console.log('Connected to DB.');

  const normalizedEmail = emailArg.trim().toLowerCase();

  const existing = await User.findOne({ email: normalizedEmail });
  if (existing) {
    console.log(`A user with email "${normalizedEmail}" already exists (role: ${existing.role}).`);
    console.log('Refusing to create a duplicate. Delete/rename the existing account first if needed.');
    await mongoose.disconnect();
    return;
  }

  const existingDistrictAdmin = await User.findOne({ role: 'district_admin' });
  if (existingDistrictAdmin) {
    console.log(`A district_admin account already exists: ${existingDistrictAdmin.email}`);
    console.log('This design assumes a single district office account. Proceeding anyway will');
    console.log('create a second one -- only do this if that\'s actually what you want.');
  }

  const hashedPassword = await bcrypt.hash(passwordArg, 10);

  const districtAdmin = await User.create({
    name: nameArg.trim(),
    email: normalizedEmail,
    password: hashedPassword,
    role: 'district_admin'
  });

  console.log('✅ District admin account created:');
  console.log(`   _id:   ${districtAdmin._id}`);
  console.log(`   name:  ${districtAdmin.name}`);
  console.log(`   email: ${districtAdmin.email}`);
  console.log('You can now log in with this email/password at /login once the frontend');
  console.log('redirect for role "district_admin" is added.');

  await mongoose.disconnect();
}

main().catch((err) => {
  console.error('Script error:', err);
  process.exit(1);
});