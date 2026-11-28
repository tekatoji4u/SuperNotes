// End-to-end test of the sync logic in two "devices" against an in-memory mock of Supabase.
const { chromium } = require('playwright');
const http = require('http'), fs = require('fs'), path = require('path');
const SITE = path.join(__dirname, '..');
const srv = http.createServer((q, r) => {
  const f = path.join(SITE, q.url === '/' ? 'index.html' : q.url.split('?')[0]);
  if (!fs.existsSync(f)) { r.writeHead(404); return r.end(); }
  r.writeHead(200, { 'Content-Type': f.endsWith('.html') ? 'text/html; charset=utf-8' : 'application/octet-stream' }); r.end(fs.readFileSync(f));
}).listen(8765);

const { handle, db, users } = require('./mock.js');
const sleep = ms => new Promise(r => setTimeout(r, ms));
let fails = 0; const check = (c, m) => { console.log((c ? 'PASS ' : 'FAIL ') + m); if (!c) fails++; };
async function device(browser, name) {
  const ctx = await browser.newContext({ viewport: { width: 1200, height: 800 } });
  await ctx.route('https://quxwqixsjorjcbmmtill.supabase.co/**', handle);
  const p = await ctx.newPage(); p.on('pageerror', e => { console.log(name, 'PAGEERROR', e.message); fails++; });
  await p.goto('http://localhost:8765/');
  await p.waitForSelector('#nameIn'); await p.fill('#nameIn', name); await p.click('#nSave');
  return { ctx, p };
}
async function login(p, email, pw) {
  await p.click('#cloudBtn'); await p.fill('#cEmail', email); await p.fill('#cPw', pw); await p.click('#cIn');
  await sleep(1200);
}
const sync = p => p.evaluate(() => window.__sn.cloudSync(true)).then(() => sleep(300));
const st = p => p.evaluate(() => ({ status: window.__sn.cloud.status, notes: window.__sn.state.data.notes.map(n => n.title + '|' + n.content), trash: window.__sn.state.data.trash.length, remote: window.__sn.cloud.remote.map(n => n.title), chip: document.querySelector('#cloudBtn .txt').textContent }));

(async () => {
  const browser = await chromium.launch();
  const d1 = await device(browser, 'May1'), d2 = await device(browser, 'May2');
  // local note before login gets uploaded on first login
  await d1.p.click('#newNoteBtn'); await d1.p.fill('#titleInput', 'Ghi chu 1'); await d1.p.fill('#contentInput', 'noi dung goc');
  await sleep(400);
  await login(d1.p, 'a@x.com', 'pw-a-12345');
  let s1 = await st(d1.p); check(s1.status === 'ok', 'device1 logged in & synced: ' + s1.chip);
  check(db.notes.length === 1 && db.notes[0].content === 'noi dung goc', 'local note uploaded on first login');
  check(db.profiles.length === 1 && db.profiles[0].display_name === 'May1', 'profile uploaded');

  await login(d2.p, 'a@x.com', 'pw-a-12345');
  let s2 = await st(d2.p); check(s2.notes.includes('Ghi chu 1|noi dung goc'), 'device2 pulled note: ' + JSON.stringify(s2.notes));

  // conflict: d2 edits offline, d1 edits later online
  await d2.ctx.setOffline(true);
  await d2.p.click('.note-card'); await d2.p.fill('#contentInput', 'sua tu may 2'); await sleep(3500);
  s2 = await st(d2.p); check(s2.status === 'offline', 'device2 offline status: ' + s2.chip);
  await sleep(50);
  await d1.p.click('.note-card'); await d1.p.fill('#contentInput', 'sua tu may 1'); await sleep(300); await sync(d1.p);
  check(db.notes[0].content === 'sua tu may 1', 'device1 edit pushed');
  await d2.ctx.setOffline(false); await d2.p.evaluate(() => window.dispatchEvent(new Event('online'))); await sleep(800); await sync(d2.p);
  s2 = await st(d2.p);
  check(s2.notes.includes('Ghi chu 1|sua tu may 1'), 'conflict: later edit (device1) wins on device2: ' + JSON.stringify(s2.notes));
  check(db.versions.some(v => v.snapshot.content === 'sua tu may 2'), 'conflict: losing version stored in history');
  check(db.notes[0].content === 'sua tu may 1', 'server keeps the winner');

  // new note on d2 → d1
  await d2.p.click('#newNoteBtn'); await d2.p.fill('#titleInput', 'Ghi chu 2'); await sleep(300); await sync(d2.p); await sync(d1.p);
  s1 = await st(d1.p); check(s1.notes.some(x => x.startsWith('Ghi chu 2')), 'note created on device2 appears on device1');

  // trash + purge on d1 → d2
  await d1.p.evaluate(() => { const d = window.__sn.state.data; const n = d.notes.find(x => x.title === 'Ghi chu 2'); d.notes.splice(d.notes.indexOf(n), 1); n.deletedAt = new Date().toISOString(); d.trash.unshift(n); });
  await sync(d1.p); await sync(d2.p); s2 = await st(d2.p);
  check(s2.trash === 1 && !s2.notes.some(x => x.startsWith('Ghi chu 2')), 'trash moves to device2');
  await d1.p.evaluate(() => { window.__sn.state.data.trash = []; });
  await sync(d1.p); await sync(d2.p); s2 = await st(d2.p);
  check(s2.trash === 0, 'permanent delete propagates (tombstone)');
  check(db.notes.find(n => n.title === '' && n.purged), 'server row is a tombstone');

  // user B shares a note → A sees read-only
  const d3 = await device(browser, 'Ban B');
  await login(d3.p, 'b@x.com', 'pw-b-12345');
  await d3.p.click('#newNoteBtn'); await d3.p.fill('#titleInput', 'Chia se cua B'); await d3.p.click('#shareBtn'); await sleep(300); await sync(d3.p);
  await d3.p.click('#newNoteBtn'); await d3.p.fill('#titleInput', 'Rieng cua B'); await sleep(300); await sync(d3.p);
  await sync(d1.p); s1 = await st(d1.p);
  check(s1.remote.length === 1 && s1.remote[0] === 'Chia se cua B', 'A sees only B\'s shared note: ' + JSON.stringify(s1.remote));
  await d1.p.click('#viewShared'); await d1.p.click('.note-card');
  const ro = await d1.p.evaluate(() => !!document.querySelector('#editorCol .content-input[readonly]') && !document.querySelector('#deleteBtn'));
  check(ro, 'shared note from B is read-only for A');
  await d1.p.screenshot({ path: path.join(require('os').tmpdir(), 'shot-shared.png') });

  // non-member
  const d4 = await device(browser, 'C');
  await login(d4.p, 'c@x.com', 'pw-c-12345'); const s4 = await st(d4.p);
  check(s4.status === 'notMember', 'non-member blocked: ' + s4.chip);
  // wrong password
  const d5 = await device(browser, 'D');
  await d5.p.click('#cloudBtn'); await d5.p.fill('#cEmail', 'a@x.com'); await d5.p.fill('#cPw', 'sai'); await d5.p.click('#cIn'); await sleep(500);
  check((await d5.p.textContent('#cErr')).includes('Sai email'), 'wrong password message');

  // history modal
  await d2.p.click('#viewAll'); await d2.p.click('.note-card'); await d2.p.click('#historyBtn'); await sleep(500);
  check((await d2.p.textContent('.modal')).includes('sua tu may 2'), 'history modal lists losing version');
  await d2.p.screenshot({ path: path.join(require('os').tmpdir(), 'shot-history.png') });
  // reload keeps session
  await d2.p.reload(); await sleep(1500); s2 = await st(d2.p); check(s2.status === 'ok', 'session survives reload: ' + s2.chip);
  // mobile
  const m = await browser.newContext({ ...require('playwright').devices['iPhone 13'] }); await m.route('https://quxwqixsjorjcbmmtill.supabase.co/**', handle);
  const mp = await m.newPage(); await mp.goto('http://localhost:8765/'); await mp.fill('#nameIn', 'iPhone'); await mp.click('#nSave');
  await mp.click('#cloudBtn'); await sleep(200); await mp.screenshot({ path: path.join(require('os').tmpdir(), 'shot-mobile.png') });
  await browser.close(); srv.close();
  console.log(fails ? fails + ' FAILED' : 'ALL PASSED');
})().catch(e => { console.error(e); process.exit(1); });
