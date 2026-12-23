// bunsenbrenner login for everything that RUNS something (see README, "Login-Pflicht").
//
// Trust model: the wrapper never believes a header sent by the client. The Browser Plane is
// payload-blind (the edge neither adds nor strips X-Gate-Email), so a header on the wire proves
// nothing. Instead the wrapper itself asks the platform's login gate -- the same endpoint Caddy's
// forward_auth uses elsewhere -- `GET <DEMO_GATE_CHECK_URL>` over TLS, forwarding ONLY the visitor's
// `ct_gate_session` cookie and a fixed `X-Forwarded-Host` taken from operator config (never from the
// request). The identity is read from THAT response (`X-Gate-Email`), so a client cannot forge it:
// a forged cookie fails the gate's HMAC check, a forged X-Gate-Email request header is never read.
//
// Fail closed: anything but "200 + non-empty email containing '@'" is "not logged in" (a hostname
// without require_login answers 200 with an EMPTY email -- that is "not gated", not "logged in";
// `share:<id>` subjects from share links are no bunsenbrenner account and are refused too). A gate
// outage answers 503, never "allowed".
//
// App login (lib/oidc.mjs): the iOS/Android shells send `Authorization: Bearer <access token>` from the bunsenbrenner
// Keycloak realm instead of the cookie. identify() below is still the ONE place that turns a request into an account:
// a verified token yields the same { email } as the gate, so every route and every policy stays as it is. When a
// request names an Authorization header and app login is configured, that header decides alone (an invalid token is
// "not logged in", never a fallback to the cookie). Without DEMO_OIDC_* the header is ignored as before.
// With app login on, the cookie path takes part in the subject binding (security review M3): the gate's answer may carry the
// login's OIDC subject in X-Gate-Sub (read from the gate's own response, like X-Gate-Email, never from the client); then the
// address is bound at first sight on this path too and a different subject is refused. Without X-Gate-Sub the address is
// only marked as known from the web, so no app token can bind it first (lib/oidc.mjs, "link-pending"). The subject's issuer
// is DEMO_GATE_OIDC_ISSUER (default DEMO_OIDC_ISSUER: the gate logs in against the same realm).
import { createHash, createHmac, randomBytes } from 'node:crypto';
import { createBearer, authHeader } from './oidc.mjs';

// The gate's session cookie: host-bound gates set `__Host-ct_gate_session`, the older zone-wide one is `ct_gate_session`.
// Both are accepted, the host-bound one first; exactly the one found is forwarded, under its own name.
const COOKIES = ['__Host-ct_gate_session', 'ct_gate_session'];
// Query parameters of the host-bound gate: a one-time login code, and the logout marker. Both are answered by the
// gate's own /gate/check (a 302 with Set-Cookie); this app only relays that answer.
const CODE_PARAM = 'ct_gate_code', LOGOUT_PARAM = 'ct_gate_logout';
// Public by design: gallery, demo pages, static assets, builder assets, status, template metadata.
// Everything else below /api/ is default-deny, so a future /api/podcast is gated without a code change.
const PUBLIC_API = [/^\/api\/status$/, /^\/api\/template\/[a-z0-9-]+$/];
// Logged-in only, but not a run: saving does not use up the visitor's runs per hour.
const NOT_A_RUN = /^\/api\/installations(\/|$)/;
const hasApi = (p) => p === '/api' || p.startsWith('/api/');

export function createAuth(opts = {}) {
  const env = opts.env ?? process.env;
  const mode = String(env.DEMO_AUTH_MODE || 'off').toLowerCase();
  if (!['off', 'gate'].includes(mode)) throw new Error(`DEMO_AUTH_MODE must be "off" or "gate", got "${mode}"`);
  const gateCheckUrl = env.DEMO_GATE_CHECK_URL || 'https://bunsenbrenner.org/gate/check';
  const gateHost = String(env.DEMO_GATE_HOST || '').toLowerCase();
  if (mode === 'gate' && !gateHost) throw new Error('DEMO_AUTH_MODE=gate needs DEMO_GATE_HOST (the public hostname of this gallery)');
  const bearer = opts.bearer ?? createBearer({ env });
  if (bearer.enabled && mode !== 'gate') throw new Error('App login (DEMO_OIDC_*) needs DEMO_AUTH_MODE=gate');
  const gateIssuer = String(env.DEMO_GATE_OIDC_ISSUER || (bearer.enabled ? bearer.issuer : '')).replace(/\/+$/, '');
  const gateBase = new URL(gateCheckUrl).origin;
  const limit = Number(env.DEMO_RUNS_PER_HOUR ?? 20);
  const windowMs = opts.windowMs ?? 3600_000;
  const posTtl = opts.posTtlMs ?? 60_000, negTtl = opts.negTtlMs ?? 5_000;
  const doFetch = opts.fetchImpl ?? fetch;
  const noBanner = new Set(opts.noBanner ?? []); // pages that run nothing on the server: a login hint would be wrong there
  const now = opts.now ?? Date.now;
  const log = opts.log ?? ((o) => console.log(JSON.stringify(o)));
  // Per-process pepper: the log pseudonym is stable while the process runs and not reversible by
  // dictionary-hashing known addresses. Set DEMO_AUTH_LOG_SALT to correlate across restarts.
  const pepper = env.DEMO_AUTH_LOG_SALT || randomBytes(16).toString('hex');
  const pseudo = (email) => createHmac('sha256', pepper).update(email.toLowerCase()).digest('hex').slice(0, 12);

  const cache = new Map(); // sha256(cookie) -> { exp, email|null }
  const runs = new Map();  // account pseudonym -> [timestamps]

  // -> { name, value } of the session cookie (host-bound name first), or null
  const sessionCookieNamed = (req) => {
    const jar = new Map();
    for (const part of String(req.headers.cookie || '').split(';')) {
      const t = part.trim(), i = t.indexOf('=');
      if (i > 0 && !jar.has(t.slice(0, i))) jar.set(t.slice(0, i), t.slice(i + 1));
    }
    for (const name of COOKIES) if (jar.get(name)) return { name, value: jar.get(name) };
    return null;
  };
  const sessionCookie = (req) => sessionCookieNamed(req)?.value || '';

  /** Does the request carry a credential at all (cookie, or a bearer token when app login is on)? Cheap, no network. */
  const hasCredential = (req) => !!sessionCookie(req) || (bearer.enabled && !!authHeader(req));

  // -> { email, via } | { email: null } (not logged in) | { error: true } (gate or Keycloak keys unreachable)
  async function identify(req) {
    const ah = bearer.enabled ? authHeader(req) : null;
    if (ah) {
      if (ah.scheme !== 'bearer') return { email: null };
      const r = await bearer.verify(ah.token);
      if (r.error) return { error: true };
      return r.email ? { email: r.email, via: 'bearer' } : { email: null };
    }
    const found = sessionCookieNamed(req), cookie = found?.value;
    if (!cookie || !/^[\x21-\x7e]{1,2048}$/.test(cookie) || /[;,\s]/.test(cookie)) return { email: null };
    const key = createHash('sha256').update(cookie).digest('hex');
    const hit = cache.get(key);
    if (hit && hit.exp > now()) return hit.email ? { email: hit.email, via: 'cookie' } : { email: null };
    try {
      const r = await doFetch(gateCheckUrl, {
        redirect: 'manual',
        signal: AbortSignal.timeout(opts.timeoutMs ?? 3000),
        headers: { cookie: `${found.name}=${cookie}`, 'x-forwarded-host': gateHost, 'x-forwarded-uri': '/', accept: 'application/json' },
      });
      const email = String(r.headers.get('x-gate-email') || '').trim();
      let ok = r.status === 200 && email.includes('@') && !email.startsWith('share:') && email.length <= 254;
      if (r.status >= 500) return { error: true };
      if (ok && bearer.enabled && bearer.binding) ok = bindCookie(email, String(r.headers.get('x-gate-sub') || '').trim());
      if (cache.size > 5000) cache.clear();
      cache.set(key, { exp: now() + (ok ? posTtl : negTtl), email: ok ? email : null });
      return ok ? { email, via: 'cookie' } : { email: null };
    } catch {
      return { error: true };
    }
  }

  /** The cookie's share in the subject binding (M3). -> true when this login may count as the account. */
  function bindCookie(email, sub) {
    if (sub && sub.length <= 255 && /^[\x21-\x7e]+$/.test(sub)) {
      const r = bearer.binding.bind(email, gateIssuer, sub, 'cookie');
      if (r !== 'ok') log({ event: 'auth-cookie-refused', reason: r === 'changed' ? 'subject-changed' : r, who: pseudo(email) });
      return r === 'ok';
    }
    if (!bearer.binding.seenWeb(email)) { log({ event: 'auth-cookie-refused', reason: 'unwritable', who: pseudo(email) }); return false; }
    return true;
  }

  // Same-site path only, matching the gate's own rule (ASCII graphic, no ';' or ','): the value ends up
  // in the gate's redirect-after-login, so it must never name another origin.
  const dropGateParams = (p) => String(p).replace(new RegExp(`([?&])(?:${CODE_PARAM}|${LOGOUT_PARAM})=[^&]*&?`, 'g'), '$1').replace(/[?&]$/, '');
  const safeReturn = (raw) => { const p = typeof raw === 'string' ? dropGateParams(raw) : raw; return safeReturn0(p); };
  const safeReturn0 = (p) => (typeof p === 'string' && /^\/[\x21-\x7e]*$/.test(p) && !p.startsWith('//') && !/[;,\\]/.test(p) ? p : '/');
  // Page language of the app that sends the visitor to the login (`lang`): only de|en reach the gate,
  // anything else is left out and the gate keeps its default (English).
  const safeLang = (l) => (l === 'de' || l === 'en' ? l : null);
  const loginUrl = (ret, lang) => {
    const l = safeLang(lang);
    return `${gateBase}/gate/start?host=${encodeURIComponent(gateHost)}&return=${encodeURIComponent(safeReturn(ret))}${l ? `&lang=${l}` : ''}`;
  };

  function rateLimit(id) {
    const t = now();
    const arr = (runs.get(id) || []).filter((x) => t - x < windowMs);
    if (arr.length >= limit) { runs.set(id, arr); return Math.max(1, Math.ceil((arr[0] + windowMs - t) / 1000)); }
    arr.push(t); runs.set(id, arr);
    if (runs.size > 5000) for (const [k, v] of runs) if (!v.some((x) => t - x < windowMs)) runs.delete(k);
    return 0;
  }

  const json = (res, status, body, extra = {}) =>
    res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', ...extra }).end(JSON.stringify(body));

  // Host-bound gate: the visitor arrives at `<path>?ct_gate_code=<one-time code>` (login) or `?ct_gate_logout=1`. The gate's
  // own /gate/check answers that URL with a 302 to the same URL without the parameter plus Set-Cookie. That answer is relayed
  // unchanged (Location, every Set-Cookie), nothing is added, nothing is logged, and the code is never put in a body, a log
  // line or a Location of ours. Any other answer (bad code, a code for another host, an old gate that ignores the
  // parameter) is not relayed: the request goes on as a normal one, as if the parameter were not there.
  // Returns true when the request was answered here.
  async function exchange(req, res, url) {
    if (mode !== 'gate' || (req.method !== 'GET' && req.method !== 'HEAD')) return false;
    const has = url.searchParams.has(CODE_PARAM) || url.searchParams.has(LOGOUT_PARAM);
    if (!has) return false;
    try {
      const found = sessionCookieNamed(req);
      const headers = { 'x-forwarded-host': gateHost, 'x-forwarded-uri': req.url, 'x-forwarded-method': 'GET', accept: 'text/html' };
      if (found && /^[\x21-\x7e]{1,2048}$/.test(found.value) && !/[;,\s]/.test(found.value)) headers.cookie = `${found.name}=${found.value}`;
      const r = await doFetch(gateCheckUrl, { redirect: 'manual', signal: AbortSignal.timeout(opts.timeoutMs ?? 3000), headers });
      const loc = r.headers.get('location') || '';
      const cookies = typeof r.headers.getSetCookie === 'function' ? r.headers.getSetCookie() : [];
      const sameHostPath = /^\/(?![/\\])[\x21-\x7e]*$/.test(loc) && !loc.includes(CODE_PARAM + '=');
      if (r.status === 302 && cookies.length && sameHostPath) {
        res.writeHead(302, { Location: loc, 'Set-Cookie': cookies, 'Cache-Control': 'no-store' }).end();
        return true;
      }
    } catch { /* the gate is unreachable: the request goes on and the next identity check reports it */ }
    return false;
  }

  // Returns true when the request was answered here (caller must `return`).
  async function guard(req, res, url) {
    try { return await guardInner(req, res, url); } catch (e) {
      log({ event: 'auth-error', error: String(e && e.message || e) });
      if (!res.headersSent) json(res, 503, { error: 'auth-unavailable' });
      return true;
    }
  }
  async function guardInner(req, res, url) {
    if (mode === 'off') return false;
    const p = url.pathname;
    if (p === '/auth/login') {
      res.writeHead(302, { Location: loginUrl(url.searchParams.get('return'), url.searchParams.get('lang')), 'Cache-Control': 'no-store' }).end(); return true;
    }
    if (p === '/auth/me') {
      const id = await identify(req);
      json(res, id.error ? 503 : 200, { authenticated: !!id.email, login_url: loginUrl(url.searchParams.get('return'), url.searchParams.get('lang')), app_login: bearer.enabled }); return true;
    }
    if ((req.method === 'GET' || req.method === 'HEAD') && (p === '/' || /^\/d\/[a-z0-9-]+\/?$/.test(p)) && !noBanner.has(p.replace(/\/$/, ''))) injectBanner(res);
    if (!hasApi(p) || PUBLIC_API.some((re) => re.test(p))) return false;

    const id = await identify(req);
    if (id.error) { json(res, 503, { error: 'auth-unavailable', message: 'Die Anmeldung ist gerade nicht erreichbar. Bitte später erneut versuchen.' }, { 'Retry-After': '10' }); return true; }
    if (!id.email) {
      let ret = '/';
      try { const ref = new URL(req.headers.referer || ''); if (ref.host.toLowerCase() === gateHost) ret = ref.pathname + ref.search; } catch {}
      json(res, 401, { error: 'login-required', message: 'Mit bunsenbrenner-Konto anmelden, um Demos auszuführen.', login_url: loginUrl(ret) }); return true;
    }
    if (NOT_A_RUN.test(p)) return false;
    const who = pseudo(id.email);
    const wait = rateLimit(who);
    if (wait) {
      log({ event: 'auth-rate-limited', account: who, path: p });
      json(res, 429, { error: 'rate-limited', message: `Limit erreicht (${limit} Läufe pro Stunde).`, retry_after: wait }, { 'Retry-After': String(wait) }); return true;
    }
    log({ event: 'auth-run', account: who, via: id.via, path: p });
    return false;
  }

  // Adds a "Mit bunsenbrenner-Konto anmelden" bar to the HTML pages without touching their templates.
  function injectBanner(res) {
    const end = res.end.bind(res);
    res.end = (chunk, ...rest) => {
      if (typeof chunk === 'string' && chunk.includes('</body>')) chunk = chunk.replace('</body>', () => BANNER + '</body>');
      return end(chunk, ...rest);
    };
  }

  return { mode, guard, exchange, identify, sessionCookieNamed, hasCredential, loginUrl, pseudo, sessionCookie, appLogin: bearer.enabled };
}

const BANNER = `<div id="bb-auth" hidden role="region" aria-label="Anmeldung" style="position:sticky;bottom:0;z-index:50;gap:12px;align-items:center;justify-content:center;flex-wrap:wrap;padding:10px 16px;background:#141b2c;color:#eef1f7;border-top:1px solid #2a3450;font:14px/1.4 system-ui,sans-serif"><span id="bb-auth-t"></span><a id="bb-auth-a" style="background:#5fb8ab;color:#0c111d;padding:6px 14px;border-radius:6px;font-weight:600;text-decoration:none"></a></div><script>(function(){var en=document.documentElement.lang==='en',b=document.getElementById('bb-auth');fetch('/auth/me?return='+encodeURIComponent(location.pathname+location.search),{credentials:'same-origin'}).then(function(r){return r.json()}).then(function(j){if(j.authenticated)return;document.getElementById('bb-auth-t').textContent=en?'Browsing is open. Running demos needs a bunsenbrenner account.':'Ansehen ist frei. Zum Ausf\\u00fchren von Demos ist ein bunsenbrenner-Konto n\\u00f6tig.';var a=document.getElementById('bb-auth-a');a.textContent=en?'Sign in with your bunsenbrenner account':'Mit bunsenbrenner-Konto anmelden';a.href=j.login_url;b.hidden=false;b.style.display='flex'}).catch(function(){})})();</script>`;
