const express = require('express');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const User = require('../models/User');
const School = require('../models/School');
const { getJwtSecret } = require('../utils/jwtSecret');

const router = express.Router();

function normalizeText(value) {
  return typeof value === 'string' ? value.trim() : '';
}

function escapeRegex(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

router.post('/school/register', async (req, res) => {
  try {
    const udiseCode = normalizeText(req.body.udiseCode || req.body.udise);
    const cbseAffiliationNo = normalizeText(req.body.cbseAffiliationNo || req.body.cbseCode);
    const schoolName = normalizeText(req.body.schoolName || req.body.name);
    const district = normalizeText(req.body.district);
    const address = normalizeText(req.body.address);
    const adminName = normalizeText(req.body.adminName);
    const adminEmail = normalizeText(req.body.adminEmail).toLowerCase();
    const adminPassword = typeof req.body.adminPassword === 'string' ? req.body.adminPassword : '';

    if (!udiseCode || !cbseAffiliationNo || !schoolName || !district || !address || !adminName || !adminEmail || !adminPassword) {
      return res.status(400).json({ error: 'Please fill in all required school and administrator fields.' });
    }

    const [existingSchool, existingUser] = await Promise.all([
      School.findOne({ udiseCode: { $regex: `^${escapeRegex(udiseCode)}$`, $options: 'i' } }),
      User.findOne({ email: adminEmail })
    ]);

    if (existingSchool) {
      const linkedAdmin = (existingSchool.adminId
        ? await User.findOne({ _id: existingSchool.adminId, role: 'admin' })
        : null) || await User.findOne({ role: 'admin', schoolId: existingSchool._id });

      if (linkedAdmin) {
        return res.status(409).json({ error: 'A school with this UDISE code is already registered.' });
      }

      const submittedSchoolName = schoolName.toLowerCase();
      const existingNames = [existingSchool.schoolName, existingSchool.name]
        .map(normalizeText)
        .filter(Boolean);
      const schoolNameMatches = existingNames.some(
        existingName => existingName.toLowerCase() === submittedSchoolName
      );
      const existingDetailsMatch = [
        [existingSchool.cbseAffiliationNo, cbseAffiliationNo],
        [existingSchool.district, district],
        [existingSchool.address, address]
      ].every(([existingValue, submittedValue]) => {
        const existingText = normalizeText(existingValue);
        return !existingText || existingText.toLowerCase() === submittedValue.toLowerCase();
      });

      if (!schoolNameMatches || !existingDetailsMatch) {
        return res.status(409).json({
          error: 'School details do not match the existing record. Verify the UDISE code and registered school details.'
        });
      }
      if (existingUser) {
        return res.status(409).json({ error: 'Administrator email is already registered.' });
      }

      const jwtSecret = getJwtSecret();
      const hashedPassword = await bcrypt.hash(String(adminPassword), 10);
      const admin = await User.create({
        name: adminName,
        email: adminEmail,
        password: hashedPassword,
        role: 'admin',
        schoolId: existingSchool._id
      });

      let claimedSchool;
      try {
        claimedSchool = await School.findOneAndUpdate(
          { _id: existingSchool._id, adminId: existingSchool.adminId || null },
          {
            $set: {
              name: schoolName,
              schoolName,
              cbseAffiliationNo,
              district,
              address,
              adminId: admin._id
            }
          },
          { new: true }
        );
      } catch (claimError) {
        await User.deleteOne({ _id: admin._id });
        throw claimError;
      }

      if (!claimedSchool) {
        await User.deleteOne({ _id: admin._id });
        return res.status(409).json({
          error: 'An administrator was registered for this school at the same time. Please try signing in.'
        });
      }

      const token = jwt.sign(
        { userId: admin._id, role: 'admin', schoolId: claimedSchool._id },
        jwtSecret,
        { expiresIn: '7d' }
      );
      return res.status(201).json({
        message: 'School administrator registered successfully',
        token,
        school: {
          id: claimedSchool._id,
          schoolName: claimedSchool.schoolName,
          udiseCode: claimedSchool.udiseCode,
          district: claimedSchool.district
        }
      });
    }
    if (existingUser) {
      return res.status(409).json({ error: 'Administrator email is already registered.' });
    }

    const hashedPassword = await bcrypt.hash(String(adminPassword), 10);
    const admin = await User.create({
      name: adminName,
      email: adminEmail,
      password: hashedPassword,
      role: 'admin'
    });

    let school;
    try {
      school = await School.create({
        name: schoolName,
        schoolName,
        udiseCode,
        cbseAffiliationNo,
        district,
        address,
        adminId: admin._id
      });
    } catch (schoolError) {
      await User.deleteOne({ _id: admin._id });
      throw schoolError;
    }

    admin.schoolId = school._id;
    await admin.save();

    const token = jwt.sign({ userId: admin._id, role: 'admin', schoolId: school._id }, getJwtSecret(), { expiresIn: '7d' });
    res.status(201).json({
      message: 'School registered successfully',
      token,
      school: { id: school._id, schoolName: school.schoolName, udiseCode: school.udiseCode, district: school.district }
    });
  } catch (err) {
    console.error(err);
    if (err.code === 11000) {
      return res.status(409).json({ error: 'A school or administrator with these details already exists.' });
    }
    if (err.name === 'ValidationError') {
      return res.status(400).json({ error: 'The submitted school details are invalid.' });
    }
    res.status(500).json({ error: 'Server error during school registration' });
  }
});

router.post('/school/access', async (req, res) => {
  try {
    const normalizedUdiseCode = normalizeText(req.body.udiseCode || req.body.udise);
    const normalizedSchoolName = normalizeText(req.body.schoolName || req.body.name);
    if (!normalizedUdiseCode) {
      return res.status(400).json({ error: 'UDISE code is required.' });
    }

    const school = await School.findOne({
      udiseCode: { $regex: `^${escapeRegex(normalizedUdiseCode)}$`, $options: 'i' },
      ...(normalizedSchoolName
        ? {
            $or: [
              { schoolName: { $regex: `^${escapeRegex(normalizedSchoolName)}$`, $options: 'i' } },
              { name: { $regex: `^${escapeRegex(normalizedSchoolName)}$`, $options: 'i' } }
            ]
          }
        : {})
    });

    if (!school) {
      return res.status(401).json({ error: 'We could not find a school matching those details.' });
    }

    const admin = school.adminId
      ? await User.findOne({ _id: school.adminId, role: 'admin' })
      : await User.findOne({ role: 'admin', schoolId: school._id });

    if (!admin) {
      return res.status(409).json({
        error: 'This school has no administrator account yet. Complete its registration using the matching school details.'
      });
    }

    // Repair links for schools/admins created before schoolId was introduced.
    if (!admin.schoolId || admin.schoolId.toString() !== school._id.toString()) {
      admin.schoolId = school._id;
      await admin.save();
    }
    if (!school.adminId || school.adminId.toString() !== admin._id.toString()) {
      school.adminId = admin._id;
      await school.save();
    }

    const token = jwt.sign({ userId: admin._id.toString(), role: admin.role, schoolId: school._id.toString() }, getJwtSecret(), { expiresIn: '7d' });
    res.json({
      message: 'School access granted',
      token,
      school: { id: school._id, schoolName: school.schoolName, udiseCode: school.udiseCode, district: school.district }
    });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Server error during school access' });
  }
});

router.post('/register', async (req, res) => {
  try {
    const { name, email, password, role } = req.body;
    const normalizedEmail = typeof email === 'string' ? email.trim().toLowerCase() : '';
    const normalizedPassword = typeof password === 'string' ? password : '';

    if (!name || !normalizedEmail || !normalizedPassword) {
      return res.status(400).json({ error: 'Name, email, and password are required' });
    }

    const existingUser = await User.findOne({ email: normalizedEmail });
    if (existingUser) {
      return res.status(400).json({ error: 'Email already registered' });
    }
    const hashedPassword = await bcrypt.hash(normalizedPassword, 10);
    const user = await User.create({
      name: name.trim(), email: normalizedEmail, password: hashedPassword,
      role: role === 'admin' ? 'admin' : 'teacher'
    });
    res.status(201).json({
      message: 'User registered successfully',
      user: { id: user._id, name: user.name, email: user.email, role: user.role }
    });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Server error during registration' });
  }
});

router.post('/login', async (req, res) => {
  try {
    const { email, password } = req.body;
    const normalizedEmail = typeof email === 'string' ? email.trim().toLowerCase() : '';
    const normalizedPassword = typeof password === 'string' ? password : '';

    if (!normalizedEmail || !normalizedPassword) {
      return res.status(400).json({ error: 'Email and password are required' });
    }

    const user = await User.findOne({ email: normalizedEmail });
    if (!user) {
      return res.status(401).json({ error: 'Invalid email or password' });
    }

    if (typeof user.password !== 'string' || !user.password.startsWith('$2')) {
      console.warn(`Login rejected for ${normalizedEmail}: missing or invalid password hash`);
      return res.status(401).json({ error: 'Invalid email or password' });
    }

    const isMatch = await bcrypt.compare(normalizedPassword, user.password);
    if (!isMatch) {
      return res.status(401).json({ error: 'Invalid email or password' });
    }

    // Serialize the MongoDB id explicitly because attendance belongs to this
    // exact user identity, never to a display name or shared session.
    const userId = user._id.toString();
    const schoolId = user.schoolId ? user.schoolId.toString() : null;
    const token = jwt.sign({ userId, role: user.role, schoolId }, getJwtSecret(), { expiresIn: '7d' });
    res.json({
      message: 'Login successful', token,
      user: { id: userId, name: user.name, email: user.email, role: user.role, schoolId }
    });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Server error during login' });
  }
});

module.exports = router;