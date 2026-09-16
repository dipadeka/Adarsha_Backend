const jwt = require('jsonwebtoken');
const { getJwtSecret } = require('../utils/jwtSecret');

function verifyToken(req, res, next) {
  const authHeader = req.headers.authorization;

  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    return res.status(401).json({ error: 'No token provided' });
  }

  const token = authHeader.split(' ')[1];

  try {
    const decoded = jwt.verify(token, getJwtSecret());
    req.user = decoded;
    next();
  } catch (err) {
    return res.status(401).json({ error: 'Invalid or expired token' });
  }
}

function isAdmin(req, res, next) {
  if (req.user.role !== 'admin') {
    return res.status(403).json({ error: 'Admin access required' });
  }
  next();
}

// The single top-level office overseeing all schools. Sits above every
// school's admin/headmaster in the leave-approval chain.
function isDistrictAdmin(req, res, next) {
  if (req.user.role !== 'district_admin') {
    return res.status(403).json({ error: 'District office access required' });
  }
  next();
}

// Anyone who can approve/reject SOMEONE's leave -- either a school admin
// (approves teachers) or the district office (approves admins). Routes
// using this still need to check WHICH applications a given role is
// allowed to act on; this only confirms the caller is some kind of approver.
function isApprover(req, res, next) {
  if (req.user.role !== 'admin' && req.user.role !== 'district_admin') {
    return res.status(403).json({ error: 'Approver access required' });
  }
  next();
}

module.exports = { verifyToken, isAdmin, isDistrictAdmin, isApprover };