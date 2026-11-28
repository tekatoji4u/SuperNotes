// ---- mock Supabase ----
const users = { 'a@x.com': { id: 'aaaaaaaa-0000-0000-0000-000000000001', pw: 'pw-a-12345', member: true },
                'b@x.com': { id: 'bbbbbbbb-0000-0000-0000-000000000002', pw: 'pw-b-12345', member: true },
                'c@x.com': { id: 'cccccccc-0000-0000-0000-000000000003', pw: 'pw-c-12345', member: false } };
const db = { notes: [], profiles: [], versions: [], boards: [], cards: [] };
let clock = Date.now();
const ts = () => new Date(++clock).toISOString();
function who(h) { const t = (h['authorization'] || '').replace('Bearer tok-', ''); return Object.entries(users).find(([e]) => e === t); }
function filt(rows, params, me) {
  for (const [k, v] of params) {
    if (['select', 'order', 'limit', 'offset', 'on_conflict'].includes(k)) continue;
    const [op, ...rest] = v.split('.'); const val = rest.join('.');
    rows = rows.filter(x => {
      const c = x[k];
      if (op === 'eq') return String(c) === val;
      if (op === 'neq') return String(c) !== val;
      if (op === 'gt') return c > val;
      if (op === 'is') return c === null;
      if (op === 'in') return val.replace(/^\(|\)$/g,'').split(',').map(decodeURIComponent).includes(String(c));
      throw new Error('op ' + op);
    });
  }
  return rows;
}
async function handle(route) {
  const req = route.request(), u = new URL(req.url()), h = req.headers(), body = req.postData() ? JSON.parse(req.postData()) : null;
  if (req.method() === 'OPTIONS') return route.fulfill({ status: 204 });
  const send = (s, j) => route.fulfill({ status: s, contentType: 'application/json', body: j === undefined ? '' : JSON.stringify(j) });
  if (u.pathname === '/auth/v1/token') {
    const e = body.email || (body.refresh_token || '').replace('ref-', '');
    const usr = users[e];
    if (!usr || (body.password !== undefined && body.password !== usr.pw)) return send(400, { error_description: 'Invalid login credentials' });
    return send(200, { access_token: 'tok-' + e, refresh_token: 'ref-' + e, expires_in: 3600, user: { id: usr.id, email: e } });
  }
  if (u.pathname === '/auth/v1/logout') return send(204);
  const w = who(h); if (!w) return send(401, { message: 'JWT' });
  const [email, me] = w; const table = u.pathname.replace('/rest/v1/', ''); const P = [...u.searchParams];
  if (table === 'supernotes_members') return send(200, me.member ? Object.entries(users).filter(([e, x]) => x.member).map(([e, x]) => ({ email: e, display_name: x.name || e })) : []);
  if (!me.member) return send(200, []);
  if (table === 'supernotes_notes') {
    if (req.method() === 'GET') {
      let rows = db.notes.filter(n => n.owner === me.id || n.shared);
      rows = filt(rows, P, me).sort((a, b) => a.server_updated_at < b.server_updated_at ? -1 : 1);
      const off = +(u.searchParams.get('offset') || 0), lim = +(u.searchParams.get('limit') || 1e9);
      return send(200, rows.slice(off, off + lim).map(x => ({ ...x })));
    }
    for (const r of [].concat(body)) {
      if (r.owner !== me.id) return send(403, { message: 'rls' });
      const i = db.notes.findIndex(n => n.owner === r.owner && n.id === r.id);
      const row = { ...(i >= 0 ? db.notes[i] : {}), ...r, server_updated_at: ts() };
      if (i >= 0) db.notes[i] = row; else db.notes.push(row);
    }
    return send(201);
  }
  if (table === 'supernotes_profiles') {
    if (req.method() === 'GET') return send(200, db.profiles.filter(p => p.owner === me.id));
    const i = db.profiles.findIndex(p => p.owner === me.id); const row = { ...body, server_updated_at: ts() };
    if (i >= 0) db.profiles[i] = row; else db.profiles.push(row); return send(201);
  }
  if (table === 'supernotes_versions') {
    if (req.method() === 'GET') return send(200, filt(db.versions.filter(v => v.owner === me.id), P).reverse());
    db.versions.push({ ...body, created_at: ts() }); return send(201);
  }
  const canBoard = id => { const b = db.boards.find(x => x.id === id); return b && !b.deleted && (b.owner === me.id || b.visibility === 'all' || (b.visibility === 'members' && b.shared_with.includes(email))); };
  if (table === 'supernotes_boards') {
    if (req.method() === 'GET') return send(200, db.boards.filter(b => b.owner === me.id || (!b.deleted && canBoard(b.id))).map(x => ({ ...x })));
    for (const r of [].concat(body)) {
      const i = db.boards.findIndex(b => b.id === r.id);
      if (r.owner !== me.id || (i >= 0 && db.boards[i].owner !== me.id)) return send(403, { message: 'rls' });
      const row = { ...(i >= 0 ? db.boards[i] : {}), ...r, server_updated_at: ts() };
      if (i >= 0) db.boards[i] = row; else db.boards.push(row);
    }
    return send(201);
  }
  if (table === 'supernotes_cards') {
    if (req.method() === 'GET') return send(200, filt(db.cards.filter(c => canBoard(c.board_id)), P).sort((a, b) => a.server_updated_at < b.server_updated_at ? -1 : 1).map(x => ({ ...x })));
    for (const r of [].concat(body)) {
      const i = db.cards.findIndex(c => c.id === r.id);
      if (!canBoard(r.board_id) || (i >= 0 && !canBoard(db.cards[i].board_id))) return send(403, { message: 'rls' });
      const row = { ...(i >= 0 ? db.cards[i] : {}), ...r, server_updated_at: ts() };
      if (i >= 0) db.cards[i] = row; else db.cards.push(row);
    }
    return send(201);
  }
  send(404, {});
}


module.exports = { handle, db, users };
