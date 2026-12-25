# גרסת האתר

אותם מסכים של הגרסה הביתית, בלי שרת ביתי. כל משפחה מתחברת עם חשבון גוגל, והנתונים נשמרים בדרייב שלה.

| קובץ | תפקיד |
|---|---|
| `build.mjs` | בונה את `dist/` מתוך `static/index.html` ו-`shared/` |
| `js/backend.js` | כל ה-API של `main.py`, בתוך הדפדפן |
| `js/store.js` | עותק במכשיר, וסנכרון בין מכשירים |
| `js/drive.js` | הקובץ בגוגל דרייב |
| `js/cloud.js` | כפתור החיבור והחלפת `api()` |
| `worker.js` | התחברות לגוגל. לא שומר נתונים |

בלי הגדרת גוגל האתר עובד, והנתונים נשמרים רק במכשיר.

## בדיקות והרצה

```bash
node --test web/test/store.test.cjs web/test/worker.test.mjs
node web/build.mjs && npx wrangler pages dev dist --compatibility-date=2026-12-01
```

## העלאה לאוויר

### 1. Cloudflare
1. ב-[לוח הבקרה](https://dash.cloudflare.com) נכנסים ל-Workers & Pages, לוחצים Create application, וממשיכים ל-**Pages** (לא Worker). מייבאים את המאגר הזה מ-GitHub.
2. ענף: `main`. פקודת הבנייה: `node web/build.mjs`. תיקיית הפלט: `dist`.
3. שם הפרויקט הופך לכתובת, למשל `https://kids-chores.pages.dev`. הוא גלוי לכולם, ולכן כדאי לבחור שם שלא מזהה אתכם.

### 2. Google Cloud
1. יוצרים פרויקט ב-[Google Cloud](https://console.cloud.google.com) ומפעילים את Google Drive API.
2. ב-Google Auth Platform ממלאים את פרטי האפליקציה. דף הבית הוא כתובת האתר, ומדיניות הפרטיות היא `<כתובת האתר>/privacy.html`.
   **כתובת התמיכה מוצגת לכל מי שמתחבר.** אפשר לבחור שם קבוצת Google במקום המייל הפרטי.
3. ב-Audience בוחרים External ולוחצים Publish app. במצב Testing החיבור של כל משפחה פג אחרי שבעה ימים.
4. ב-Data Access מוסיפים את `openid`, `email` ו-`https://www.googleapis.com/auth/drive.appdata`. אלה הרשאות לא רגישות.
5. ב-Clients יוצרים Web application, ומוסיפים ב-Authorized redirect URIs את `<כתובת האתר>/auth/callback`.

### 3. חיבור ביניהם
ב-Cloudflare, בהגדרות של `kids-chores` תחת Variables and Secrets, מוסיפים `GOOGLE_CLIENT_ID` (Text) ו-`GOOGLE_CLIENT_SECRET` (Secret). את הסוד לא שומרים במאגר ולא שולחים בהודעה.
