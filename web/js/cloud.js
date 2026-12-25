/* ═══════════════════════════════════════════════
   cloud.js — גרסת האתר: מחליף את api() של state.js, ומציג את החיבור לגוגל
   נטען אחרי כל קובצי המסכים ולפני init.js
═══════════════════════════════════════════════ */
(function () {
  /* ── אחסון במכשיר ── */
  const open = () => new Promise((ok, no) => {
    const r = indexedDB.open('kids-chores', 1);
    r.onupgradeneeded = () => r.result.createObjectStore('kv');
    r.onsuccess = () => ok(r.result); r.onerror = () => no(r.error);
  });
  let db;
  const kv = async (mode, fn) => {
    db ||= await open();
    return new Promise((ok, no) => { const t = db.transaction('kv', mode), q = fn(t.objectStore('kv')); t.oncomplete = () => ok(q.result); t.onerror = t.onabort = () => no(t.error); });
  };
  // לשונית אחרת של אותו דפדפן שמרה: טוענים מחדש כדי לא לדרוס אותה
  const tabs = new BroadcastChannel('kids-chores');
  const disk = {
    load: () => kv('readonly', s => s.get('state')),
    save: async st => { await kv('readwrite', s => s.put(st, 'state')); tabs.postMessage('saved'); }
  };
  tabs.onmessage = async () => { await store.load(); chip(); refresh(); };

  let state = 'local', email = '', timer; // local | busy | ok | offline | signedout | full | version | error | unconfigured
  const store = new Store({ disk, drive: Drive, onStatus: k => { state = k; chip(); }, onRemote: () => refresh() });
  store.onLocal = () => { clearTimeout(timer); state = 'busy'; chip(); timer = setTimeout(() => store.sync(), 1200); };

  /* ── מסך: רענון עדין, רק של רשימות שמוצגות עכשיו ── */
  let started = false;
  function refresh() {
    if (!started) return;
    const on = id => document.getElementById(id)?.classList.contains('active');
    if (on('s-home')) refreshHome();
    else if (on('s-chores') && S.currentChild && document.getElementById('childMishnaMode').style.display === 'none') { loadChildActiveRuns(S.currentChild.id); loadChildTodayDone(S.currentChild.id); }
    else if (on('s-parent') && document.getElementById('pt-appr').style.display !== 'none' && !document.querySelector('.star-rate-wrap')) loadApprovals();
  }

  /* ── החיבור לגוגל ── */
  const TEXT = {
    local: ['☁️ חיבור לגוגל', 'הנתונים שמורים רק במכשיר הזה.'], busy: ['⏳ שומר…', 'שומר בגוגל דרייב.'], ok: ['☁️ נשמר', 'הכול שמור בגוגל דרייב.'],
    offline: ['📴 לא מקוון', 'אין אינטרנט. השינויים שמורים במכשיר ויעלו לדרייב כשהחיבור יחזור.'], signedout: ['⚠️ להתחבר שוב', 'החיבור לגוגל פג. השינויים שמורים במכשיר עד שתתחברו שוב.'],
    full: ['⚠️ הדרייב מלא', 'אין מקום פנוי בגוגל דרייב. השינויים שמורים רק במכשיר.'], version: ['⚠️ לרענן', 'יש גרסה חדשה של האפליקציה. רעננו את הדף.'],
    error: ['⚠️ לא נשמר', 'השמירה בדרייב נכשלה. השינויים שמורים במכשיר, וננסה שוב.']
  };
  const canUse = () => state !== 'unconfigured';
  function chip() {
    const b = document.getElementById('cloudChip'); if (!b) return;
    b.hidden = !canUse(); b.textContent = (TEXT[state] || TEXT.local)[0]; b.title = (TEXT[state] || TEXT.local)[1];
    panel();
  }
  function panel() {
    const el = document.getElementById('cloudPanel'); if (!el) return;
    el.hidden = !canUse(); if (el.hidden) return;
    const linked = !!store.state.account, p = document.createElement('p'), who = document.createElement('p');
    p.textContent = (TEXT[state] || TEXT.local)[1]; who.textContent = linked && email ? 'מחובר: ' + email : '';
    const b = document.createElement('button'); b.className = 'btn-secondary'; b.type = 'button';
    b.textContent = linked ? 'ניתוק המכשיר מגוגל' : 'חיבור לגוגל'; b.onclick = linked ? disconnect : login;
    el.replaceChildren(Object.assign(document.createElement('strong'), { textContent: '☁️ שמירה בגוגל דרייב' }), p, who, b);
  }
  const login = () => { location.href = '/auth/login'; };
  function chipClick() {
    if (!store.state.account || state === 'signedout') return login();
    if (state === 'version') return location.reload();
    toast((TEXT[state] || TEXT.ok)[1]); store.sync();
  }
  async function disconnect() {
    await store.sync();
    const left = store.state.pending.length;
    if (!confirm(left ? 'יש שינויים שעוד לא נשמרו בגוגל, והם יימחקו. לנתק בכל זאת?' : 'לנתק את המכשיר הזה? הנתונים יישארו בגוגל דרייב ויימחקו מהמכשיר.')) return;
    try { const r = await fetch('/auth/logout', { method: 'POST', headers: { 'X-Requested-With': 'kids-chores' } }); if (!r.ok) throw 0; }
    catch { return toast('הניתוק נכשל. בדקו את האינטרנט ונסו שוב.', 'err'); }
    await store.forget(); location.reload();
  }
  function choose(remote) {
    return new Promise(done => {
      const m = document.createElement('div'); m.className = 'overlay show';
      m.innerHTML = `<div class="modal"><h2>יש נתונים בשני מקומות</h2>
        <p>בגוגל דרייב שמורים נתונים קודמים, וגם במכשיר הזה יש נתונים. אפשר להמשיך עם אחד מהם, והשני יימחק.</p>
        <p class="cloud-kids"></p>
        <button class="btn-primary" data-v="drive">להמשיך עם מה ששמור בגוגל</button>
        <button class="btn-secondary" data-v="device">להמשיך עם מה שבמכשיר הזה</button>
        <button class="btn-secondary" data-v="">ביטול, בלי להתחבר</button></div>`;
      const names = d => d.children.map(c => c.name).join(', ') || 'אין ילדים';
      m.querySelector('.cloud-kids').textContent = `בגוגל: ${names(remote)}. במכשיר: ${names(store.state.data)}.`;
      m.onclick = e => {
        const b = e.target.closest('[data-v]'); if (!b) return;
        if (b.dataset.v && !confirm(b.dataset.v === 'drive' ? 'הנתונים שבמכשיר הזה יימחקו. להמשיך?' : 'הנתונים ששמורים בגוגל יימחקו. להמשיך?')) return;
        m.remove(); done(b.dataset.v || null);
      };
      document.body.append(m);
    });
  }
  async function connect() {
    try {
      const t = await Drive.session();
      if (!t) { state = store.state.account ? 'signedout' : 'local'; return chip(); }
      email = t.email;
      const r = await store.connect(t.account, choose);
      if (r === null) { await fetch('/auth/logout', { method: 'POST', headers: { 'X-Requested-With': 'kids-chores' } }); state = 'local'; }
    } catch (e) { state = e.kind === 'offline' && !store.state.account ? 'local' : e.kind || 'error'; }
    chip();
  }

  /* ── הפעלה ── */
  const nav = document.querySelector('.nav-btns'), b = document.createElement('button');
  b.className = 'btn-nav'; b.id = 'cloudChip'; b.hidden = true; b.onclick = chipClick; nav.insertBefore(b, document.getElementById('helpBtn'));
  const box = document.createElement('div'); box.id = 'cloudPanel'; box.className = 'cloud-panel'; box.hidden = true;
  document.querySelector('#pt-data > div').prepend(box);

  const problem = new URLSearchParams(location.search).get('auth');
  if (problem) {
    history.replaceState(null, '', '/');
    toast({ scope: 'לא אושרה הגישה לשמירה בדרייב. התחברו שוב וסמנו את האישור.', cancel: 'ההתחברות בוטלה.' }[problem] || 'ההתחברות לגוגל נכשלה. נסו שוב.', 'err');
  }
  const ready = store.load().catch(() => toast('הדפדפן לא מאפשר לשמור נתונים. ייתכן שזה חלון פרטי.', 'err'))
    .then(() => store.state.account ? void connect() : connect()).then(() => { started = true; });
  window.api = async (path, method, body) => { await ready; return store.request(path, method, body); };

  window.exportData = async () => {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([JSON.stringify(await api('/api/export'), null, 2)], { type: 'application/json' }));
    a.download = 'kids-chores-backup.json'; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 10000);
  };

  const pull = () => { if (!document.hidden && store.state.account && state !== 'signedout' && state !== 'version') store.sync(); };
  setInterval(pull, 30000);
  addEventListener('online', pull);
  document.addEventListener('visibilitychange', () => { if (document.hidden) { if (store.state.pending.length) store.sync(); } else pull(); });
  navigator.storage?.persist?.();
})();
