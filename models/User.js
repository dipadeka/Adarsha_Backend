const mongoose = require('mongoose');

const userSchema = new mongoose.Schema({
  name: { type: String, required: true },
  email: { type: String, required: true, unique: true },
  password: { type: String, required: true },
  role: {
    type: String,
    enum: ['teacher', 'admin', 'headmaster', 'district_admin'],
    default: 'teacher'
  },

  // NEW: which school this user belongs to. Required for teacher, admin,
  // and headmaster (they all belong to exactly one school). Left null for
  // district_admin (AVS oversees every school, not scoped to one).
  schoolId: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'School',
    default: null
  },

  joiningDate: { type: Date, default: Date.now },
  dob: { type: Date },
  type: { type: String, enum: ['Permanent', 'Contractual'] },
  subject: { type: String },
  highestQualification: { type: String },
  professionalQualification: { type: String },
  employeeId: { type: String, default: '' },
  phone: { type: String, default: '' },
  department: { type: String, default: '' },
  qualification: { type: String, default: '' },
  bio: { type: String, default: '' },
  idPhotoUrl: { type: String, default: null }
}, { timestamps: true });

// Speeds up admin/headmaster queries scoped to "my school's teachers"
userSchema.index({ schoolId: 1, role: 1 });

module.exports = mongoose.model('User', userSchema);