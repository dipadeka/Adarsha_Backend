const mongoose = require('mongoose');

const schoolSchema = new mongoose.Schema({
  name: { type: String, required: true, default: 'Adarsha Vidyalaya' },
  schoolName: { type: String, required: true },
  udiseCode: { type: String, required: true, unique: true },
  cbseAffiliationNo: { type: String, required: true },
  district: { type: String, required: true },
  address: { type: String, required: true },

  // CHANGED: adminId is no longer required at creation time. The
  // original required:true created a circular dependency for
  // multi-school seeding -- a School can't be created without an
  // admin's _id, but that admin's User doc wants a schoolId pointing
  // back at the School. Making this optional lets you create the
  // School first (or the User first) and link them in either order,
  // which routes/auth.js's /school/register flow (create admin -> then
  // create school with adminId) already does correctly on its own, so
  // this change doesn't break that path -- it just also allows the
  // reverse order used by seeding scripts.
  adminId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },

  // NEW: optional symmetric reference to this school's headmaster,
  // mirroring adminId. Not required, since a school can exist
  // (e.g. freshly registered) before a headmaster account is created
  // for it.
  headmasterId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },

  latitude: { type: Number, default: 0 },
  longitude: { type: Number, default: 0 },
  radiusMeters: { type: Number, default: 150 }
}, { timestamps: true });

module.exports = mongoose.model('School', schoolSchema);