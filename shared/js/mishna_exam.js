/* ═══════════════════════════════════════════════
   mishna_exam.js — בחינה בעל פה על משנה אחת
   הילד אומר, mishna_engine.js משווה לנוסח. שמיעה לבדה אף פעם לא קובעת טעות:
   שואלים את הילד, ומה שנשאר בספק מועבר להחלטת ההורה.
   מבחוץ: MishnaExam.hasText(item), open(item, onSend), summaryHtml(exam)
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
  let filterOn = localStorage.getItem('mishna_filter') === '1';
  const setFilter = v => { filterOn = v; localStorage.setItem('mishna_filter', v ? '1' : '0'); };
  // כרום סוגר את הזיהוי בעצמו אחרי שקט. פותחים אותו שוב, עד שלוחצים "סיימתי".
  function listen(onLive, onDone, seed) {
    const android = /Android/i.test(navigator.userAgent), segs = seed || [];
    let fails = 0, lastWord = Date.now(), openedAt = 0, mic = null, dropped = false, rec, live = '', stopped = false, dead = false, quiet = 0, gap = segs.length > 0, error = '', timer;
    const shut = () => { if (mic) mic.close(); mic = null; };
    const blocked = () => (mic ? mic.gate.blocked : 0);
    const finish = () => { if (dead) return; dead = true; clearTimeout(timer); flush(); const b = blocked(); shut(); onDone(segs, error, { blocked: b }, stopped); };
    const drop = () => { dropped = true; setFilter(false); shut(); };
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
    if (!(filterOn && Mic.supported())) open();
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

  /* ══════════ מסך הבחינה ══════════ */
  function open(item, onSend) {
    const root = document.createElement('div'), title = `${item.masechet} פרק ${heNum(item.perek_num)} משנה ${heNum(item.mishna_num)}`;
    root.className = 'mx'; root.setAttribute('role', 'dialog'); root.setAttribute('aria-modal', 'true'); root.setAttribute('aria-label', 'בחינה: ' + title);
    root.innerHTML = `
      <div class="mx-top"><h2>🎤 ${esc(title)}</h2><button type="button" class="mx-x" data-a="close" aria-label="סגירת הבחינה">✕</button></div>
      <div class="mx-body">
        <div data-e="stage" class="mx-stage">
          <p data-e="ask" class="mx-ask" aria-live="polite">טוען את המשנה…</p>
          <div data-e="opts" class="mx-opts" hidden></div>
          <button type="button" data-a="rec" data-e="rec" class="mx-rec" disabled>התחלה</button>
          <p data-e="live" class="mx-live"></p>
          <p data-e="msg" class="mx-msg" role="alert" hidden></p>
          <div class="mx-row">
            <button type="button" data-a="held" data-e="held" hidden>סיימתי, אפשר לבדוק</button>
            <button type="button" data-a="browser" data-e="browser" hidden>להמשיך עם זיהוי הדפדפן</button>
            <button type="button" data-a="skip" data-e="skip" hidden>דילוג</button>
            <button type="button" data-a="peek" data-e="peek">הצגת המשנה</button>
            <button type="button" data-a="filter" data-e="filter" hidden></button>
          </div>
          <p data-e="full" class="mx-text" hidden></p>
          <p data-e="where" class="mx-small"></p>
        </div>
        <div data-e="out" hidden></div>
        <p class="mx-small mx-credit">נוסח המשנה: תורת אמת, דרך <a href="https://www.sefaria.org/texts/Mishnah" target="_blank" rel="noopener">ספריא</a>, ברישיון <a href="https://creativecommons.org/licenses/by-nc/4.0/deed.he" target="_blank" rel="noopener">CC BY-NC</a>, לשימוש לא מסחרי.</p>
      </div>`;
    document.body.append(root);
    const before = document.activeElement, el = {};
    root.querySelectorAll('[data-e]').forEach(e => { el[e.dataset.e] = e; });
    let words = [], chapterWords = [], st = null, session = null, held = null, closed = false;
    let ai = typeof MishnaAI !== 'undefined' ? MishnaAI.active() : null;
    const awake = setInterval(() => { if (session && typeof resetSS === 'function') resetSS(); }, 20000); // שומר המסך לא יקפוץ באמצע דקלום

    const note = t => { el.msg.textContent = t; el.msg.hidden = !t; };
    const show = (a, b) => words.slice(a, b).map(w => w.show).join(' ');
    const peek = v => { el.full.hidden = !v; el.peek.textContent = v ? 'הסתרת המשנה' : 'הצגת המשנה'; };
    function button() {
      el.rec.classList.toggle('on', !!session); el.rec.disabled = !words.length || !canHear();
      el.rec.textContent = session ? 'סיימתי' : st && st.phase === 'check' ? 'הקלטה' : 'התחלה';
      el.filter.hidden = !!ai || !SR || !Mic.supported() || !!session; el.filter.textContent = 'סינון רעשי רקע: ' + (filterOn ? 'פועל' : 'כבוי');
    }
    const canHear = () => window.isSecureContext && !!(ai || SR);
    function setWhere() {
      el.where.textContent = !canHear() ? '' : ai ? `הקול נשלח לתמלול אל ${MishnaAI.host(ai)}, לפי הגדרת ההורה.`
        : 'את הזיהוי עושה הדפדפן. בכרום הקול נשלח בדרך כלל לשרתי גוגל. האפליקציה לא שומרת הקלטה.';
    }
    function abort() { if (session) session.kill(); session = null; held = null; el.held.hidden = true; }
    function close() { if (closed) return; closed = true; abort(); clearInterval(awake); document.removeEventListener('keydown', onKey); root.remove(); if (before && before.focus) before.focus(); }
    const onKey = e => { if (e.key === 'Escape') close(); };
    document.addEventListener('keydown', onKey);

    function reset() {
      abort(); st = { phase: 'first', res: null, queue: [], asked: 0, k: 0 };
      attempts[item.id] = (attempts[item.id] || (item.exam && item.exam.attempts) || 0) + 1;
      el.stage.hidden = false; el.out.hidden = true; el.skip.hidden = true; el.opts.hidden = true; el.rec.hidden = false; el.peek.hidden = false; el.browser.hidden = true;
      el.live.textContent = ''; note(''); peek(false); setWhere();
      el.ask.textContent = 'לוחצים על הכפתור, אומרים את המשנה בעל פה, ולוחצים שוב בסוף.';
      if (!window.isSecureContext) note('המיקרופון עובד רק באתר מאובטח (https) או במחשב שעליו האפליקציה מותקנת.');
      else if (!canHear()) note('בדפדפן הזה אין זיהוי דיבור. פתחו את האפליקציה בכרום.');
      button();
    }

    function record() {
      if (session) { el.rec.disabled = true; el.rec.textContent = 'רגע…'; session.stop(); return; }
      const seed = held && held.segs; held = null; el.held.hidden = true; el.browser.hidden = true;
      note(''); peek(false); el.live.textContent = seed ? 'ממשיכים, מקשיב…' : 'מקשיב…';
      const onDone = (segs, err, info, byUser) => {
        if (session !== mine || closed) return;
        session = null; button(); el.live.textContent = '';
        if (!byUser && segs.length) return pause(segs, err, info);
        if (err && err.service) { note(`התמלול לא הצליח. ${err.service}`); el.browser.hidden = !SR; }
        else if (err) note(ERR[err] || 'הזיהוי הפסיק לעבוד. נסו שוב.');
        else if (!segs.length) note('לא שמעתי כלום. התקרבו למיקרופון ונסו שוב.');
        if (segs.length) take(segs, info);
      };
      const onLive = t => { el.live.textContent = ai ? t : '…' + t.trim().split(/\s+/).slice(-9).join(' '); };
      let mine = null;
      try { mine = session = ai ? MishnaAI.listen(onLive, onDone) : listen(onLive, onDone, seed); } catch { note('ההקלטה לא נפתחה. נסו שוב.'); }
      button();
    }
    // ההקלטה נפסקה בלי שלחצו: שומרים את מה שנאמר, ולא בודקים עד שמבקשים
    function pause(segs, err, info) {
      held = { segs, info }; el.held.hidden = false; el.rec.textContent = 'המשך';
      const why = { network: 'החיבור לזיהוי הדיבור נותק', 'not-allowed': 'הגישה למיקרופון הופסקה', 'audio-capture': 'המיקרופון התנתק' }[err] || (err ? 'הזיהוי הפסיק לעבוד' : 'עברו שלוש דקות בלי דיבור');
      note(`${why}. מה שנאמר עד עכשיו נשמר. לחצו "המשך" והמשיכו מהמילה האחרונה.`);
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
      el.opts.hidden = q.type !== 'choice'; el.rec.hidden = q.type === 'choice'; el.live.textContent = '';
      if (isQ) {
        if (q.direct) st.asked++;
        // מילים אחרות שבספק לא מוצגות, כדי לא לגלות תשובה של שאלה אחרת
        const word = i => ['ok', 'skip'].includes(st.res[i].state) ? esc(words[i].show) : '…';
        const near = (a, b) => Array.from({ length: Math.max(0, b - a) }, (_, k) => word(a + k)).join(' ');
        el.ask.innerHTML = `<span>${q.type === 'choice' ? 'לא זיהיתי טוב. מה אמרת כאן?' : q.to > q.from ? 'לא שמעתי טוב שתי מילים. מה חסר כאן?' : 'לא שמעתי טוב מילה אחת. מה חסר כאן?'}</span>
          <span class="mx-line">${near(Math.max(0, q.from - 4), q.from)} <i class="mx-gap" role="img" aria-label="מילה חסרה"></i> ${near(q.to + 1, Math.min(words.length, q.to + 4))}</span>`;
        if (q.type === 'choice') choose(q);
      } else {
        const lead = show(Math.max(0, q.from - 4), q.from);
        el.ask.textContent = whole ? 'לא שמעתי מספיק טוב. בואו ננסה שוב את כל המשנה.'
          : `יש קטע שאני לא בטוח ששמעתי טוב. ${lead ? `מה בא אחרי: ״${lead}״?` : 'איך מתחילה המשנה?'} המשיכו משם בערך ${q.to - q.from + 1} מילים.`;
      }
      el.skip.hidden = false; el.skip.textContent = isQ ? 'דילוג על השאלה' : whole ? 'דילוג לתוצאה' : 'דילוג על הקטע';
      peek(false); el.peek.hidden = true; button();
      if (q.type === 'choice') el.filter.hidden = true;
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
        b.type = 'button'; b.textContent = t || 'לא זוכר'; if (!t) b.className = 'no'; b.onclick = () => answer(t);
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
      el.out.innerHTML = `
        <div class="mx-score"><strong>${c.value ?? '?'}</strong><p>${esc(verdict(exam))}</p></div>
        ${findingsHtml(exam)}
        <h3>המשנה המלאה</h3>
        <p class="mx-text">${words.map(w => { const s = res[w.i].state; return ['error', 'unclear', 'review'].includes(s) ? `<mark class="${s}">${esc(w.show)}</mark>` : esc(w.show); }).join(' ')}</p>
        <div class="mx-row"><button type="button" class="main" data-a="send">📨 שליחה להורה לאישור</button><button type="button" data-a="again">🔄 ניסיון נוסף</button></div>`;
      el.out.querySelector('[data-a=send]').onclick = () => { close(); onSend(exam); };
      el.out.querySelector('[data-a=again]').onclick = () => { reset(); root.scrollTo(0, 0); };
      root.scrollTo(0, 0);
      if (c.value === 100 && !c.review && typeof confetti === 'function') confetti();
    }

    root.addEventListener('click', e => {
      const b = e.target.closest('[data-a]'); if (!b) return;
      ({
        close, rec: record, peek: () => peek(el.full.hidden),
        held: () => { const h = held; held = null; el.held.hidden = true; note(''); button(); take(h.segs, h.info); },
        skip: () => { abort(); note(''); el.browser.hidden = true; st.k++; step(); },
        filter: () => { setFilter(!filterOn); button(); },
        browser: () => { ai = null; el.browser.hidden = true; note(''); setWhere(); button(); }
      }[b.dataset.a] || (() => {}))();
    });
    root.querySelector('.mx-x').focus();
    chapters(item).then(all => {
      if (closed) return;
      const chapter = all[item.perek_num - 1], raw = chapter[item.mishna_num - 1];
      words = M.parse(raw); chapterWords = chapter.flatMap(t => M.parse(t).map(w => w.c)); el.full.textContent = raw; reset();
    }).catch(() => { el.ask.textContent = ''; note('טעינת הנוסח נכשלה. בדקו את החיבור ונסו שוב.'); });
  }

  /* ══════════ ניסוח, משותף לילד ולהורה ══════════ */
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

  window.MishnaExam = { hasText, open, summaryHtml };
})();
