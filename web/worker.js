/* ═══════════════════════════════════════════════
   worker.js — התחברות לגוגל (Cloudflare Pages, כ-_worker.js). כל שאר האתר הוא קבצים סטטיים.

   לא נשמר כאן שום דבר: אישור הגישה של המשפחה יושב מוצפן בעוגייה בדפדפן שלה,
   ונתוני הילדים עוברים ישר בין הדפדפן לגוגל דרייב.
   הגדרות: GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET (ראו web/README.md)
═══════════════════════════════════════════════ */
const SCOPE = 'openid email https://www.googleapis.com/auth/drive.appdata', DRIVE = SCOPE.split(' ')[2];
const SESSION = '__Host-kc', LOGIN = '__Host-kc-login', YEAR = 365 * 86400;
const enc = new TextEncoder(), dec = new TextDecoder();
const b64 = u8 => btoa(String.fromCharCode(...u8)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const unb64 = s => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/')), c => c.charCodeAt(0));
const random = n => b64(crypto.getRandomValues(new Uint8Array(n)));

// המפתח נגזר מהסוד של גוגל, כך שיש רק סוד אחד להגדיר. החלפת הסוד מנתקת את כולם.
async function key(env) {
  const raw = await crypto.subtle.importKey('raw', enc.encode(env.GOOGLE_CLIENT_SECRET), 'HKDF', false, ['deriveKey']);
  return crypto.subtle.deriveKey({ name: 'HKDF', hash: 'SHA-256', salt: enc.encode('kids-chores'), info: enc.encode('cookie v1') }, raw, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
}
// שם העוגייה נחתם יחד עם התוכן, כדי שאי אפשר יהיה להחליף ביניהן
async function seal(env, name, value) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const box = await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: enc.encode(name) }, await key(env), enc.encode(JSON.stringify(value)));
  return b64(iv) + '.' + b64(new Uint8Array(box));
}
async function unseal(env, name, request) {
  const m = (request.headers.get('Cookie') || '').split(/;\s*/).find(c => c.startsWith(name + '='));
  if (!m) return null;
  try {
    const [iv, box] = m.slice(name.length + 1).split('.').map(unb64);
    return JSON.parse(dec.decode(await crypto.subtle.decrypt({ name: 'AES-GCM', iv, additionalData: enc.encode(name) }, await key(env), box)));
  } catch { return null; }
}
const cookie = (name, value, age) => `${name}=${value}; Path=/; Max-Age=${age}; HttpOnly; Secure; SameSite=Lax`;
const reply = (status, body, cookies = []) => {
  const h = new Headers({ 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
  cookies.forEach(c => h.append('Set-Cookie', c));
  return new Response(JSON.stringify(body), { status, headers: h });
};
const go = (to, cookies = []) => {
  const h = new Headers({ Location: to, 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer' });
  cookies.forEach(c => h.append('Set-Cookie', c));
  return new Response(null, { status: 302, headers: h });
};
const google = (env, params) => fetch('https://oauth2.googleapis.com/token', {
  method: 'POST', body: new URLSearchParams({ client_id: env.GOOGLE_CLIENT_ID, client_secret: env.GOOGLE_CLIENT_SECRET, ...params })
});

async function login(url, env) {
  const state = random(16), verifier = random(48);
  const challenge = b64(new Uint8Array(await crypto.subtle.digest('SHA-256', enc.encode(verifier))));
  const q = new URLSearchParams({
    client_id: env.GOOGLE_CLIENT_ID, redirect_uri: url.origin + '/auth/callback', response_type: 'code', scope: SCOPE,
    access_type: 'offline', prompt: 'consent select_account', state, code_challenge: challenge, code_challenge_method: 'S256', hl: 'he'
  });
  return go('https://accounts.google.com/o/oauth2/v2/auth?' + q, [cookie(LOGIN, await seal(env, LOGIN, { state, verifier }), 600)]);
}
async function callback(url, env, request) {
  const saved = await unseal(env, LOGIN, request), clear = cookie(LOGIN, '', 0), q = url.searchParams;
  if (q.get('error')) return go('/?auth=cancel', [clear]);
  if (!saved || !q.get('code') || q.get('state') !== saved.state) return go('/?auth=failed', [clear]);
  const r = await google(env, { grant_type: 'authorization_code', code: q.get('code'), code_verifier: saved.verifier, redirect_uri: url.origin + '/auth/callback' });
  if (!r.ok) return go('/?auth=failed', [clear]);
  const t = await r.json();
  if (!(t.scope || '').split(' ').includes(DRIVE)) return go('/?auth=scope', [clear]);
  if (!t.refresh_token || !t.id_token) return go('/?auth=failed', [clear]);
  // האסימון הגיע ישר מגוגל ב-TLS, ולכן אין צורך לבדוק את החתימה שלו
  const who = JSON.parse(dec.decode(unb64(t.id_token.split('.')[1])));
  return go('/', [clear, cookie(SESSION, await seal(env, SESSION, { rt: t.refresh_token, sub: who.sub, email: who.email || '' }), YEAR)]);
}
async function token(env, request) {
  const s = await unseal(env, SESSION, request);
  if (!s) return reply(401, { error: 'signed_out' });
  const r = await google(env, { grant_type: 'refresh_token', refresh_token: s.rt });
  if (!r.ok) {
    const gone = (await r.json().catch(() => ({}))).error === 'invalid_grant';
    return gone ? reply(401, { error: 'signed_out' }, [cookie(SESSION, '', 0)]) : reply(502, { error: 'google' });
  }
  const t = await r.json();
  return reply(200, { access_token: t.access_token, expires_in: t.expires_in, sub: s.sub, email: s.email }, [cookie(SESSION, await seal(env, SESSION, s), YEAR)]);
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url), at = `${request.method} ${url.pathname}`;
    if (!url.pathname.startsWith('/auth/')) return env.ASSETS.fetch(request);
    if (!env.GOOGLE_CLIENT_ID || !env.GOOGLE_CLIENT_SECRET) return reply(503, { error: 'unconfigured' });
    if (at === 'GET /auth/login') return login(url, env);
    if (at === 'GET /auth/callback') return callback(url, env, request);
    if (at === 'POST /auth/token' || at === 'POST /auth/logout') {
      // רק הדף שלנו: אתר אחר לא יכול לשלוח את הכותרת הזו
      if (request.headers.get('X-Requested-With') !== 'kids-chores' || request.headers.get('Origin') !== url.origin) return reply(403, { error: 'origin' });
      return at.endsWith('token') ? token(env, request) : reply(200, { ok: true }, [cookie(SESSION, '', 0)]);
    }
    return reply(404, { error: 'not_found' });
  }
};
