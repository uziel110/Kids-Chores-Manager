/* ═══════════════════════════════════════════════
   mishna_ai.js — שירות זיהוי דיבור לבחירת ההורה (לא חובה)
   כל שירות שתומך במבנה הנפוץ של OpenAI: כתובת, מפתח ושם מודל.
   השירות רק מתמלל. הנוסח הנכון לא נשלח אליו, כדי שלא "יתקן" טעויות,
   ומי שמשווה למשנה הוא mishna_engine.js.
   המפתח נשמר רק בדפדפן הזה: לא בנתוני המשפחה, לא בגיבוי ולא בדרייב.
═══════════════════════════════════════════════ */
(function () {
  const KEY = 'mishna_ai';
  const PROMPT = 'תמלל בעברית את ההקלטה, מילה במילה, בדיוק כפי שנאמר. ילד מדקלם משנה בעל פה וייתכן שהוא טועה. '
    + 'אל תתקן, אל תשלים מהזיכרון ואל תוסיף מילים שלא נשמעו. במקום מילה שלא נשמעה ברור כתוב [?]. החזר רק את התמלול.';

  function load() { try { return JSON.parse(localStorage.getItem(KEY)) || null; } catch { return null; } }
  const active = () => { const c = load(); return c && c.on ? c : null; };
  function checkUrl(s) {
    let u;
    try { u = new URL(s); } catch { throw new Error('הכתובת לא תקינה'); }
    if (u.protocol !== 'https:' && !(u.protocol === 'http:' && ['localhost', '127.0.0.1'].includes(u.hostname))) throw new Error('הכתובת צריכה להתחיל ב-https');
    return u.href.replace(/\/+$/, '');
  }
  const host = c => { try { return new URL(c.url).host; } catch { return ''; } };

  /* ── הקלטה ── */
  async function toWav(blob) {
    const ctx = new AudioContext();
    let audio;
    try { audio = await ctx.decodeAudioData(await blob.arrayBuffer()); } finally { ctx.close(); }
    const off = new OfflineAudioContext(1, Math.max(1, Math.ceil(audio.duration * 16000)), 16000), src = off.createBufferSource();
    src.buffer = audio; src.connect(off.destination); src.start();
    return wav((await off.startRendering()).getChannelData(0));
  }
  function wav(samples) {
    const v = new DataView(new ArrayBuffer(44 + samples.length * 2)), str = (o, s) => [...s].forEach((c, i) => v.setUint8(o + i, c.charCodeAt(0)));
    str(0, 'RIFF'); v.setUint32(4, 36 + samples.length * 2, true); str(8, 'WAVEfmt '); v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true);
    v.setUint32(24, 16000, true); v.setUint32(28, 32000, true); v.setUint16(32, 2, true); v.setUint16(34, 16, true); str(36, 'data'); v.setUint32(40, samples.length * 2, true);
    samples.forEach((x, i) => v.setInt16(44 + i * 2, Math.max(-1, Math.min(1, x)) * 32767, true));
    return new Blob([v], { type: 'audio/wav' });
  }
  const base64 = blob => new Promise((ok, no) => { const r = new FileReader(); r.onload = () => ok(r.result.split(',')[1]); r.onerror = no; r.readAsDataURL(blob); });

  /* ── פנייה לשירות ── */
  async function transcribe(blob, cfg) {
    const url = checkUrl(cfg.url), headers = cfg.key ? { Authorization: 'Bearer ' + cfg.key } : {};
    let path, body;
    if (cfg.kind === 'chat') {
      path = '/chat/completions'; headers['Content-Type'] = 'application/json';
      body = JSON.stringify({ model: cfg.model, messages: [{ role: 'user', content: [{ type: 'text', text: PROMPT }, { type: 'input_audio', input_audio: { data: await base64(blob), format: 'wav' } }] }] });
    } else {
      path = '/audio/transcriptions'; body = new FormData();
      body.append('file', blob, 'mishna.wav'); body.append('model', cfg.model); body.append('language', 'he'); body.append('response_format', 'json');
    }
    let res;
    try { res = await fetch(url + path, { method: 'POST', headers, body, signal: AbortSignal.timeout(90000), credentials: 'omit', referrerPolicy: 'no-referrer' }); }
    catch (e) { throw new Error(e.name === 'TimeoutError' ? 'השירות לא ענה בזמן.' : 'אין תשובה מהשירות. ייתכן שהכתובת שגויה, או שהשירות לא מאפשר פנייה מאתר אינטרנט.'); }
    if (!res.ok) {
      const why = { 401: 'המפתח לא התקבל', 403: 'אין הרשאה', 404: 'הכתובת או שם המודל לא נמצאו', 413: 'ההקלטה ארוכה מדי', 429: 'נגמרה המכסה, או שהיו יותר מדי פניות' }[res.status] || 'השירות החזיר שגיאה';
      throw new Error(`${why} (${res.status}).`);
    }
    const j = await res.json().catch(() => ({}));
    let text = cfg.kind === 'chat' ? j.choices?.[0]?.message?.content : j.text;
    if (Array.isArray(text)) text = text.map(p => p.text || '').join(' ');
    if (typeof text !== 'string') throw new Error('השירות ענה במבנה לא מוכר. ייתכן שסוג החיבור לא מתאים למודל.');
    return text;
  }
  // מקום שלא נשמע הופך לרווח בהאזנה, ומילה שחסרה שם נחשבת ספק ולא טעות
  const segments = text => text.split(/\[\?\]/).map((t, i) => ({ alts: [{ text: t.trim(), conf: 0 }], gap: i > 0 })).filter(s => s.alts[0].text);

  // אותו ממשק כמו ההאזנה של הדפדפן: stop() מסיים ובודק, kill() מבטל
  const LIMIT = 5 * 60000;
  function listen(onLive, onDone) {
    const cfg = active(), chunks = [];
    let stream, rec, dead = false, stopped = false, timer;
    const release = () => { clearTimeout(timer); if (stream) stream.getTracks().forEach(t => t.stop()); };
    const end = (segs, err) => { if (dead) return; dead = true; release(); onDone(segs, err, {}, true); };
    navigator.mediaDevices.getUserMedia({ audio: { noiseSuppression: true, echoCancellation: true } }).then(s => {
      stream = s;
      if (dead) return release();
      if (stopped) return end([], '');
      rec = new MediaRecorder(s);
      rec.ondataavailable = e => { if (e.data.size) chunks.push(e.data); };
      rec.onstop = async () => {
        release();
        if (dead) return;
        onLive('מתמלל…');
        try { end(segments(await transcribe(await toWav(new Blob(chunks, { type: rec.mimeType })), cfg)), ''); }
        catch (e) { end([], { service: e.message || 'התמלול נכשל' }); }
      };
      rec.start(1000); onLive('מקליט…');
      timer = setTimeout(() => api.stop(), LIMIT);
    }).catch(e => end([], e.name === 'NotFoundError' ? 'audio-capture' : 'not-allowed'));
    const api = {
      stop() { if (stopped) return; stopped = true; clearTimeout(timer); if (rec && rec.state !== 'inactive') rec.stop(); },
      kill() { dead = true; if (rec && rec.state !== 'inactive') rec.stop(); release(); }
    };
    return api;
  }

  /* ── הגדרות בפאנל ההורים ── */
  function renderSettings(el) {
    const c = load() || { on: false, url: '', key: '', model: '', kind: 'transcribe' };
    el.innerHTML = `
      <details class="ai-box" ${c.on ? 'open' : ''}>
        <summary>🔌 זיהוי דיבור דרך שירות אחר ${c.on ? '<b class="ai-on">פעיל</b>' : '(לא חובה)'}</summary>
        <p>בלי הגדרה, הבחינה משתמשת בזיהוי הדיבור של הדפדפן. אם יש לכם מפתח API של שירות שמתמלל עברית, אפשר לחבר אותו כאן.</p>
        <p>מתאים לשירות שמקבל הקלטה במבנה הנפוץ של OpenAI. מודל שמקבל רק טקסט לא יתאים.</p>
        <div class="fg"><label for="aiKind">סוג החיבור</label><select id="aiKind">
          <option value="transcribe">מודל תמלול (audio/transcriptions)</option>
          <option value="chat">מודל שיחה שמקבל קול (chat/completions)</option></select></div>
        <div class="fg"><label for="aiUrl">כתובת השירות</label><input type="url" id="aiUrl" dir="ltr" placeholder="https://api.example.com/v1"></div>
        <div class="fg"><label for="aiModel">שם המודל</label><input type="text" id="aiModel" dir="ltr" autocomplete="off"></div>
        <div class="fg"><label for="aiKey">מפתח API</label><input type="password" id="aiKey" dir="ltr" autocomplete="off"></div>
        <label class="ai-ok"><input type="checkbox" id="aiOk"><span>ההקלטה של הילד תישלח לשירות הזה. בדקתי שתנאי השימוש שלו מתירים שימוש עם ילדים, ואני מאשר/ת.</span></label>
        <div class="ai-row"><button type="button" class="btn-primary" id="aiSave">בדיקה ושמירה</button><button type="button" class="btn-secondary" id="aiOff">כיבוי ומחיקת המפתח</button></div>
        <p class="ai-msg" id="aiMsg" role="status"></p>
        <p class="ai-note">המפתח נשמר רק בדפדפן הזה. הוא לא נכנס לגיבוי ולא לגוגל דרייב, ולכן בכל מכשיר מגדירים אותו בנפרד.</p>
      </details>`;
    const $ = id => el.querySelector('#' + id), msg = t => { $('aiMsg').textContent = t; };
    $('aiKind').value = c.kind; $('aiUrl').value = c.url; $('aiModel').value = c.model; $('aiKey').value = c.key; $('aiOk').checked = c.on;
    $('aiOff').hidden = !c.on;
    $('aiSave').onclick = async () => {
      const next = { on: true, kind: $('aiKind').value, url: $('aiUrl').value.trim(), model: $('aiModel').value.trim(), key: $('aiKey').value.trim() };
      if (!next.url || !next.model) return msg('חסרה כתובת או שם מודל.');
      if (!$('aiOk').checked) return msg('צריך לאשר את שליחת ההקלטה לפני שמפעילים.');
      msg('בודק את החיבור…'); $('aiSave').disabled = true;
      try {
        next.url = checkUrl(next.url);
        await transcribe(wav(new Float32Array(16000)), next); // שנייה של שקט, לא הקלטה אמיתית
        localStorage.setItem(KEY, JSON.stringify(next));
        renderSettings(el); el.querySelector('#aiMsg').textContent = '✅ החיבור עובד ונשמר.';
      } catch (e) { msg('לא נשמר. ' + e.message); $('aiSave').disabled = false; }
    };
    $('aiOff').onclick = () => { localStorage.removeItem(KEY); renderSettings(el); };
  }

  window.MishnaAI = { active, host, listen, renderSettings, segments, transcribe };
})();
