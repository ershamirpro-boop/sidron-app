import express from 'express';
import cors from 'cors';
import dotenv from 'dotenv';
import path from 'path';
import fs from 'fs';
import { fileURLToPath } from 'url';
import helmet from 'helmet';
import rateLimit from 'express-rate-limit';

// --------------------------------------------
// נתיבי בסיס
// --------------------------------------------
const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

// --------------------------------------------
// טעינת ENV מנתיב מפורש
// --------------------------------------------
dotenv.config({ path: path.join(__dirname, '.env') });

// --------------------------------------------
// הגדרות כלליות
// --------------------------------------------
const PORT = Number(process.env.PORT) || 3001;
const DB_PATH = process.env.DB_PATH || './database/sidron.db';

// יוצרים תיקיית DB אם לא קיימת
const absoluteDbPath = path.resolve(__dirname, DB_PATH);
const dbDir = path.dirname(absoluteDbPath);

if (!fs.existsSync(dbDir)) {
  fs.mkdirSync(dbDir, { recursive: true });
}

console.log('PORT FROM ENV:', process.env.PORT);
console.log('DB PATH FROM ENV:', process.env.DB_PATH);
console.log('ABSOLUTE DB PATH:', absoluteDbPath);

// --------------------------------------------
// Imports שתלויים ב-env / db
// --------------------------------------------
const { default: db } = await import('./database.js');
const reportModule = await import('./reportService.js');
const {
  getMonthlyManagerReportData,
  generateManagerPdfBuffer,
  generateManagerExcelBuffer,
  isValidYearMonth
} = reportModule;

const authModule = await import('./auth.js');
const {
  hashPassword,
  verifyPassword,
  generateToken,
  isValidEmail,
  isValidIsraeliPhone,
  isHebrewOnly,
  recordFailedAttempt,
  resetFailedAttempts,
  generateTempPassword,
  verifyTempPassword,
  addLog,
  unlockUser,
  normalizeIsraeliPhone
} = authModule;

const emailModule = await import('./email.js');
const {
  sendPasswordResetEmail,
  sendManagerMonthlySummaryEmail
} = emailModule;

const middlewareModule = await import('./middleware/authMiddleware.js');
const {
  requireAuth,
  requireAdmin,
  requireManager
} = middlewareModule;

function getClientIp(req) {
  const forwarded = req.headers['x-forwarded-for'];
  if (typeof forwarded === 'string' && forwarded.length > 0) {
    return forwarded.split(',')[0].trim();
  }

  return req.socket?.remoteAddress || req.ip || 'unknown';
}

function parseYearMonth(yearMonth) {
  if (!/^\d{4}-\d{2}$/.test(String(yearMonth))) {
    return null;
  }

  const [yearStr, monthStr] = String(yearMonth).split('-');
  const year = Number(yearStr);
  const month = Number(monthStr);

  if (!Number.isInteger(year) || !Number.isInteger(month)) {
    return null;
  }

  if (month < 1 || month > 12) {
    return null;
  }

  return { year, month };
}

function isMonthClosed(yearMonth) {
  const parsed = parseYearMonth(yearMonth);
  if (!parsed) return true;

  const { year, month } = parsed;

  const today = new Date();
  const todayOnly = new Date(today.getFullYear(), today.getMonth(), today.getDate());

  const monthStart = new Date(year, month - 1, 1);
  const monthEnd = new Date(year, month, 0);

  if (todayOnly > monthEnd) {
    return true;
  }

  const closeDate = new Date(year, month - 1, monthEnd.getDate() - 2);

  return todayOnly >= closeDate;
}

function parseEnvList(value) {
  return String(value || '')
    .split(',')
    .map(item => item.trim().toLowerCase())
    .filter(Boolean);
}

function getUserRoles(email) {
  const normalizedEmail = String(email || '').trim().toLowerCase();

  const adminEmails = parseEnvList(process.env.ADMIN_EMAILS);
  const managerEmails = parseEnvList(process.env.MANAGER_EMAILS);

  const roles = ['user'];

  if (adminEmails.includes(normalizedEmail)) {
    roles.push('admin');
  }

  if (managerEmails.includes(normalizedEmail)) {
    roles.push('manager');
  }

  return roles;
}

function createRateLimiter(windowMinutes, maxRequests, message) {
  return rateLimit({
    windowMs: Number(windowMinutes) * 60 * 1000,
    max: Number(maxRequests),
    standardHeaders: true,
    legacyHeaders: false,
    keyGenerator: (req) => getClientIp(req),
    handler: (req, res) => {
      return res.status(429).json({ error: message });
    }
  });
}

function normalizeText(value) {
  return String(value || '').trim();
}

function normalizeOptionalText(value) {
  const trimmed = String(value || '').trim();
  return trimmed.length ? trimmed : null;
}

function isValidDepartmentName(value) {
  const allowedDepartments = [
    'מלר״ד',
    'פנימית א',
    'פנימית ב',
    'פנימית ג',
    'פנימית ד',
    'פנימית ה',
    'פנימית ו',
    'פנימית ח',
    'פנימית ט'
  ];

  return allowedDepartments.includes(String(value || '').trim());
}

function isValidRoleTitle(value) {
  const allowedRoles = [
    'רופא',
    'סיעוד',
    'סטאז׳ר',
    'אחר'
  ];

  return allowedRoles.includes(String(value || '').trim());
}

const loginLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 100,
  standardHeaders: true,
  legacyHeaders: false
});

const resetLimiter = createRateLimiter(
  process.env.RESET_RATE_WINDOW_MINUTES || 30,
  process.env.RESET_RATE_MAX || 3,
  'בוצעו יותר מדי ניסיונות שחזור סיסמה, נסה שוב מאוחר יותר'
);

const adminLimiter = createRateLimiter(
  process.env.ADMIN_RATE_WINDOW_MINUTES || 15,
  process.env.ADMIN_RATE_MAX || 5,
  'בוצעו יותר מדי ניסיונות גישת מנהל, נסה שוב מאוחר יותר'
);

const apiLimiter = createRateLimiter(
  process.env.API_RATE_WINDOW_MINUTES || 15,
  process.env.API_RATE_MAX || 200,
  'בוצעו יותר מדי בקשות, נסה שוב מאוחר יותר'
);

// --------------------------------------------
// Express
// --------------------------------------------
const app = express();

app.set('trust proxy', 1);
app.disable('x-powered-by');

app.use((req, res, next) => {
  res.setHeader('Cache-Control', 'no-store');
  next();
});

app.use(
  helmet({
    contentSecurityPolicy: false,
    crossOriginEmbedderPolicy: false
  })
);

app.use(express.json({ limit: '50kb' }));
app.use(express.urlencoded({ extended: true, limit: '50kb' }));

app.use(
  cors({
    origin: process.env.CORS_ORIGIN || 'http://localhost:3002',
    methods: ['GET', 'POST'],
    allowedHeaders: ['Content-Type', 'Authorization']
  })
);

app.use(apiLimiter);
app.use(express.static(path.join(__dirname, 'public')));

// --------------------------------------------
// Health check
// --------------------------------------------
app.get('/health', (req, res) => {
  res.json({
    ok: true
  });
});

// ============================================
// 🔵 ROUTES - התחברות ורישום
// ============================================

app.post('/api/login', loginLimiter, (req, res) => {
  const { email, password } = req.body;

  if (!email || !password) {
    return res.status(400).json({ error: 'דוא"ל וסיסמא נדרשים' });
  }

  if (!isValidEmail(email)) {
    return res.status(400).json({ error: 'דוא"ל לא תקין' });
  }

  db.get('SELECT * FROM users WHERE email = ?', [String(email).trim().toLowerCase()], async (err, user) => {
    if (err) {
      addLog(null, 'login_error', err.message, getClientIp(req), 'failed');
      return res.status(500).json({ error: 'שגיאה בשרת' });
    }

    if (!user) {
      addLog(null, 'login_attempt', email, getClientIp(req), 'user_not_found');
      return res.status(401).json({ error: 'דוא"ל או סיסמא שגויים' });
    }

    if (user.is_blocked) {
      addLog(user.id, 'login_attempt', 'משתמש חסום', getClientIp(req), 'user_blocked');
      return res.status(403).json({
        error: 'המשתמש נחסם על ידי מנהל המערכת'
      });
    }

    if (user.is_locked) {
      addLog(user.id, 'login_attempt', 'משתמש נעול', getClientIp(req), 'user_locked');
      return res.status(403).json({
        error: 'יותר מדי ניסיונות התחברות. ניתן לאפס סיסמה או להמתין'
      });
    }

    try {
      const isPasswordValid = await verifyPassword(password, user.password_hash);

      if (!isPasswordValid) {
        return recordFailedAttempt(user.id, () => {
          addLog(user.id, 'login_failed', 'סיסמא שגויה', getClientIp(req), 'wrong_password');
          return res.status(401).json({ error: 'דוא"ל או סיסמא שגויים' });
        });
      }

      resetFailedAttempts(user.id, () => {
        const roles = getUserRoles(user.email);
        const token = generateToken({ id: user.id, roles });
        addLog(user.id, 'login_success', 'התחברות מוצלחת', getClientIp(req), 'success');
        return res.json({ token, userName: user.first_name, roles });
      });
    } catch (error) {
      addLog(user?.id || null, 'login_error', error.message, getClientIp(req), 'failed');
      return res.status(500).json({ error: 'שגיאה בשרת' });
    }
  });
});

app.post('/api/register', async (req, res) => {
  const {
    firstName,
    lastName,
    phone,
    email,
    licenseNumber,
    password,
    passwordConfirm,
    roleTitle,
    roleTitleOther,
    departmentName
  } = req.body;

  const cleanFirstName = normalizeText(firstName);
  const cleanLastName = normalizeText(lastName);
  const cleanEmail = normalizeText(email).toLowerCase();
  const cleanLicenseNumber = normalizeText(licenseNumber);
  const cleanRoleTitle = normalizeText(roleTitle);
  const cleanRoleTitleOther = normalizeOptionalText(roleTitleOther);
  const cleanDepartmentName = normalizeText(departmentName);

  if (!cleanFirstName || !cleanLastName) {
    return res.status(400).json({ error: 'יש למלא שם פרטי ושם משפחה' });
  }

  if (!isHebrewOnly(cleanFirstName) || !isHebrewOnly(cleanLastName)) {
    return res.status(400).json({ error: 'שם פרטי ושם משפחה חייבים להיות בעברית בלבד' });
  }

  const normalizedPhone = normalizeIsraeliPhone(phone);

  if (!normalizedPhone || !isValidIsraeliPhone(normalizedPhone)) {
    return res.status(400).json({ error: 'מספר טלפון לא תקין' });
  }

  if (!isValidEmail(cleanEmail)) {
    return res.status(400).json({ error: 'כתובת דוא"ל לא תקינה' });
  }

  if (!cleanLicenseNumber) {
    return res.status(400).json({ error: 'יש למלא מספר רישיון' });
  }

  if (!isValidRoleTitle(cleanRoleTitle)) {
    return res.status(400).json({ error: 'יש לבחור תפקיד תקין' });
  }

  if (cleanRoleTitle === 'אחר' && !cleanRoleTitleOther) {
    return res.status(400).json({ error: 'יש לפרט את התפקיד כאשר נבחר "אחר"' });
  }

  if (!isValidDepartmentName(cleanDepartmentName)) {
    return res.status(400).json({ error: 'יש לבחור מחלקה תקינה' });
  }

  if (password !== passwordConfirm) {
    return res.status(400).json({ error: 'הסיסמאות אינן תואמות' });
  }

  if (!password || password.length < 6) {
    return res.status(400).json({ error: 'הסיסמא חייבת להיות לפחות 6 תווים' });
  }

  try {
    db.get(
      `SELECT id, email, phone, license_number
       FROM users
       WHERE email = ? OR phone = ? OR license_number = ?`,
      [cleanEmail, normalizedPhone, cleanLicenseNumber],
      async (checkErr, existingUser) => {
        if (checkErr) {
          addLog(null, 'register_error', checkErr.message, getClientIp(req), 'failed');
          return res.status(500).json({ error: 'שגיאה בשרת' });
        }

        if (existingUser) {
          if (existingUser.email === cleanEmail) {
            addLog(null, 'register_error', 'דוא"ל כבר קיים', getClientIp(req), 'duplicate_email');
            return res.status(409).json({ error: 'דוא"ל זה כבר קיים במערכת' });
          }

          if (existingUser.phone === normalizedPhone) {
            addLog(null, 'register_error', 'טלפון כבר קיים', getClientIp(req), 'duplicate_phone');
            return res.status(409).json({ error: 'מספר טלפון זה כבר קיים במערכת' });
          }

          if (existingUser.license_number === cleanLicenseNumber) {
            addLog(null, 'register_error', 'רישיון כבר קיים', getClientIp(req), 'duplicate_license');
            return res.status(409).json({ error: 'מספר רישיון זה כבר קיים במערכת' });
          }

          return res.status(409).json({ error: 'המשתמש כבר קיים במערכת' });
        }

        const passwordHash = await hashPassword(password);

        db.run(
          `INSERT INTO users
           (first_name, last_name, email, phone, license_number, password_hash, role_title, role_title_other, department_name)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          [
            cleanFirstName,
            cleanLastName,
            cleanEmail,
            normalizedPhone,
            cleanLicenseNumber,
            passwordHash,
            cleanRoleTitle,
            cleanRoleTitleOther,
            cleanDepartmentName
          ],
          (err) => {
            if (err) {
              if (err.message && err.message.includes('email')) {
                addLog(null, 'register_error', 'דוא"ל כבר קיים', getClientIp(req), 'duplicate_email');
                return res.status(409).json({ error: 'דוא"ל זה כבר קיים במערכת' });
              }

              if (err.message && err.message.includes('phone')) {
                addLog(null, 'register_error', 'טלפון כבר קיים', getClientIp(req), 'duplicate_phone');
                return res.status(409).json({ error: 'מספר טלפון זה כבר קיים במערכת' });
              }

              if (err.message && err.message.includes('license_number')) {
                addLog(null, 'register_error', 'רישיון כבר קיים', getClientIp(req), 'duplicate_license');
                return res.status(409).json({ error: 'מספר רישיון זה כבר קיים במערכת' });
              }

              if (err.message && err.message.includes('UNIQUE')) {
                addLog(null, 'register_error', 'כפילות בנתוני משתמש', getClientIp(req), 'duplicate_user');
                return res.status(409).json({ error: 'המשתמש כבר קיים במערכת' });
              }

              addLog(null, 'register_error', err.message, getClientIp(req), 'failed');
              return res.status(500).json({ error: 'שגיאה בשרת' });
            }

            addLog(null, 'register_success', cleanEmail, getClientIp(req), 'success');
            return res.status(201).json({ message: 'תודה, פרטיך נשמרו' });
          }
        );
      }
    );
  } catch (error) {
    addLog(null, 'register_error', error.message, getClientIp(req), 'failed');
    return res.status(500).json({ error: 'שגיאה בשרת' });
  }
});

app.get('/api/me', requireAuth, (req, res) => {
  db.get(
    `SELECT
      id,
      first_name,
      last_name,
      email,
      phone,
      license_number,
      role_title,
      role_title_other,
      department_name,
      is_blocked,
      is_locked,
      created_at
     FROM users
     WHERE id = ?`,
    [req.user.id],
    (err, user) => {
      if (err) {
        addLog(req.user.id, 'get_profile_error', err.message, getClientIp(req), 'failed');
        return res.status(500).json({ error: 'שגיאה בשרת' });
      }

      if (!user) {
        return res.status(404).json({ error: 'משתמש לא נמצא' });
      }

      return res.json(user);
    }
  );
});

app.post('/api/me/update', requireAuth, (req, res) => {
  const {
    firstName,
    lastName,
    phone,
    email,
    roleTitle,
    roleTitleOther,
    departmentName
  } = req.body;

  const cleanFirstName = normalizeText(firstName);
  const cleanLastName = normalizeText(lastName);
  const cleanEmail = normalizeText(email).toLowerCase();
  const cleanRoleTitle = normalizeText(roleTitle);
  const cleanRoleTitleOther = normalizeOptionalText(roleTitleOther);
  const cleanDepartmentName = normalizeText(departmentName);

  if (!cleanFirstName || !cleanLastName) {
    return res.status(400).json({ error: 'יש למלא שם פרטי ושם משפחה' });
  }

  if (!isHebrewOnly(cleanFirstName) || !isHebrewOnly(cleanLastName)) {
    return res.status(400).json({ error: 'שם פרטי ושם משפחה חייבים להיות בעברית בלבד' });
  }

  const normalizedPhone = normalizeIsraeliPhone(phone);

  if (!normalizedPhone || !isValidIsraeliPhone(normalizedPhone)) {
    return res.status(400).json({ error: 'מספר טלפון לא תקין' });
  }

  if (!isValidEmail(cleanEmail)) {
    return res.status(400).json({ error: 'כתובת דוא"ל לא תקינה' });
  }

  if (!isValidRoleTitle(cleanRoleTitle)) {
    return res.status(400).json({ error: 'יש לבחור תפקיד תקין' });
  }

  if (cleanRoleTitle === 'אחר' && !cleanRoleTitleOther) {
    return res.status(400).json({ error: 'יש לפרט את התפקיד כאשר נבחר "אחר"' });
  }

  if (!isValidDepartmentName(cleanDepartmentName)) {
    return res.status(400).json({ error: 'יש לבחור מחלקה תקינה' });
  }

  db.get(
    `SELECT id, email, phone
     FROM users
     WHERE id != ? AND (email = ? OR phone = ?)`,
    [req.user.id, cleanEmail, normalizedPhone],
    (checkErr, existingUser) => {
      if (checkErr) {
        addLog(req.user.id, 'update_profile_error', checkErr.message, getClientIp(req), 'failed');
        return res.status(500).json({ error: 'שגיאה בשרת' });
      }

      if (existingUser) {
        if (existingUser.email === cleanEmail) {
          return res.status(409).json({ error: 'כתובת דוא"ל זו כבר קיימת במערכת' });
        }

        if (existingUser.phone === normalizedPhone) {
          return res.status(409).json({ error: 'מספר טלפון זה כבר קיים במערכת' });
        }

        return res.status(409).json({ error: 'הפרטים כבר קיימים במערכת' });
      }

      db.run(
        `UPDATE users
         SET first_name = ?,
             last_name = ?,
             email = ?,
             phone = ?,
             role_title = ?,
             role_title_other = ?,
             department_name = ?
         WHERE id = ?`,
        [
          cleanFirstName,
          cleanLastName,
          cleanEmail,
          normalizedPhone,
          cleanRoleTitle,
          cleanRoleTitle === 'אחר' ? cleanRoleTitleOther : null,
          cleanDepartmentName,
          req.user.id
        ],
        function (updateErr) {
          if (updateErr) {
            if (updateErr.message && updateErr.message.includes('email')) {
              return res.status(409).json({ error: 'כתובת דוא"ל זו כבר קיימת במערכת' });
            }

            if (updateErr.message && updateErr.message.includes('phone')) {
              return res.status(409).json({ error: 'מספר טלפון זה כבר קיים במערכת' });
            }

            if (updateErr.message && updateErr.message.includes('UNIQUE')) {
              return res.status(409).json({ error: 'הפרטים כבר קיימים במערכת' });
            }

            addLog(req.user.id, 'update_profile_error', updateErr.message, getClientIp(req), 'failed');
            return res.status(500).json({ error: 'שגיאה בשרת' });
          }

          addLog(req.user.id, 'update_profile_success', 'המשתמש עדכן פרטים אישיים', getClientIp(req), 'success');
          return res.json({ message: 'הפרטים עודכנו בהצלחה' });
        }
      );
    }
  );
});

// ============================================
// 🟠 ROUTES - שחזור סיסמא
// ============================================

app.post('/api/forgot-password-request', resetLimiter, (req, res) => {
  const { email, phone, licenseNumber } = req.body;

  const normalizedPhone = normalizeIsraeliPhone(phone);

  if (!normalizedPhone || !isValidIsraeliPhone(normalizedPhone)) {
    return res.status(400).json({ error: 'מספר טלפון לא תקין' });
  }

  db.get(
    'SELECT * FROM users WHERE email = ? AND phone = ? AND license_number = ?',
    [String(email).trim().toLowerCase(), normalizedPhone, licenseNumber],
    async (err, user) => {
      if (err) {
        addLog(null, 'forgot_password_error', err.message, getClientIp(req), 'failed');
        return res.status(500).json({ error: 'שגיאה בשרת' });
      }

      if (!user) {
        addLog(null, 'forgot_password_attempt', 'פרטים לא תואמים', getClientIp(req), 'mismatch');
        return res.status(401).json({ error: 'הפרטים אינם תואמים' });
      }

      if (user.password_reset_attempts >= 2) {
        addLog(user.id, 'forgot_password_limit', 'חרג מהגבול', getClientIp(req), 'limit_exceeded');
        return res.status(403).json({ error: 'אנא פנה למנהל' });
      }

      try {
        const tempPassword = await generateTempPassword(user.id);
        await sendPasswordResetEmail(user.email, tempPassword, user.first_name);

        db.run(
          'UPDATE users SET password_reset_attempts = password_reset_attempts + 1, last_password_reset = CURRENT_TIMESTAMP WHERE id = ?',
          [user.id]
        );

        addLog(user.id, 'forgot_password_success', 'סיסמא זמנית נשלחה', getClientIp(req), 'success');
        return res.json({ message: 'סיסמא זמנית נשלחה לדוא"ל שלך' });
      } catch (error) {
        addLog(user.id, 'forgot_password_error', error.message, getClientIp(req), 'failed');
        return res.status(500).json({ error: 'שגיאה בשרת' });
      }
    }
  );
});

app.post('/api/reset-password', async (req, res) => {
  const { email, code, newPassword } = req.body;

  if (!email || !code || !newPassword) {
    return res.status(400).json({ error: 'יש למלא את כל השדות' });
  }

  if (newPassword.length < 6) {
    return res.status(400).json({ error: 'הסיסמא חייבת להיות לפחות 6 תווים' });
  }

  db.get('SELECT * FROM users WHERE email = ?', [String(email).trim().toLowerCase()], async (err, user) => {
    if (err || !user) {
      return res.status(400).json({ error: 'משתמש לא נמצא' });
    }

    verifyTempPassword(user.id, code, async (verifyErr, isValid) => {
      if (verifyErr || !isValid) {
        addLog(user.id, 'reset_password_failed', 'קוד שגוי', getClientIp(req), 'invalid_code');
        return res.status(401).json({ error: 'קוד לא תקין או פג תוקף' });
      }

      try {
        const newPasswordHash = await hashPassword(newPassword);

        db.run(
          'UPDATE users SET password_hash = ?, password_reset_attempts = 0, failed_attempts = 0, is_locked = 0 WHERE id = ?',
          [newPasswordHash, user.id],
          (updateErr) => {
            if (updateErr) {
              addLog(user.id, 'reset_password_error', updateErr.message, getClientIp(req), 'failed');
              return res.status(500).json({ error: 'שגיאה בעדכון סיסמה' });
            }

            addLog(user.id, 'reset_password_success', 'סיסמה עודכנה', getClientIp(req), 'success');
            return res.json({ success: true });
          }
        );
      } catch (error) {
        addLog(user.id, 'reset_password_error', error.message, getClientIp(req), 'failed');
        return res.status(500).json({ error: 'שגיאה בשרת' });
      }
    });
  });
});

// ============================================
// 🟡 ROUTES - בקשות סידור
// ============================================

app.get('/api/shift-requests/:yearMonth', requireAuth, (req, res) => {
  const userId = req.user.id;
  const { yearMonth } = req.params;

  db.all(
    `SELECT id, year_month, day_number, shift_type, start_time, end_time, is_saved, is_submitted, updated_at
     FROM shift_requests
     WHERE user_id = ? AND year_month = ?
     ORDER BY day_number`,
    [userId, yearMonth],
    (err, rows) => {
      if (err) {
        addLog(userId, 'get_shift_requests_error', err.message, getClientIp(req), 'failed');
        return res.status(500).json({ error: 'שגיאה בשרת' });
      }

      return res.json(rows || []);
    }
  );
});

app.post('/api/shift-request/save', requireAuth, (req, res) => {
  const userId = req.user.id;
  const { yearMonth, dayNumber, shiftType, startTime, endTime } = req.body;

  if (!yearMonth || !dayNumber || !shiftType) {
    return res.status(400).json({ error: 'נתונים חסרים' });
  }

  if (!/^\d{4}-\d{2}$/.test(String(yearMonth))) {
    return res.status(400).json({ error: 'חודש לא תקין' });
  }

  if (isMonthClosed(yearMonth)) {
    addLog(userId, 'save_shift_blocked_month_closed', yearMonth, getClientIp(req), 'blocked');
    return res.status(403).json({ error: 'החודש סגור לעריכה' });
  }

  const dayNum = Number(dayNumber);
  if (!Number.isInteger(dayNum) || dayNum < 1 || dayNum > 31) {
    return res.status(400).json({ error: 'יום לא תקין' });
  }

  const allowedShiftTypes = ['בוקר', 'ערב', 'חופש', 'מילואים', 'לימודים', 'אחר'];
  if (!allowedShiftTypes.includes(String(shiftType))) {
    return res.status(400).json({ error: 'סוג משמרת לא תקין' });
  }

  if (shiftType === 'אחר' && (!startTime || !endTime)) {
    return res.status(400).json({ error: 'יש להזין שעת התחלה וסיום עבור משמרת מסוג אחר' });
  }

  db.get(
    `SELECT COUNT(*) as submitted_count
     FROM shift_requests
     WHERE user_id = ? AND year_month = ? AND is_submitted = 1`,
    [userId, yearMonth],
    (checkErr, checkRow) => {
      if (checkErr) {
        addLog(userId, 'save_shift_check_error', checkErr.message, getClientIp(req), 'failed');
        return res.status(500).json({ error: 'שגיאה בשרת' });
      }

      const keepSubmitted = Number(checkRow?.submitted_count || 0) > 0 ? 1 : 0;

      db.run(
        `INSERT INTO shift_requests
         (user_id, year_month, day_number, shift_type, start_time, end_time, is_saved, is_submitted, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, 1, ?, CURRENT_TIMESTAMP)
         ON CONFLICT(user_id, year_month, day_number)
         DO UPDATE SET
           shift_type = excluded.shift_type,
           start_time = excluded.start_time,
           end_time = excluded.end_time,
           is_saved = 1,
           is_submitted = CASE
             WHEN shift_requests.is_submitted = 1 THEN 1
             ELSE excluded.is_submitted
           END,
           updated_at = CURRENT_TIMESTAMP`,
        [userId, yearMonth, dayNum, shiftType, startTime || null, endTime || null, keepSubmitted],
        (err) => {
          if (err) {
            addLog(userId, 'save_shift_error', err.message, getClientIp(req), 'failed');
            return res.status(500).json({ error: 'שגיאה בשרת' });
          }

          addLog(userId, 'save_shift', `יום ${dayNum}, סוג: ${shiftType}`, getClientIp(req), 'success');
          return res.json({ message: 'שינויים נשמרו' });
        }
      );
    }
  );
});

app.post('/api/shift-request/delete', requireAuth, (req, res) => {
  const userId = req.user.id;
  const { yearMonth, dayNumber } = req.body;

  if (!yearMonth || !dayNumber) {
    return res.status(400).json({ error: 'נתונים חסרים' });
  }

  if (!/^\d{4}-\d{2}$/.test(String(yearMonth))) {
    return res.status(400).json({ error: 'חודש לא תקין' });
  }

  if (isMonthClosed(yearMonth)) {
    addLog(userId, 'delete_shift_blocked_month_closed', yearMonth, getClientIp(req), 'blocked');
    return res.status(403).json({ error: 'החודש סגור לעריכה' });
  }

  const dayNum = Number(dayNumber);
  if (!Number.isInteger(dayNum) || dayNum < 1 || dayNum > 31) {
    return res.status(400).json({ error: 'יום לא תקין' });
  }

  db.run(
    `DELETE FROM shift_requests
     WHERE user_id = ? AND year_month = ? AND day_number = ?`,
    [userId, yearMonth, dayNum],
    function (err) {
      if (err) {
        addLog(userId, 'delete_shift_error', err.message, getClientIp(req), 'failed');
        return res.status(500).json({ error: 'שגיאה בשרת' });
      }

      addLog(userId, 'delete_shift', `יום ${dayNum}`, getClientIp(req), 'success');
      return res.json({ message: 'הבקשה ליום נמחקה בהצלחה' });
    }
  );
});

app.post('/api/shift-requests/batch-save', requireAuth, (req, res) => {
  const userId = req.user.id;
  const { yearMonth, changes, deletedDays } = req.body;

  if (!yearMonth || !/^\d{4}-\d{2}$/.test(String(yearMonth))) {
    return res.status(400).json({ error: 'חודש לא תקין' });
  }

  if (isMonthClosed(yearMonth)) {
    addLog(userId, 'batch_save_blocked_month_closed', yearMonth, getClientIp(req), 'blocked');
    return res.status(403).json({ error: 'החודש סגור לעריכה' });
  }

  const allowedShiftTypes = ['בוקר', 'ערב', 'חופש', 'מילואים', 'לימודים', 'אחר'];

  const safeChanges = Array.isArray(changes) ? changes : [];
  const safeDeletedDays = Array.isArray(deletedDays) ? deletedDays : [];

  const normalizedChanges = [];
  const normalizedDeletedDays = [];

  for (const item of safeChanges) {
    const dayNum = Number(item?.dayNumber);
    const shiftType = String(item?.shiftType || '').trim();
    const startTime = item?.startTime || null;
    const endTime = item?.endTime || null;

    if (!Number.isInteger(dayNum) || dayNum < 1 || dayNum > 31) {
      return res.status(400).json({ error: `יום לא תקין: ${item?.dayNumber}` });
    }

    if (!allowedShiftTypes.includes(shiftType)) {
      return res.status(400).json({ error: `סוג משמרת לא תקין ביום ${dayNum}` });
    }

    if (shiftType === 'אחר' && (!startTime || !endTime)) {
      return res.status(400).json({ error: `יש להזין שעת התחלה וסיום עבור יום ${dayNum}` });
    }

    normalizedChanges.push({
      dayNumber: dayNum,
      shiftType,
      startTime,
      endTime
    });
  }

  for (const item of safeDeletedDays) {
    const dayNum = Number(item);

    if (!Number.isInteger(dayNum) || dayNum < 1 || dayNum > 31) {
      return res.status(400).json({ error: `יום למחיקה לא תקין: ${item}` });
    }

    if (!normalizedDeletedDays.includes(dayNum)) {
      normalizedDeletedDays.push(dayNum);
    }
  }

  db.get(
    `SELECT COUNT(*) as submitted_count
     FROM shift_requests
     WHERE user_id = ? AND year_month = ? AND is_submitted = 1`,
    [userId, yearMonth],
    (checkErr, checkRow) => {
      if (checkErr) {
        addLog(userId, 'batch_save_check_error', checkErr.message, getClientIp(req), 'failed');
        return res.status(500).json({ error: 'שגיאה בשרת' });
      }

      const keepSubmitted = Number(checkRow?.submitted_count || 0) > 0 ? 1 : 0;

      const totalOperations = normalizedChanges.length + normalizedDeletedDays.length;

      if (totalOperations === 0) {
        return res.json({
          message: 'אין שינויים לשמירה',
          savedDays: 0,
          deletedDays: 0
        });
      }

      let completedOperations = 0;
      let finished = false;

      function finalizeSuccess() {
        if (finished) return;
        finished = true;

        db.run('COMMIT', (commitErr) => {
          if (commitErr) {
            addLog(userId, 'batch_save_commit_error', commitErr.message, getClientIp(req), 'failed');
            return db.run('ROLLBACK', () => {
              return res.status(500).json({ error: 'שגיאה בשמירת השינויים' });
            });
          }

          addLog(
            userId,
            'batch_save_success',
            `saved=${normalizedChanges.length}, deleted=${normalizedDeletedDays.length}, month=${yearMonth}`,
            getClientIp(req),
            'success'
          );

          return res.json({
            message: 'השינויים נשמרו בהצלחה',
            savedDays: normalizedChanges.length,
            deletedDays: normalizedDeletedDays.length
          });
        });
      }

      function finalizeError(err) {
        if (finished) return;
        finished = true;

        addLog(userId, 'batch_save_error', err.message, getClientIp(req), 'failed');

        db.run('ROLLBACK', () => {
          return res.status(500).json({ error: 'שגיאה בשמירת השינויים' });
        });
      }

      function markDone() {
        completedOperations += 1;
        if (completedOperations === totalOperations) {
          finalizeSuccess();
        }
      }

      db.serialize(() => {
        db.run('BEGIN TRANSACTION', (beginErr) => {
          if (beginErr) {
            addLog(userId, 'batch_save_begin_error', beginErr.message, getClientIp(req), 'failed');
            return res.status(500).json({ error: 'שגיאה בשרת' });
          }

          for (const dayNumber of normalizedDeletedDays) {
            db.run(
              `DELETE FROM shift_requests
               WHERE user_id = ? AND year_month = ? AND day_number = ?`,
              [userId, yearMonth, dayNumber],
              (deleteErr) => {
                if (deleteErr) {
                  finalizeError(deleteErr);
                  return;
                }

                markDone();
              }
            );
          }

          for (const item of normalizedChanges) {
            db.run(
              `INSERT INTO shift_requests
               (user_id, year_month, day_number, shift_type, start_time, end_time, is_saved, is_submitted, updated_at)
               VALUES (?, ?, ?, ?, ?, ?, 1, ?, CURRENT_TIMESTAMP)
               ON CONFLICT(user_id, year_month, day_number)
               DO UPDATE SET
                 shift_type = excluded.shift_type,
                 start_time = excluded.start_time,
                 end_time = excluded.end_time,
                 is_saved = 1,
                 is_submitted = CASE
                   WHEN shift_requests.is_submitted = 1 THEN 1
                   ELSE excluded.is_submitted
                 END,
                 updated_at = CURRENT_TIMESTAMP`,
              [
                userId,
                yearMonth,
                item.dayNumber,
                item.shiftType,
                item.startTime,
                item.endTime,
                keepSubmitted
              ],
              (saveErr) => {
                if (saveErr) {
                  finalizeError(saveErr);
                  return;
                }

                markDone();
              }
            );
          }
        });
      });
    }
  );
});

app.post('/api/shift-request/submit', requireAuth, (req, res) => {
  const userId = req.user.id;
  const { yearMonth } = req.body;

  if (!yearMonth || !/^\d{4}-\d{2}$/.test(String(yearMonth))) {
    return res.status(400).json({ error: 'חודש לא תקין' });
  }

  if (isMonthClosed(yearMonth)) {
    addLog(userId, 'submit_shifts_blocked_month_closed', yearMonth, getClientIp(req), 'blocked');
    return res.status(403).json({ error: 'החודש סגור לעריכה' });
  }

  db.get(
    `SELECT COUNT(*) as total_rows
     FROM shift_requests
     WHERE user_id = ? AND year_month = ?`,
    [userId, yearMonth],
    (countErr, countRow) => {
      if (countErr) {
        addLog(userId, 'submit_shifts_check_error', countErr.message, getClientIp(req), 'failed');
        return res.status(500).json({ error: 'שגיאה בשרת' });
      }

      if (Number(countRow?.total_rows || 0) === 0) {
        return res.status(400).json({ error: 'אין בקשות לשליחה בחודש זה' });
      }

      db.run(
        'UPDATE shift_requests SET is_submitted = 1, updated_at = CURRENT_TIMESTAMP WHERE user_id = ? AND year_month = ?',
        [userId, yearMonth],
        (err) => {
          if (err) {
            addLog(userId, 'submit_shifts_error', err.message, getClientIp(req), 'failed');
            return res.status(500).json({ error: 'שגיאה בשרת' });
          }

          addLog(userId, 'submit_shifts', yearMonth, getClientIp(req), 'success');
          return res.json({ message: 'בקשות הסידור נשלחו בהצלחה' });
        }
      );
    }
  );
});

// ============================================
// 🛠️ ROUTES - ממשק מנהל
// ============================================

app.post('/api/admin/login', adminLimiter, (req, res) => {
  const { username, password } = req.body;

  if (username === process.env.ADMIN_USERNAME && password === process.env.ADMIN_PASSWORD) {
    const token = generateToken({ id: -1, roles: ['admin', 'manager'] });
    addLog(null, 'admin_login', 'התחברות מנהל', getClientIp(req), 'success');
    return res.json({ token, message: 'ברוכים הבאים' });
  }

  addLog(null, 'admin_login_failed', 'נתונים שגויים', getClientIp(req), 'failed');
  return res.status(401).json({ error: 'שם משתמש או סיסמא שגויים' });
});

app.get('/api/admin/users', requireAuth, requireAdmin, (req, res) => {
  db.all(
    `SELECT
      id,
      first_name,
      last_name,
      email,
      phone,
      license_number,
      role_title,
      role_title_other,
      department_name,
      is_blocked,
      is_locked,
      failed_attempts,
      created_at
     FROM users
     ORDER BY created_at DESC`,
    (err, rows) => {
      if (err) {
        addLog(req.user.id, 'admin_users_error', err.message, getClientIp(req), 'failed');
        return res.status(500).json({ error: 'שגיאה בשרת' });
      }

      return res.json(rows || []);
    }
  );
});

app.get('/api/admin/logs', requireAuth, requireAdmin, (req, res) => {
  db.all(
    'SELECT * FROM logs ORDER BY created_at DESC LIMIT 100',
    (err, rows) => {
      if (err) {
        addLog(req.user.id, 'admin_logs_error', err.message, getClientIp(req), 'failed');
        return res.status(500).json({ error: 'שגיאה בשרת' });
      }

      return res.json(rows || []);
    }
  );
});

app.get('/api/admin/report-data/:yearMonth', requireAuth, requireAdmin, async (req, res) => {
  const { yearMonth } = req.params;

  try {
    const reportData = await getMonthlyManagerReportData(yearMonth);
    return res.json(reportData);
  } catch (error) {
    addLog(req.user.id, 'admin_report_data_error', error.message, getClientIp(req), 'failed');
    return res.status(400).json({ error: 'שגיאה בהפקת נתוני דוח' });
  }
});

app.get('/api/manager/report-data/:yearMonth', requireAuth, requireManager, async (req, res) => {
  const { yearMonth } = req.params;

  try {
    const reportData = await getMonthlyManagerReportData(yearMonth);
    return res.json(reportData);
  } catch (error) {
    addLog(req.user.id, 'manager_report_data_error', error.message, getClientIp(req), 'failed');
    return res.status(400).json({ error: 'שגיאה בהפקת נתוני דוח' });
  }
});

app.post('/api/manager/send-report/:yearMonth', requireAuth, requireManager, async (req, res) => {
  const { yearMonth } = req.params;

  try {
    console.log('START send report', yearMonth);

    const pdfBuffer = await generateManagerPdfBuffer(yearMonth);
    console.log('PDF OK');

    const excelBuffer = await generateManagerExcelBuffer(yearMonth);
    console.log('EXCEL OK');

    await sendManagerMonthlySummaryEmail(yearMonth, pdfBuffer, excelBuffer);
    console.log('EMAIL SENT');

    return res.json({ message: 'הדוח נשלח בהצלחה' });
  } catch (error) {
    console.error('🔥 ERROR IN SEND REPORT:', error);
    return res.status(500).json({ error: error.message || 'שגיאה בשליחת הדוח' });
  }
});

app.post('/api/admin/unlock-user/:userId', requireAuth, requireAdmin, (req, res) => {
  const { userId } = req.params;

  unlockUser(userId, (err) => {
    if (err) {
      addLog(req.user.id, 'unlock_user_error', err.message, getClientIp(req), 'failed');
      return res.status(500).json({ error: 'שגיאה בשרת' });
    }

    addLog(req.user.id, 'unlock_user', `משתמש ${userId} שוחרר`, getClientIp(req), 'success');
    return res.json({ message: 'המשתמש שוחרר בהצלחה' });
  });
});

app.post('/api/admin/block-user/:userId', requireAuth, requireAdmin, (req, res) => {
  const { userId } = req.params;
  const numericUserId = Number(userId);

  if (!Number.isInteger(numericUserId) || numericUserId <= 0) {
    return res.status(400).json({ error: 'מזהה משתמש לא תקין' });
  }

  db.run(
    `UPDATE users
     SET is_blocked = 1
     WHERE id = ?`,
    [numericUserId],
    function (err) {
      if (err) {
        addLog(req.user.id, 'block_user_error', err.message, getClientIp(req), 'failed');
        return res.status(500).json({ error: 'שגיאה בשרת' });
      }

      if (this.changes === 0) {
        return res.status(404).json({ error: 'משתמש לא נמצא' });
      }

      addLog(req.user.id, 'block_user', `משתמש ${numericUserId} נחסם`, getClientIp(req), 'success');
      return res.json({ message: 'המשתמש נחסם בהצלחה' });
    }
  );
});

app.post('/api/admin/unblock-user/:userId', requireAuth, requireAdmin, (req, res) => {
  const { userId } = req.params;
  const numericUserId = Number(userId);

  if (!Number.isInteger(numericUserId) || numericUserId <= 0) {
    return res.status(400).json({ error: 'מזהה משתמש לא תקין' });
  }

  db.run(
    `UPDATE users
     SET is_blocked = 0
     WHERE id = ?`,
    [numericUserId],
    function (err) {
      if (err) {
        addLog(req.user.id, 'unblock_user_error', err.message, getClientIp(req), 'failed');
        return res.status(500).json({ error: 'שגיאה בשרת' });
      }

      if (this.changes === 0) {
        return res.status(404).json({ error: 'משתמש לא נמצא' });
      }

      addLog(req.user.id, 'unblock_user', `משתמש ${numericUserId} שוחרר מחסימה`, getClientIp(req), 'success');
      return res.json({ message: 'חסימת המשתמש הוסרה בהצלחה' });
    }
  );
});

// ============================================
// ⏰ TASKS - משימות אוטומטיות
// ============================================

setInterval(() => {
  console.log('בדיקה לתזכורות ונעילות...');
}, 60 * 60 * 1000);

// ============================================
// ❌ טיפול בשגיאות לא מטופלות
// ============================================

process.on('uncaughtException', (error) => {
  console.error('Uncaught Exception:', error);
});

process.on('unhandledRejection', (reason) => {
  console.error('Unhandled Rejection:', reason);
});

// ============================================
// 🚀 התחלת השרת
// ============================================

app.use((err, req, res, next) => {
  console.error('Unhandled route error:', err);
  return res.status(500).json({ error: 'שגיאה פנימית בשרת' });
});

const server = app.listen(PORT, '0.0.0.0', () => {
  console.log(`🚀 השרת פועל על פורט ${PORT}`);
});

server.on('error', (error) => {
  if (error.code === 'EADDRINUSE') {
    console.error(`❌ הפורט ${PORT} כבר תפוס. שנה פורט ב-.env או סגור את התהליך שתופס אותו.`);
    return;
  }

  console.error('Server listen error:', error);
});