import db from './database.js';
import PDFDocument from 'pdfkit';
import ExcelJS from 'exceljs';
import fs from 'fs';

function dbGet(sql, params = []) {
  return new Promise((resolve, reject) => {
    db.get(sql, params, (err, row) => {
      if (err) return reject(err);
      resolve(row || null);
    });
  });
}

function dbAll(sql, params = []) {
  return new Promise((resolve, reject) => {
    db.all(sql, params, (err, rows) => {
      if (err) return reject(err);
      resolve(rows || []);
    });
  });
}

export function escapeHtml(value) {
  return String(value ?? '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

export function isValidYearMonth(yearMonth) {
  if (typeof yearMonth !== 'string') return false;
  if (!/^\d{4}-\d{2}$/.test(yearMonth)) return false;

  const [yearStr, monthStr] = yearMonth.split('-');
  const year = Number(yearStr);
  const month = Number(monthStr);

  if (!Number.isInteger(year) || !Number.isInteger(month)) return false;
  if (year < 2020 || year > 2100) return false;
  if (month < 1 || month > 12) return false;

  return true;
}

function normalizeShiftType(shiftType) {
  const value = String(shiftType ?? '').trim();

  if (value === 'בוקר') return 'בוקר';
  if (value === 'ערב') return 'ערב';
  if (value === 'חופש') return 'חופש';
  if (value === 'מילואים') return 'מילואים';
  if (value === 'לימודים') return 'לימודים';
  if (value === 'אחר') return 'אחר';

  return 'אחר';
}

function getRoleDisplay(roleTitle, roleTitleOther) {
  const cleanRoleTitle = String(roleTitle || '').trim();
  const cleanRoleTitleOther = String(roleTitleOther || '').trim();

  if (cleanRoleTitle === 'אחר' && cleanRoleTitleOther) {
    return cleanRoleTitleOther;
  }

  return cleanRoleTitle || '';
}

function getHebrewMonthLabel(yearMonth) {
  const [yearStr, monthStr] = String(yearMonth).split('-');
  const year = Number(yearStr);
  const month = Number(monthStr);

  const monthNames = [
    'ינואר',
    'פברואר',
    'מרץ',
    'אפריל',
    'מאי',
    'יוני',
    'יולי',
    'אוגוסט',
    'ספטמבר',
    'אוקטובר',
    'נובמבר',
    'דצמבר'
  ];

  if (!Number.isInteger(month) || month < 1 || month > 12) {
    return yearMonth;
  }

  return `${monthNames[month - 1]} ${year}`;
}

function getHebrewDayName(dateObj) {
  const dayNames = [
    'ראשון',
    'שני',
    'שלישי',
    'רביעי',
    'חמישי',
    'שישי',
    'שבת'
  ];

  return dayNames[dateObj.getDay()] || '';
}

function formatFullHebrewDate(yearMonth, dayNumber) {
  const [yearStr, monthStr] = String(yearMonth).split('-');
  const year = Number(yearStr);
  const month = Number(monthStr);
  const day = Number(dayNumber);

  const dateObj = new Date(year, month - 1, day);

  return {
    dayName: getHebrewDayName(dateObj),
    fullDate: `${String(day).padStart(2, '0')}/${String(month).padStart(2, '0')}/${year}`,
    dateObj
  };
}

function bufferFromPdfDoc(doc) {
  return new Promise((resolve, reject) => {
    const chunks = [];

    doc.on('data', (chunk) => chunks.push(chunk));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);

    doc.end();
  });
}

function getPdfFontPath() {
  const configured = process.env.PDF_FONT_PATH;
  if (configured && fs.existsSync(configured)) {
    return configured;
  }

  const windowsArial = 'C:\\Windows\\Fonts\\arial.ttf';
  if (fs.existsSync(windowsArial)) {
    return windowsArial;
  }

  return null;
}

export async function getMonthlyManagerReportData(yearMonth) {
  if (!isValidYearMonth(yearMonth)) {
    throw new Error('Invalid yearMonth format');
  }

  const totalUsersRow = await dbGet(`
    SELECT COUNT(*) as total
    FROM users
  `);

  const submittedUsersRow = await dbGet(
    `
    SELECT COUNT(DISTINCT user_id) as submitted
    FROM shift_requests
    WHERE year_month = ? AND is_submitted = 1
    `,
    [yearMonth]
  );

  const totalRequestsRow = await dbGet(
    `
    SELECT COUNT(*) as total_requests
    FROM shift_requests
    WHERE year_month = ? AND is_submitted = 1
    `,
    [yearMonth]
  );

  const shiftBreakdownRaw = await dbAll(
    `
    SELECT shift_type, COUNT(*) as count
    FROM shift_requests
    WHERE year_month = ? AND is_submitted = 1
    GROUP BY shift_type
    ORDER BY count DESC
    `,
    [yearMonth]
  );

  const usersSummaryRaw = await dbAll(
    `
    SELECT
      u.id,
      u.first_name,
      u.last_name,
      u.email,
      u.phone,
      u.role_title,
      u.role_title_other,
      u.department_name,
      COUNT(sr.id) as total_requests,
      SUM(CASE WHEN sr.shift_type = 'בוקר' AND sr.is_submitted = 1 THEN 1 ELSE 0 END) as morning_count,
      SUM(CASE WHEN sr.shift_type = 'ערב' AND sr.is_submitted = 1 THEN 1 ELSE 0 END) as evening_count,
      SUM(CASE WHEN sr.shift_type = 'חופש' AND sr.is_submitted = 1 THEN 1 ELSE 0 END) as vacation_count,
      SUM(CASE WHEN sr.shift_type = 'מילואים' AND sr.is_submitted = 1 THEN 1 ELSE 0 END) as reserve_count,
      SUM(CASE WHEN sr.shift_type = 'לימודים' AND sr.is_submitted = 1 THEN 1 ELSE 0 END) as study_count,
      SUM(CASE WHEN sr.shift_type = 'אחר' AND sr.is_submitted = 1 THEN 1 ELSE 0 END) as other_count,
      MAX(CASE WHEN sr.is_submitted = 1 THEN 1 ELSE 0 END) as submitted_flag
    FROM users u
    LEFT JOIN shift_requests sr
      ON u.id = sr.user_id
     AND sr.year_month = ?
    GROUP BY
      u.id,
      u.first_name,
      u.last_name,
      u.email,
      u.phone,
      u.role_title,
      u.role_title_other,
      u.department_name
    ORDER BY u.last_name, u.first_name
    `,
    [yearMonth]
  );

  const detailsRaw = await dbAll(
    `
    SELECT
      u.id as user_id,
      u.first_name,
      u.last_name,
      u.role_title,
      u.role_title_other,
      u.department_name,
      sr.day_number,
      sr.shift_type,
      sr.start_time,
      sr.end_time,
      sr.is_submitted
    FROM shift_requests sr
    JOIN users u ON u.id = sr.user_id
    WHERE sr.year_month = ? AND sr.is_submitted = 1
    ORDER BY u.last_name, u.first_name, sr.day_number
    `,
    [yearMonth]
  );

  const totalUsers = Number(totalUsersRow?.total || 0);
  const submittedUsers = Number(submittedUsersRow?.submitted || 0);
  const notSubmittedUsers = Math.max(0, totalUsers - submittedUsers);
  const totalRequests = Number(totalRequestsRow?.total_requests || 0);

  const shiftBreakdown = shiftBreakdownRaw.map((row) => ({
    shiftType: normalizeShiftType(row.shift_type),
    count: Number(row.count || 0)
  }));

  const usersSummary = usersSummaryRaw.map((row) => ({
    id: Number(row.id),
    firstName: row.first_name || '',
    lastName: row.last_name || '',
    fullName: `${row.first_name || ''} ${row.last_name || ''}`.trim(),
    email: row.email || '',
    phone: row.phone || '',
    roleTitle: row.role_title || '',
    roleTitleOther: row.role_title_other || '',
    roleDisplay: getRoleDisplay(row.role_title, row.role_title_other),
    departmentName: row.department_name || '',
    submitted: Number(row.submitted_flag || 0) === 1,
    totalRequests: Number(row.submitted_flag || 0) === 1 ? Number(row.total_requests || 0) : 0,
    morningCount: Number(row.morning_count || 0),
    eveningCount: Number(row.evening_count || 0),
    vacationCount: Number(row.vacation_count || 0),
    reserveCount: Number(row.reserve_count || 0),
    studyCount: Number(row.study_count || 0),
    otherCount: Number(row.other_count || 0)
  }));

  const details = detailsRaw.map((row) => {
    const dateInfo = formatFullHebrewDate(yearMonth, row.day_number);

    return {
      userId: Number(row.user_id),
      firstName: row.first_name || '',
      lastName: row.last_name || '',
      fullName: `${row.first_name || ''} ${row.last_name || ''}`.trim(),
      roleTitle: row.role_title || '',
      roleTitleOther: row.role_title_other || '',
      roleDisplay: getRoleDisplay(row.role_title, row.role_title_other),
      departmentName: row.department_name || '',
      dayNumber: Number(row.day_number),
      dayName: dateInfo.dayName,
      fullDate: dateInfo.fullDate,
      requestLabel: 'בקשת שיבוץ',
      shiftType: normalizeShiftType(row.shift_type),
      startTime: row.start_time || '',
      endTime: row.end_time || '',
      isSubmitted: Number(row.is_submitted || 0) === 1
    };
  });

  const detailsByUser = usersSummary.map((user) => ({
    userId: user.id,
    fullName: user.fullName,
    roleTitle: user.roleTitle,
    roleTitleOther: user.roleTitleOther,
    roleDisplay: user.roleDisplay,
    departmentName: user.departmentName,
    submitted: user.submitted,
    requests: details.filter((item) => item.userId === user.id)
  }));

  return {
    meta: {
      yearMonth,
      monthLabel: getHebrewMonthLabel(yearMonth),
      createdAt: new Date().toISOString()
    },
    totals: {
      totalUsers,
      submittedUsers,
      notSubmittedUsers,
      totalRequests
    },
    shiftBreakdown,
    usersSummary,
    details,
    detailsByUser
  };
}

export async function generateManagerPdfBuffer(yearMonth) {
  const reportData = await getMonthlyManagerReportData(yearMonth);

  const doc = new PDFDocument({
    size: 'A4',
    margin: 40
  });

  const fontPath = getPdfFontPath();
  if (fontPath) {
    doc.font(fontPath);
  }

  doc.fontSize(20).text(`Manager Scheduling Report - ${reportData.meta.monthLabel}`, {
    align: 'left'
  });

  doc.moveDown(0.5);
  doc
    .fontSize(10)
    .fillColor('#666666')
    .text(`Generated at: ${reportData.meta.createdAt}`);
  doc.fillColor('#000000');

  doc.moveDown(1.2);
  doc.fontSize(14).text('Monthly Summary');

  doc.moveDown(0.5);
  doc.fontSize(11);
  doc.text(`Total users: ${reportData.totals.totalUsers}`);
  doc.text(`Submitted users: ${reportData.totals.submittedUsers}`);
  doc.text(`Not submitted users: ${reportData.totals.notSubmittedUsers}`);
  doc.text(`Total requests: ${reportData.totals.totalRequests}`);

  doc.moveDown(1);
  doc.fontSize(14).text('Shift Breakdown');
  doc.moveDown(0.4);

  if (reportData.shiftBreakdown.length === 0) {
    doc.fontSize(11).text('No shift breakdown data for this month.');
  } else {
    reportData.shiftBreakdown.forEach((item) => {
      doc.fontSize(11).text(`- ${item.shiftType}: ${item.count}`);
    });
  }

  doc.moveDown(1);
  doc.fontSize(14).text('Users Summary');
  doc.moveDown(0.4);

  if (reportData.usersSummary.length === 0) {
    doc.fontSize(11).text('No users found.');
  } else {
    reportData.usersSummary.forEach((user, index) => {
      doc.fontSize(11).text(
        `${index + 1}. ${user.fullName} | ${user.email} | Role: ${user.roleDisplay || '-'} | Department: ${user.departmentName || '-'} | Submitted: ${user.submitted ? 'Yes' : 'No'} | Requests: ${user.totalRequests}`
      );
    });
  }

  doc.addPage();
  doc.fontSize(14).text('Request Details By User');
  doc.moveDown(0.6);

  if (reportData.detailsByUser.length === 0) {
    doc.fontSize(11).text('No details available.');
  } else {
    reportData.detailsByUser.forEach((user) => {
      doc.fontSize(12).text(user.fullName || 'Unknown User', { underline: true });
      doc.fontSize(10).text(`Role: ${user.roleDisplay || '-'}`);
      doc.fontSize(10).text(`Department: ${user.departmentName || '-'}`);
      doc.fontSize(10).text(`Submitted: ${user.submitted ? 'Yes' : 'No'}`);
      doc.moveDown(0.2);

      if (!user.requests.length) {
        doc.fontSize(10).text('No requests for this user.');
      } else {
        user.requests.forEach((req) => {
          doc.fontSize(10).text(
            `Day: ${req.dayName} | Date: ${req.fullDate} | Assignment Request: ${req.shiftType} | Start: ${req.startTime || '-'} | End: ${req.endTime || '-'}`
          );
        });
      }

      doc.moveDown(0.8);

      if (doc.y > 720) {
        doc.addPage();
      }
    });
  }

  return bufferFromPdfDoc(doc);
}

export async function generateManagerExcelBuffer(yearMonth) {
  const reportData = await getMonthlyManagerReportData(yearMonth);

  const workbook = new ExcelJS.Workbook();

  const summarySheet = workbook.addWorksheet('Summary');
  summarySheet.columns = [
    { header: 'Field', key: 'field', width: 28 },
    { header: 'Value', key: 'value', width: 22 }
  ];

  summarySheet.addRows([
    { field: 'Month', value: reportData.meta.monthLabel },
    { field: 'YearMonth', value: reportData.meta.yearMonth },
    { field: 'Generated At', value: reportData.meta.createdAt },
    { field: 'Total Users', value: reportData.totals.totalUsers },
    { field: 'Submitted Users', value: reportData.totals.submittedUsers },
    { field: 'Not Submitted Users', value: reportData.totals.notSubmittedUsers },
    { field: 'Total Requests', value: reportData.totals.totalRequests }
  ]);

  const breakdownSheet = workbook.addWorksheet('Shift Breakdown');
  breakdownSheet.columns = [
    { header: 'Shift Type', key: 'shiftType', width: 20 },
    { header: 'Count', key: 'count', width: 12 }
  ];
  breakdownSheet.addRows(reportData.shiftBreakdown);

  const usersSheet = workbook.addWorksheet('Users Summary');
  usersSheet.columns = [
    { header: 'User ID', key: 'id', width: 12 },
    { header: 'Full Name', key: 'fullName', width: 24 },
    { header: 'Email', key: 'email', width: 28 },
    { header: 'Phone', key: 'phone', width: 18 },
    { header: 'Role', key: 'roleDisplay', width: 20 },
    { header: 'Department', key: 'departmentName', width: 18 },
    { header: 'Submitted', key: 'submitted', width: 12 },
    { header: 'Total Requests', key: 'totalRequests', width: 16 },
    { header: 'Morning', key: 'morningCount', width: 12 },
    { header: 'Evening', key: 'eveningCount', width: 12 },
    { header: 'Vacation', key: 'vacationCount', width: 12 },
    { header: 'Reserve', key: 'reserveCount', width: 12 },
    { header: 'Study', key: 'studyCount', width: 12 },
    { header: 'Other', key: 'otherCount', width: 12 }
  ];

  usersSheet.addRows(
    reportData.usersSummary.map((user) => ({
      ...user,
      submitted: user.submitted ? 'Yes' : 'No'
    }))
  );

  const detailsSheet = workbook.addWorksheet('Details');
  detailsSheet.columns = [
    { header: 'User ID', key: 'userId', width: 12 },
    { header: 'Full Name', key: 'fullName', width: 24 },
    { header: 'Role', key: 'roleDisplay', width: 20 },
    { header: 'Department', key: 'departmentName', width: 18 },
    { header: 'Day', key: 'dayName', width: 14 },
    { header: 'Full Date', key: 'fullDate', width: 16 },
    { header: 'Request Type', key: 'requestLabel', width: 18 },
    { header: 'Request Value', key: 'shiftType', width: 16 },
    { header: 'Start Time', key: 'startTime', width: 14 },
    { header: 'End Time', key: 'endTime', width: 14 },
    { header: 'Submitted', key: 'isSubmitted', width: 12 }
  ];

  detailsSheet.addRows(
    reportData.details.map((item) => ({
      ...item,
      isSubmitted: item.isSubmitted ? 'Yes' : 'No'
    }))
  );

  return workbook.xlsx.writeBuffer();
}