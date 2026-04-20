import nodemailer from 'nodemailer';

const SMTP_USER = process.env.SMTP_USER;
const SMTP_PASS = process.env.SMTP_PASS;
const APP_BASE_URL = process.env.APP_BASE_URL || 'http://localhost:3002';
const ADMIN_EMAIL = process.env.ADMIN_EMAIL;

if (!SMTP_USER || !SMTP_PASS) {
  throw new Error('SMTP_USER or SMTP_PASS is missing from environment variables');
}

const transporter = nodemailer.createTransport({
  service: 'gmail',
  auth: {
    user: SMTP_USER,
    pass: SMTP_PASS,
  },
});

function escapeHtml(value) {
  return String(value ?? '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

function sanitizeHeader(value) {
  return String(value ?? '')
    .replace(/[\r\n]+/g, ' ')
    .trim();
}

async function sendMailSafe({ to, subject, html, text, attachments = [] }) {
  const safeTo = sanitizeHeader(to);
  const safeSubject = sanitizeHeader(subject);

  const mailOptions = {
    from: `"מערכת סידרון" <${SMTP_USER}>`,
    to: safeTo,
    subject: safeSubject,
    text: text || '',
    html: html || '',
    attachments,
  };

  try {
    const info = await transporter.sendMail(mailOptions);
    console.log('EMAIL SENT TO:', safeTo);
    console.log('EMAIL MESSAGE ID:', info?.messageId || 'unknown');
    return info;
  } catch (error) {
    console.error('שגיאה בשליחת דוא"ל:', error.message);
    throw error;
  }
}

export async function verifyEmailTransport() {
  try {
    await transporter.verify();
    console.log('SMTP מוכן לשליחה');
    return true;
  } catch (error) {
    console.error('SMTP verify failed:', error.message);
    return false;
  }
}

export async function sendPasswordResetEmail(userEmail, tempPassword, userName) {
  const safeName = escapeHtml(userName);
  const safeCode = escapeHtml(tempPassword);

  const html = `
    <div style="direction: rtl; text-align: right; font-family: Arial, sans-serif;">
      <h2>שלום ${safeName},</h2>
      <p>קיבלנו בקשה לשחזור סיסמה.</p>
      <p><strong>קוד זמני לאיפוס סיסמה (בתוקף ל-5 דקות בלבד):</strong></p>
      <p style="font-size: 24px; font-weight: bold; color: #007bff; letter-spacing: 5px;">
        ${safeCode}
      </p>
      <p><strong>הקוד יפוג בעוד 5 דקות</strong></p>
      <p>אם לא ביקשת זאת, אנא התעלם מהודעה זו.</p>
      <br>
      <p>בברכה,<br>מערכת סידרון</p>
    </div>
  `;

  const text = `
שלום ${userName},

קיבלנו בקשה לשחזור סיסמה.
הקוד הזמני שלך הוא: ${tempPassword}
הקוד תקף ל-5 דקות בלבד.

אם לא ביקשת זאת, אנא התעלם מהודעה זו.

בברכה,
מערכת סידרון
  `.trim();

  await sendMailSafe({
    to: userEmail,
    subject: 'שחזור סיסמה - סידרון',
    html,
    text,
  });

  return true;
}

export async function sendReminderEmail(userEmail, userName) {
  const safeName = escapeHtml(userName);
  const safeAppUrl = escapeHtml(APP_BASE_URL);

  const html = `
    <div style="direction: rtl; text-align: right; font-family: Arial, sans-serif;">
      <h2>שלום ${safeName},</h2>
      <p>להזכירך, בעוד <strong>5 ימים</strong> נסגרת האפשרות להגשת בקשות סידור עבודה.</p>
      <p>אנא היכנס לאפליקציה, בצע שינויים, ולסיום לחץ על "שלח בקשות".</p>
      <p>
        <a href="${safeAppUrl}" style="background-color: #007bff; color: white; padding: 10px 20px; text-decoration: none; border-radius: 5px; display: inline-block;">
          כניסה לאפליקציה
        </a>
      </p>
      <br>
      <p>בברכה,<br>מערכת סידרון</p>
    </div>
  `;

  const text = `
שלום ${userName},

בעוד 5 ימים נסגרת האפשרות להגשת בקשות סידור עבודה.
כניסה למערכת:
${APP_BASE_URL}

בברכה,
מערכת סידרון
  `.trim();

  await sendMailSafe({
    to: userEmail,
    subject: 'תזכורת - 5 ימים נותרו להגשת בקשות סידור',
    html,
    text,
  });

  return true;
}

export async function sendSummaryEmailToAdmin(monthYear, summaryData) {
  const targetAdminEmail = ADMIN_EMAIL;
  if (!targetAdminEmail) {
    throw new Error('ADMIN_EMAIL is missing from environment variables');
  }

  const rowsHtml = Array.isArray(summaryData)
    ? summaryData.map(item => `
        <tr>
          <td style="border: 1px solid #ddd; padding: 10px;">${escapeHtml(item.userName)}</td>
          <td style="border: 1px solid #ddd; padding: 10px;">${escapeHtml(item.shiftType)}</td>
          <td style="border: 1px solid #ddd; padding: 10px;">${escapeHtml(item.days)}</td>
        </tr>
      `).join('')
    : '';

  const textRows = Array.isArray(summaryData)
    ? summaryData.map(item => `עובד: ${item.userName} | סוג: ${item.shiftType} | ימים: ${item.days}`).join('\n')
    : '';

  const html = `
    <div style="direction: rtl; text-align: right; font-family: Arial, sans-serif;">
      <h2>לכבוד הנהלה,</h2>
      <p>להלן ריכוז בקשות סידור עבור <strong>${escapeHtml(monthYear)}</strong>.</p>
      <p><strong>העריכה נעולה כעת ולא ניתן לבצע שינויים.</strong></p>

      <table style="width: 100%; border-collapse: collapse; margin-top: 20px;">
        <tr style="background-color: #007bff; color: white;">
          <th style="border: 1px solid #ddd; padding: 10px;">משתמש</th>
          <th style="border: 1px solid #ddd; padding: 10px;">סוג משמרת</th>
          <th style="border: 1px solid #ddd; padding: 10px;">מספר ימים</th>
        </tr>
        ${rowsHtml}
      </table>

      <br>
      <p>בברכה,<br>מערכת סידרון</p>
    </div>
  `;

  const text = `
ריכוז בקשות סידור עבור ${monthYear}

${textRows}

בברכה,
מערכת סידרון
  `.trim();

  await sendMailSafe({
    to: targetAdminEmail,
    subject: `בקשות סידור מעודכנות - ${monthYear}`,
    html,
    text,
  });

  return true;
}

export async function sendEmail(to, subject, html) {
  const safeHtml = typeof html === 'string' ? html : '';
  const safeText = safeHtml.replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim();

  await sendMailSafe({
    to,
    subject,
    html: safeHtml,
    text: safeText,
  });

  return true;
}

export async function sendManagerMonthlySummaryEmail(yearMonth, pdfBuffer, excelBuffer) {
  const adminEmail = process.env.MANAGER_REPORT_EMAIL || process.env.ADMIN_EMAIL;

  if (!adminEmail) {
    throw new Error('MANAGER_REPORT_EMAIL or ADMIN_EMAIL is missing in environment variables');
  }

  const safeYearMonth = String(yearMonth).replace(/[^\d-]/g, '');

  const html = `
    <div dir="rtl" style="font-family: Arial, sans-serif; text-align: right;">
      <h2>דוח מנהל סידור</h2>
      <p>מצורף דוח עבור החודש <strong>${escapeHtml(safeYearMonth)}</strong>.</p>
      <p>נשלחו שני קבצים:</p>
      <ul>
        <li>PDF מסכם</li>
        <li>Excel לעבודה פנימית</li>
      </ul>
    </div>
  `;

  const text = `
דוח מנהל סידור

מצורף דוח עבור החודש ${safeYearMonth}.

הקבצים המצורפים:
- PDF מסכם
- Excel לעבודה פנימית
  `.trim();

  const info = await sendMailSafe({
    to: adminEmail,
    subject: `דוח מנהל סידור - ${safeYearMonth}`,
    text,
    html,
    attachments: [
      {
        filename: `manager-report-${safeYearMonth}.pdf`,
        content: pdfBuffer
      },
      {
        filename: `manager-report-${safeYearMonth}.xlsx`,
        content: Buffer.from(excelBuffer)
      }
    ]
  });

  console.log('REPORT EMAIL TO:', adminEmail);
  return info;
}