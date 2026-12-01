require('dotenv').config();
const dns = require('node:dns');

const mongoDnsServers = (process.env.MONGO_DNS_SERVERS || '1.1.1.1,8.8.8.8')
  .split(',')
  .map(server => server.trim())
  .filter(Boolean);

if (mongoDnsServers.length > 0) {
  dns.setServers(mongoDnsServers);
}

const express = require('express');
const mongoose = require('mongoose');
const path = require('path');
const cors = require('cors');
const Attendance = require('./models/Attendance');

const authRoutes = require('./routes/auth');
const leaveRoutes = require('./routes/leave');
const leaveTypesRoutes = require('./routes/leaveTypes');
const attendanceRoutes = require('./routes/attendance');
const teacherRoutes = require('./routes/teachers'); // <-- added
const teacherProfileRoutes = require('./routes/teacherProfile'); // <-- NEW

const app = express();
let databaseReady = false;

// Allow requests only from the deployed frontend and local development
app.use(cors({
  origin: [
    'https://mega-blueviolet-aardvark-52.hostingersite.com',
    'http://localhost:5173'
  ]
}));
app.use(express.json());

app.get('/', (req, res) => res.send('Adarsha Leave System API is running'));

app.get('/api/health', (req, res) => {
  const databaseConnected = databaseReady && mongoose.connection.readyState === 1;
  res.status(databaseConnected ? 200 : 503).json({
    status: databaseConnected ? 'ok' : 'degraded',
    database: databaseConnected ? 'connected' : 'disconnected'
  });
});

app.use('/api', (req, res, next) => {
  if (!databaseReady || mongoose.connection.readyState !== 1) {
    res.set('Retry-After', '5');
    return res.status(503).json({ error: 'Database is temporarily unavailable. Please try again shortly.' });
  }
  return next();
});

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

const INITIAL_RETRY_DELAY_MS = 5000;
const MAX_RETRY_DELAY_MS = 30000;

function wait(ms) {
  return new Promise(resolve => setTimeout(resolve, ms));
}

async function connectToMongo() {
  let retryDelay = INITIAL_RETRY_DELAY_MS;

  while (mongoose.connection.readyState !== 1) {
    try {
      await mongoose.connect(process.env.MONGO_URI, { serverSelectionTimeoutMS: 10000 });
      try {
        // Reconcile old attendance indexes so staff can share the same check-in date.
        await Attendance.syncIndexes();
      } catch (indexError) {
        console.error('Attendance index synchronization failed:', indexError.message);
      }
      databaseReady = true;
      console.log('MongoDB connected');
      return;
    } catch (error) {
      console.error('MongoDB connection failed:', error.message);
      console.error(`Retrying MongoDB connection in ${retryDelay / 1000} seconds`);
      await wait(retryDelay);
      retryDelay = Math.min(retryDelay * 2, MAX_RETRY_DELAY_MS);
    }
  }
}

app.listen(PORT, '0.0.0.0', () => console.log(`Server running on port ${PORT}`));
connectToMongo();