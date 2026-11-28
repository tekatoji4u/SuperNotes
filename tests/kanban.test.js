// Kanban: create, drag (mouse + touch), share, sync between users, unshare, delete — against the Supabase mock.
const { chromium, devices } = require('playwright');
const http = require('http'), fs = require('fs'), path = require('path');
const { handle, db, users } = require('./mock.js');
users['a@x.com'].name = 'Anh A'; users['b@x.com'].name = 'Bạn B';
const SITE = path.join(__dirname, '..');
const srv = http.createServer((q, r) => {
  const f = path.join(SITE, q.url === '/' ? 'index.html' : q.url.split('?')[0]);
  if (!fs.existsSync(f)) { r.writeHead(404); return r.end(); }
  r.writeHead(200, { 'Content-Type': f.endsWith('.html') ? 'text/html; charset=utf-8' : 'application/octet-stream' }); r.end(fs.readFileSync(f));
}).listen(8766);
const URL0 = 'http://localhost:8766/';
const sleep = ms => new Promise(r => setTimeout(r, ms));
let fails = 0; const check = (c, m) => { console.log((c ? 'PASS ' : 'FAIL ') + m); if (!c) fails++; };
async function device(browser, name, opts) {
  const ctx = await browser.newContext(opts || { viewport: { width: 1280, height: 800 } });
  await ctx.route('https://quxwqixsjorjcbmmtill.supabase.co/**', handle);
  const p = await ctx.newPage(); p.on('pageerror', e => { console.log(name, 'PAGEERROR', e.message); fails++; });
  await p.goto(URL0); await p.waitForSelector('#nameIn'); await p.fill('#nameIn', name); await p.click('#nSave'); await sleep(300);
  return { ctx, p };
}
async function login(p, email, pw) { await p.click('#cloudBtn'); await p.fill('#cEmail', email); await p.fill('#cPw', pw); await p.click('#cIn'); await sleep(1500); }
const sync = p => p.evaluate(() => window.__sn.cloudSync(true)).then(() => sleep(400));
const cols = p => p.evaluate(() => Array.from(document.querySelectorAll('.kb-col')).map(c => Array.from(c.querySelectorAll('.kb-card-title')).map(t => t.textContent)));
async function mouseDrag(p, cardText, colIdx, beforeText) {
  const card = p.locator('.kb-card', { hasText: cardText }).first(); const b = await card.boundingBox();
  const col = p.locator('.kb-col').nth(colIdx); let target;
  if (beforeText) { const t = await col.locator('.kb-card', { hasText: beforeText }).boundingBox(); target = { x: t.x + t.width / 2, y: t.y + 5 }; }
  else { const c = await col.locator('.kb-cards').boundingBox(); target = { x: c.x + c.width / 2, y: c.y + c.height - 5 }; }
  await p.mouse.move(b.x + 20, b.y + 10); await p.mouse.down();
  for (let i = 1; i <= 12; i++) { await p.mouse.move(b.x + 20 + (target.x - b.x - 20) * i / 12, b.y + 10 + (target.y - b.y - 10) * i / 12); await sleep(16); }
  await p.mouse.up(); await sleep(200);
}

(async () => {
  const browser = await chromium.launch();
  const A = await device(browser, 'Anh A');
  await A.p.click('#viewKanban');
  check(await A.p.isVisible('.kb-empty'), 'empty state shown');
  await A.p.click('[data-kb="newBoard"]'); await A.p.fill('#kbIn', 'Dự án X'); await A.p.click('#kbOk'); await sleep(200);
  check((await cols(A.p)).length === 3, 'new board has 3 default columns');
  await A.p.click('.kb-col:nth-child(1) .kb-add');
  for (const t of ['Việc 1', 'Việc 2', 'Việc 3']) { await A.p.fill('.kb-quick textarea', t); await A.p.keyboard.press('Enter'); await sleep(60); }
  await A.p.click('.kb-quick .ghost-btn');
  check(JSON.stringify((await cols(A.p))[0]) === '["Việc 1","Việc 2","Việc 3"]', 'quick add 3 cards');
  await mouseDrag(A.p, 'Việc 1', 1);
  let c = await cols(A.p); check(c[1][0] === 'Việc 1' && c[0].length === 2, 'mouse drag to column 2: ' + JSON.stringify(c));
  await mouseDrag(A.p, 'Việc 3', 0, 'Việc 2');
  c = await cols(A.p); check(JSON.stringify(c[0]) === '["Việc 3","Việc 2"]', 'reorder within column: ' + JSON.stringify(c[0]));
  await A.p.reload(); await sleep(800); await A.p.click('#viewKanban');
  c = await cols(A.p); check(JSON.stringify(c) === '[["Việc 3","Việc 2"],["Việc 1"],[]]', 'order survives reload (offline, not logged in)');

  // column edit + card edit
  await A.p.click('.kb-col:nth-child(3) [data-kbcol]'); await A.p.fill('#kbIn', 'Xong'); await A.p.click('#kbSw .swatch:nth-child(7)'); await A.p.click('#kbOk');
  check((await A.p.textContent('.kb-col:nth-child(3) .kb-col-name')) === 'Xong', 'rename column');
  await A.p.click('[data-kb="addCol"]'); await A.p.fill('#kbIn', 'Chờ duyệt'); await A.p.click('#kbOk');
  check((await cols(A.p)).length === 4, 'add column');

  await login(A.p, 'a@x.com', 'pw-a-12345');
  check(db.boards.length === 1 && db.cards.length === 3, 'board + cards uploaded on login (' + db.boards.length + ', ' + db.cards.length + ')');
  await A.p.click('.kb-card:has-text("Việc 2")');
  await A.p.selectOption('#kcWho', 'b@x.com'); await A.p.fill('#kcDue', '2026-11-30'); await A.p.click('#kbSw .swatch:nth-child(4)'); await A.p.fill('#kcDesc', 'Mô tả chi tiết');
  await A.p.click('#kcOk'); await sync(A.p);
  const v2 = db.cards.find(x => x.title === 'Việc 2');
  check(v2.assignee_email === 'b@x.com' && v2.due_date === '2026-11-30' && v2.color && v2.description === 'Mô tả chi tiết', 'card edit synced (assignee, due, color, description)');

  // B can't see private board
  const B = await device(browser, 'Bạn B'); await login(B.p, 'b@x.com', 'pw-b-12345'); await B.p.click('#viewKanban');
  check(await B.p.isVisible('.kb-empty'), 'private board hidden from B');
  // share with B
  await A.p.click('[data-kb="share"]'); await A.p.check('input[name=kbVis][value=members]'); await A.p.check('#kbPick input[value="b@x.com"]'); await A.p.click('#kbOk'); await sync(A.p);
  check(db.boards[0].visibility === 'members' && db.boards[0].shared_with.includes('b@x.com'), 'share saved to server');
  await sync(B.p);
  c = await cols(B.p); check(JSON.stringify(c) === '[["Việc 3","Việc 2"],["Việc 1"],[],[]]', 'B sees shared board: ' + JSON.stringify(c));
  check(!(await B.p.isVisible('[data-kb="share"]')) && !(await B.p.isVisible('[data-kbcol]')), 'B cannot change board settings');
  await B.p.screenshot({ path: path.join(require('os').tmpdir(), 'shot-kanban-b.png') });
  await mouseDrag(B.p, 'Việc 2', 2); await sync(B.p); await sync(A.p);
  c = await cols(A.p); check(c[2][0] === 'Việc 2', 'B moves card → A sees it: ' + JSON.stringify(c));
  // B adds a card; A deletes one
  await B.p.click('.kb-col:nth-child(1) .kb-add'); await B.p.fill('.kb-quick textarea', 'Việc của B'); await B.p.keyboard.press('Enter'); await B.p.click('.kb-quick .ghost-btn');
  await sync(B.p); await sync(A.p);
  check((await cols(A.p))[0].includes('Việc của B'), 'card added by B appears for A');
  await A.p.click('.kb-card:has-text("Việc 3")'); await A.p.click('#kcDel'); await sync(A.p); await sync(B.p);
  check(!(await cols(B.p)).flat().includes('Việc 3'), 'card deleted by A disappears for B');
  // conflict: both edit same card, later wins
  await A.p.evaluate(() => { const k = window.__sn.kb.cards.find(c => c.title === 'Việc 1'); k.title = 'Việc 1 (A sửa)'; k.updatedAt = new Date(Date.now() - 1000).toISOString(); });
  await B.p.evaluate(() => { const k = window.__sn.kb.cards.find(c => c.title === 'Việc 1'); k.title = 'Việc 1 (B sửa)'; k.updatedAt = new Date().toISOString(); });
  await sync(B.p); await sync(A.p); await sync(B.p);
  const ta = await A.p.evaluate(() => window.__sn.kb.cards.find(c => c.title.startsWith('Việc 1')).title);
  check(ta === 'Việc 1 (B sửa)' && db.cards.find(x => x.title.startsWith('Việc 1')).title === 'Việc 1 (B sửa)', 'card conflict: later edit wins (' + ta + ')');
  // unshare → board disappears for B
  await A.p.click('[data-kb="share"]'); await A.p.check('input[name=kbVis][value=private]'); await A.p.click('#kbOk'); await sync(A.p); await sync(B.p);
  check(await B.p.isVisible('.kb-empty'), 'unshared board removed from B');
  // share with all, then delete board
  await A.p.click('[data-kb="share"]'); await A.p.check('input[name=kbVis][value=all]'); await A.p.click('#kbOk'); await sync(A.p); await sync(B.p);
  check((await cols(B.p)).length === 4, 'share with all members → B sees it again');
  await A.p.screenshot({ path: path.join(require('os').tmpdir(), 'shot-kanban-a.png') });

  // iPhone: long-press touch drag
  const M = await device(browser, 'iPhone', { ...devices['iPhone 13'] });
  await login(M.p, 'b@x.com', 'pw-b-12345'); await M.p.evaluate(() => document.querySelector('#viewKanban').click()); await sleep(300);
  const card = await M.p.locator('.kb-card', { hasText: 'Việc của B' }).boundingBox();
  const target = await M.p.locator('.kb-col').nth(1).locator('.kb-cards').boundingBox();
  const cdp = await M.ctx.newCDPSession(M.p);
  const pt = (x, y) => [{ x, y, id: 1 }];
  const sx = card.x + 30, sy = card.y + 12;
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: pt(sx, sy) });
  await sleep(400);
  const tx = Math.min(target.x + 40, 380), ty = target.y + 20;
  for (let i = 1; i <= 15; i++) { await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: pt(sx + (tx - sx) * i / 15, sy + (ty - sy) * i / 15) }); await sleep(30); }
  await sleep(600); // auto-scroll toward column 2
  await M.p.screenshot({ path: path.join(require('os').tmpdir(), 'shot-kanban-mobile-drag.png') });
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] }); await sleep(300);
  const mc = await M.p.evaluate(() => { const k = window.__sn.kb.cards.find(c => c.title === 'Việc của B'); const b = window.__sn.kb.boards[0]; return b.columns.findIndex(c => c.id === k.columnId); });
  check(mc > 0, 'touch long-press drag moved card on iPhone (column index ' + mc + ')');
  // quick tap opens card (no drag)
  await M.p.locator('.kb-card').first().tap(); await sleep(200);
  check(await M.p.isVisible('#kcTitle'), 'tap opens card on iPhone');
  await M.p.screenshot({ path: path.join(require('os').tmpdir(), 'shot-kanban-mobile-card.png') }); await M.p.click('#kcNo');
  await M.p.screenshot({ path: path.join(require('os').tmpdir(), 'shot-kanban-mobile.png') });

  // backup includes kanban
  const payload = await A.p.evaluate(() => JSON.parse(JSON.stringify({ k: !!window.__sn.kb.boards.length })));
  check(payload.k, 'kanban kept locally');
  await A.p.click('[data-kb="editBoard"]'); await A.p.click('#kbDel'); await A.p.click('#cOk'); await sync(A.p); await sync(B.p);
  check(await B.p.isVisible('.kb-empty') && db.boards[0].deleted, 'deleted board disappears for B');
  await browser.close(); srv.close();
  console.log(fails ? fails + ' FAILED' : 'ALL PASSED');
})().catch(e => { console.error(e); process.exit(1); });
