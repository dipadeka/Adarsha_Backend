const express = require('express');
const multer = require('multer');
const path = require('path');
const fs = require('fs');
const User = require('../models/User');
const { verifyToken } = require('../middleware/auth');

const router = express.Router();

const UPLOAD_DIR = path.join(__dirname, '..', 'uploads', 'profile-photos');
fs.mkdirSync(UPLOAD_DIR, { recursive: true });

const storage = multer.diskStorage({
  destination: (req, file, cb) => cb(null, UPLOAD_DIR),
  filename: (req, file, cb) => {
    const ext = path.extname(file.originalname) || '.jpg';
    cb(null, `${req.user.userId}${ext}`);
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

// Matches HeadmasterProfile.jsx's EMPTY_FORM — no 'subject' field, unlike
// the teacher profile, since headmasters aren't assigned a subject.
const PROFILE_FIELDS = [
  'name', 'employeeId', 'email', 'phone',
  'department', 'qualification', 'joiningDate', 'bio'
];

function toProfileShape(user) {
  const p = {};
  PROFILE_FIELDS.forEach((f) => {
    if (f === 'joiningDate') {
      const joiningDate = user.joiningDate ? new Date(user.joiningDate) : null;
      p[f] = joiningDate && !Number.isNaN(joiningDate.getTime())
        ? joiningDate.toISOString().slice(0, 10)
        : '';
    } else {
      p[f] = user[f] || '';
    }
  });
  return p;
}

// NOTE: verifyToken only — no isAdmin/role check — because this is the
// logged-in headmaster's OWN profile, same pattern as teacher/profile.js.
// If you want to additionally restrict this route to users whose
// role === 'headmaster', add that check here once you confirm the exact
// role string used in your User model.
router.get('/profile', verifyToken, async (req, res) => {
  try {
    const user = await User.findById(req.user.userId);
    if (!user) {
      return res.status(404).json({ error: 'User not found' });
    }
    res.json({
      profile: toProfileShape(user),
      idPhotoUrl: user.idPhotoUrl || null
    });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Server error fetching profile' });
  }
});

router.post('/profile', verifyToken, (req, res, next) => {
  upload.single('photo')(req, res, (err) => {
    if (err) return next(err);
    return next();
  });
}, async (req, res) => {
  try {
    const user = await User.findById(req.user.userId);
    if (!user) {
      return res.status(404).json({ error: 'User not found' });
    }

    PROFILE_FIELDS.forEach((f) => {
      if (req.body[f] !== undefined) {
        user[f] = f === 'joiningDate' && req.body[f] ? new Date(req.body[f]) : req.body[f];
      }
    });

    if (req.file) {
      user.idPhotoUrl = `/uploads/profile-photos/${req.file.filename}`;
    } else if (req.body.removePhoto === 'true') {
      if (user.idPhotoUrl) {
        const oldPath = path.join(__dirname, '..', user.idPhotoUrl.replace(/^\//, ''));
        fs.unlink(oldPath, () => {});
      }
      user.idPhotoUrl = null;
    }

    await user.save();

    res.json({
      profile: toProfileShape(user),
      idPhotoUrl: user.idPhotoUrl || null
    });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Server error saving profile' });
  }
});

module.exports = router;