const express = require('express');
const crypto = require('crypto');
const bcrypt = require('bcryptjs');
const User = require('../models/User');
const { verifyToken, isAdmin } = require('../middleware/auth');

const router = express.Router();

// GET all teachers - admin only, scoped to the logged-in admin's school.
//
// FIX: this used to be `User.find({ role: 'teacher' })` with no schoolId
// filter, so it returned EVERY teacher in the database regardless of
// which school they belonged to. That's why teachers created under a
// different school (or seeded directly into Mongo) were showing up on
// every school's dashboard. Now scoped to req.user.schoolId, same as
// POST / already was.
router.get('/', verifyToken, isAdmin, async (req, res) => {
  try {
    const teachers = await User.find({ role: 'teacher', schoolId: req.user.schoolId })
      .select('-password')
      .sort({ createdAt: 1 });
    res.json({ teachers });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Server error fetching teachers' });
  }
});

// GET /teacher/id-photo - the logged-in teacher's OWN passport photo.
//
// NEW: this route was missing entirely, which is why the frontend's
// selfie check-in (SelfieCheckIn.jsx -> `api.get('/teacher/id-photo')`)
// was getting a 404 "no matching route" from Express, surfaced to the
// user as the raw "Request failed with status code 404" message.
//
// This is intentionally self-service (verifyToken only, no isAdmin) --
// any authenticated teacher can read their own idPhotoUrl, the same way
// they'd read their own profile. It is placed before the `/:id` routes
// below so a literal path of "id-photo" is never swallowed by a future
// `GET /:id` route if one gets added later.
//
// ASSUMPTION: the User model field is named `idPhotoUrl`, matching what
// the frontend reads off the response. If your schema uses a different
// field name (e.g. `photoUrl`, `passportPhoto`), rename it below.
router.get('/id-photo', verifyToken, async (req, res) => {
  try {
    const user = await User.findById(req.user.userId).select('idPhotoUrl');
    if (!user) {
      return res.status(404).json({ error: 'User not found' });
    }
    if (!user.idPhotoUrl) {
      return res.status(404).json({ error: 'No passport photo on file yet.' });
    }
    res.json({ idPhotoUrl: user.idPhotoUrl });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Server error fetching passport photo' });
  }
});

// POST create a new teacher - admin only
router.post('/', verifyToken, isAdmin, async (req, res) => {
  try {
    const {
      name, email, password, dob, type, dateOfJoining,
      subject, highestQualification, professionalQualification
    } = req.body;

    if (!name || !email || !dob || !dateOfJoining || !subject || !highestQualification) {
      return res.status(400).json({ error: 'Please fill in all required fields.' });
    }

    if (password && password.length < 8) {
      return res.status(400).json({ error: 'Password must be at least 8 characters.' });
    }

    const normalizedEmail = email.trim().toLowerCase();
    const existingUser = await User.findOne({ email: normalizedEmail });
    if (existingUser) {
      return res.status(400).json({ error: 'Email already registered' });
    }

    // The admin form doesn't collect a password, so we generate a temporary
    // one here. It's returned once in the response so the admin can share it
    // with the teacher; the teacher should change it after first login.
    const tempPassword = password || crypto.randomBytes(4).toString('hex');
    const hashedPassword = await bcrypt.hash(tempPassword, 10);

    const teacher = await User.create({
      name,
      email: normalizedEmail,
      password: hashedPassword,
      role: 'teacher',
      schoolId: req.user.schoolId || null,
      dob,
      type: type || 'Permanent',
      joiningDate: dateOfJoining,
      subject,
      highestQualification,
      professionalQualification: professionalQualification || 'B.Ed'
    });

    const teacherObj = teacher.toObject();
    delete teacherObj.password;

    res.status(201).json({
      message: 'Teacher added successfully',
      teacher: teacherObj,
      tempPassword
    });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Server error adding teacher' });
  }
});

// POST /:id/reset-password - admin only, scoped to the admin's own school.
//
// FIX: previously matched on { _id, role: 'teacher' } only, so an admin
// from School A could reset the password of a teacher belonging to
// School B just by knowing/guessing their _id. Now also requires
// schoolId: req.user.schoolId so this only ever touches teachers that
// belong to the requesting admin's own school.
//
// Generates a fresh temporary password the exact same way POST / does at
// creation time, hashes it, saves it, and returns the plaintext once in
// the response so the admin can copy it and hand it to the teacher.
// Nothing is ever stored or logged in plaintext, and the value is not
// retrievable again after this response -- if it's lost, the admin just
// resets again.
router.post('/:id/reset-password', verifyToken, isAdmin, async (req, res) => {
  try {
    const teacher = await User.findOne({
      _id: req.params.id,
      role: 'teacher',
      schoolId: req.user.schoolId
    });
    if (!teacher) {
      return res.status(404).json({ error: 'Teacher not found' });
    }

    const tempPassword = crypto.randomBytes(4).toString('hex');
    teacher.password = await bcrypt.hash(tempPassword, 10);
    await teacher.save();

    res.json({
      message: 'Password reset successfully',
      email: teacher.email,
      tempPassword
    });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Server error resetting password' });
  }
});

// PUT update a teacher - admin only, scoped to the admin's own school.
//
// FIX: same issue as reset-password above -- previously matched on
// { _id, role: 'teacher' } only, letting an admin edit a teacher record
// from a different school if they knew the _id. Now also requires
// schoolId: req.user.schoolId.
router.put('/:id', verifyToken, isAdmin, async (req, res) => {
  try {
    const {
      name, dob, type, dateOfJoining,
      subject, highestQualification, professionalQualification
    } = req.body;

    const teacher = await User.findOne({
      _id: req.params.id,
      role: 'teacher',
      schoolId: req.user.schoolId
    });
    if (!teacher) {
      return res.status(404).json({ error: 'Teacher not found' });
    }

    if (req.body.password && req.body.password.length < 8) {
      return res.status(400).json({ error: 'Password must be at least 8 characters.' });
    }

    if (name) teacher.name = name;
    if (dob) teacher.dob = dob;
    if (type) teacher.type = type;
    if (dateOfJoining) teacher.joiningDate = dateOfJoining;
    if (subject) teacher.subject = subject;
    if (highestQualification) teacher.highestQualification = highestQualification;
    if (professionalQualification) teacher.professionalQualification = professionalQualification;
    if (req.body.password) teacher.password = await bcrypt.hash(req.body.password, 10);

    await teacher.save();

    const teacherObj = teacher.toObject();
    delete teacherObj.password;

    res.json({ message: 'Teacher updated successfully', teacher: teacherObj });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Server error updating teacher' });
  }
});

// DELETE a teacher - admin only, scoped to the admin's own school.
//
// FIX: same issue -- previously matched on { _id, role: 'teacher' } only,
// letting an admin delete a teacher belonging to a different school if
// they knew the _id. Now also requires schoolId: req.user.schoolId.
router.delete('/:id', verifyToken, isAdmin, async (req, res) => {
  try {
    const teacher = await User.findOneAndDelete({
      _id: req.params.id,
      role: 'teacher',
      schoolId: req.user.schoolId
    });
    if (!teacher) {
      return res.status(404).json({ error: 'Teacher not found' });
    }
    res.json({ message: 'Teacher removed successfully' });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Server error deleting teacher' });
  }
});

module.exports = router;
