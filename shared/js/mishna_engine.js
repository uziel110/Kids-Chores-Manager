// מנוע ההשוואה: נוסח המשנה מול מה שהדפדפן שמע. בלי תלות בדף, כדי שאפשר יהיה לבדוק אותו לבד.
(function (root) {
  const FINAL = { ך: 'כ', ם: 'מ', ן: 'נ', ף: 'פ', ץ: 'צ' };
  const NIKUD = /[\u0591-\u05bd\u05bf\u05c1-\u05c7]/g;
  const bare = s => s.replace(NIKUD, '');
  const clean = s => bare(s).replace(/[^א-ת0-9]/g, '');

  // הדפדפן כותב לפעמים ספרות במקום מילים
  const NUM = {
    1: 'אחד אחת', 2: 'שנים שתים שני שתי שניים שתיים', 3: 'שלש שלשה שלוש שלושה', 4: 'ארבע ארבעה', 5: 'חמש חמשה חמישה',
    6: 'שש ששה שישה', 7: 'שבע שבעה', 8: 'שמנה שמונה', 9: 'תשע תשעה', 10: 'עשר עשרה', 20: 'עשרים', 30: 'שלשים שלושים',
    40: 'ארבעים', 50: 'חמשים חמישים', 60: 'ששים שישים', 70: 'שבעים', 80: 'שמנים שמונים', 90: 'תשעים', 100: 'מאה',
    200: 'מאתים מאתיים', 1000: 'אלף'
  };
  const ABBR = { "ר'": ['רבי'], 'ר״': ['רבי'], 'הקב"ה': ['הקדוש', 'ברוך', 'הוא'], 'ב"ש': ['בית', 'שמאי'], 'ב"ה': ['בית', 'הלל'], 'ר"ש': ['רבי', 'שמעון'] };
  const SHEM = ['השם', 'אדוני', 'אדני', 'יהוה', 'ה'];

  // צורה פונטית: אותיות שנשמעות אותו דבר מתאחדות
  const SOUND = { ט: 'ת', ק: 'כ', ח: 'כ', ע: 'א', ה: 'א', ס: 'ש' };
  function sound(w) {
    w = w.replace(/[ךםןףץ]/g, c => FINAL[c]);
    return [...w].map(c => SOUND[c] || c).join('');
  }
  // כתיב מלא וחסר, וסיומת ין/ים, הם לא הבדל
  const skel = new Map();
  function skeleton(w) {
    let r = skel.get(w);
    if (r === undefined) { r = makeSkeleton(w); if (skel.size > 20000) skel.clear(); skel.set(w, r); }
    return r;
  }
  function makeSkeleton(w) {
    w = w.length >= 4 ? w.replace(/(ין|ים|ן|ם)$/, 'ם') : w;
    // רק א' אמיתית נבלעת בכתיב. ה' וע' באמצע מילה הן הבדל: אתרוגן/אתרוגיהן
    const s = sound(w[0] + w.slice(1).replace(/א(?=.)/g, '')).replace(/וו/g, 'ב').replace(/יי/g, 'י');
    const inner = s.slice(1).replace(/[וי]/g, '');
    return (s[0] || '') + inner;
  }
  const NEAR = ['מנ', 'בו', 'בפ', 'שצ', 'צת', 'דת', 'אכ', 'גכ', 'זש', 'אי', 'או'];
  const near = (a, b) => NEAR.some(p => (p[0] === a && p[1] === b) || (p[0] === b && p[1] === a));
  function dist(a, b) {
    let prev = Array.from({ length: b.length + 1 }, (_, j) => j); let back = null;
    for (let i = 1; i <= a.length; i++) {
      const cur = [i];
      for (let j = 1; j <= b.length; j++) {
        const sub = a[i - 1] === b[j - 1] ? 0 : near(a[i - 1], b[j - 1]) ? 0.5 : 1;
        cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + sub);
        // שתי אותיות שהתחלפו במקומן נשמעות קרוב: שחל/שלך
        if (back && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) cur[j] = Math.min(cur[j], back[j - 2] + 1);
      }
      back = prev; prev = cur;
    }
    return prev[b.length];
  }
  const ratio = (a, b) => 1 - dist(a, b) / Math.max(a.length, b.length, 1);

  // שמות דומים של תנאים שונים: לא מאשרים ולא פוסלים, מבקשים לחזור
  const TWINS = [['יהודה', 'יהושע'], ['אליעזר', 'אלעזר']];
  const twins = (a, b) => TWINS.some(([p, q]) => (a.endsWith(p) && b.endsWith(q)) || (a.endsWith(q) && b.endsWith(p)));

  // טעויות שמיעה קבועות של כרום, מדוחות של ילד שאמר נכון. המילה שנשמעה אינה טעות סבירה של לומד.
  const HABITS = { שבעה: ['שיבה', 'שיבא', 'שבא'] };
  const habit = (exp, heard) => Object.entries(HABITS).some(([w, l]) => (exp === w && l.includes(heard)) || (exp === 'ו' + w && l.some(x => heard === 'ו' + x)));

  function prefixOnly(a, b) {
    const [long, short] = a.length > b.length ? [a, b] : [b, a];
    return /^[וה]../.test(long) && long.length === short.length + 1 && sim(long.slice(1), short) >= 0.95;
  }

  const memo = new Map();
  function sim(exp, heard) { // 0..1
    if (exp === heard) return 1;
    const key = exp + '|' + heard;
    if (memo.has(key)) return memo.get(key);
    let r;
    if (/^\d+$/.test(heard)) r = (NUM[heard] || '').split(' ').some(n => skeleton(n) === skeleton(exp)) ? 1 : 0;
    else if (twins(exp, heard)) r = 0.6;
    else if (habit(exp, heard)) r = 0.9;
    else {
      // סיומת רבים משותפת לא אמורה לקרב בין "חייבין" ל"פטורין"
      const PL = /(ין|ים|ות)$/, both = exp.length > 4 && heard.length > 4 && PL.test(exp) && PL.test(heard);
      const a = sound(both ? exp.replace(PL, '') : exp), b = sound(both ? heard.replace(PL, '') : heard), full = ratio(a, b);
      // במילים קצרות ו' וי' משנות משמעות: הוא/היא, לו/לי
      if (Math.min(a.length, b.length) <= 3 && Math.abs(a.length - b.length) === 0) r = full;
      else if (skeleton(exp) === skeleton(heard)) r = 0.95;
      else r = Math.max(full, ratio(skeleton(exp), skeleton(heard)) * 0.95);
      // ו' או ה' שנוספה או נשמטה: לא מאשרים בשתיקה, שואלים את הילד
      if (prefixOnly(exp, heard)) r = 0.7;
    }
    if (memo.size > 100000) memo.clear();
    memo.set(key, r);
    return r;
  }

  function parse(raw) {
    const words = [];
    let clause = 0;
    const src = raw.replace(/\([^)]*\)|\[[^\]]*\]/g, ' ').replace(/סליק.*$/, '').replace(/־/g, ' ');
    for (const tok of src.split(/\s+/)) {
      const c = clean(tok);
      if (!c) continue;
      const w = { i: words.length, show: tok.replace(/[.,:;]+$/, ''), c, clause, end: /[.,:;]$/.test(tok) };
      const b = bare(tok).replace(/[.,:;]+$/, '').replace(/׳/g, "'").replace(/״/g, '"');
      if (/^(וגו|כו|וכו)'/.test(b)) w.skip = true;
      if (/^[ולבמכ]?ה'$/.test(b)) w.any = SHEM.map(s => (b.length > 2 ? b[0] : '') + s).concat(SHEM);
      words.push(w);
      if (w.end) clause++;
    }
    return words;
  }

  function tokens(text) {
    const out = [];
    for (const t of text.replace(/׳/g, "'").replace(/״/g, '"').replace(/[־\-]/g, ' ').split(/\s+/)) {
      const k = t.replace(/[.,:;?!]+$/, '');
      if (ABBR[k]) { out.push(...ABBR[k]); continue; }
      const c = clean(t);
      if (c) out.push(c);
    }
    return out;
  }

  const wsim = (w, h) => w.any ? (w.any.includes(h) ? 1 : 0) : sim(w.c, h);

  // יישור גלובלי. מילה מיותרת זולה (גמגום, חזרה), מילה חסרה יקרה יותר, וחיבור או פיצול של מילים מותר.
  function align(words, heard, freeEnds) {
    const n = words.length, m = heard.length, INS = 0.42, DEL = 0.62;
    const D = Array.from({ length: n + 1 }, () => new Float64Array(m + 1).fill(Infinity));
    const P = Array.from({ length: n + 1 }, () => new Array(m + 1));
    D[0][0] = 0;
    const put = (i, j, v, p) => { if (v < D[i][j] - 1e-9) { D[i][j] = v; P[i][j] = p; } };
    for (let i = 0; i <= n; i++) for (let j = 0; j <= m; j++) {
      if (i === 0 && j === 0) continue;
      if (j > 0) put(i, j, D[i][j - 1] + (freeEnds && (i === 0 || i === n) ? 0.02 : INS), 'I');
      if (i > 0) put(i, j, D[i - 1][j] + (words[i - 1].skip ? 0 : DEL), 'D');
      if (i > 0 && j > 0) {
        const s = wsim(words[i - 1], heard[j - 1].t);
        put(i, j, D[i - 1][j - 1] + (s >= 0.4 ? 1 - s : 0.98), 'M');
        // הסינון לפי אורך חוסך כמעט את כל ההשוואות של מילים מחוברות
        if (j > 1 && Math.abs(words[i - 1].c.length - heard[j - 2].t.length - heard[j - 1].t.length) <= 2) { const g = sim(words[i - 1].c, heard[j - 2].t + heard[j - 1].t); if (g > 0.8) put(i, j, D[i - 1][j - 2] + 1 - g + 0.04, 'S'); }
        if (i > 1 && Math.abs(words[i - 2].c.length + words[i - 1].c.length - heard[j - 1].t.length) <= 2) { const g = sim(words[i - 2].c + words[i - 1].c, heard[j - 1].t); if (g > 0.8) put(i, j, D[i - 2][j - 1] + 1 - g + 0.04, 'J'); }
      }
    }
    const ops = [];
    let i = n, j = m;
    while (i > 0 || j > 0) {
      const p = P[i][j];
      if (p === 'I') { j--; ops.push({ p, h: [j], at: i }); }
      else if (p === 'D') { i--; ops.push({ p, w: [i], at: j }); }
      else if (p === 'M') { i--; j--; ops.push({ p, w: [i], h: [j], s: wsim(words[i], heard[j].t) }); }
      else if (p === 'S') { i--; j -= 2; ops.push({ p, w: [i], h: [j, j + 1], s: 1 }); }
      else { i -= 2; j--; ops.push({ p, w: [i, i + 1], h: [j], s: 1 }); }
    }
    return { cost: D[n][m], ops: ops.reverse() };
  }

  // segments: [{alts:[{text,conf}], gap}] ; gap = ההקלטה התחדשה לפני הקטע, ואולי אבדו מילים
  function build(segments, pick) {
    const heard = [];
    segments.forEach((s, k) => {
      const a = s.alts[pick[k]];
      tokens(a.text).forEach((t, x) => heard.push({ t, conf: a.conf || s.alts[0].conf || 0, gap: x === 0 && !!s.gap, seg: k }));
    });
    return heard;
  }

  const OK = 0.85, MAYBE = 0.4, LOWCONF = 0.6;

  // הזיהוי נותן כמה השערות. מילה שמתאימה רק להשערה משנית היא ספק, ולכן מבקשים לחזור עליה.
  function compare(words, segments, opt) {
    opt = opt || {};
    const best = compareAlts(words, segments, opt);
    if (!segments.some(s => s.alts.length > 1)) return best;
    const top = compareAlts(words, segments.map(s => ({ ...s, alts: s.alts.slice(0, 1) })), opt);
    best.res = best.res.map((r, i) => r.state === 'ok' && top.res[i].state !== 'ok'
      ? { i, state: 'unclear', heard: top.res[i].heard, conf: top.res[i].conf, doubt: true, far: top.res[i].state === 'wrong' } : r);
    best.transcript = top.transcript;
    return best;
  }

  function compareAlts(words, segments, opt) {
    segments = segments.filter(s => s.alts && s.alts.length && s.alts[0].text.trim());
    const pick = segments.map(() => 0);
    let best = align(words, build(segments, pick), opt.freeEnds);
    segments.forEach((s, k) => {
      // קטע שכבר תואם לגמרי לא צריך חלופות
      const cur = build(segments, pick);
      if (best.ops.every(o => o.p === 'D' || (o.p !== 'I' && o.s >= 0.95) || o.h.every(h => cur[h].seg !== k))) return;
      for (let a = 1; a < s.alts.length; a++) {
        const old = pick[k];
        pick[k] = a;
        const r = align(words, build(segments, pick), opt.freeEnds);
        if (r.cost < best.cost - 0.01) best = r; else pick[k] = old;
      }
    });
    const heard = build(segments, pick);
    const res = words.map((w, i) => ({ i, state: w.skip ? 'skip' : 'missing', heard: '' }));
    const extras = [];
    best.ops.forEach(o => {
      if (o.p === 'I') { extras.push({ t: heard[o.h[0]].t, before: o.at, h: o.h[0] }); return; }
      if (o.p === 'D') {
        const g = heard[o.at];
        // חסרה מילה בדיוק במקום שההאזנה התחדשה: אי אפשר לדעת אם נאמרה
        if (!words[o.w[0]].skip && g && g.gap) res[o.w[0]].state = 'unclear';
        return;
      }
      const t = o.h.map(x => heard[x].t).join(' '), conf = heard[o.h[0]].conf;
      o.w.forEach(x => {
        const r = res[x];
        r.heard = t; r.conf = conf; r.sim = o.s;
        r.state = words[x].skip || o.s >= OK ? 'ok' : o.s >= MAYBE ? 'unclear' : conf && conf < LOWCONF ? 'unclear' : 'wrong';
      });
    });
    // מילה חסרה שצמודה למילה מיותרת היא החלפה (קורה בקצוות של קטע חוזר)
    let lead = 0;
    while (lead < res.length && res[lead].state === 'missing') lead++;
    // בתחילת הקטע מצמידים מהסוף, כי הילד אולי התחיל מילה מאוחר
    res.slice(0, lead).reverse().concat(res.slice(lead)).forEach(r => {
      if (r.state !== 'missing') return;
      const k = r.i < lead ? extras.findLastIndex(e => e.before <= lead) : extras.findIndex(e => e.before === r.i || e.before === r.i + 1);
      if (k < 0) return;
      const h = heard[extras[k].h], s = wsim(words[r.i], h.t);
      if (h.t === 'לא') return;
      Object.assign(r, { heard: h.t, conf: h.conf, sim: s, state: s >= OK ? 'ok' : s >= MAYBE || (h.conf && h.conf < LOWCONF) ? 'unclear' : 'wrong' });
      extras.splice(k, 1);
    });
    // קטע ארוך שבו כמעט הכול לא תאם הוא שמיעה משובשת ולא רצף טעויות
    for (let i = 0; i < res.length;) {
      let j = i;
      while (j < res.length && (res[j].state === 'wrong' || res[j].state === 'unclear')) j++;
      if (j - i >= 4) for (let k = i; k < j; k++) res[k].state = 'unclear';
      i = Math.max(j, i + 1);
    }
    // מילה שנאמרה, אבל לא במקומה
    const pool = extras.map(e => ({ t: e.t, at: e.before })).concat(res.filter(r => r.state === 'wrong').map(r => ({ t: r.heard, at: r.i })));
    res.forEach(r => {
      if (r.state !== 'wrong' && r.state !== 'missing') return;
      if (words[r.i].c.length > 2 && pool.some(p => Math.abs(p.at - r.i) <= 8 && p.at !== r.i && sim(words[r.i].c.replace(/^ו(?=...)/, ''), p.t.replace(/^ו(?=...)/, '')) >= OK)) r.moved = true;
    });
    // "לא" שנוסף הופך את ההלכה
    extras.forEach(e => {
      const r = res[e.before];
      if ((e.t === 'לא' || e.t === 'אינו') && r && r.state === 'ok' && !(opt.freeEnds && e.before === 0)) { r.state = 'wrong'; r.added = e.t; }
    });
    return { res, extras, heardCount: heard.length, transcript: heard.map(h => h.t).join(' ') };
  }

  // קטעים לחזרה: משפטים שיש בהם מילה שלא תאמה
  function spans(words, res) {
    const bad = new Set(res.filter(r => r.state !== 'ok' && r.state !== 'skip').map(r => words[r.i].clause));
    const list = [];
    for (const c of [...bad].sort((a, b) => a - b)) {
      const idx = words.filter(w => w.clause === c).map(w => w.i);
      const last = list[list.length - 1];
      if (last && idx[0] - last.to <= 3) last.to = idx[idx.length - 1];
      else list.push({ from: idx[0], to: idx[idx.length - 1] });
    }
    // קטע קצר מדי קשה לזיהוי, לכן מרחיבים אותו
    list.forEach(s => {
      while (s.to - s.from < 3 && (s.from > 0 || s.to < words.length - 1)) { if (s.to < words.length - 1) s.to++; if (s.to - s.from < 3 && s.from > 0) s.from--; }
    });
    // מילה אחת לפני הקטע, כדי שהמילה הבעייתית לא תהיה הראשונה
    list.forEach(s => { if (s.from > 0 && bad.has(words[s.from].clause) && res[s.from].state !== 'ok') s.from--; });
    const out = [];
    list.forEach(s => { const l = out[out.length - 1]; if (l && s.from <= l.to + 1) l.to = Math.max(l.to, s.to); else out.push(s); });
    return out;
  }

  // האם באחת ההאזנות נשמעה מילה אחרת לגמרי
  const wasFar = a => a.state === 'wrong' || a.kind === 'wrong' || !!a.far;
  const passed = (a, b, i, by) => ({ ...b, i, state: 'ok', by, fixed: wasFar(a) || a.state === 'missing' || a.kind === 'missing', far: wasFar(a), first: a.heard });
  // נשמעה מילה אחרת, ואחר כך נאמר נכון: אולי טעות שתוקנה ואולי שמיעה לא טובה. ההורה מחליט.
  const review = res => res.map(r => r.state === 'ok' && r.far && r.first ? { ...r, state: 'review', why: 'fixed' }
    : r.state === 'unclear' && r.twice ? { ...r, state: 'review', first: r.heard, why: r.moved ? 'moved' : r.added ? 'added' : r.kind === 'missing' ? 'missing' : 'wrong' } : r);

  // שילוב שתי האזנות. שמיעה לבדה אף פעם לא קובעת טעות: רק תשובה של הילד או סימון של ההורה.
  function merge(words, first, second, span) {
    const res = first.map(r => ({ ...r }));
    const heardAny = second.res.some(r => r.state === 'ok');
    second.res.forEach((b, k) => {
      const i = span.from + k, a = res[i];
      if (a.state === 'ok' || a.state === 'skip') return;
      if (b.state === 'ok') { res[i] = passed(a, b, i); return; }
      if (!heardAny) { a.state = 'unclear'; return; }
      const same = (a.state === 'wrong' && b.state === 'wrong' && a.added === b.added && (a.moved || b.moved || sim(a.heard.replace(/ /g, ''), b.heard.replace(/ /g, '')) >= 0.7))
        || (a.state === 'missing' && b.state === 'missing')
        || (a.moved && b.moved);
      res[i] = { ...a, i, state: 'unclear', twice: !!same, kind: a.kind || a.state, far: wasFar(a) || wasFar(b), heard: a.heard || b.heard, heard2: b.heard };
    });
    return res;
  }
  // תשובה לשאלה על מילים חסרות. words הוא הקטע, target הוא {from,to} בתוך כל המשנה.
  function answer(words, first, segments, target) {
    const part = words.slice(target.from, target.to + 1);
    const around = words.slice(Math.max(0, target.from - 5), target.from).concat(words.slice(target.to + 1, target.to + 6));
    // הילד אולי אמר גם את המילים שמסביב, אז מוציאים אותן
    const own = segments.map(g => ({ ...g, alts: g.alts.map(a => ({ ...a, text: tokens(a.text).filter(t => part.some(w => wsim(w, t) >= OK) || !around.some(w => wsim(w, t) >= OK)).join(' ') })) }));
    const b = own.some(g => g.alts[0].text) ? compare(part, own.filter(g => g.alts[0].text), { freeEnds: true }).res : part.map(() => ({ state: 'missing', heard: '' }));
    const res = first.map(r => ({ ...r }));
    b.forEach((x, k) => {
      const i = target.from + k, a = res[i];
      if (a.state === 'ok' || a.state === 'skip') return;
      const kind = a.kind || a.state;
      if (x.state === 'ok') res[i] = passed(a, x, i, 'blank');
      // גם אותה מילה אחרת פעמיים אינה הוכחה: כרום שמע "צריכה" פעמיים כשהילד אמר "שחל". שואלים.
      else if (kind === 'wrong' && x.state === 'wrong' && !a.added && sim(a.heard.replace(/ /g, ''), x.heard.replace(/ /g, '')) >= 0.7) res[i] = { ...a, i, state: 'unclear', twice: true, kind: 'wrong', far: true, heard2: x.heard };
      else res[i] = { ...a, i, state: 'unclear', kind, far: wasFar(a) || wasFar(x), heard: a.heard || x.heard, heard2: x.heard };
    });
    return res;
  }

  const NUMS = ['שנים', 'שלשה', 'ארבעה', 'חמשה', 'ששה', 'שבעה', 'שמונה', 'תשעה', 'עשרה'];
  // שלוש אפשרויות: הנכונה, מה שנשמע, ומילה דומה. בלי ניקוד, כדי שלא יסגיר את התשובה.
  function options(words, res, target, chapter) {
    const right = words.slice(target.from, target.to + 1).map(w => w.c).join(' ');
    const said = [...new Set(res.slice(target.from, target.to + 1).map(r => r.heard).filter(Boolean))].join(' ');
    const list = [right], same = (a, b) => sim(a.replace(/ /g, ''), b.replace(/ /g, '')) >= OK;
    const add = t => { if (t && list.length < 3 && !list.some(x => same(x, t))) list.push(t); };
    // הבדל של ו' או ה': גם האפשרות השלישית היא אותה מילה, כדי שלא יהיה קל לנחש
    if (target.from === target.to && prefixOnly(right, said)) {
      const base = right.length > said.length ? right.slice(1) : right, all = [right, said, 'ו' + base, 'ה' + base];
      return { right, list: [...new Set(all)].slice(0, 3) };
    }
    if (said.split(' ').length <= target.to - target.from + 2) add(said);
    if (target.from === target.to) {
      if (NUMS.some(n => same(n, right))) NUMS.map(n => [n, sim(right, n)]).sort((a, b) => b[1] - a[1]).forEach(x => add(x[0]));
      [...new Set(chapter)].filter(t => t.length > 2 && Math.abs(t.length - right.length) <= 1).map(t => [t, sim(right, t)]).filter(x => x[1] < 0.75).sort((a, b) => b[1] - a[1]).slice(0, 4).forEach(x => add(x[0]));
    } else {
      const n = target.to - target.from + 1;
      for (let i = 0; i + n <= words.length; i += n) if (i > target.to || i + n <= target.from) add(words.slice(i, i + n).map(w => w.c).join(' '));
    }
    return { right, list };
  }

  const small = (words, res, t) => t.from === t.to && !!res[t.from].heard && prefixOnly(words[t.from].c, res[t.from].heard);

  // סימון ההורה גובר על הבדיקה
  const decide = (res, finds, marks) => res.map(r => {
    const k = finds.findIndex(f => r.i >= f.from && r.i <= f.to && f.kind !== 'unclear');
    return k < 0 || !marks[k] ? r : { ...r, state: marks[k] === 'real' ? 'error' : 'ok' };
  });

  // מה לשאול אחרי הפעם הראשונה: מילה או שתיים הן שאלה, רצף ארוך הוא חזרה על הקטע שלו בלבד
  function plan(words, res) {
    const n = words.length, d = doubts(res, 0, n - 1), long = d.filter(x => x.to - x.from >= 2);
    const count = d.reduce((a, x) => a + x.to - x.from + 1, 0);
    if (count > n * 0.6) return [{ type: 'repeat', from: 0, to: n - 1 }];
    const q = d.length - long.length > 8 ? spans(words, res).map(x => ({ type: 'repeat', from: x.from, to: x.to }))
      : d.map(x => x.to - x.from >= 2 ? { type: 'repeat', from: Math.max(0, x.from - 1), to: Math.min(n - 1, x.to + 1) }
        : { type: small(words, res, x) ? 'choice' : 'blank', direct: true, ...x });
    return q.filter(x => x.type === 'repeat').length > 6 ? [{ type: 'repeat', from: 0, to: n - 1 }] : q;
  }

  // מילים סמוכות שבספק, כל רצף הוא שאלה אחת
  function doubts(res, from, to) {
    const out = [];
    for (let i = from; i <= to; i++) {
      if (res[i].state === 'ok' || res[i].state === 'skip' || res[i].state === 'error') continue;
      const l = out[out.length - 1];
      if (l && l.to === i - 1) l.to = i; else out.push({ from: i, to: i });
    }
    return out;
  }

  // מה שלא נבדק בחזרה נשאר לא ברור, אף פעם לא טעות
  const settle = res => res.map(r => (r.state === 'wrong' || r.state === 'missing' ? { ...r, state: 'unclear', kind: r.state } : r));

  function score(words, res) {
    const c = { ok: 0, error: 0, unclear: 0, review: 0 };
    res.forEach(r => { if (c[r.state] !== undefined) c[r.state]++; });
    const total = c.ok + c.error + c.unclear + c.review;
    const enough = total > 0 && (c.unclear + c.review) / total <= 0.35 && c.ok + c.error > 0;
    let v = enough ? Math.round(100 * c.ok / (c.ok + c.error)) : null;
    if (v === 100 && c.error) v = 99;
    return { ...c, total, value: v };
  }

  const FLIP = [['חיב', 'פטור'], ['טמא', 'טהור'], ['מותר', 'אסור'], ['כשר', 'פסול'], ['שמאי', 'הלל']].map(p => p.map(skeleton));
  function flips(a, b) {
    const x = skeleton(a), y = skeleton(b);
    return FLIP.some(([p, q]) => (x.includes(p) && y.includes(q)) || (x.includes(q) && y.includes(p)));
  }
  // מקבץ מילים סמוכות מאותו סוג לממצא אחד עם הסבר
  function findings(words, res) {
    const out = [];
    for (const r of res) {
      if (!['error', 'unclear', 'review'].includes(r.state)) continue;
      const kind = r.state !== 'error' ? r.state : r.forgot ? 'forgot' : r.moved ? 'moved' : r.added ? 'added' : r.kind === 'missing' ? 'missing' : 'wrong';
      const l = out[out.length - 1];
      const heard = r.state === 'review' ? r.first : r.heard;
      if (l && l.kind === kind && l.why === r.why && l.to === r.i - 1 && kind !== 'added' && r.why !== 'added') { l.to = r.i; if (heard) l.heard.push(heard); }
      else out.push({ kind, from: r.i, to: r.i, heard: heard ? [heard] : [], added: r.added, why: r.why });
    }
    out.forEach(f => {
      f.text = words.slice(f.from, f.to + 1).map(w => w.show).join(' ');
      f.said = f.heard.join(' ');
      f.before = words.slice(Math.max(0, f.from - 3), f.from).map(w => w.show).join(' ');
      f.flip = f.kind === 'added' || f.why === 'added' || (['wrong', 'review'].includes(f.kind) && flips(clean(f.text), clean(f.said))) || ((f.kind === 'missing' || f.why === 'missing') && words.slice(f.from, f.to + 1).some(w => ['לא', 'אין', 'אינו'].includes(w.c)));
    });
    return out;
  }

  root.Mishna = { parse, compare, answer, options, doubts, plan, review, decide, spans, merge, settle, score, findings, sim, tokens, bare };
})(typeof module !== 'undefined' ? module.exports : window);
