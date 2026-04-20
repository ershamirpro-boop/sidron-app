# 🎯 הוראות התקנה ב-VS Code

## שלב ראשון: הורדת הקבצים

תיקיית הפרויקט כבר נוצרה ב:
```
/home/claude/sidron-app
```

תוכן:
- `server.js` - Backend
- `App.js` - Frontend (React)
- `App.css` - עיצוב
- `package.json` - תלויות
- `.env` - הגדרות
- `public/index.html` - HTML ראשי
- `README.md` - תיעוד

---

## שלב שני: פתיחה ב-VS Code

### אפשרות 1: מ-Terminal
```bash
code /home/claude/sidron-app
```

### אפשרון 2: ידני
1. פתח VS Code
2. File → Open Folder
3. בחר: `/home/claude/sidron-app`

---

## שלב שלישי: התקנת חבילות

ב-VS Code Terminal (Ctrl+`):

```bash
npm install
```

זה יתקין את כל התלויות:
- express
- sqlite3
- bcryptjs
- cors
- nodemailer
- dotenv

**זמן: 2-5 דקות**

---

## שלב רביעי: הגדרת דוא"ל

ערוך את קובץ `.env`:

```env
PORT=5000
NODE_ENV=development

# 🔐 דוא"ל (Gmail)
EMAIL_USER=your-email@gmail.com
EMAIL_PASS=your-app-password

# 📧 מנהל
ADMIN_EMAIL=admin@company.com

DATABASE_URL=./sidron.db
```

### איך להשיג App Password:
1. עבור אל: https://myaccount.google.com/apppasswords
2. כנס עם Gmail שלך
3. בחר "Mail" ו-"Windows Computer"
4. לחץ "Generate"
5. העתק את הסיסמה (16 תווים, למשל: `xxxx xxxx xxxx xxxx`)
6. הדבק אותה ב-.env במקום `your-app-password`

---

## שלב חמישי: הפעלת Backend

בטרמינל של VS Code:

```bash
npm start
```

צריך לראות:
```
✓ שרת פועל בכתובת http://localhost:5000
✓ מסד הנתונים פתוח בהצלחה
✓ טבלאות נוצרו בהצלחה
```

**שמור את הטרמינל הזה פתוח!**

---

## שלב שישי: פתיחת הקבצים מרכזיים

### Backend (`server.js`):
- הכנס את כל ה-APIs
- ניהול מסד הנתונים
- שליחת דוא"לים

### Frontend (`App.js`):
- כל הממשקים (דפים)
- לוגיקה של הבחירות
- תקשורת עם השרת

### עיצוב (`App.css`):
- כל הצבעים
- ריאקציבי לגדלי מסכנות
- עברית RTL

---

## שלב שביעי: בדיקה מהירה של Backend

בדפדפן, פתח:
```
http://localhost:5000/
```

צריך לראות שגיאה 404 (זה בסדר), פירוש השרת עובד.

---

## שלב שמיני: הפעלת Frontend

**בטאב/חלון NEW של Terminal:**

```bash
# ודא שאתה בתיקיה הנכונה
cd /home/claude/sidron-app

# אם זה הראשון פעם, צריך create-react-app:
npx create-react-app .

# או אם יש כבר:
npm start
```

זה יפתח דפדפן אוטומטי ב:
```
http://localhost:3000
```

---

## 🎉 זהו! המערכת עובדת!

### עכשיו אתה יכול:

1. ✅ **רישום משתמש חדש**
   - לחץ "רישום"
   - מלא טופס
   - לחץ "רישום"

2. ✅ **התחברות**
   - הכנס מייל וסיסמא
   - לחץ "התחבר"

3. ✅ **בחירת משמרות**
   - לחץ על יום בלוח
   - בחר משמרת
   - לחץ "אישור"

4. ✅ **שליחת בקשות**
   - לחץ "✓ שלח בקשות סידור"

---

## 📋 Troubleshooting

### "npm: command not found"
```bash
# התקן Node.js מ:
https://nodejs.org/
```

### "Cannot find module 'express'"
```bash
# בתיקיית הפרויקט:
npm install
```

### "Error: listen EADDRINUSE :::5000"
```bash
# הפורט 5000 כבר בשימוש
# אפשר להשתמש בפורט אחר ב-.env:
PORT=5001
```

### "Database is locked"
```bash
# מחק את sidron.db ושמור שוב
rm sidron.db
```

### דוא"ל לא נשלח
1. בדוק ש-App Password נכון ב-.env
2. וודא שדוא"ל gmail בדוק
3. אפשר "Less secure apps" ב-Gmail

---

## 🔄 Workflow יומי

כל פעם שאתה רוצה להתחיל:

**Terminal 1 (Backend):**
```bash
cd /home/claude/sidron-app
npm start
```

**Terminal 2 (Frontend):**
```bash
cd /home/claude/sidron-app
npm start
```

שניהם צריכים לרוץ בו-זמנית!

---

## 📂 Structure בVS Code

```
sidron-app/
├── .env                 ← הגדרות (דוא"ל וכו')
├── server.js           ← Backend (5000)
├── App.js              ← Frontend (React)
├── App.css             ← עיצוב
├── index.js            ← React entry point
├── package.json        ← תלויות
├── public/
│   └── index.html      ← HTML ראשי
├── node_modules/       ← חבילות (auto)
├── sidron.db           ← מסד נתונים (auto)
└── README.md           ← תיעוד

```

---

## 🎨 עדכון עיצוב

כל עדכון ב-`App.css` יתראה מיד בדפדפן (Hot Reload).

כל עדכון בקוד React (`App.js`) יעדכן גם כן.

עדכון Backend (`server.js`) דורש restart של `npm start` בטאב של Backend.

---

## 💾 שמירה לעתיד

כל הקבצים שלך שמורים ב:
```
/home/claude/sidron-app/
```

אתה יכול:
1. להעתיק את התיקיה
2. לשמור ב-Git
3. להעלות ל-GitHub

---

## 🚀 קדום הבא: Deploy

כשאתה מוכן לפרוד לענן (AWS, Heroku, Vercel):

```bash
# Build ל-production
npm run build

# זה יצור תיקיית 'build' עם HTML/CSS/JS דחוס
```

---

## 🎯 כדי זכור

- ✅ Backend רץ ב-5000
- ✅ Frontend רץ ב-3000
- ✅ שניהם צריכים לרוץ בו-זמנית
- ✅ כל שינוי ב-.env דורש restart
- ✅ כל שינוי ב-server.js דורש restart

---

**בהצלחה! 🎉**

אם יש בעיות, בדוק את Terminal של Backend.
