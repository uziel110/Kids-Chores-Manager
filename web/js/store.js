/* ═══════════════════════════════════════════════
   store.js — הנתונים של המשפחה: עותק במכשיר, וסנכרון לקובץ אחד בדרייב שלה

   כל שינוי הוא "פעולה" עם מזהה. כשמכשיר אחר שמר בינתיים, לוקחים את הקובץ שלו
   ומריצים עליו שוב את הפעולות שעוד לא נמצאות בו, במקום לדרוס אותו.
   בקובץ נשמרת רשימת המזהים האחרונים, ולכן פעולה לא נספרת פעמיים, ופעולה שנדרסה
   כששני מכשירים שמרו באותו רגע חוזרת בסנכרון הבא.
═══════════════════════════════════════════════ */
(function (root) {
  const { Backend } = typeof module !== 'undefined' ? require('./backend.js') : root;
  const FORMAT = 1, KEEP_IDS = 1000, RESEND_MS = 60 * 60000;
  const newId = () => Array.from(crypto.getRandomValues(new Uint8Array(6)), b => b.toString(16).padStart(2, '0')).join('');

  class Store {
    /* disk: {load(), save(state)}; drive: {find(), create(text), meta(id), download(id), upload(id,text), remove(id)} */
    constructor({ disk, drive, now = () => Date.now(), onRemote = () => {}, onStatus = () => {} }) {
      Object.assign(this, { disk, drive, now, onRemote, onStatus });
      this.state = { data: Backend.emptyData(new Date(now())), pending: [], sent: [], account: null, fileId: null, rev: null };
      this.busy = null;
    }
    async load() {
      const s = await this.disk.load();
      if (s && s.data) { this.state = s; Backend.normalize(s.data); }
    }
    save() { return this.disk.save(this.state); }
    status(kind) { this.last = kind; this.onStatus(kind); }

    async request(path, method = 'GET', body = null) {
      const s = this.state;
      if (method === 'GET' && path === '/api/export') { const { sync, ...rest } = s.data; return structuredClone(rest); }
      const op = { id: newId(), at: this.now(), method, path, body: body ? structuredClone(body) : null };
      if (method === 'GET' || path === '/api/auth/verify') return Backend.run(s.data, op);
      const out = this.apply(s.data, op);
      if (s.account) s.pending.push(op);
      await this.save();
      if (s.account) this.onLocal && this.onLocal();
      return out;
    }
    apply(data, op) {
      const out = Backend.run(data, op), ids = data.sync ? data.sync.ops : [];
      data.sync = { v: FORMAT, ops: [...ids, op.id].slice(-KEEP_IDS) };
      return out;
    }

    /* מכניס קובץ מהדרייב, ומריץ עליו את מה שחסר בו */
    parse(text) {
      const raw = JSON.parse(text);
      if (raw.sync && raw.sync.v > FORMAT) throw Object.assign(new Error('newer format'), { kind: 'version' });
      const sync = raw.sync && Array.isArray(raw.sync.ops) ? raw.sync.ops.map(String) : [];
      const data = Backend.normalize(Backend.cleanData(raw));
      data.sync = { v: FORMAT, ops: sync };
      return data;
    }
    rebase(remote) {
      const s = this.state, has = new Set(remote.sync.ops), t = this.now();
      s.sent = s.sent.filter(x => t - x.at < RESEND_MS);
      const lost = s.sent.filter(x => !has.has(x.op.id)).map(x => x.op), waiting = s.pending.filter(o => !has.has(o.id));
      s.pending = [...lost, ...waiting];
      s.sent = s.sent.filter(x => has.has(x.op.id));
      // פעולה שכבר לא אפשרית (מכשיר אחר אישר קודם, למשל) פשוט נושרת
      for (const op of s.pending) { try { this.apply(remote, op); } catch (e) { if (!(e instanceof Backend.ApiError)) throw e; remote.sync.ops.push(op.id); } }
      s.data = remote;
    }

    sync() {
      if (!this.state.account) return Promise.resolve(false);
      if (this.busy) { this.again = true; return this.busy; }
      this.busy = (async () => {
        try {
          do { this.again = false; await this.syncOnce(); } while (this.again || this.state.pending.length);
          this.status('ok'); return true;
        } catch (e) { this.status(e.kind || 'error'); return false; }
        finally { this.busy = null; }
      })();
      return this.busy;
    }
    async syncOnce() {
      const s = this.state;
      const meta = await this.drive.meta(s.fileId);
      if (!meta) { // הקובץ נמחק מהדרייב: העותק שבמכשיר הוא מה שנשאר
        const other = await this.drive.find();
        if (other) { s.fileId = other.id; s.rev = null; this.again = true; return; }
        this.status('busy');
        const ids = new Set(s.pending.map(o => o.id)), made = await this.drive.create(this.text());
        s.fileId = made.id; s.rev = made.rev; s.pending = s.pending.filter(o => !ids.has(o.id));
        return this.save();
      }
      if (meta.rev !== s.rev) {
        const remote = this.parse(await this.drive.download(s.fileId));
        this.rebase(remote); s.rev = meta.rev;
        await this.save(); this.onRemote();
      }
      if (!s.pending.length) return;
      this.status('busy');
      const batch = s.pending.slice(), ids = new Set(batch.map(o => o.id)), t = this.now();
      const rev = await this.drive.upload(s.fileId, this.text());
      s.rev = rev; s.pending = s.pending.filter(o => !ids.has(o.id));
      s.sent.push(...batch.map(op => ({ op, at: t })));
      await this.save();
    }
    text() { const d = this.state.data; return JSON.stringify({ ...d, sync: d.sync || { v: FORMAT, ops: [] } }); }

    /* חיבור המכשיר לחשבון. choose() נשאל רק כשיש נתונים גם כאן וגם בדרייב: 'drive' | 'device' | null */
    async connect(account, choose) {
      const s = this.state;
      if (s.account === account) return this.sync();
      // חשבון אחר היה מחובר כאן: הנתונים שלו כבר בדרייב שלו, ולא עוברים למשפחה אחרת
      if (s.account && !s.pending.length) s.data = Backend.emptyData(new Date(this.now()));
      let file = await this.drive.find();
      const remote = file ? this.parse(await this.drive.download(file.id)) : null;
      let use = !remote ? 'device' : Backend.isEmpty(s.data) ? 'drive' : Backend.isEmpty(remote) ? 'device' : await choose(remote);
      if (!use) return null;
      if (use === 'drive') s.data = remote;
      else {
        if (remote) s.data.sync = { v: FORMAT, ops: remote.sync.ops };
        if (file) file = { id: file.id, rev: await this.drive.upload(file.id, this.text()) };
        else {
          file = await this.drive.create(this.text());
          // שני מכשירים התחברו באותו רגע: נשאר הקובץ הראשון
          const first = await this.drive.find();
          if (first && first.id !== file.id) { await this.drive.remove(file.id); if (Backend.isEmpty(s.data)) s.data = this.parse(await this.drive.download(first.id)); else throw Object.assign(new Error('race'), { kind: 'error' }); file = first; }
        }
      }
      Object.assign(s, { pending: [], sent: [], account, fileId: file.id, rev: file.rev });
      await this.save(); this.onRemote(); this.status('ok');
      return true;
    }
    async forget() {
      this.state = { data: Backend.emptyData(new Date(this.now())), pending: [], sent: [], account: null, fileId: null, rev: null };
      await this.save();
    }
  }
  root.Store = Store;
})(typeof module !== 'undefined' ? module.exports : window);
