// The wrapper against BOTH gates: the current one (zone-wide cookie `ct_gate_session`) and the host-bound one
// (`__Host-ct_gate_session`, one-time `ct_gate_code`, answered by the gate's own /gate/check). Doubles of each.
import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import net from 'node:net';
import { spawn } from 'node:child_process';

const freePort = () => new Promise((res) => { const s = net.createServer(); s.listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => res(p)); }); });
const HOST = 'demos.example.org';
const SECRET_CODE = 'CODE-SECRET-123', SESSION = 'sess-new-1', LEGACY = 'sess-old-1';
const SET = [`__Host-ct_gate_session=${SESSION}; Path=/; Secure; HttpOnly; SameSite=Lax`, 'ct_gate_aux=1; Path=/; Secure'];
const calls = { old: [], new: [] };

const cookieOf = (req, name) => { for (const p of String(req.headers.cookie || '').split(';')) { const t = p.trim(); if (t.startsWith(name + '=')) return t.slice(name.length + 1); } return null; };

// the gate as it is today: knows only ct_gate_session, ignores any code
const oldGate = (req, res) => {
  calls.old.push({ cookie: req.headers.cookie, host: req.headers['x-forwarded-host'], uri: req.headers['x-forwarded-uri'], spoof: req.headers['x-gate-email'] });
  if (cookieOf(req, 'ct_gate_session') === LEGACY) return res.writeHead(200, { 'X-Gate-Email': 'alice@example.org' }).end();
  res.writeHead(302, { Location: 'https://bunsenbrenner.org/gate/start' }).end();
};
// the host-bound gate: a code is valid once, for one host; the session cookie is host-only
const used = new Set();
const newGate = (req, res) => {
  const uri = String(req.headers['x-forwarded-uri'] || ''), host = req.headers['x-forwarded-host'];
  calls.new.push({ cookie: req.headers.cookie, host, uri, spoof: req.headers['x-gate-email'] });
  const m = /[?&]ct_gate_code=([^&]*)/.exec(uri);
  if (m) {
    if (m[1] === SECRET_CODE && host === HOST && !used.has(m[1])) {
      used.add(m[1]);
      return res.writeHead(302, { Location: uri.replace(/[?&]ct_gate_code=[^&]*&?/, '').replace(/[?&]$/, ''), 'Set-Cookie': SET }).end();
    }
    if (m[1] === 'HOSTILE') return res.writeHead(302, { Location: 'https://evil.example/steal', 'Set-Cookie': SET }).end();
    return res.writeHead(302, { Location: 'https://bunsenbrenner.org/gate/start' }).end(); // bad code, used code, or a code of another host
  }
  if (/[?&]ct_gate_logout=1/.test(uri)) return res.writeHead(302, { Location: '/', 'Set-Cookie': ['__Host-ct_gate_session=; Path=/; Secure; Max-Age=0'] }).end();
  if (cookieOf(req, '__Host-ct_gate_session') === SESSION || cookieOf(req, 'ct_gate_session') === LEGACY) return res.writeHead(200, { 'X-Gate-Email': 'alice@example.org' }).end();
  res.writeHead(302, { Location: 'https://bunsenbrenner.org/gate/start' }).end();
};

const stubs = [], procs = [], out = [];
async function startWrapper(handler) {
  const gp = await freePort(), stub = http.createServer(handler);
  await new Promise((r) => stub.listen(gp, '127.0.0.1', r)); stubs.push(stub);
  const port = await freePort();
  const p = spawn(process.execPath, [new URL('../server.mjs', import.meta.url).pathname], {
    env: { PATH: process.env.PATH, PORT: String(port), HOST: '127.0.0.1', DEMO_AUTH_MODE: 'gate', DEMO_GATE_HOST: HOST, DEMO_GATE_CHECK_URL: `http://127.0.0.1:${gp}/gate/check` },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  procs.push(p);
  p.stderr.on('data', (b) => out.push(String(b)));
  await new Promise((resolve, reject) => {
    const to = setTimeout(() => reject(new Error('no start')), 8000);
    p.stdout.on('data', (b) => { out.push(String(b)); if (String(b).includes('wrapper on')) { clearTimeout(to); resolve(); } });
  });
  return `http://127.0.0.1:${port}`;
}
let OLD, NEW;
before(async () => { OLD = await startWrapper(oldGate); NEW = await startWrapper(newGate); });
after(() => { procs.forEach((p) => p.kill()); stubs.forEach((s) => s.close()); });
const me = async (base, cookie, extra = {}) => (await (await fetch(base + '/auth/me', { headers: { ...(cookie ? { cookie } : {}), ...extra } })).json()).authenticated;
const last = (k) => calls[k][calls[k].length - 1];

test('current gate: the zone-wide cookie logs in, a forged X-Gate-Email never does', async () => {
  assert.equal(await me(OLD, `ct_gate_session=${LEGACY}`), true);
  assert.equal(last('old').cookie, `ct_gate_session=${LEGACY}`);
  assert.equal(await me(OLD, null, { 'x-gate-email': 'alice@example.org' }), false);
  assert.equal(await me(OLD, 'ct_gate_session=forged', { 'x-gate-email': 'alice@example.org' }), false);
  assert.ok(calls.old.every((c) => c.spoof === undefined), 'the client header is not forwarded to the gate');
  const r = await fetch(OLD + '/api/start?demo=x', { headers: { 'x-gate-email': 'alice@example.org' } });
  assert.equal(r.status, 401);
});

test('current gate: a code in the URL is not an answer to relay', async () => {
  const r = await fetch(`${OLD}/?ct_gate_code=${SECRET_CODE}`, { redirect: 'manual' });
  assert.equal(r.status, 200);
  assert.equal(r.headers.get('set-cookie'), null);
});

test('host-bound gate: the host-only cookie logs in, and exactly it is forwarded under its own name', async () => {
  assert.equal(await me(NEW, `__Host-ct_gate_session=${SESSION}`), true);
  assert.equal(last('new').cookie, `__Host-ct_gate_session=${SESSION}`);
  assert.equal(await me(NEW, `__Host-ct_gate_session=forged`), false);
});

test('both cookies present: the host-bound one wins and the other is not forwarded', async () => {
  assert.equal(await me(NEW, `ct_gate_session=${LEGACY}; __Host-ct_gate_session=${SESSION}`), true); // (answered from the cache of the test above)
  assert.ok(calls.new.every((c) => !String(c.cookie || '').includes(';')), 'one cookie per gate call, never both');
  assert.equal(await me(NEW, `__Host-ct_gate_session=forged; ct_gate_session=${LEGACY}`), false, 'a bad host-bound cookie is not rescued by the legacy one');
  assert.equal(last('new').cookie, '__Host-ct_gate_session=forged');
});

test('host-bound gate with only the legacy cookie (legacy window): forwarded as ct_gate_session', async () => {
  assert.equal(await me(NEW, `ct_gate_session=${LEGACY}`), true);
  assert.equal(last('new').cookie, `ct_gate_session=${LEGACY}`);
});

test('a forged X-Gate-Email is never trusted by the host-bound path either', async () => {
  assert.equal(await me(NEW, null, { 'x-gate-email': 'alice@example.org' }), false);
  assert.equal((await fetch(NEW + '/api/start?demo=x', { headers: { 'x-gate-email': 'alice@example.org' } })).status, 401);
  assert.ok(calls.new.every((c) => c.spoof === undefined));
});

test('code exchange: the gate\'s 302 is relayed with every Set-Cookie unchanged, on any path', async () => {
  const r = await fetch(`${NEW}/d/newsletter?lang=en&ct_gate_code=${SECRET_CODE}`, { redirect: 'manual' });
  assert.equal(r.status, 302);
  assert.equal(r.headers.get('location'), '/d/newsletter?lang=en');
  assert.deepEqual(r.headers.getSetCookie(), SET);
  const c = last('new');
  assert.equal(c.host, HOST);
  assert.equal(c.uri, `/d/newsletter?lang=en&ct_gate_code=${SECRET_CODE}`, 'the gate gets the original URI');
  // single use: the same code again is not relayed
  const again = await fetch(`${NEW}/?ct_gate_code=${SECRET_CODE}`, { redirect: 'manual' });
  assert.equal(again.status, 200);
  assert.equal(again.headers.get('set-cookie'), null);
});

test('bad code, and a code the gate refuses for another host: not relayed, no cookie, no redirect of ours', async () => {
  for (const code of ['wrong', 'other-host-code']) {
    const r = await fetch(`${NEW}/?ct_gate_code=${code}`, { redirect: 'manual' });
    assert.equal(r.status, 200, code);
    assert.equal(r.headers.get('set-cookie'), null, code);
    assert.equal(r.headers.get('location'), null, code);
  }
});

test('a gate answer that leaves the host is never relayed', async () => {
  const r = await fetch(`${NEW}/?ct_gate_code=HOSTILE`, { redirect: 'manual' });
  assert.equal(r.status, 200);
  assert.equal(r.headers.get('set-cookie'), null);
  assert.equal(r.headers.get('location'), null);
});

test('logout marker: the gate\'s clearing answer is relayed', async () => {
  const r = await fetch(`${NEW}/?ct_gate_logout=1`, { redirect: 'manual', headers: { cookie: `__Host-ct_gate_session=${SESSION}` } });
  assert.equal(r.status, 302);
  assert.equal(r.headers.get('location'), '/');
  assert.match(r.headers.getSetCookie()[0], /^__Host-ct_gate_session=; .*Max-Age=0/);
  assert.equal(last('new').cookie, `__Host-ct_gate_session=${SESSION}`);
});

test('the code is never logged and never reflected into a login link', async () => {
  const j = await (await fetch(`${NEW}/auth/me?return=${encodeURIComponent('/x?a=1&ct_gate_code=' + SECRET_CODE)}`)).json();
  assert.ok(!JSON.stringify(j).includes(SECRET_CODE), 'login_url');
  assert.match(j.login_url, /return=%2Fx%3Fa%3D1(&|$)/);
  const r = await fetch(`${NEW}/api/start?demo=x`, { method: 'GET', headers: { referer: `https://${HOST}/p?ct_gate_code=${SECRET_CODE}` } });
  assert.ok(!(await r.text()).includes(SECRET_CODE));
  await new Promise((r2) => setTimeout(r2, 100));
  assert.ok(!out.join('').includes(SECRET_CODE), 'not in the wrapper\'s output');
  assert.ok(!out.join('').includes(SESSION), 'no session value in the output');
});
