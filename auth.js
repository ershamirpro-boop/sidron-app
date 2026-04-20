import bcryptjs from 'bcryptjs';
import jwt from 'jsonwebtoken';
import db from './database.js';


const JWT_SECRET = process.env.JWT_SECRET;
const JWT_ISSUER = 'sidron-app';

if (!JWT_SECRET) {
  throw new Error('JWT_SECRET is missing from environment variables');
}

// הצפנת סיסמא
export async function hashPassword(password) {
  return bcryptjs.hash(password, 10);
}

// בדיקת סיסמא
export async function verifyPassword(password, hash) {
  return bcryptjs.compare(password, hash);
}

// יצירת JWT token
export function generateToken(payload) {
  return jwt.sign(payload, JWT_SECRET, {
    expiresIn: '7d',
    issuer: JWT_ISSUER,
    algorithm: 'HS256'
  });
}

// אימות JWT token
export function verifyToken(token) {
  try {
    return jwt.verify(token, JWT_SECRET, {
      issuer: JWT_ISSUER
    });
  } catch (err) {
    console.warn('JWT verification failed:', err.message);
    return null;
  }
}

// בדיקת תקינות דוא"ל
export function isValidEmail(email) {
  if (!email || typeof email !== 'string') return false;

  const value = email.trim().toLowerCase();

  if (value.length < 6 || value.length > 254) return false;
  if (value.includes(' ')) return false;
  if (value.includes('..')) return false;
  if (value.endsWith('.')) return false;

  const parts = value.split('@');
  if (parts.length !== 2) return false;

  const [localPart, domainPart] = parts;

  if (!localPart || !domainPart) return false;
  if (localPart.startsWith('.') || localPart.endsWith('.')) return false;
  if (domainPart.startsWith('.') || domainPart.endsWith('.')) return false;
  if (!domainPart.includes('.')) return false;

  const emailRegex = /^[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}$/;
  return emailRegex.test(value);
}

// נרמול טלפון ישראלי
export function normalizeIsraeliPhone(phone) {
  if (!phone || typeof phone !== 'string') return null;

  let cleaned = phone.replace(/\D/g, '');

  // המרה מפורמט בינלאומי
  if (cleaned.startsWith('972')) {
    cleaned = '0' + cleaned.slice(3);
  }

  // אם לא מתחיל ב-0 → פסול
  if (!cleaned.startsWith('0')) return null;

  return cleaned;
}

// בדיקת תקינות טלפון ישראלי
export function isValidIsraeliPhone(phone) {
  const cleaned = normalizeIsraeliPhone(phone);
  if (!cleaned) return false;

  if (cleaned.length !== 9 && cleaned.length !== 10) return false;

  const regex = /^(05\d{8}|0[2-9]\d{7,8})$/;
  return regex.test(cleaned);
}

// בדיקת שם בעברית בלבד
export function isHebrewOnly(name) {
  if (!name || typeof name !== 'string') return false;

  const value = name.trim();
  if (value.length < 2 || value.length > 50) return false;

  const regex = /^[\u0590-\u05FF\s'"-]+$/;
  return regex.test(value);
}

// טיפול בנסיונות התחברות כושלים
export function recordFailedAttempt(userId, callback) {
  db.serialize(() => {
    db.run(
      'UPDATE users SET failed_attempts = failed_attempts + 1 WHERE id = ?',
      [userId],
      (err) => {
        if (err) {
          console.error('שגיאה בעדכון ניסיונות כושלים:', err);
          return callback(err);
        }

        db.get(
          'SELECT failed_attempts FROM users WHERE id = ?',
          [userId],
          (selectErr, row) => {
            if (selectErr) return callback(selectErr);
            if (!row) return callback(new Error('User not found'));

            if (row.failed_attempts >= 5) {
              db.run(
                'UPDATE users SET is_locked = 1 WHERE id = ?',
                [userId],
                callback
              );
            } else {
              callback(null);
            }
          }
        );
      }
    );
  });
}

// איפוס ניסיונות כושלים
export function resetFailedAttempts(userId, callback) {
  db.run(
    'UPDATE users SET failed_attempts = 0 WHERE id = ?',
    [userId],
    callback
  );
}

// יצירת קוד זמני לשחזור סיסמא
export async function generateTempPassword(userId) {
  const tempPassword = Math.floor(100000 + Math.random() * 900000).toString();
  const tempPasswordHash = await bcryptjs.hash(tempPassword, 10);
  const expiresAt = new Date(Date.now() + 5 * 60000); // 5 דקות

  return new Promise((resolve, reject) => {
    db.run(
      'INSERT INTO temp_passwords (user_id, temp_password, expires_at) VALUES (?, ?, ?)',
      [userId, tempPasswordHash, expiresAt.toISOString()],
      (err) => {
        if (err) return reject(err);
        resolve(tempPassword);
      }
    );
  });
}

// בדיקת תוקף קוד זמני
export function verifyTempPassword(userId, tempPassword, callback) {
  const now = new Date().toISOString();

  db.get(
    `SELECT id, temp_password
     FROM temp_passwords
     WHERE user_id = ? AND expires_at > ? AND used = 0
     ORDER BY created_at DESC
     LIMIT 1`,
    [userId, now],
    async (err, row) => {
      if (err) return callback(err, false);
      if (!row) return callback(null, false);

      try {
        const isMatch = await bcryptjs.compare(tempPassword, row.temp_password);

        if (!isMatch) {
          return callback(null, false);
        }

        db.run(
          'UPDATE temp_passwords SET used = 1 WHERE id = ?',
          [row.id],
          (updateErr) => {
            callback(updateErr, true);
          }
        );
      } catch (compareErr) {
        callback(compareErr, false);
      }
    }
  );
}

// הוספת Log
export function addLog(userId, action, details, ipAddress, status, callback) {
  db.run(
    'INSERT INTO logs (user_id, action, details, ip_address, status) VALUES (?, ?, ?, ?, ?)',
    [userId, action, details, ipAddress, status],
    callback || (() => {})
  );
}

// שחרור נעילה של משתמש
export function unlockUser(userId, callback) {
  db.run(
    'UPDATE users SET is_locked = 0, failed_attempts = 0 WHERE id = ?',
    [userId],
    callback
  );
}