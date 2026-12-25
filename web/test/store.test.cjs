// node --test web/test/
const test = require('node:test'), assert = require('node:assert/strict');
const { Store } = require('../js/store.js'), { Backend } = require('../js/backend.js');

// דרייב מדומה שמשותף לכמה מכשירים
function cloud() {
  const files = []; let n = 0;
  const at = id => files.find(f => f.id === id), out = f => ({ id: f.id, rev: f.rev });
  const c = {
    files, uploads: 0, failAfterUpload: false, offline: false,
    drive: () => {
      const net = fn => async (...a) => { await null; if (c.offline) throw Object.assign(new Error(), { kind: 'offline' }); return fn(...a); };
      return {
        find: net(() => (files[0] ? out(files[0]) : null)),
        meta: net(id => (at(id) ? out(at(id)) : null)),
        download: net(id => at(id).text),
        create: net(text => { const f = { id: 'f' + ++n, rev: 'r' + ++n, text }; files.push(f); return out(f); }),
        upload: net((id, text) => { c.uploads++; Object.assign(at(id), { text, rev: 'r' + ++n }); if (c.failAfterUpload) { c.failAfterUpload = false; throw Object.assign(new Error(), { kind: 'offline' }); } return at(id).rev; }),
        remove: net(id => { files.splice(files.indexOf(at(id)), 1); })
      };
    }
  };
  return c;
}
let clock = +new Date('2026-12-23T10:00:00');
function device(c) { let saved; return new Store({ disk: { load: async () => saved, save: async s => { saved = structuredClone(s); } }, drive: c.drive(), now: () => (clock += 1000) }); }
const child = { name: 'דנה', birthdate: '2016-05-01' };
const points = async s => (await s.request('/api/children'))[0].points;
const plus = (s, id, delta) => s.request(`/api/children/${id}/adjust-points`, 'POST', { delta, reason: 'x' });
async function pair() {
  const c = cloud(), a = device(c), b = device(c), kid = await a.request('/api/children', 'POST', child);
  await a.connect('u', assert.fail); await b.connect('u', assert.fail);
  return { c, a, b, id: kid.id };
}

test('מכשיר שני מקבל את נתוני הראשון', async () => { const { b } = await pair(); assert.equal((await b.request('/api/children'))[0].name, 'דנה'); });

test('שינויים במקביל משני מכשירים נשמרים שניהם', async () => {
  const { a, b, id } = await pair();
  await plus(a, id, 5); await plus(b, id, 7);
  await a.sync(); await b.sync(); await a.sync();
  assert.equal(await points(a), 12); assert.equal(await points(b), 12);
});

test('שמירה שנדרסה באותו רגע חוזרת', async () => {
  const { c, a, b, id } = await pair();
  await plus(a, id, 5); await plus(b, id, 7);
  // שניהם בודקים את הגרסה לפני שמישהו שומר
  await Promise.all([a.sync(), b.sync()]);
  for (let i = 0; i < 2; i++) { await a.sync(); await b.sync(); }
  assert.equal(await points(a), 12); assert.equal(await points(b), 12);
  assert.equal(JSON.parse(c.files[0].text).children[0].points, 12);
});

test('תשובה שאבדה אחרי שמירה לא מכפילה נקודות', async () => {
  const { c, a, id } = await pair();
  await plus(a, id, 5); c.failAfterUpload = true;
  assert.equal(await a.sync(), false); assert.equal(a.state.pending.length, 1);
  await a.sync(); assert.equal(await points(a), 5); assert.equal(a.state.pending.length, 0);
});

test('עבודה בלי אינטרנט עולה כשהחיבור חוזר', async () => {
  const { c, a, b, id } = await pair();
  c.offline = true; await plus(a, id, 3); assert.equal(await a.sync(), false); assert.equal(a.last, 'offline');
  c.offline = false; await a.sync(); await b.sync(); assert.equal(await points(b), 3);
});

test('אישור כפול משני מכשירים נותן נקודות פעם אחת', async () => {
  const { a, b, id } = await pair();
  const ch = await a.request('/api/chores', 'POST', { title: 'כלים', points: 10, location: 'מטבח', time_start: '00:00', time_end: '23:59' });
  const run = await a.request('/api/runs/start', 'POST', { child_id: id, chore_id: ch.id });
  await a.request(`/api/runs/${run.id}/finish`, 'POST'); await a.sync(); await b.sync();
  await a.request(`/api/runs/${run.id}/approve`, 'POST', { rating: 5 }); await b.request(`/api/runs/${run.id}/approve`, 'POST', { rating: 5 });
  await a.sync(); await b.sync(); await a.sync();
  assert.equal(await points(a), 10); assert.equal(await points(b), 10);
});

test('סיום בזמן בלי אינטרנט תקף גם אם מכשיר אחר סימן שפג', async () => {
  const { c, a, b, id } = await pair();
  const ch = await a.request('/api/chores', 'POST', { title: 'כלים', points: 10, location: 'מטבח', time_start: '00:00', time_end: '23:59', duration_minutes: 5 });
  const run = await a.request('/api/runs/start', 'POST', { child_id: id, chore_id: ch.id });
  await a.sync(); await b.sync();
  await a.request(`/api/runs/${run.id}/finish`, 'POST');
  clock += 10 * 60000; await plus(b, id, 1); await b.sync(); // כאן פג אצל b
  await a.sync(); assert.equal((await a.request('/api/runs/active'))[0].status, 'waiting_approval');
});

test('נתונים בשני הצדדים: ההורה בוחר', async () => {
  for (const [pick, name] of [['drive', 'דנה'], ['device', 'יוסי'], [null, 'יוסי']]) {
    const { c } = await pair(), d = device(c);
    await d.request('/api/children', 'POST', { name: 'יוסי', birthdate: '2015-01-01' });
    await d.connect('u', async () => pick);
    assert.equal((await d.request('/api/children'))[0].name, name);
    assert.equal(JSON.parse(c.files[0].text).children[0].name, pick === 'device' ? 'יוסי' : 'דנה');
    assert.equal(d.state.account, pick ? 'u' : null);
  }
});

test('נתונים של משפחה אחת לא עוברים לחשבון אחר', async () => {
  const { a } = await pair(), other = cloud();
  a.drive = other.drive(); await a.connect('other', assert.fail);
  assert.equal((await a.request('/api/children')).length, 0); assert.equal(JSON.parse(other.files[0].text).children.length, 0);
});

test('קובץ מגרסה חדשה יותר או קובץ פגום לא נדרס', async () => {
  for (const text of ['{"sync":{"v":99,"ops":[]}}', '{oops']) {
    const { c, a, id } = await pair();
    Object.assign(c.files[0], { text, rev: 'zz' }); await plus(a, id, 1);
    assert.equal(await a.sync(), false); assert.equal(c.files[0].text, text); assert.equal(a.state.pending.length, 1);
  }
});

test('טקסט שיכול לשבור את המסך מנוקה, והסיסמה לא משתנה', async () => {
  const s = device(cloud());
  await s.request('/api/import', 'POST', { children: [{ id: "a');x('", name: `<img src=x onerror='a'>&quot;`, birthdate: '2016-01-01', photo: '" onerror="x' }], chores: [], rewards: [], settings: { parent_password: `a'b<"&amp;` } });
  const [c] = await s.request('/api/children');
  assert.doesNotMatch(JSON.stringify([c.id, c.name]).slice(1, -1).replace(/^"|","|"$/g, ''), /[<>"'\\]|&[#a-z]/i); assert.equal(c.photo, null);
  await s.request('/api/auth/verify', 'POST', { password: `a'b<"&amp;` });
  assert.equal((await s.request('/api/children', 'POST', { ...child, name: "ז'אן" })).name, 'ז׳אן');
});

test('גיבוי ושחזור', async () => {
  const { a, b, id } = await pair(); await plus(a, id, 9);
  const copy = await a.request('/api/export'); assert.equal(copy.sync, undefined);
  await a.request(`/api/children/${id}`, 'DELETE'); await a.request('/api/import', 'POST', copy); await a.sync(); await b.sync();
  assert.equal(await points(b), 9);
});

test('כל משנה ברשימה קיימת בקובצי הנוסח', () => {
  const fs = require('fs'), root = __dirname + '/../../shared/', data = new Function(fs.readFileSync(root + 'js/mishna_data.js', 'utf8') + ';return MISHNA_DATA')();
  let n = 0;
  data.forEach(s => s.masechtot.forEach(m => { const t = JSON.parse(fs.readFileSync(`${root}mishna/${m.slug}.json`)); assert.deepEqual(t.map(p => p.length), m.perakim, m.name); assert.ok(t.flat().every(x => x.trim())); n += t.flat().length; }));
  assert.ok(n > 4100);
});
