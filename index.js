const express = require('express');
const mongoose = require('mongoose');
const path = require('path');
require('dotenv').config();
const cors = require('cors');
const Attendance = require('./models/Attendance');

const authRoutes = require('./routes/auth');
const leaveRoutes = require('./routes/leave');
const leaveTypesRoutes = require('./routes/leaveTypes');
const attendanceRoutes = require('./routes/attendance');
const teacherRoutes = require('./routes/teachers'); // <-- added
const teacherProfileRoutes = require('./routes/teacherProfile'); // <-- NEW

const app = express();
app.use(cors());
app.use(express.json());

app.get('/api/health', (req, res) => res.json({ status: 'ok' }));

app.use('/api/auth', authRoutes);
app.use('/api/leave', leaveRoutes);
app.use('/api/leave-types', leaveTypesRoutes);
app.use('/api/attendance', attendanceRoutes);
app.use('/api/teachers', teacherRoutes); 
app.use('/api/teacher', teacherProfileRoutes);
   
app.use('/api/headmaster', require('./routes/headmasterProfile'));


// Serves uploaded selfie images so they're viewable at /uploads/selfies/<filename>
app.use('/uploads', express.static(path.join(__dirname, 'uploads')));

// Return useful JSON for multipart upload failures instead of letting the
// proxy surface an opaque 502/HTML response to the frontend.
app.use((err, req, res, next) => {
  if (err) {
    console.error(err);
    if (err.code === 'LIMIT_FILE_SIZE') {
      return res.status(400).json({ error: 'Profile photo must be 5 MB or smaller.' });
    }
    if (err.message === 'Only image files are allowed') {
      return res.status(400).json({ error: err.message });
    }
    return res.status(500).json({ error: 'Server error processing the request' });
  }
  return next();
});

const PORT = process.env.PORT || 5000;

mongoose.connect(process.env.MONGO_URI)
  .then(async () => {
    // Reconcile indexes so databases created with the old date-only unique
    // index allow every teacher and headmaster to check in on the same day.
    try {
      await Attendance.syncIndexes();
    } catch (indexError) {
      console.error('Attendance index synchronization failed; starting API anyway:', indexError.message);
    }
    console.log('MongoDB connected and attendance indexes synchronized');
    app.listen(PORT, '0.0.0.0', () => console.log(`Server running on port ${PORT}`));
  })
  .catch(err => {
    console.error('MongoDB initialization failed:', err);
    process.exitCode = 1;
  });