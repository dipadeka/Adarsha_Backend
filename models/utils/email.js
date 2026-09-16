const nodemailer = require('nodemailer');

const transporter = nodemailer.createTransport({
  host: process.env.EMAIL_HOST,
  port: Number(process.env.EMAIL_PORT),
  secure: Number(process.env.EMAIL_PORT) === 465, // true for 465, false for 587 (STARTTLS)
  auth: {
    user: process.env.EMAIL_USER,
    pass: process.env.EMAIL_PASS,
  },
});

// Verify SMTP connection once at startup so config problems show up immediately
// instead of failing silently the first time someone applies for leave.
transporter.verify((err, success) => {
  if (err) {
    console.error('❌ Email transporter verification FAILED:', err.message);
    console.error('   Check EMAIL_HOST/EMAIL_PORT/EMAIL_USER/EMAIL_PASS in .env');
  } else {
    console.log('✅ Email transporter is ready to send messages');
  }
});

// ADMIN_EMAIL in .env can be a comma-separated list — nodemailer accepts that directly.
const ADMIN_EMAIL = process.env.ADMIN_EMAIL;

async function sendMail({ to, subject, html }) {
  if (!to) {
    console.error('Email send skipped: no recipient provided for subject:', subject);
    return;
  }
  if (!process.env.EMAIL_USER || !process.env.EMAIL_PASS) {
    console.error('Email send skipped: EMAIL_USER or EMAIL_PASS not set in .env');
    return;
  }
  try {
    const info = await transporter.sendMail({
      from: `"Adarsha Vidyalaya Leave System" <${process.env.EMAIL_USER}>`,
      to,
      subject,
      html,
    });
    console.log(`✅ Email sent: "${subject}" -> ${to} (id: ${info.messageId})`);
  } catch (err) {
    // Don't let a mail failure break the approval flow itself
    console.error('❌ Email send failed:', err.message);
  }
}

async function sendLeaveAppliedMail({ employeeName, leaveType, fromDate, toDate, days, reason }) {
  await sendMail({
    to: ADMIN_EMAIL,
    subject: `New Leave Request — ${employeeName}`,
    html: `
      <p><strong>${employeeName}</strong> has applied for leave.</p>
      <ul>
        <li>Leave type: ${leaveType}</li>
        <li>Dates: ${new Date(fromDate).toLocaleDateString()} – ${new Date(toDate).toLocaleDateString()}</li>
        <li>Days: ${days}</li>
        <li>Reason: ${reason}</li>
      </ul>
      <p>Please log in to the leave system to review it.</p>
    `,
  });
}

async function sendLeaveDecisionMail({ to, employeeName, leaveType, fromDate, toDate, status, remarks }) {
  const isApproved = status === 'approved';
  await sendMail({
    to,
    subject: `Your Leave Request was ${isApproved ? 'Approved' : 'Rejected'}`,
    html: `
      <p>Hello ${employeeName},</p>
      <p>Your leave request has been <strong>${status.toUpperCase()}</strong>.</p>
      <ul>
        <li>Leave type: ${leaveType}</li>
        <li>Dates: ${new Date(fromDate).toLocaleDateString()} – ${new Date(toDate).toLocaleDateString()}</li>
        ${remarks ? `<li>Remarks: ${remarks}</li>` : ''}
      </ul>
    `,
  });
}

module.exports = { sendMail, sendLeaveAppliedMail, sendLeaveDecisionMail };
