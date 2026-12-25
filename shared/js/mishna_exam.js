/* ═══════════════════════════════════════════════
   mishna_exam.js — בחינה בעל פה על משנה אחת
   הילד אומר, mishna_engine.js משווה לנוסח. שמיעה לבדה אף פעם לא קובעת טעות:
   שואלים את הילד, ומה שנשאר בספק מועבר להחלטת ההורה.
   מבחוץ: MishnaExam.hasText(item), open(item, onSend, child), summaryHtml(exam),
   renderSettings(el) להגדרות בפאנל ההורים
═══════════════════════════════════════════════ */
(function () {
  const M = window.Mishna, SR = window.SpeechRecognition || window.webkitSpeechRecognition;
  const MAXQ = 8;            // יותר שאלות מזה מתיש
  const SILENCE = 3 * 60000; // שלוש דקות בלי אף מילה: עוצרים, בלי לבדוק
  const texts = {}, attempts = {};
  const esc = s => String(s ?? '').replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);
  const many = (n, one, more) => n === 1 ? one : `${n} ${more}`;
  const tractate = i => (MISHNA_DATA.find(s => s.name === i.seder) || { masechtot: [] }).masechtot.find(m => m.name === i.masechet);
  const hasText = i => { const t = tractate(i); return !!(t && t.slug && i.mishna_num <= (t.perakim[i.perek_num - 1] || 0)); };
  async function chapters(i) {
    const slug = tractate(i).slug;
    if (!texts[slug]) { const r = await fetch(`/shared/mishna/${slug}.json`); if (!r.ok) throw new Error('text'); texts[slug] = await r.json(); }
    return texts[slug];
  }

  /* ══════════ האזנה דרך הדפדפן ══════════ */
  const FILTER = 'mishna_filter';
  const filterOn = () => localStorage.getItem(FILTER) === '1';
  let filterFailed = false; // המסנן לא עבד במכשיר הזה: ממשיכים בלעדיו עד הטעינה הבאה, בלי לשנות את הגדרת ההורה
  // כרום סוגר את הזיהוי בעצמו אחרי שקט. פותחים אותו שוב, עד שלוחצים "סיימתי".
  function listen(onLive, onDone, seed) {
    const android = /Android/i.test(navigator.userAgent), segs = seed || [];
    let fails = 0, lastWord = Date.now(), openedAt = 0, mic = null, dropped = false, rec, live = '', stopped = false, dead = false, quiet = 0, gap = segs.length > 0, error = '', timer;
    const shut = () => { if (mic) mic.close(); mic = null; };
    const blocked = () => (mic ? mic.gate.blocked : 0);
    const finish = () => { if (dead) return; dead = true; clearTimeout(timer); flush(); const b = blocked(); shut(); onDone(segs, error, { blocked: b }, stopped); };
    const drop = () => { dropped = true; filterFailed = true; shut(); };
    // תוצאה זמנית שלא נסגרה נשמרת, בביטחון לא ידוע
    const flush = () => { if (live.trim()) push([{ text: live, conf: 0 }]); live = ''; };
    const push = alts => {
      const t = alts[0].text.trim(), last = segs[segs.length - 1];
      if (!t) return;
      // כרום באנדרואיד שולח לפעמים שוב את אותו משפט כשהוא ארוך יותר
      if (last && !gap && t.startsWith(last.alts[0].text.trim()) && t.length > 6) { last.alts = alts; return; }
      segs.push({ alts, gap: gap && segs.length > 0 }); gap = false;
    };
    function open() {
      rec = new SR(); openedAt = Date.now(); rec.lang = 'he-IL'; rec.interimResults = true; rec.maxAlternatives = 5; rec.continuous = !android;
      const done = new Set(), filtered = !!mic; let got = false;
      rec.onresult = e => {
        if (dead) return;
        got = true; quiet = 0; fails = 0; lastWord = Date.now(); live = '';
        for (let i = 0; i < e.results.length; i++) {
          const r = e.results[i];
          if (!r.isFinal) live += ' ' + r[0].transcript;
          else if (!done.has(i)) { done.add(i); push(Array.from(r, a => ({ text: a.transcript, conf: a.confidence || 0 }))); }
        }
        onLive(segs.map(s => s.alts[0].text).join(' ') + ' ' + live);
      };
      rec.onerror = e => {
        if (e.error === 'no-speech' || e.error === 'aborted') return;
        if (filtered && !stopped) return drop(); // הקול המסונן לא עובד: חוזרים למיקרופון הרגיל
        // תקלה רגעית: מנסים שוב. חסימת הרשאה או שפה לא תשתנה מעצמה.
        if (!stopped && ['network', 'audio-capture'].includes(e.error) && ++fails < 4) return;
        error = e.error;
      };
      rec.onend = () => {
        if (dead) return;
        if (!got) quiet++;
        if (mic && !stopped && !segs.length && !got && quiet >= 2 && mic.gate.passed > 1500) { drop(); quiet = 0; }
        flush();
        if (stopped || error || Date.now() - lastWord > SILENCE) return finish();
        gap = true;
        const wait = fails || dropped ? 700 * Math.max(1, fails) : Date.now() - openedAt < 500 ? 400 : 0;
        dropped = false;
        setTimeout(() => { if (dead) return; if (stopped) return finish(); try { open(); } catch { finish(); } }, wait);
      };
      if (mic) { try { rec.start(mic.track); return; } catch { drop(); } }
      rec.start();
    }
    if (!filterOn() || filterFailed || !Mic.supported()) open();
    else Mic.open().then(m => { if (dead) return m.close(); mic = m; if (stopped) return finish(); open(); })
      .catch(() => { if (dead) return; if (stopped) return finish(); drop(); try { open(); } catch { finish(); } });
    return {
      stop() { if (stopped) return; stopped = true; timer = setTimeout(finish, 3000); if (!rec) return; try { rec.stop(); } catch { finish(); } },
      kill() { dead = true; clearTimeout(timer); shut(); try { rec.abort(); } catch {} }
    };
  }
  const ERR = {
    'not-allowed': 'אין גישה למיקרופון. לחצו על הסמל שליד כתובת האתר, אפשרו מיקרופון ונסו שוב.',
    'service-not-allowed': 'זיהוי הדיבור חסום בדפדפן הזה. נסו בכרום.',
    'audio-capture': 'המיקרופון לא נפתח. בדקו שהוא מחובר, ושתוכנה אחרת לא משתמשת בו.',
    network: 'זיהוי הדיבור לא הצליח להתחבר לשרת. בדקו את האינטרנט ונסו שוב.',
    'language-not-supported': 'הדפדפן הזה לא מזהה עברית. נסו בכרום.'
  };

  /* ══════════ צלילים ══════════ */
  // רכים ונמוכים, ורק כשהמיקרופון סגור, כדי שזיהוי הדיבור לא ישמע אותם. אין צליל של כישלון.
  const SOUND = 'mishna_sound';
  const Chime = (() => {
    const SCALE = [523.25, 587.33, 659.25, 783.99, 880]; // פנטטוני: כל רצף נשמע נעים
    let ctx, out;
    const on = () => localStorage.getItem(SOUND) !== '0';
    function hush() { if (!out) return; const o = out; out = null; o.gain.setTargetAtTime(0, ctx.currentTime, .02); setTimeout(() => o.disconnect(), 200); }
    function note(freq, after = 0, vol = .05, len = .5) {
      if (!on()) return;
      try {
        ctx ||= new AudioContext(); if (ctx.state === 'suspended') ctx.resume();
        if (!out) { out = ctx.createGain(); out.connect(ctx.destination); }
        const o = ctx.createOscillator(), g = ctx.createGain(), t = ctx.currentTime + after;
        o.type = 'sine'; o.frequency.value = freq;
        g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(vol, t + .03); g.gain.exponentialRampToValueAtTime(.0001, t + len);
        o.connect(g); g.connect(out); o.start(t); o.stop(t + len + .05);
      } catch { /* בלי צליל, הבחינה ממשיכה */ }
    }
    return {
      hush, step: n => note(SCALE[[0, 2, 1, 3, 2, 4][n % 6]], 0, .03, .35), arrive: () => note(783.99, 0, .04),
      result: () => [523.25, 659.25, 783.99, 1046.5].forEach((f, i) => note(f, i * .13, .05, .8))
    };
  })();

  /* ══════════ מסך הבחינה ══════════ */
  const OWL = `<svg class="mx-owl" viewBox="0 0 120 124" aria-hidden="true">
    <g class="ears"><path d="M24 40 20 8l26 16z" fill="#7C5CE0"/><path d="M96 40l4-32-26 16z" fill="#7C5CE0"/></g>
    <ellipse cx="60" cy="70" rx="46" ry="48" fill="#A78BFA"/><ellipse cx="60" cy="88" rx="29" ry="27" fill="#EFE8FF"/>
    <path d="M15 66q-11 24 9 41 9-20 0-41zM105 66q11 24-9 41-9-20 0-41z" fill="#7C5CE0"/>
    <path d="M47 82l5 5 5-5M63 82l5 5 5-5M55 94l5 5 5-5" fill="none" stroke="#C9B8F7" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"/>
    <circle cx="42" cy="52" r="19" fill="#fff"/><circle cx="78" cy="52" r="19" fill="#fff"/>
    <g class="eyes"><circle cx="44" cy="53" r="9" fill="#2D2D2D"/><circle cx="76" cy="53" r="9" fill="#2D2D2D"/><circle cx="47" cy="50" r="3" fill="#fff"/><circle cx="79" cy="50" r="3" fill="#fff"/></g>
    <path class="glad" d="M33 55q9-12 18 0M69 55q9-12 18 0" fill="none" stroke="#2D2D2D" stroke-width="5" stroke-linecap="round"/>
    <path d="M53 62h14l-7 12z" fill="#FF8C42"/><path d="M42 117v5M50 117v5M70 117v5M78 117v5" stroke="#FF8C42" stroke-width="5" stroke-linecap="round"/>
    <g class="lens"><path d="M91 67l15 17" stroke="#5B3FBF" stroke-width="8" stroke-linecap="round"/><circle cx="78" cy="52" r="21" fill="#BDEBFF" fill-opacity=".45" stroke="#5B3FBF" stroke-width="6"/></g></svg>`;

  function open(item, onSend, child) {
    const root = document.createElement('div'), title = `${item.masechet} פרק ${heNum(item.perek_num)} משנה ${heNum(item.mishna_num)}`;
    root.className = 'mx'; root.setAttribute('role', 'dialog'); root.setAttribute('aria-modal', 'true'); root.setAttribute('aria-label', 'בחינה: ' + title);
    root.innerHTML = `
      <div class="mx-top"><h2>📖 ${esc(title)}</h2><button type="button" class="mx-x" data-a="close" aria-label="סגירת הבחינה">✕</button></div>
      <div class="mx-body">
        <div data-e="stage" class="mx-stage">
          <div class="mx-talk">${OWL}<div class="mx-bubble">
            <p data-e="ask" class="mx-ask" aria-live="polite">רגע, פותחים את המשנה…</p>
            <p data-e="msg" class="mx-msg" role="alert" hidden></p>
          </div></div>
          <p data-e="full" class="mx-text" hidden></p>
          <div data-e="opts" class="mx-opts" hidden></div>
          <div data-e="path" class="mx-path" aria-hidden="true" hidden><i></i><span class="mx-kid">${avatarHtml(child)}</span><b>⭐</b></div>
          <div data-e="load" class="mx-path mx-load" role="progressbar" aria-label="בודק את מה שנאמר"><i></i><span class="mx-kid">${avatarHtml(child)}</span><b>🏁</b></div>
          <button type="button" data-a="rec" data-e="rec" class="mx-rec" disabled></button>
          <div class="mx-row">
            <button type="button" data-a="held" data-e="held" class="main" hidden>✅ סיימתי, אפשר לבדוק</button>
            <button type="button" data-a="browser" data-e="browser" hidden>🎤 לנסות בלי השירות</button>
            <button type="button" data-a="skip" data-e="skip" hidden>⏭️ דילוג</button>
            <button type="button" data-a="peek" data-e="peek"></button>
          </div>
        </div>
        <div data-e="out" class="mx-out" hidden></div>
      </div>`;
    document.body.append(root);
    const before = document.activeElement, el = {};
    root.querySelectorAll('[data-e]').forEach(e => { el[e.dataset.e] = e; });
    let words = [], chapterWords = [], st = null, session = null, held = null, closed = false, check = null;
    let ai = typeof MishnaAI !== 'undefined' ? MishnaAI.active() : null;
    const awake = setInterval(() => { if (session && typeof resetSS === 'function') resetSS(); }, 20000); // שומר המסך לא יקפוץ באמצע דקלום

    const note = t => { el.msg.textContent = t; el.msg.hidden = !t; };
    const show = (a, b) => words.slice(a, b).map(w => w.show).join(' ');
    const peek = v => { el.full.hidden = !v; el.peek.textContent = v ? '🙈 להסתיר' : '👀 להציץ במשנה'; };
    const big = (icon, label) => { el.rec.innerHTML = `<i aria-hidden="true">${icon}</i><b>${label}</b>`; };
    const WAVE = '<u></u><u></u><u></u><u></u><u></u>';
    // הדמות של הילד מתקדמת לפי מספר המילים שנשמעו, בלי להראות את התמלול
    const walk = n => el.path.style.setProperty('--p', Math.min(1, n / (words.length || 1)));
    function button() {
      root.classList.toggle('hearing', !!session); el.rec.disabled = !words.length || !canHear();
      if (session) big(WAVE, 'סיימתי'); else big('🎤', held ? 'המשך' : st && st.phase === 'check' ? 'לענות' : 'התחלה');
      el.path.hidden = !(session || held) || !!ai || !st || st.phase !== 'first';
    }
    // בזמן הבדיקה הדמות רצה לדגל. אי אפשר לדעת כמה זמן הבדיקה תיקח, ולכן היא מאטה לקראת הסוף ומגיעה רק כשיש תשובה
    function startCheck() {
      let steps = 0, nextStep = 350;
      const from = Date.now(), pace = ai ? 6000 : 900, p = v => el.load.style.setProperty('--p', v);
      const tick = () => {
        const t = Date.now() - from;
        p(.9 * (1 - Math.exp(-t / pace)));
        if (t >= nextStep) { Chime.step(steps++); nextStep = t + (t < 5000 ? 420 : 1600); } // בהמתנה ארוכה הצלילים מתמעטים
        const say = t > 15000 ? 'זה לוקח קצת יותר זמן. עוד רגע…' : t > 5000 ? 'כמעט סיימתי לבדוק…' : 'בודק מה אמרת…';
        if (el.ask.textContent !== say) el.ask.textContent = say;
      };
      check = { from, stop() { clearInterval(timer); clearTimeout(check.end); check = null; root.classList.remove('checking'); }, arrive() { clearInterval(timer); p(1); Chime.arrive(); } };
      const timer = setInterval(tick, 100);
      note(''); peek(false); p(0); tick(); root.classList.add('checking');
    }
    // לפחות שנייה, כדי שהמסך לא יהבהב, ואז הדמות מגיעה לדגל וממשיכים
    function endCheck(next) {
      const c = check;
      c.end = setTimeout(() => { c.arrive(); c.end = setTimeout(() => { c.stop(); next(); }, 450); }, Math.max(0, 1000 - (Date.now() - c.from)));
    }
    const canHear = () => window.isSecureContext && !!(ai || SR);
    function abort() { if (check) check.stop(); if (session) session.kill(); session = null; held = null; el.held.hidden = true; }
    function close() { if (closed) return; closed = true; Chime.hush(); abort(); clearInterval(awake); document.removeEventListener('keydown', onKey); root.remove(); if (before && before.focus) before.focus(); }
    const onKey = e => { if (e.key === 'Escape') close(); };
    document.addEventListener('keydown', onKey);

    function reset() {
      abort(); st = { phase: 'first', res: null, queue: [], asked: 0, k: 0 };
      attempts[item.id] = (attempts[item.id] || (item.exam && item.exam.attempts) || 0) + 1;
      el.stage.hidden = false; el.out.hidden = true; el.skip.hidden = true; el.opts.hidden = true; el.rec.hidden = false; el.peek.hidden = false; el.browser.hidden = true;
      walk(0); note(''); peek(false);
      el.ask.textContent = 'מוכנים? לוחצים על המיקרופון ואומרים את המשנה בעל פה.';
      if (!window.isSecureContext) note('המיקרופון עובד רק באתר מאובטח (https) או במחשב שעליו האפליקציה מותקנת.');
      else if (!canHear()) note('בדפדפן הזה אין זיהוי דיבור. פתחו את האפליקציה בכרום.');
      button();
    }

    function record() {
      if (check) return;
      if (session) { startCheck(); session.stop(); return; }
      Chime.hush();
      const seed = held && held.segs; held = null; el.held.hidden = true; el.browser.hidden = true;
      const asked = el.ask.innerHTML;
      note(''); peek(false);
      if (st.phase === 'first') el.ask.textContent = 'אני מקשיב. בסוף לוחצים שוב על הכפתור.';
      const onDone = (segs, err, info, byUser) => {
        if (session !== mine || closed) return;
        if (check && segs.length) return endCheck(() => done(segs, err, info, byUser));
        if (check) check.stop();
        done(segs, err, info, byUser);
      };
      const done = (segs, err, info, byUser) => {
        session = null; button(); el.ask.innerHTML = asked;
        if (!byUser && segs.length) return pause(segs, err, info);
        if (err && err.service) { note(`התמלול לא הצליח. ${err.service}`); el.browser.hidden = !SR; }
        else if (err) note(ERR[err] || 'הזיהוי הפסיק לעבוד. נסו שוב.');
        else if (!segs.length) note('לא שמעתי כלום. התקרבו למיקרופון ונסו שוב.');
        if (segs.length) take(segs, info);
      };
      const onLive = t => { if (!ai) walk(t.trim().split(/\s+/).length); };
      let mine = null;
      try { mine = session = ai ? MishnaAI.listen(onLive, onDone) : listen(onLive, onDone, seed); } catch { note('ההקלטה לא נפתחה. נסו שוב.'); }
      button();
    }
    // ההקלטה נפסקה בלי שלחצו: שומרים את מה שנאמר, ולא בודקים עד שמבקשים
    function pause(segs, err, info) {
      held = { segs, info }; el.held.hidden = false; button();
      const why = { network: 'החיבור לזיהוי הדיבור נותק', 'not-allowed': 'הגישה למיקרופון הופסקה', 'audio-capture': 'המיקרופון התנתק' }[err] || (err ? 'הזיהוי הפסיק לעבוד' : 'עברו שלוש דקות בלי דיבור');
      note(`${why}. מה שאמרת נשמר. לוחצים על "המשך" וממשיכים מהמילה האחרונה.`);
    }

    /* ── מהלך: דקלום, אחר כך שאלות על מה שלא ברור ── */
    function take(segs, info) {
      const q = st.phase === 'first' ? null : st.queue[st.k];
      if (q && q.type === 'blank') { st.res = M.answer(words, st.res, segs, q); choices(q.from, q.to, 2); st.k++; return step(); }
      const r = M.compare(q ? words.slice(q.from, q.to + 1) : words, segs, { freeEnds: !!q });
      // הסינון חסם דיבור: אולי נחסמה גם מילה שקטה של הילד, ולכן מילה חסרה היא ספק
      if (info && info.blocked > 300) r.res.forEach(x => { if (x.state === 'missing') x.state = 'unclear'; });
      if (!q) { st.res = r.res; st.phase = 'check'; st.k = 0; st.queue = M.plan(words, r.res); }
      else { st.res = M.merge(words, st.res, r, q); choices(q.from, q.to, 2); st.k++; }
      step();
    }
    // מילה שעדיין בספק עוברת לבחירה, שלא תלויה בזיהוי הדיבור
    function choices(from, to, max) {
      const d = M.doubts(st.res, from, to).filter(x => !st.res[x.from].added && !st.res[x.from].moved);
      const one = d.flatMap(x => Array.from({ length: x.to - x.from + 1 }, (_, k) => ({ type: 'choice', from: x.from + k, to: x.from + k })));
      if (one.length <= max) st.queue.splice(st.k + 1, 0, ...one);
    }
    function step() {
      while (st.k < st.queue.length && st.queue[st.k].direct && st.asked >= MAXQ) st.k++;
      if (st.k >= st.queue.length) return finish();
      const q = st.queue[st.k], whole = q.from === 0 && q.to === words.length - 1, isQ = q.type !== 'repeat';
      el.opts.hidden = q.type !== 'choice'; el.rec.hidden = q.type === 'choice';
      if (isQ) {
        if (q.direct) st.asked++;
        // מילים אחרות שבספק לא מוצגות, כדי לא לגלות תשובה של שאלה אחרת
        const word = i => ['ok', 'skip'].includes(st.res[i].state) ? esc(words[i].show) : '…';
        const near = (a, b) => Array.from({ length: Math.max(0, b - a) }, (_, k) => word(a + k)).join(' ');
        el.ask.innerHTML = `<span>${q.type === 'choice' ? 'מה אמרת כאן?' : q.to > q.from ? 'לא שמעתי טוב שתי מילים. מה חסר כאן?' : 'לא שמעתי טוב מילה. מה חסר כאן?'}</span>
          <span class="mx-line">${near(Math.max(0, q.from - 4), q.from)} <i class="mx-gap" role="img" aria-label="מילה חסרה"></i> ${near(q.to + 1, Math.min(words.length, q.to + 4))}</span>`;
        if (q.type === 'choice') choose(q);
      } else {
        const lead = show(Math.max(0, q.from - 4), q.from);
        el.ask.textContent = whole ? 'לא שמעתי מספיק טוב. ננסה שוב את כל המשנה?'
          : `לא שמעתי טוב קטע אחד. ${lead ? `מה בא אחרי ״${lead}״?` : 'איך מתחילה המשנה?'} (בערך ${q.to - q.from + 1} מילים)`;
      }
      el.skip.hidden = false;
      peek(false); el.peek.hidden = true; button();
    }
    function choose(q) {
      const { right, list } = M.options(words, st.res, q, chapterWords);
      for (let i = list.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [list[i], list[j]] = [list[j], list[i]]; }
      const answer = t => {
        for (let i = q.from; i <= q.to; i++) {
          const x = st.res[i];
          if (x.state === 'ok' || x.state === 'skip') continue;
          const far = x.far || x.kind === 'wrong';
          st.res[i] = t === right ? { ...x, state: 'ok', by: 'choice', first: x.heard, fixed: far || x.kind === 'missing', far }
            : { i, state: 'error', kind: 'wrong', heard: t && i === q.from ? t : '', forgot: !t };
        }
        st.k++; step();
      };
      el.opts.replaceChildren(...[...list, ''].map(t => {
        const b = document.createElement('button');
        b.type = 'button'; b.textContent = t || (child && child.gender === 'girl' ? '🤔 לא זוכרת' : '🤔 לא זוכר'); if (!t) b.className = 'no'; b.onclick = () => answer(t);
        return b;
      }));
    }

    /* ── תוצאה ── */
    function finish() {
      const res = M.review(M.settle(st.res)), finds = M.findings(words, res), c = M.score(words, res);
      const exam = {
        score: c.value, ok: c.ok, error: c.error, unclear: c.unclear, review: c.review, total: c.total, attempts: attempts[item.id], by: ai ? 'service' : 'browser',
        asked: res.filter(x => x.state === 'ok' && x.by).map(x => M.bare(words[x.i].show)).slice(0, 12),
        findings: finds.slice(0, 15).map(f => ({ kind: f.kind, why: f.why || '', text: M.bare(f.text), said: f.said || '', added: f.added || '', before: M.bare(f.before), flip: !!f.flip }))
      };
      el.stage.hidden = true; el.out.hidden = false;
      const [stars, cheer] = praise(exam);
      el.out.innerHTML = `
        <div class="mx-win${exam.score === null ? '' : ' happy'}">${OWL}<div class="mx-bubble"><h2>${cheer}</h2>
          ${exam.score === null ? '' : `<div class="mx-stars" role="img" aria-label="${stars} כוכבים מתוך 3">${[1, 2, 3].map(n => `<i class="${n <= stars ? 'on' : ''}">⭐</i>`).join('')}</div><p class="mx-score">הציון: <strong>${c.value}</strong></p>`}
        </div></div>
        ${fixesHtml(exam)}
        <div class="mx-row big"><button type="button" class="main" data-a="send">📨 לשלוח להורים</button><button type="button" data-a="again">🔄 לנסות שוב</button></div>
        <details class="mx-all"><summary>📖 המשנה המלאה</summary>
        <p class="mx-text">${words.map(w => { const s = res[w.i].state; return ['error', 'unclear', 'review'].includes(s) ? `<mark class="${s}">${esc(w.show)}</mark>` : esc(w.show); }).join(' ')}</p></details>`;
      el.out.querySelector('[data-a=send]').onclick = () => { close(); onSend(exam); };
      el.out.querySelector('[data-a=again]').onclick = () => { reset(); root.scrollTo(0, 0); };
      root.scrollTo(0, 0);
      if (c.value !== null) Chime.result();
      if (c.value === 100 && !c.review && typeof confetti === 'function') confetti();
    }

    root.addEventListener('click', e => {
      const b = e.target.closest('[data-a]'); if (!b) return;
      ({
        close, rec: record, peek: () => peek(el.full.hidden),
        held: () => { const h = held; held = null; el.held.hidden = true; note(''); button(); startCheck(); endCheck(() => take(h.segs, h.info)); },
        skip: () => { abort(); note(''); el.browser.hidden = true; st.k++; step(); },
        browser: () => { ai = null; el.browser.hidden = true; note(''); button(); }
      }[b.dataset.a] || (() => {}))();
    });
    root.querySelector('.mx-x').focus();
    chapters(item).then(all => {
      if (closed) return;
      const chapter = all[item.perek_num - 1], raw = chapter[item.mishna_num - 1];
      words = M.parse(raw); chapterWords = chapter.flatMap(t => M.parse(t).map(w => w.c)); el.full.textContent = raw; reset();
    }).catch(() => { el.ask.textContent = ''; note('טעינת הנוסח נכשלה. בדקו את החיבור ונסו שוב.'); });
  }

  /* ══════════ מה שהילד רואה בסוף ══════════ */
  function praise(x) {
    if (x.score === null) return [0, 'לא שמעתי מספיק טוב. זו לא טעות! ננסה שוב במקום שקט, קרוב למיקרופון?'];
    const clean = !x.error && !x.review && !x.unclear;
    return [x.score >= 95 ? 3 : x.score >= 75 ? 2 : 1, clean ? 'מושלם! 🎉' : x.score >= 90 ? 'כל הכבוד!' : x.score >= 75 ? 'יפה מאוד!' : 'התחלה טובה! עוד קצת תרגול'];
  }
  function fixesHtml(x) {
    const cards = x.findings.filter(f => !['unclear', 'review'].includes(f.kind)).map(f => {
      const T = `<b class="good">${esc(f.text)}</b>`, bad = t => `<s>${esc(t)}</s>`, place = f.before ? `<small>אחרי ״${esc(f.before)}״</small>` : '<small>בתחילת המשנה</small>';
      const body = {
        wrong: (f.said ? `<span>אמרת ${bad(f.said)}</span>` : '') + `<span>במשנה כתוב ${T}</span>`, missing: `<span>חסר כאן ${T}</span>`, forgot: `<span>כאן צריך לומר ${T}</span>`,
        moved: `<span>המקום של ${T} הוא כאן</span>`, added: `<span>אמרת גם ${bad(f.added)}</span><span>וזה לא כתוב לפני ${T}</span>`
      }[f.kind] || `<span>${T}</span>`;
      return `<li>${f.kind === 'added' ? '' : place}${body}${f.flip ? '<em>שימו לב, זה הופך את ההלכה!</em>' : ''}</li>`;
    });
    const list = k => x.findings.filter(f => f.kind === k).map(f => `״${esc(f.text)}״`).join(', ');
    const soft = [['unclear', 'לא שמעתי טוב', 'זו לא טעות.'], ['review', 'לא בטוח ששמעתי נכון', 'ההורים יחליטו.']]
      .filter(([k]) => list(k)).map(([k, a, b]) => `<p class="mx-soft">👂 ${a}: ${list(k)}. ${b}</p>`).join('');
    return (cards.length ? `<h3>${cards.length === 1 ? 'דבר אחד לתקן' : 'מה לתקן'}</h3><ul class="mx-fix">${cards.join('')}</ul>` : '') + soft;
  }

  /* ══════════ מה שההורה רואה באישור ══════════ */
  function verdict(x) {
    if (x.score === null) return 'לא נשמע מספיק כדי לתת ציון. זה לא אומר שהייתה טעות. כדאי לנסות שוב במקום שקט וקרוב למיקרופון.';
    const errs = x.findings.filter(f => !['unclear', 'review'].includes(f.kind)).length, out = [errs ? many(errs, 'טעות אחת.', 'טעויות.') : x.review ? 'אין טעויות ודאיות.' : 'לא נמצאו טעויות.'];
    if (x.unclear) out.push(many(x.unclear, 'מילה אחת לא נשמעה ברור ולא נכללה בציון.', 'מילים לא נשמעו ברור ולא נכללו בציון.'));
    if (x.review) out.push(many(x.review, 'מילה אחת מחכה להחלטת ההורה ולא נכללה בציון.', 'מילים מחכות להחלטת ההורה ולא נכללו בציון.'));
    return out.join(' ');
  }
  function describe(f) {
    const T = `<q>${esc(f.text)}</q>`, S = `<q>${esc(f.said)}</q>`, after = f.before ? ` אחרי <q>${esc(f.before)}</q>` : ' בתחילת המשנה', add = `״${esc(f.added)}״`;
    const review = {
      missing: `פעמיים לא נשמע ${T}${after}. ייתכן שזה נשכח, וייתכן שלא נשמע טוב.`, wrong: `פעמיים נשמע ${S}, ובמשנה כתוב ${T}${after}. ייתכן שזו טעות, וייתכן שלא נשמע טוב.`,
      added: `פעמיים נשמע ${add} לפני ${T}, ובמשנה זה לא כתוב.`, moved: `פעמיים נשמע ${T} שלא במקום. הוא צריך לבוא${after}.`,
      fixed: `בהתחלה נשמע ${S}, ואחר כך נאמר ${T}, כמו שכתוב${after}. ייתכן שהייתה טעות שתוקנה, וייתכן שלא נשמע טוב.`
    };
    const [head, text] = {
      wrong: ['מילה אחרת', f.said ? `נאמר ${S}, ובמשנה כתוב ${T}${after}.` : `במשנה כתוב ${T}${after}.`], missing: ['חסר', `חסר ${T}${after}.`], moved: ['סדר המילים', `${T} נאמר שלא במקום. הוא צריך לבוא${after}.`],
      forgot: ['לא זכור', `${T}${after}.`], added: ['מילה מיותרת', `נאמר ${add} לפני ${T}, ובמשנה זה לא כתוב.`],
      review: ['ההורה מחליט', review[f.why] || review.wrong], unclear: ['לא נשמע ברור', `${T}${after}. זה לא נחשב טעות.`]
    }[f.kind] || ['', T];
    return `<li class="${f.kind === 'unclear' || f.kind === 'review' ? f.kind : 'error'}"><b>${head}:</b> ${text}${f.flip ? ' <b>שימו לב, זה הופך את ההלכה.</b>' : ''}</li>`;
  }
  const findingsHtml = x => x.findings.length ? `<ul class="mx-find">${x.findings.map(describe).join('')}</ul>` : '';
  function summaryHtml(x) {
    if (!x || !Array.isArray(x.findings)) return '';
    const asked = x.asked && x.asked.length ? `<p>לא זוהה בהתחלה, והתשובה לשאלה הייתה נכונה: ${x.asked.map(w => `״${esc(w)}״`).join(', ')}.</p>` : '';
    return `<details class="mx-sum"><summary>🎤 ציון בבחינה: <strong>${x.score === null ? 'אין' : esc(x.score)}</strong>${x.review ? ' (זמני)' : ''}${x.attempts > 1 ? ` • ניסיון ${esc(x.attempts)}` : ''}</summary><p>${esc(verdict(x))}</p>${findingsHtml(x)}${asked}</details>`;
  }

  /* ══════════ הגדרות בפאנל ההורים ══════════ */
  function renderSettings(el) {
    const can = !!SR && Mic.supported();
    el.innerHTML = `
      <div class="ai-box mx-set"><h3>🎤 בחינה בעל פה</h3>
        <label class="mx-set-row"><span class="toggle-switch"><input type="checkbox" id="mxFilter" ${can && filterOn() ? 'checked' : ''} ${can ? '' : 'disabled'}><span class="toggle-slider"></span></span>
          <span><b>סינון רעשי רקע</b><br>${can ? 'מחליש קולות רחוקים מהמיקרופון. חל על המכשיר הזה בלבד, ורק עם זיהוי הדיבור של הדפדפן.' : 'לא זמין בדפדפן הזה. צריך כרום עדכני במחשב.'}</span></label>
        <label class="mx-set-row"><span class="toggle-switch"><input type="checkbox" id="mxSound" ${localStorage.getItem(SOUND) !== '0' ? 'checked' : ''}><span class="toggle-slider"></span></span>
          <span><b>צלילים עדינים</b><br>בזמן הבדיקה ובסיום. לא מתנגנים בזמן שהילד מדבר.</span></label>
        <p>את זיהוי הדיבור עושה הדפדפן. בכרום הקול נשלח בדרך כלל לשרתי גוגל. האפליקציה לא שומרת הקלטות.</p>
        <p>נוסח המשנה: תורת אמת, דרך <a href="https://www.sefaria.org/texts/Mishnah" target="_blank" rel="noopener">ספריא</a>, ברישיון <a href="https://creativecommons.org/licenses/by-nc/4.0/deed.he" target="_blank" rel="noopener">CC BY-NC</a>, לשימוש לא מסחרי.</p>
      </div>`;
    el.querySelector('#mxSound').onchange = e => localStorage.setItem(SOUND, e.target.checked ? '1' : '0');
    el.querySelector('#mxFilter').onchange = e => { filterFailed = false; localStorage.setItem(FILTER, e.target.checked ? '1' : '0'); };
  }

  window.MishnaExam = { hasText, open, summaryHtml, renderSettings };
})();
