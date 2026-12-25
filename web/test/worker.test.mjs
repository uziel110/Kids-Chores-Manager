import test from 'node:test';
import assert from 'node:assert/strict';
import worker from '../worker.js';

const env = { GOOGLE_CLIENT_ID: 'id', GOOGLE_CLIENT_SECRET: 'secret', ASSETS: { fetch: () => new Response('asset') } };
const at = 'https://app.test', ours = { 'X-Requested-With': 'kids-chores', Origin: at };
const call = (path, opts, e = env) => worker.fetch(new Request(at + path, opts), e);
const jar = r => r.headers.getSetCookie().map(c => c.split(';')[0]);
const DRIVE = 'https://www.googleapis.com/auth/drive.appdata';
const idToken = 'x.' + Buffer.from(JSON.stringify({ sub: '7', email: 'a@b.c' })).toString('base64url') + '.x';
let sent, answer;
globalThis.fetch = async (url, o) => { sent = Object.fromEntries(o.body); assert.equal(url, 'https://oauth2.googleapis.com/token'); return Response.json(answer.body, { status: answer.status || 200 }); };

async function signIn(scope = 'openid ' + DRIVE) {
  const r = await call('/auth/login'), to = new URL(r.headers.get('Location'));
  answer = { body: { refresh_token: 'RT', id_token: idToken, scope } };
  return { to, cookie: jar(r)[0], back: await call(`/auth/callback?code=C&state=${to.searchParams.get('state')}`, { headers: { Cookie: jar(r)[0] } }) };
}

test('התחברות: עוגייה מוצפנת, בלי האסימון גלוי', async () => {
  const { to, back } = await signIn();
  assert.equal(to.host, 'accounts.google.com'); assert.equal(to.searchParams.get('redirect_uri'), at + '/auth/callback');
  assert.equal(back.headers.get('Location'), '/'); assert.ok(sent.code_verifier);
  const full = back.headers.getSetCookie().find(c => c.startsWith('__Host-kc='));
  assert.match(full, /HttpOnly; Secure; SameSite=Lax/); assert.ok(!full.includes('RT') && !atob(full.split('.')[1].split(';')[0].replace(/-/g, '+').replace(/_/g, '/')).includes('RT'));
  answer = { body: { access_token: 'AT', expires_in: 3599 } };
  const t = await call('/auth/token', { method: 'POST', headers: { ...ours, Cookie: full.split(';')[0] } });
  assert.deepEqual(await t.json(), { access_token: 'AT', expires_in: 3599, sub: '7', email: 'a@b.c' }); assert.equal(sent.refresh_token, 'RT');
  // הגישה בוטלה בגוגל
  answer = { status: 400, body: { error: 'invalid_grant' } };
  const gone = await call('/auth/token', { method: 'POST', headers: { ...ours, Cookie: full.split(';')[0] } });
  assert.equal(gone.status, 401); assert.match(gone.headers.get('Set-Cookie'), /Max-Age=0/);
});
test('state שגוי, בלי אישור לדרייב, וביטול', async () => {
  const { cookie } = await signIn();
  assert.equal((await call('/auth/callback?code=C&state=bad', { headers: { Cookie: cookie } })).headers.get('Location'), '/?auth=failed');
  assert.equal((await call('/auth/callback?code=C&state=x')).headers.get('Location'), '/?auth=failed');
  assert.equal((await signIn('openid')).back.headers.get('Location'), '/?auth=scope');
  assert.equal((await call('/auth/callback?error=access_denied')).headers.get('Location'), '/?auth=cancel');
});
test('אתר אחר, עוגייה מזויפת, ואתר שלא הוגדר', async () => {
  assert.equal((await call('/auth/token', { method: 'POST', headers: { ...ours, Origin: 'https://evil.test' } })).status, 403);
  assert.equal((await call('/auth/token', { method: 'POST' })).status, 403);
  assert.equal((await call('/auth/token', { method: 'POST', headers: { ...ours, Cookie: '__Host-kc=aaaa.bbbb' } })).status, 401);
  const { cookie } = await signIn(); // עוגיית ההתחברות לא מתקבלת כעוגיית חיבור
  assert.equal((await call('/auth/token', { method: 'POST', headers: { ...ours, Cookie: cookie.replace('-login', '') } })).status, 401);
  assert.equal((await call('/auth/token', { method: 'POST', headers: ours }, { ASSETS: env.ASSETS })).status, 503);
  assert.equal(await (await call('/')).text(), 'asset');
});
