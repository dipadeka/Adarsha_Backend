/**
 * Diagnostic script — run this from your backend project root with:
 *   node check-user.js teacher2@test.com
 *
 * It connects to your DB, looks up the user, and tells you exactly
 * why login might be failing: missing user, bad hash format, or
 * (optionally) a wrong password if you pass one in.
 *
 * Delete this file once you're done debugging — it's not meant to
 * ship with your app.
 */

require('dotenv').config();
const mongoose = require('mongoose');
const bcrypt = require('bcryptjs');
const User = require('./models/User'); // adjust path if this script lives elsewhere

const emailArg = process.argv[2];
const passwordArg = process.argv[3]; // optional

if (!emailArg) {
  console.log('Usage: node check-user.js <email> [password]');
  process.exit(1);
}

function maskUri(uri) {
  // Hides the username/password portion of a Mongo connection string
  // so it's safe to print to the terminal, while still showing the
  // host and database name so we can tell connections apart.
  return uri.replace(/\/\/([^:]+):([^@]+)@/, '//$1:****@');
}

async function main() {
  const mongoUri = process.env.MONGO_URI || process.env.MONGODB_URI;
  if (!mongoUri) {
    console.error('No MONGO_URI / MONGODB_URI found in your .env file.');
    process.exit(1);
  }

  console.log(`Using connection string: ${maskUri(mongoUri)}`);

  await mongoose.connect(mongoUri);
  console.log('Connected to DB.');

  const normalizedEmail = emailArg.trim().toLowerCase();

  // Check for duplicate documents with this email first — if more than
  // one exists, User.findOne() may be returning an old/stale record
  // instead of the one you think you just created.
  const allMatches = await User.find({ email: normalizedEmail });
  console.log(`Found ${allMatches.length} document(s) with this email.`);
  if (allMatches.length > 1) {
    console.log('⚠️  DUPLICATE EMAILS DETECTED — this is likely the actual bug.');
    allMatches.forEach((doc, i) => {
      console.log(
        `  [${i}] _id: ${doc._id}, createdAt: ${doc.createdAt}, ` +
        `password hash starts with: ${String(doc.password).slice(0, 10)}...`
      );
    });
    console.log('   -> Delete the stale/incorrect document(s) from your DB, then');
    console.log('      re-run this script to confirm the remaining one matches.');
  }

  const user = allMatches[0];

  if (!user) {
    console.log(`❌ No user found with email "${normalizedEmail}".`);
    console.log('   -> Register this user first via POST /auth/register.');
    await mongoose.disconnect();
    return;
  }

  console.log(`✅ User found: ${user.name} (${user.email}), role: ${user.role}`);

  const hasValidHashFormat = typeof user.password === 'string' && user.password.startsWith('$2');
  if (!hasValidHashFormat) {
    console.log('❌ Stored password is NOT a valid bcrypt hash.');
    console.log(`   Current value looks like: ${JSON.stringify(user.password)}`);
    console.log('   -> This user was likely inserted directly into the DB with a plain-text');
    console.log('      password instead of going through /auth/register. Re-create the user');
    console.log('      via the register endpoint, or manually hash the password with bcrypt');
    console.log('      before saving it.');
    await mongoose.disconnect();
    return;
  }

  console.log('✅ Password field is a valid bcrypt hash format.');

  if (passwordArg) {
    const matches = await bcrypt.compare(passwordArg, user.password);
    console.log(
      matches
        ? '✅ The password you passed in MATCHES the stored hash.'
        : '❌ The password you passed in does NOT match the stored hash.'
    );
  } else {
    console.log('(Pass a password as a 2nd argument to test it against the stored hash.)');
  }

  await mongoose.disconnect();
}

main().catch((err) => {
  console.error('Script error:', err);
  process.exit(1);
});