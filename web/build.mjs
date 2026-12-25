// בונה את גרסת האתר לתיקייה dist מתוך אותם מסכים של הגרסה הביתית
import { cpSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url)), out = root + 'dist/';
rmSync(out, { recursive: true, force: true });
mkdirSync(out + 'static/js', { recursive: true });
cpSync(root + 'shared', out + 'shared', { recursive: true });
cpSync(root + 'static/js/state.js', out + 'static/js/state.js');
cpSync(root + 'web/js', out + 'web', { recursive: true });
for (const f of ['privacy.html', 'web.css', '_headers']) cpSync(root + 'web/' + f, out + f);
// Cloudflare Pages: הקוד רץ רק ב-/auth, וכל השאר קבצים סטטיים עם _headers
cpSync(root + 'web/worker.js', out + '_worker.js');
writeFileSync(out + '_routes.json', JSON.stringify({ version: 1, include: ['/auth/*'], exclude: [] }));
cpSync(root + 'icon.ico', out + 'favicon.ico');

let html = readFileSync(root + 'static/index.html', 'utf8');
const put = (mark, text) => {
  if (html.split(mark).length !== 2) throw new Error('index.html השתנה, לא נמצא פעם אחת: ' + mark);
  html = html.replace(mark, () => text);
};
put('</head>', `<meta name="description" content="אפליקציה חינמית לניהול מטלות, נקודות ופרסים לילדים, עם בחינת משניות בעל פה. הנתונים נשמרים בגוגל דרייב של המשפחה.">
<link rel="icon" href="/favicon.ico">
<link rel="stylesheet" href="/web.css">
</head>`);
put('</div><!-- /container -->', `<footer class="web-foot"><p>מטלות הבית: מטלות, נקודות ופרסים לילדים, ובחינת משניות בעל פה. חינם, והנתונים נשמרים אצלכם.</p><a href="/privacy.html">מדיניות פרטיות</a></footer>
</div><!-- /container -->`);
const init = '<script src="/shared/js/init.js"></script>';
put(init, ['backend', 'store', 'drive', 'cloud'].map(f => `<script src="/web/${f}.js"></script>`).join('\n') + '\n' + init);
writeFileSync(out + 'index.html', html);
console.log('dist מוכן');
