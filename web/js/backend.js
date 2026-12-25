/* ═══════════════════════════════════════════════
   backend.js — כל ה-API של main.py, בתוך הדפדפן
   אין כאן רשת, אחסון או DOM: מקבלים את הנתונים ואת הפעולה, ומחזירים תשובה.
   אותה פעולה עם אותם op.id ו-op.at נותנת תמיד אותה תוצאה, ולכן אפשר להריץ
   אותה שוב על עותק חדש יותר מהדרייב (ראו store.js).
═══════════════════════════════════════════════ */
(function (root) {
  const DAY_NAMES = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'];
  const DAY_HE = { sunday: 'ראשון', monday: 'שני', tuesday: 'שלישי', wednesday: 'רביעי', thursday: 'חמישי', friday: 'שישי', saturday: 'שבת' };
  const BONUS_CAP = 5;
  const LISTS = ['children', 'chores', 'rewards', 'chore_runs', 'reward_claims', 'points_history', 'mishna_tasks', 'mishna_items'];

  class ApiError extends Error {
    constructor(status, message) { super(message); this.status = status; }
  }
  const fail = (status, message) => { throw new ApiError(status, message); };

  /* ── תאריכים: שעון מקומי, באותו מבנה ש-Python שומר ── */
  const p2 = n => String(n).padStart(2, '0');
  const dayStr = d => `${d.getFullYear()}-${p2(d.getMonth() + 1)}-${p2(d.getDate())}`;
  const isoStr = d => `${dayStr(d)}T${p2(d.getHours())}:${p2(d.getMinutes())}:${p2(d.getSeconds())}.${String(d.getMilliseconds()).padStart(3, '0')}`;
  const parseDay = s => { const m = /^(\d{4})-(\d\d)-(\d\d)/.exec(s || ''); return m ? new Date(+m[1], m[2] - 1, +m[3]) : null; };
  const addDays = (d, n) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + n);
  // UTC, כדי ששעון קיץ לא ישנה את מספר הימים
  const dayNum = d => Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()) / 86400000;
  const minutesBetween = (a, b) => Math.max(1, Math.trunc((new Date(b) - new Date(a)) / 60000));

  function calcAge(birthdate, now) {
    const b = parseDay(birthdate);
    if (!b) return 0;
    const before = now.getMonth() < b.getMonth() || (now.getMonth() === b.getMonth() && now.getDate() < b.getDate());
    return now.getFullYear() - b.getFullYear() - (before ? 1 : 0);
  }

  /* ── ימים שלא שוברים רצף: שבת, חגים וצומות לפי לוח ארץ ישראל (כמו pyluach בשרת) ── */
  const hebFmt = new Intl.DateTimeFormat('en-u-ca-hebrew', { day: 'numeric', month: 'long' });
  function hebrewDate(d) {
    const parts = hebFmt.formatToParts(d);
    return { day: +parts.find(p => p.type === 'day').value, month: parts.find(p => p.type === 'month').value };
  }
  function isHoliday(d) {
    const { day, month } = hebrewDate(d), wd = d.getDay();
    switch (month) {
      case 'Tishri': return [1, 2, 10].includes(day) || (day >= 15 && day <= 22) || (day === 3 && wd !== 6) || (day === 4 && wd === 0);
      case 'Kislev': return day >= 25;
      case 'Tevet': {
        if (day === 10) return true;
        // חנוכה נמשך שמונה ימים, גם כשכסלו חסר
        const back = hebrewDate(addDays(d, -7));
        return day <= 3 && back.month === 'Kislev' && back.day <= 25;
      }
      case 'Shevat': return day === 15;
      case 'Adar I': return day === 14;
      case 'Adar': case 'Adar II': return day === 14 || day === 15 || (day === 13 && wd !== 6) || (day === 11 && wd === 4);
      case 'Nisan': return day >= 15 && day <= 21;
      case 'Iyar': return day === 14 || day === 18;
      case 'Sivan': return day === 6;
      case 'Tamuz': return (day === 17 && wd !== 6) || (day === 18 && wd === 0);
      case 'Av': return (day === 9 && wd !== 6) || (day === 10 && wd === 0) || day === 15;
    }
    return false;
  }
  const isSkipDay = d => d.getDay() === 6 || isHoliday(d);

  /* ── ניקוי טקסט: התבניות של המסך משבצות שמות ישר ב-HTML וב-onclick,
        ולכן מחליפים כאן כל תו שיכול לשבור אותן בתו דומה שנראה טוב בעברית ── */
  function cleanText(s) {
    return s.replace(/"/g, '״').replace(/([A-Za-z])'/g, '$1’').replace(/'/g, '׳').replace(/</g, '‹').replace(/>/g, '›')
      .replace(/&(?=[#A-Za-z])/g, '& ').replace(/\\/g, '/').replace(/[\u0000-\u001f\u2028\u2029]+/g, ' ');
  }
  const PHOTO = /^data:image\/(png|jpe?g|gif|webp|bmp|avif|heic|heif);base64,[A-Za-z0-9+/=]+$/;
  function clean(v, key) {
    if (typeof v === 'string') return key === 'photo' ? (PHOTO.test(v) ? v : null) : cleanText(v);
    if (Array.isArray(v)) return v.map(x => clean(x));
    if (v && typeof v === 'object') return Object.fromEntries(Object.entries(v).filter(([k]) => k !== '__proto__').map(([k, x]) => [cleanText(k), clean(x, k)]));
    return v;
  }
  // הסיסמה נשארת בדיוק כמו שהוקלדה. היא אף פעם לא מוצגת.
  function cleanData(d) {
    const pw = d.settings && d.settings.parent_password, out = clean(d);
    if (pw !== undefined) out.settings.parent_password = String(pw);
    return out;
  }

  /* ── נתונים ── */
  function emptyData(now) {
    const d = Object.fromEntries(LISTS.map(k => [k, []]));
    d.settings = { parent_password: '1234', last_weekly_reset: dayStr(now || new Date()) };
    return d;
  }
  function normalize(d) {
    LISTS.forEach(k => { if (!Array.isArray(d[k])) d[k] = []; });
    d.settings = { parent_password: '1234', ...(d.settings || {}) };
    return d;
  }
  const isEmpty = d => !LISTS.some(k => d[k] && d[k].length);

  const migrateChild = (c, now) => {
    const birthdate = c.birthdate || `${now.getFullYear() - (c.age || 8)}-01-01`;
    return { total_points: c.points || 0, total_chores: 0, total_time_minutes: 0, weekly_points: 0, weekly_chores: 0, photo: null, gender: '', ...c, birthdate, age: calcAge(birthdate, now) };
  };
  const migrateChore = c => ({ max_takers: 1, duration_minutes: 30, max_per_child_per_day: 1, enabled: true, gender_filter: 'all', allowed_child_ids: [], ...c });
  const migrateReward = r => ({ gender_filter: 'all', allowed_child_ids: [], photo: null, ...r });

  function housekeep(d, now) {
    for (const r of d.chore_runs) {
      if (r.status === 'in_progress' && r.deadline && now > new Date(r.deadline)) { r.status = 'expired'; r.finished_at = r.deadline; }
    }
    const last = parseDay(d.settings.last_weekly_reset);
    if (!last || dayNum(now) - dayNum(last) >= 7) {
      d.children.forEach(c => { c.weekly_points = 0; c.weekly_chores = 0; });
      d.settings.last_weekly_reset = dayStr(now);
    }
  }

  /* ── כללים ── */
  function eligible(child, item) {
    const allowed = item.allowed_child_ids || [];
    if (allowed.length) return allowed.includes(child.id);
    if (item.gender_filter === 'boys') return child.gender === 'boy';
    if (item.gender_filter === 'girls') return child.gender === 'girl';
    return true;
  }
  const weekOk = (ch, day) => Math.floor((dayNum(day) - Date.UTC(2024, 0, 7) / 86400000) / 7) % (ch.repeat_interval || 1) === 0;

  function timeStatus(ch, now) {
    const at = (hhmm, dflt) => { const [h, m] = (hhmm || dflt).split(':').map(Number); const d = new Date(now); d.setHours(h, m, 0, 0); return d; };
    const start = at(ch.time_start, '00:00'), end = at(ch.time_end, '23:59');
    if (!isNaN(start) && !isNaN(end)) {
      const earliest = new Date(start - 30 * 60000);
      if (now < earliest) return [false, `ניתן לקחת מ-${p2(earliest.getHours())}:${p2(earliest.getMinutes())} (עוד ${Math.trunc((earliest - now) / 60000)} דק׳)`, ''];
      if (now > end) return [false, `חלון הזמן הסתיים ב-${ch.time_end || ''}`, ''];
    }
    const days = (ch.repeat_days || []).map(x => x.toLowerCase());
    if (ch.repeat_type === 'weekly' || ch.repeat_type === 'every_n_weeks') {
      if (days.length && !days.includes(DAY_NAMES[now.getDay()])) return [false, 'ימים: ' + days.map(x => DAY_HE[x] || x).join(', '), ''];
      if (ch.repeat_type === 'every_n_weeks' && !weekOk(ch, now)) return [false, `כל ${ch.repeat_interval || 1} שבועות`, ''];
    }
    return [true, '', isNaN(end) ? '' : isoStr(end)];
  }
  const ACTIVE = ['in_progress', 'waiting_approval'], TAKEN = [...ACTIVE, 'done'];
  const startedOn = (r, day) => (r.started_at || '').slice(0, 10) === day;
  const dailyCount = (ch, runs, childId, day) => runs.filter(r => r.chore_id === ch.id && r.child_id === childId && TAKEN.includes(r.status) && startedOn(r, day)).length;
  function takenToday(ch, runs, childId, day) {
    if (ch.repeat_type === 'once') return false;
    if (ch.max_takers === 1) return runs.some(r => r.chore_id === ch.id && TAKEN.includes(r.status) && startedOn(r, day));
    if (ch.max_per_child_per_day === 0) return false;
    return dailyCount(ch, runs, childId, day) >= ch.max_per_child_per_day;
  }
  function slots(ch, runs) {
    const count = runs.filter(r => r.chore_id === ch.id && ACTIVE.includes(r.status)).length;
    return [ch.max_takers === 0 || count < ch.max_takers, count];
  }
  const onceUsed = (ch, runs) => ch.repeat_type === 'once' && runs.some(r => r.chore_id === ch.id && TAKEN.includes(r.status));

  function scheduledOn(ch, d) {
    const days = (ch.repeat_days || []).map(x => x.toLowerCase()), on = !days.length || days.includes(DAY_NAMES[d.getDay()]);
    if (ch.repeat_type === 'weekly') return on;
    if (ch.repeat_type === 'every_n_weeks') return on && weekOk(ch, d);
    return true;
  }
  // רצף ימים שמסתיים היום. ימי דילוג וימים שהמטלה לא מתוכננת בהם לא נספרים ולא שוברים.
  function streakBack(today, skip, doneOn) {
    let n = 1, d = addDays(today, -1);
    for (let k = 0; k < 60; k++, d = addDays(d, -1)) {
      if (isSkipDay(d) || skip(d)) continue;
      if (!doneOn(dayStr(d))) break;
      n++;
    }
    return n;
  }
  function choreStreak(d, run, today) {
    const ch = d.chores.find(c => c.id === run.chore_id);
    if (!ch || ch.repeat_type === 'once') return 1;
    return streakBack(today, x => !scheduledOn(ch, x), day => d.chore_runs.some(r => r.status === 'done' && r.child_id === run.child_id && r.chore_id === run.chore_id && (r.finished_at || r.started_at || '').slice(0, 10) === day));
  }
  const mishnaStreak = (d, item, today) => streakBack(today, () => false, day =>
    d.mishna_items.some(i => i.status === 'parent_approved' && i.child_id === item.child_id && i.task_id === item.task_id && (i.reviewed_at || i.child_done_at || '').slice(0, 10) === day));
  const bonusFor = streak => Math.max(0, Math.min(streak - 1, BONUS_CAP));

  /* ── שדות שמותר לקבל מהמסך, עם ברירות המחדל של main.py ── */
  const pick = (body, defaults, required) => {
    const out = {};
    for (const k of required) { if (body[k] === undefined || body[k] === null || Number.isNaN(body[k])) fail(422, 'חסר שדה: ' + k); out[k] = body[k]; }
    for (const [k, v] of Object.entries(defaults)) out[k] = body[k] === undefined || body[k] === null || Number.isNaN(body[k]) ? v : body[k];
    return out;
  };
  const childFields = b => pick(b, { color: '#FF6B6B', avatar: '⭐', photo: null, gender: '' }, ['name', 'birthdate']);
  const choreFields = b => pick(b, {
    min_age: 4, max_age: 12, time_start: '08:00', time_end: '20:00', duration_minutes: 30, repeat_type: 'daily', repeat_days: [], repeat_interval: 1,
    icon: '⭐', max_takers: 1, max_per_child_per_day: 1, gender_filter: 'all', allowed_child_ids: []
  }, ['title', 'points', 'location']);
  const rewardFields = b => pick(b, { icon: '🎁', max_claims: 0, gender_filter: 'all', allowed_child_ids: [], photo: null }, ['title', 'points_cost']);

  /* ══════════ נתיבים ══════════ */
  const routes = [];
  const on = (method, path, fn) => routes.push({ method, parts: path.split('/'), fn });
  const find = (list, id) => list.find(x => x.id === id) || fail(404, 'לא נמצא');

  const views = x => ({
    child: id => { const c = x.d.children.find(k => k.id === id); return c ? migrateChild(c, x.now) : {}; },
    chore: id => { const c = x.d.chores.find(k => k.id === id); return c ? migrateChore(c) : {}; },
    reward: id => { const r = x.d.rewards.find(k => k.id === id); return r ? migrateReward(r) : {}; }
  });
  const withNames = (x, runs) => { const v = views(x); return runs.map(r => ({ ...r, child: v.child(r.child_id), chore: v.chore(r.chore_id) })); };
  const withReward = (x, claims) => { const v = views(x); return claims.map(c => ({ ...c, child: v.child(c.child_id), reward: v.reward(c.reward_id) })); };
  const history = (x, childId, points, reason, extra) => x.d.points_history.push({ id: x.id(), child_id: childId, points, reason, date: x.stamp, ...extra });
  function addPoints(c, n) {
    c.points = (c.points || 0) + n; c.weekly_points = (c.weekly_points || 0) + n; c.total_points = (c.total_points || 0) + n;
  }

  // ילדים
  on('GET', '/api/children', x => x.d.children.map(c => migrateChild(c, x.now)));
  on('GET', '/api/children/birthdays', x => x.d.children.filter(c => (c.birthdate || '').slice(5) === x.today.slice(5)).map(c => migrateChild(c, x.now)));
  on('POST', '/api/children', x => {
    const f = childFields(x.body), c = { id: x.id(), ...f, age: calcAge(f.birthdate, x.now), points: 0, total_points: 0, total_chores: 0, total_time_minutes: 0, weekly_points: 0, weekly_chores: 0 };
    x.d.children.push(c); return c;
  });
  on('PUT', '/api/children/:id', x => Object.assign(find(x.d.children, x.p.id), childFields(x.body), { age: calcAge(x.body.birthdate, x.now) }));
  on('DELETE', '/api/children/:id', x => { x.d.children = x.d.children.filter(c => c.id !== x.p.id); return { ok: true }; });
  on('POST', '/api/children/:id/adjust-points', x => {
    const delta = Math.trunc(+x.body.delta || 0), reason = (x.body.reason || '').trim() || 'ניהול הורים';
    if (!delta) fail(400, 'דלטא לא יכול להיות 0');
    const c = find(x.d.children, x.p.id);
    c.points = Math.max(0, (c.points || 0) + delta);
    c.total_points = (c.total_points || 0) + Math.max(delta, 0);
    if (delta > 0) c.weekly_points = (c.weekly_points || 0) + delta;
    history(x, c.id, delta, reason);
    return migrateChild(c, x.now);
  });
  on('GET', '/api/leaderboard', x => x.d.children.filter(c => (c.weekly_points || 0) > 0).map(c => migrateChild(c, x.now)).sort((a, b) => b.weekly_points - a.weekly_points));

  // מטלות
  on('GET', '/api/chores', x => x.d.chores.map(migrateChore));
  const suits = (x, child, ch) => ch.enabled && child.age >= (ch.min_age ?? 0) && child.age <= (ch.max_age ?? 99) && eligible(child, ch) && !onceUsed(ch, x.d.chore_runs);
  function choreState(x, child, ch) {
    const runs = x.d.chore_runs, [avail, reason, end] = timeStatus(ch, x.now), [slot, count] = slots(ch, runs);
    const taking = runs.some(r => r.chore_id === ch.id && r.child_id === child.id && ACTIVE.includes(r.status)), done = takenToday(ch, runs, child.id, x.today);
    return {
      ...ch, time_available: avail, time_reason: reason, window_end_iso: end, slot_available: slot, active_count: count, child_taking: taking,
      taken_today: done, child_daily_count: dailyCount(ch, runs, child.id, x.today), can_take: avail && slot && !taking && !done
    };
  }
  const choresFor = x => { const child = migrateChild(find(x.d.children, x.p.id), x.now); return x.d.chores.map(migrateChore).filter(ch => suits(x, child, ch)).map(ch => choreState(x, child, ch)); };
  on('GET', '/api/chores/for/:id', choresFor);
  on('GET', '/api/chores/random/:id', x => { const pool = choresFor(x).filter(c => c.can_take); return pool.length ? pool[Math.floor(Math.random() * pool.length)] : fail(400, 'אין מטלות זמינות'); });
  on('POST', '/api/chores', x => { const c = { id: x.id(), ...choreFields(x.body) }; x.d.chores.push(c); return c; });
  on('PUT', '/api/chores/:id', x => { const c = find(x.d.chores, x.p.id); return Object.assign(c, choreFields(x.body), { enabled: c.enabled ?? true }); });
  on('POST', '/api/chores/:id/toggle', x => { const c = find(x.d.chores, x.p.id); c.enabled = !(c.enabled ?? true); return { id: c.id, enabled: c.enabled }; });
  on('DELETE', '/api/chores/:id', x => { x.d.chores = x.d.chores.filter(c => c.id !== x.p.id); return { ok: true }; });

  // ביצוע מטלות
  on('GET', '/api/runs/active', x => withNames(x, x.d.chore_runs.filter(r => ACTIVE.includes(r.status))));
  on('GET', '/api/runs/for-child/:id', x => withNames(x, x.d.chore_runs.filter(r => r.child_id === x.p.id && ACTIVE.includes(r.status))));
  on('POST', '/api/runs/start', x => {
    const { child_id, chore_id } = x.body, runs = x.d.chore_runs;
    const ch = migrateChore(find(x.d.chores, chore_id)), child = migrateChild(find(x.d.children, child_id), x.now);
    if (!eligible(child, ch)) fail(400, 'מטלה זו לא מיועדת לילד זה');
    const [avail, reason] = timeStatus(ch, x.now);
    if (!avail) fail(400, reason);
    if (takenToday(ch, runs, child_id, x.today)) fail(400, 'כבר ביצעת מטלה זו היום');
    const [slot, count] = slots(ch, runs);
    if (!slot) fail(400, `המטלה תפוסה כרגע (${count}/${ch.max_takers} לוקחים)`);
    if (runs.some(r => r.child_id === child_id && r.chore_id === chore_id && r.status === 'in_progress')) fail(400, 'כבר לוקח מטלה זו');
    const run = { id: x.id(), chore_id, child_id, status: 'in_progress', started_at: x.stamp, deadline: isoStr(new Date(+x.now + ch.duration_minutes * 60000)), finished_at: null, approved: false };
    runs.push(run); return run;
  });
  on('POST', '/api/runs/:id/finish', x => {
    const r = find(x.d.chore_runs, x.p.id);
    // מכשיר אחר אולי כבר סימן שפג הזמן, אף שהילד סיים לפני כן בלי אינטרנט
    const inTime = r.status === 'expired' && x.now <= new Date(r.deadline);
    if (r.status !== 'in_progress' && !inTime) fail(400, 'המטלה כבר לא בתהליך');
    return Object.assign(r, { status: 'waiting_approval', finished_at: x.stamp });
  });
  on('POST', '/api/runs/:id/release', x => {
    const r = find(x.d.chore_runs, x.p.id);
    if (!ACTIVE.includes(r.status)) fail(400, 'אי אפשר לשחרר את המטלה');
    return Object.assign(r, { status: 'rejected', finished_at: x.stamp });
  });
  on('GET', '/api/runs/expired-recent', x => withNames(x, x.d.chore_runs.filter(r => r.status === 'expired' && (r.finished_at || r.started_at || '').slice(0, 10) === x.today)));
  on('POST', '/api/runs/:id/approve', x => {
    const r = find(x.d.chore_runs, x.p.id);
    if (r.status === 'done') return r;
    const rating = Math.max(1, Math.min(5, Math.trunc(+(x.body.rating ?? 5)) || 5)), ch = x.d.chores.find(c => c.id === r.chore_id);
    Object.assign(r, { status: 'done', approved: true, rating });
    if (!ch) return r;
    r.finished_at = r.finished_at || x.stamp;
    const mins = r.started_at ? minutesBetween(r.started_at, r.finished_at) : 0, pts = Math.max(1, Math.round(ch.points * rating / 5));
    r.streak = choreStreak(x.d, r, parseDay(r.finished_at));
    r.persistence_bonus = bonusFor(r.streak);
    const c = x.d.children.find(k => k.id === r.child_id);
    if (c) {
      addPoints(c, pts + r.persistence_bonus);
      c.total_chores = (c.total_chores || 0) + 1;
      c.weekly_chores = (c.weekly_chores || 0) + 1;
      c.total_time_minutes = (c.total_time_minutes || 0) + mins;
      history(x, c.id, pts, `מטלה: ${ch.title} ${'⭐'.repeat(rating)} (${pts}/${ch.points})`, { minutes: mins });
      if (r.persistence_bonus) history(x, c.id, r.persistence_bonus, `🔥 בונוס התמדה: ${r.streak} ימים ברצף — ${ch.title}`, { minutes: 0 });
    }
    return r;
  });
  on('POST', '/api/runs/:id/reject', x => Object.assign(find(x.d.chore_runs, x.p.id), { status: 'rejected' }));
  on('GET', '/api/runs/log', x => withNames(x, x.d.chore_runs.filter(r => r.status === 'done').sort((a, b) => (b.finished_at || b.started_at || '').localeCompare(a.finished_at || a.started_at || ''))));
  on('POST', '/api/runs/:id/soft-delete', x => { const r = find(x.d.chore_runs, x.p.id); r.deleted = !r.deleted; return r; });
  const todayRuns = x => x.d.chore_runs.filter(r => r.status !== 'rejected' && startedOn(r, x.today));
  on('GET', '/api/runs/today-summary', x => {
    const v = views(x), agg = new Map();
    for (const r of todayRuns(x)) { const m = agg.get(r.chore_id) || agg.set(r.chore_id, new Map()).get(r.chore_id); m.set(r.child_id, (m.get(r.child_id) || 0) + 1); }
    return [...agg].map(([id, m]) => ({ chore: v.chore(id), total: [...m.values()].reduce((a, b) => a + b, 0), by_child: [...m].sort((a, b) => b[1] - a[1]).map(([k, count]) => ({ child: v.child(k), count })) }))
      .filter(r => r.chore.id).sort((a, b) => b.total - a.total);
  });
  on('GET', '/api/runs/today-detail', x => withNames(x, todayRuns(x).filter(r => !x.q.get('child_id') || r.child_id === x.q.get('child_id'))).map(r => {
    const allocated = r.chore.duration_minutes ?? 30, actual = r.finished_at && r.started_at ? minutesBetween(r.started_at, r.finished_at) : null;
    return { ...r, actual_minutes: actual, allocated_minutes: allocated, exceeded: actual !== null && actual > allocated };
  }).sort((a, b) => (a.started_at || '').localeCompare(b.started_at || '')));

  // סטטיסטיקה
  on('GET', '/api/points-history/:id', x => x.d.points_history.filter(h => h.child_id === x.p.id).reverse().slice(0, 50));
  on('GET', '/api/stats', x => x.d.children.map(k => {
    const c = migrateChild(k, x.now), manual = x.d.points_history.filter(h => h.child_id === c.id && /ידנ|בונוס|קיזוז/.test(h.reason || ''));
    return {
      id: c.id, name: c.name, avatar: c.avatar || '⭐', color: c.color || '#FF8C42', photo: c.photo, points_current: c.points || 0, total_points: c.total_points,
      total_chores: c.total_chores, weekly_points: c.weekly_points, weekly_chores: c.weekly_chores, manual_delta: manual.reduce((a, h) => a + h.points, 0)
    };
  }));

  // פרסים
  on('GET', '/api/rewards', x => x.d.rewards.map(migrateReward));
  on('POST', '/api/rewards', x => { const r = { id: x.id(), ...rewardFields(x.body), available: true }; x.d.rewards.push(r); return r; });
  on('PUT', '/api/rewards/:id', x => { const r = find(x.d.rewards, x.p.id); return Object.assign(r, rewardFields(x.body), { available: r.available ?? true }); });
  on('POST', '/api/rewards/:id/toggle', x => { const r = find(x.d.rewards, x.p.id); r.available = !(r.available ?? true); return { id: r.id, available: r.available }; });
  on('DELETE', '/api/rewards/:id', x => { x.d.rewards = x.d.rewards.filter(r => r.id !== x.p.id); return { ok: true }; });
  on('POST', '/api/rewards/:id/claim', x => {
    const rew = migrateReward(find(x.d.rewards, x.p.id)), child = find(x.d.children, x.body.child_id);
    if (!eligible(child, rew)) fail(400, 'פרס זה אינו מיועד לך');
    if ((child.points || 0) < rew.points_cost) fail(400, 'אין מספיק נקודות');
    const max = rew.max_claims || 0;
    if (max > 0 && x.d.reward_claims.filter(c => c.reward_id === rew.id && c.status === 'approved').length >= max) fail(400, `הפרס הגיע למגבלת המימוש (${max})`);
    child.points -= rew.points_cost;
    const claim = { id: x.id(), reward_id: rew.id, child_id: child.id, status: 'pending', claimed_at: x.stamp };
    x.d.reward_claims.push(claim);
    history(x, child.id, -rew.points_cost, `פרס: ${rew.title}`);
    return claim;
  });
  on('GET', '/api/rewards/claims/all', x => withReward(x, x.d.reward_claims));
  on('GET', '/api/rewards/claims/pending', x => withReward(x, x.d.reward_claims.filter(c => c.status === 'pending')));
  on('POST', '/api/rewards/claims/:id/approve', x => Object.assign(find(x.d.reward_claims, x.p.id), { status: 'approved' }));
  on('POST', '/api/rewards/claims/:id/cancel', x => {
    const c = find(x.d.reward_claims, x.p.id);
    if (c.status !== 'pending') fail(404, 'לא נמצא');
    const rew = x.d.rewards.find(r => r.id === c.reward_id), child = x.d.children.find(k => k.id === c.child_id);
    if (rew && child) { child.points = (child.points || 0) + rew.points_cost; history(x, child.id, rew.points_cost, `ביטול פרס: ${rew.title}`); }
    c.status = 'cancelled'; return c;
  });

  // סיסמת הורים
  on('POST', '/api/auth/verify', x => x.body.password === x.d.settings.parent_password ? { ok: true } : fail(401, 'סיסמה שגויה'));
  on('POST', '/api/auth/change-password', x => {
    if (x.body.old_password !== x.d.settings.parent_password) fail(401, 'סיסמה שגויה');
    if (!x.body.new_password) fail(400, 'סיסמה ריקה');
    x.d.settings.parent_password = String(x.body.new_password); return { ok: true };
  });

  // גיבוי
  on('POST', '/api/import', x => {
    for (const k of ['children', 'chores', 'rewards']) if (!Array.isArray(x.body[k])) fail(400, 'חסר: ' + k);
    const next = cleanData(x.body), settings = { ...x.d.settings, ...(next.settings || {}) };
    delete next.sync;
    normalize(next); next.settings = settings;
    next.children = next.children.map(c => migrateChild(c, x.now)); next.chores = next.chores.map(migrateChore); next.rewards = next.rewards.map(migrateReward);
    Object.keys(x.d).forEach(k => { if (k !== 'sync') delete x.d[k]; });
    Object.assign(x.d, next);
    return { ok: true };
  });

  // משניות
  const taskOf = (x, id) => x.d.mishna_tasks.find(t => t.id === id) || {};
  on('GET', '/api/mishna/tasks', x => x.d.mishna_tasks.map(t => ({ ...t, child: views(x).child(t.child_id) })));
  on('POST', '/api/mishna/tasks', x => {
    const f = pick(x.body, { title: 'לימוד משניות בעל פה', points_per_mishna: 10 }, ['child_id']), t = { id: x.id(), ...f, created_at: x.stamp };
    x.d.mishna_tasks.push(t); return t;
  });
  on('PUT', '/api/mishna/tasks/:id', x => { const f = pick(x.body, { title: 'לימוד משניות בעל פה', points_per_mishna: 10 }, []); return Object.assign(find(x.d.mishna_tasks, x.p.id), f); });
  on('DELETE', '/api/mishna/tasks/:id', x => { x.d.mishna_tasks = x.d.mishna_tasks.filter(t => t.id !== x.p.id); return { ok: true }; });
  on('GET', '/api/mishna/tasks/for-child/:id', x => x.d.mishna_tasks.filter(t => t.child_id === x.p.id));
  on('GET', '/api/mishna/items/for-child/:id', x => x.d.mishna_items.filter(i => i.child_id === x.p.id).map(i => ({ ...i, task: taskOf(x, i.task_id) })));
  on('GET', '/api/mishna/items/pending', x => x.d.mishna_items.filter(i => i.status === 'child_done').map(i => ({ ...i, child: views(x).child(i.child_id), task: taskOf(x, i.task_id) })));
  on('POST', '/api/mishna/items/claim', x => {
    const { task_id, seder, masechet, perek_num, mishna_nums } = x.body, task = find(x.d.mishna_tasks, task_id), made = [];
    for (const n of mishna_nums || []) {
      if (x.d.mishna_items.some(i => i.child_id === task.child_id && i.seder === seder && i.masechet === masechet && i.perek_num === perek_num && i.mishna_num === n)) continue;
      const i = { id: x.id(), task_id, child_id: task.child_id, seder, masechet, perek_num, mishna_num: n, status: 'claimed', claimed_at: x.stamp, child_done_at: null, reviewed_at: null };
      x.d.mishna_items.push(i); made.push(i);
    }
    return made;
  });
  const itemIn = (x, ...st) => { const i = find(x.d.mishna_items, x.p.id); return st.includes(i.status) ? i : fail(404, 'המשנה כבר לא במצב הזה'); };
  on('POST', '/api/mishna/items/:id/done', x => Object.assign(itemIn(x, 'claimed', 'needs_review'), { status: 'child_done', child_done_at: x.stamp, exam: x.body.exam || null }));
  on('POST', '/api/mishna/items/:id/needs-review', x => Object.assign(itemIn(x, 'child_done'), { status: 'needs_review', reviewed_at: x.stamp }));
  on('POST', '/api/mishna/items/:id/approve', x => {
    const i = Object.assign(itemIn(x, 'child_done'), { status: 'parent_approved', reviewed_at: x.stamp }), pts = taskOf(x, i.task_id).points_per_mishna ?? 10;
    i.streak = mishnaStreak(x.d, i, x.now); i.persistence_bonus = bonusFor(i.streak);
    const c = x.d.children.find(k => k.id === i.child_id);
    if (c) {
      addPoints(c, pts + i.persistence_bonus);
      history(x, c.id, pts, `משנה: ${i.masechet} פ"${heNum(i.perek_num)} מ"${heNum(i.mishna_num)}`);
      if (i.persistence_bonus) history(x, c.id, i.persistence_bonus, `🔥 בונוס התמדה במשנה: ${i.streak} ימים ברצף`);
    }
    return i;
  });
  on('DELETE', '/api/mishna/items/:id', x => { x.d.mishna_items = x.d.mishna_items.filter(i => i.id !== x.p.id); return { ok: true }; });
  const heNum = n => n === 15 ? 'טו' : n === 16 ? 'טז' : ['', 'י', 'כ', 'ל'][n / 10 | 0] + ['', 'א', 'ב', 'ג', 'ד', 'ה', 'ו', 'ז', 'ח', 'ט'][n % 10];

  function match(method, path) {
    const parts = path.split('/');
    let best = null;
    for (const r of routes) {
      if (r.method !== method || r.parts.length !== parts.length) continue;
      const p = {};
      if (!r.parts.every((s, i) => s[0] === ':' ? (p[s.slice(1)] = decodeURIComponent(parts[i])) : s === parts[i])) continue;
      const vars = Object.keys(p).length;
      if (!best || vars < best.vars) best = { fn: r.fn, p, vars };
    }
    return best || fail(404, 'נתיב לא קיים');
  }

  /* op = {id, at, method, path, body}. כותב לתוך d. בשגיאה d לא משתנה, מלבד ניקוי של זמנים שעברו. */
  function run(d, op) {
    const [path, query] = op.path.split('?'), m = match(op.method, path), now = new Date(op.at);
    let n = 0;
    housekeep(d, now);
    const raw = op.body || {}, body = path.startsWith('/api/auth/') || path === '/api/import' ? raw : clean(raw);
    const out = m.fn({ d, body, now, today: dayStr(now), stamp: isoStr(now), p: m.p, q: new URLSearchParams(query || ''), id: () => op.id + (n++).toString(36) });
    return structuredClone(out);
  }

  root.Backend = { run, emptyData, normalize, cleanData, isEmpty, isSkipDay, ApiError };
})(typeof module !== 'undefined' ? module.exports : window);
