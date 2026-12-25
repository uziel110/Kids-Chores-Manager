// סינון לפני הזיהוי: ניקוי רעש של הדפדפן, ושער שמעביר רק את הקול הקרוב והחזק.
// זה לא מזהה מי מדבר. אדם אחר שמדבר חזק וקרוב כמו הילד עדיין יישמע.
(function (root) {
  const NEAR_DB = 15, FLOOR_DB = 8, HOLD = 700, LOOK = 0.25, CLOSED = 0.03;

  // ההחלטה של השער, בלי תלות באודיו. מקבל עוצמה בדציבלים כל dt מילישניות.
  function makeGate() {
    const g = { open: false, voice: -100, floor: -60, hold: 0, blocked: 0, passed: 0 };
    g.step = (db, dt) => {
      db = Math.max(db, -100);
      // רצפת הרעש יורדת מהר ועולה לאט
      g.floor += (db - g.floor) * (db < g.floor ? 0.2 : 0.002 * dt / 20);
      const speech = db > g.floor + FLOOR_DB && db > -58;
      if (speech && db > g.voice) g.voice += (db - g.voice) * (g.voice < -90 ? 1 : 0.3);
      else g.voice = Math.max(-100, g.voice - (g.open ? 0.5 : 1) * dt / 1000);
      if (speech && db > g.voice - NEAR_DB) { g.open = true; g.hold = HOLD; }
      else if ((g.hold -= dt) <= 0) g.open = false;
      if (g.open) g.passed += dt; else if (speech) g.blocked += dt; // דיבור רחוק שנחסם
      return g.open;
    };
    return g;
  }

  async function open() {
    const raw = await navigator.mediaDevices.getUserMedia({ audio: { noiseSuppression: true, echoCancellation: true, autoGainControl: false, voiceIsolation: true, channelCount: 1 } });
    const ctx = new AudioContext(), src = ctx.createMediaStreamSource(raw);
    const hp = ctx.createBiquadFilter(), an = ctx.createAnalyser(), delay = ctx.createDelay(1), gain = ctx.createGain(), out = ctx.createMediaStreamDestination();
    hp.type = 'highpass'; hp.frequency.value = 90; an.fftSize = 1024; delay.delayTime.value = LOOK; gain.gain.value = CLOSED;
    src.connect(hp); hp.connect(an); hp.connect(delay); delay.connect(gain); gain.connect(out);
    if (ctx.state === 'suspended') await ctx.resume();
    const buf = new Float32Array(an.fftSize), gate = makeGate();
    let last = performance.now(), was = false;
    const timer = setInterval(() => {
      const now = performance.now(), dt = now - last; last = now;
      an.getFloatTimeDomainData(buf);
      let s = 0; for (const x of buf) s += x * x;
      const on = gate.step(10 * Math.log10(s / buf.length + 1e-10), dt);
      if (on !== was) { gain.gain.setTargetAtTime(on ? 1 : CLOSED, ctx.currentTime, on ? 0.01 : 0.06); was = on; }
    }, 20);
    return { track: out.stream.getAudioTracks()[0], stream: out.stream, gate, close() { clearInterval(timer); raw.getTracks().forEach(t => t.stop()); ctx.close().catch(() => {}); } };
  }

  // כרום ואדג' במחשב מקבלים ערוץ קול מסונן מגרסה 135. בטלפון ובספארי הזיהוי שומע ישר מהמיקרופון.
  function supported() {
    const ua = navigator.userAgent, v = /Chrome\/(\d+)/.exec(ua);
    return !!v && +v[1] >= 135 && !/Android|Mobile/i.test(ua) && !!(navigator.mediaDevices && navigator.mediaDevices.getUserMedia);
  }
  root.Mic = { makeGate, open, supported };
})(typeof module !== 'undefined' ? module.exports : window);
