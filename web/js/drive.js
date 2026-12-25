/* ═══════════════════════════════════════════════
   drive.js — קובץ אחד בתיקייה הפרטית של האפליקציה בגוגל דרייב (appDataFolder)
   הדפדפן מדבר ישר עם גוגל. השרת שלנו נותן רק אישור גישה קצר (worker.js).
═══════════════════════════════════════════════ */
(function () {
  const API = 'https://www.googleapis.com/drive/v3/files', UP = 'https://www.googleapis.com/upload/drive/v3/files', NAME = 'kids-chores.json';
  const err = (kind, message) => Object.assign(new Error(message || kind), { kind });
  let token = null;

  // {email} כשמחוברים, null כשלא. זורק unconfigured כשהאתר עוד לא חובר לגוגל, ו-offline בלי רשת.
  async function session(force) {
    if (!force && token && token.until > Date.now()) return token;
    let r;
    try { r = await fetch('/auth/token', { method: 'POST', headers: { 'X-Requested-With': 'kids-chores' } }); } catch { throw err('offline'); }
    if (r.status === 401) return (token = null);
    if (r.status === 404 || r.status === 503) throw err('unconfigured');
    if (!r.ok) throw err('error');
    const j = await r.json();
    return (token = { value: j.access_token, account: j.sub, email: j.email, until: Date.now() + (j.expires_in - 120) * 1000 });
  }
  async function call(url, opts = {}, again) {
    const t = await session();
    if (!t) throw err('signedout');
    let r;
    try { r = await fetch(url, { ...opts, headers: { ...opts.headers, Authorization: 'Bearer ' + t.value } }); } catch { throw err('offline'); }
    if (r.status === 401 && !again) { await session(true); return call(url, opts, true); }
    if (r.status === 404) return null;
    if (!r.ok) {
      const reason = (await r.json().catch(() => ({}))).error?.errors?.[0]?.reason || '';
      throw err(reason === 'storageQuotaExceeded' ? 'full' : r.status === 401 ? 'signedout' : 'error', 'drive ' + r.status + ' ' + reason);
    }
    return r;
  }
  const F = 'id,headRevisionId', asFile = j => ({ id: j.id, rev: j.headRevisionId });

  window.Drive = {
    session,
    async find() {
      const q = new URLSearchParams({ spaces: 'appDataFolder', q: `name = '${NAME}'`, orderBy: 'createdTime', pageSize: '1', fields: `files(${F})` });
      const f = (await (await call(`${API}?${q}`)).json()).files[0];
      return f ? asFile(f) : null;
    },
    async meta(id) { const r = await call(`${API}/${id}?fields=${F}`, { cache: 'no-store' }); return r && asFile(await r.json()); },
    async download(id) { const r = await call(`${API}/${id}?alt=media`, { cache: 'no-store' }); if (!r) throw err('error'); return r.text(); },
    async create(text) {
      const b = new FormData();
      b.append('metadata', new Blob([JSON.stringify({ name: NAME, parents: ['appDataFolder'], mimeType: 'application/json' })], { type: 'application/json' }));
      b.append('file', new Blob([text], { type: 'application/json' }));
      return asFile(await (await call(`${UP}?uploadType=multipart&fields=${F}`, { method: 'POST', body: b })).json());
    },
    async upload(id, text) {
      const r = await call(`${UP}/${id}?uploadType=media&fields=${F}`, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: text });
      if (!r) throw err('error');
      return asFile(await r.json()).rev;
    },
    async remove(id) { await call(`${API}/${id}`, { method: 'DELETE' }); }
  };
})();
