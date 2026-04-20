import 'dotenv/config';
import sqlite3 from 'sqlite3';
import path from 'path';
import fs from 'fs';
import { fileURLToPath } from 'url';

// ===== PATH SETUP =====
const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

// נתיב DB (מה-ENV או ברירת מחדל)
const relativeDbPath = process.env.DB_PATH || './database/sidron.db';
const dbPath = path.resolve(__dirname, relativeDbPath);

// יצירת תיקייה אם לא קיימת
const dbDir = path.dirname(dbPath);
if (!fs.existsSync(dbDir)) {
  fs.mkdirSync(dbDir, { recursive: true });
}

console.log('DB PATH IN USE:', dbPath);

// ===== DB INIT =====
const db = new sqlite3.Database(dbPath, (err) => {
  if (err) {
    console.error('שגיאה בחיבור לבסיס הנתונים:', err);
  } else {
    console.log('מסד הנתונים נטען בהצלחה');
    initializeDatabase();
  }
});

function ensureColumn(tableName, columnName, columnDefinition) {
  db.all(`PRAGMA table_info(${tableName})`, (err, rows) => {
    if (err) {
      console.error(`שגיאה בבדיקת עמודות לטבלה ${tableName}:`, err);
      return;
    }

    const exists = rows.some((row) => row.name === columnName);
    if (exists) return;

    db.run(
      `ALTER TABLE ${tableName} ADD COLUMN ${columnName} ${columnDefinition}`,
      (alterErr) => {
        if (alterErr) {
          console.error(`שגיאה בהוספת עמודה ${columnName} לטבלה ${tableName}:`, alterErr);
        } else {
          console.log(`נוספה עמודה ${columnName} לטבלה ${tableName}`);
        }
      }
    );
  });
}

// ===== TABLES + INDEXES =====
function initializeDatabase() {
  db.serialize(() => {

    // ===== USERS =====
    db.run(`
      CREATE TABLE IF NOT EXISTS users (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        first_name TEXT NOT NULL,
        last_name TEXT NOT NULL,
        email TEXT NOT NULL,
        phone TEXT NOT NULL,
        license_number TEXT NOT NULL,
        password_hash TEXT NOT NULL,
        profile_image BLOB,
        role_title TEXT,
        role_title_other TEXT,
        department_name TEXT,
        is_blocked INTEGER DEFAULT 0,
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
        is_locked INTEGER DEFAULT 0,
        failed_attempts INTEGER DEFAULT 0,
        password_reset_attempts INTEGER DEFAULT 0,
        last_password_reset DATETIME
      )
    `);
    ensureColumn('users', 'role_title', 'TEXT');
    ensureColumn('users', 'role_title_other', 'TEXT');
    ensureColumn('users', 'department_name', 'TEXT');
    ensureColumn('users', 'is_blocked', 'INTEGER DEFAULT 0');

    // ===== SHIFT REQUESTS =====
    db.run(`
      CREATE TABLE IF NOT EXISTS shift_requests (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        user_id INTEGER NOT NULL,
        year_month TEXT NOT NULL,
        day_number INTEGER NOT NULL,
        shift_type TEXT NOT NULL,
        start_time TEXT,
        end_time TEXT,
        is_saved INTEGER DEFAULT 1,
        is_submitted INTEGER DEFAULT 0,
        updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
        FOREIGN KEY (user_id) REFERENCES users(id),
        UNIQUE(user_id, year_month, day_number)
      )
    `);

    // ===== LOGS =====
    db.run(`
      CREATE TABLE IF NOT EXISTS logs (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        user_id INTEGER,
        action TEXT NOT NULL,
        details TEXT,
        ip_address TEXT,
        status TEXT,
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
        FOREIGN KEY (user_id) REFERENCES users(id)
      )
    `);

    // ===== TEMP PASSWORDS =====
    db.run(`
      CREATE TABLE IF NOT EXISTS temp_passwords (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        user_id INTEGER NOT NULL,
        temp_password TEXT NOT NULL,
        expires_at DATETIME NOT NULL,
        used INTEGER DEFAULT 0,
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
        FOREIGN KEY (user_id) REFERENCES users(id)
      )
    `);

    // ===== SENT REPORTS =====
    db.run(`
      CREATE TABLE IF NOT EXISTS sent_reports (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        year_month TEXT NOT NULL,
        sent_type TEXT NOT NULL CHECK(sent_type IN ('manual', 'auto')),
        status TEXT NOT NULL CHECK(status IN ('success', 'failed')),
        sent_at DATETIME DEFAULT CURRENT_TIMESTAMP,
        details TEXT
      )
    `);

    // ===== INDEXES =====
    db.run(`
      CREATE INDEX IF NOT EXISTS idx_shift_requests_year_month
      ON shift_requests(year_month)
    `);

    db.run(`
      CREATE INDEX IF NOT EXISTS idx_shift_requests_user_id
      ON shift_requests(user_id)
    `);

    db.run(`
      CREATE INDEX IF NOT EXISTS idx_shift_requests_year_month_submitted
      ON shift_requests(year_month, is_submitted)
    `);

    db.run(`
      CREATE INDEX IF NOT EXISTS idx_logs_user_id
      ON logs(user_id)
    `);

    db.run(`
      CREATE INDEX IF NOT EXISTS idx_logs_created_at
      ON logs(created_at)
    `);

    db.run(`
      CREATE INDEX IF NOT EXISTS idx_temp_passwords_user_id
      ON temp_passwords(user_id)
    `);

    db.run(`
      CREATE INDEX IF NOT EXISTS idx_sent_reports_year_month
      ON sent_reports(year_month)
    `);

    db.run(`
      CREATE UNIQUE INDEX IF NOT EXISTS idx_users_email_unique
      ON users(email)
    `);

    db.run(`
      CREATE UNIQUE INDEX IF NOT EXISTS idx_users_phone_unique
      ON users(phone)
    `);

    db.run(`
      CREATE UNIQUE INDEX IF NOT EXISTS idx_users_license_unique
      ON users(license_number)
    `);  

    console.log('טבלאות ואינדקסים נוצרו בהצלחה');
  });
}

export default db;