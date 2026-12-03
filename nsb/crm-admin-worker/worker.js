/* ============================================================
   NSB ADMIN WORKER (Version 7) — Cloudflare Worker
   Holds the agency HighLevel key. The NSB Admin page (opened from
   the Admin-only "NSB Admin" custom menu link in each sub-account)
   talks to this, never to HighLevel.

   What it does: lists NSB custom menu links and switches each one
   on/off for ONE sub-account, by changing that link's sub-account
   list (the same as ticking it in Agency Settings > Custom Menu
   Links). Official HighLevel setting, so it carries into snapshots.

   Routes:
     GET  /?loc=<location id>  -> the admin page (nsb/crm-admin/index.html,
                                  read fresh from GitHub). This URL goes
                                  in the menu link as ?loc={{location.id}}
     GET  /api/links?loc=<id>  -> every switchable link + on/off for <id>
     POST /api/toggle          -> body { id, loc, on } ; flips one link
   Every /api call needs:  Authorization: Bearer <ADMIN_PIN>

   Secrets (Cloudflare only, never in code or GitHub):
     GHL_TOKEN    agency Private Integration Token, scopes:
                  custom-menu-link.readonly, custom-menu-link.write,
                  locations.readonly
     ADMIN_PIN    Buzz's PIN for the page (8+ characters)
   No vars needed: the NSB Admin link is spotted by its URL (it can
   never be listed or switched off), and the agency id is read from
   the sub-account when a link that's "on for all" is switched off.
   V1 (Dec 2, 2026): first version.
   V2 (Dec 2, 2026): no COMPANY_ID / ADMIN_LINK_ID vars needed.
   V3 (Dec 2, 2026): serves the agency CRM CSS (GET /crm.css, read fresh
     from GitHub, ~1 min cache) with a master on/off switch:
     GET/POST /api/css  { on }. Flag lives in KV binding KV, key css_off.
     Agency Custom CSS imports https://nsb-crm-admin.buzz-026.workers.dev/crm.css
   V4 (Dec 2, 2026): per sub-account "AI Agents for clients" switch.
     KV key ai_show = JSON list of location ids where client Users see AI Agents.
     /crm.css fills the AI_SHOW marker. POST /api/ai { loc, on }.
   V5 (Dec 3, 2026): PIN lockout. 5 wrong from one address = locked 15 min;
     20 wrong from anywhere in an hour = locked 1 hour for everyone.
     KV keys pinfail:<ip> and pinfail:all. Locked out yourself? Delete
     those keys in Cloudflare > KV > nsb-crm-admin (or wait it out).
   V6 (Dec 3, 2026): Premium tag. KV key premium = JSON list of custom menu
     link ids tagged Premium (agency-wide). /crm.css fills the
     PREMIUM_LINE marker: a white line + "PREMIUM" label above the first
     Premium link in each run. POST /api/premium { id, on }.
   V7 (Dec 3, 2026): links whose title starts with --- (Buzz's divider
     labels in the agency menu list) are hidden from the page and can't be
     switched.
   ============================================================ */

const GHL = 'https://services.leadconnectorhq.com';
const VERSION = '2021-07-28';
const PAGE = 'nsb/crm-admin/index.html';
const CSS = 'nsb/crm/nsb-crm.css';
const RAW = 'https://raw.githubusercontent.com/northshorebuzz/northshorebuzz.github.io/main/';
const LOC_RE = /^[A-Za-z0-9]{10,40}$/;
const ID_RE = /^[A-Za-z0-9-]{10,60}$/;
const isAdminLink = m => /nsb-crm-admin\./.test(m.url || '');
// Buzz's organising labels in the agency menu list (e.g. "------ Realtors ------"): never listed or switched
const isDivider = m => /^\s*-{3,}/.test(m.title || '');

export default {
  async fetch(req, env) {
    const url = new URL(req.url);
    const json = (status, body) => new Response(JSON.stringify(body), {
      status, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' }
    });

    // The page (no PIN needed to load it; every action needs the PIN)
    if (url.pathname === '/' || url.pathname === '') {
      const pg = await fetch(RAW + PAGE + '?t=' + Date.now(), { cf: { cacheTtl: 0 } });
      if (!pg.ok) return new Response('NSB Admin is not available right now.', { status: 503 });
      return new Response(await pg.text(), { headers: {
        'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer'
      } });
    }

    // The agency CRM CSS (public, it's only styling). Master switch can blank it.
    if (url.pathname === '/crm.css') {
      const off = env.KV ? (await env.KV.get('css_off')) === '1' : false;
      let body = '/* NSB CRM styling is switched OFF in NSB Admin */\n';
      if (!off) {
        const r = await fetch(RAW + CSS, { cf: { cacheTtl: 60, cacheEverything: true } });
        if (!r.ok) return new Response('/* NSB CSS unavailable */', { status: 200, headers: { 'Content-Type': 'text/css' } });
        body = await r.text();
        const show = await aiShow(env);
        body = body.replace('/*AI_SHOW*/', show.map(id => `:not(:has(a[href*="/location/${id}/"]))`).join(''));
        body = body.replace('/*PREMIUM_LINE*/', premiumCss(await premiumIds(env)));
      }
      return new Response(body, { headers: {
        'Content-Type': 'text/css; charset=utf-8', 'Cache-Control': 'public, max-age=60', 'Access-Control-Allow-Origin': '*'
      } });
    }

    if (!url.pathname.startsWith('/api/')) return json(404, { ok: false, error: 'Unknown route' });

    // Same-origin only: no CORS headers are ever sent, so other sites can't call this.
    const pin = (req.headers.get('Authorization') || '').replace(/^Bearer\s+/i, '');
    if (!env.ADMIN_PIN || !env.GHL_TOKEN) return json(503, { ok: false, error: 'Not set up yet: secrets missing' });
    // V5 lockout: 5 wrong PINs from one address = that address locked 15 min;
    // 20 wrong PINs from anywhere within an hour = page locked 1 hour for everyone
    // (stops guessing from many addresses). Checked BEFORE the PIN, so a locked
    // caller can't keep guessing. Counters live in KV (keys pinfail:<ip>, pinfail:all).
    const ip = req.headers.get('CF-Connecting-IP') || 'unknown';
    const lockMsg = await pinLocked(env, ip);
    if (lockMsg) return json(429, { ok: false, error: lockMsg });
    if (!safeEqual(pin, env.ADMIN_PIN)) {
      await pinFail(env, ip);
      await new Promise(r => setTimeout(r, 800)); // slows guessing
      return json(401, { ok: false, error: 'Wrong PIN' });
    }
    if (env.KV) await env.KV.delete('pinfail:' + ip); // right PIN clears this address

    const ghl = (path, init = {}) => fetch(GHL + path, {
      ...init,
      headers: {
        'Authorization': `Bearer ${env.GHL_TOKEN}`,
        'Version': VERSION,
        'Accept': 'application/json',
        ...(init.body ? { 'Content-Type': 'application/json' } : {})
      }
    });

    try {
      if (url.pathname === '/api/css') {
        if (!env.KV) return json(503, { ok: false, error: 'KV not bound' });
        if (req.method === 'POST') {
          const b = await req.json().catch(() => ({}));
          if (b.on === true) await env.KV.delete('css_off'); else if (b.on === false) await env.KV.put('css_off', '1');
          else return json(400, { ok: false, error: 'Bad request' });
        }
        return json(200, { ok: true, on: (await env.KV.get('css_off')) !== '1' });
      }

      if (url.pathname === '/api/ai' && req.method === 'POST') {
        if (!env.KV) return json(503, { ok: false, error: 'KV not bound' });
        const b = await req.json().catch(() => ({}));
        if (!LOC_RE.test(b.loc || '') || typeof b.on !== 'boolean') return json(400, { ok: false, error: 'Bad request' });
        let show = (await aiShow(env)).filter(x => x !== b.loc);
        if (b.on) show.push(b.loc);
        await env.KV.put('ai_show', JSON.stringify(show));
        return json(200, { ok: true, on: b.on });
      }

      if (url.pathname === '/api/premium' && req.method === 'POST') {
        if (!env.KV) return json(503, { ok: false, error: 'KV not bound' });
        const b = await req.json().catch(() => ({}));
        if (!ID_RE.test(b.id || '') || typeof b.on !== 'boolean') return json(400, { ok: false, error: 'Bad request' });
        let ids = (await premiumIds(env)).filter(x => x !== b.id);
        if (b.on) ids.push(b.id);
        await env.KV.put('premium', JSON.stringify(ids));
        return json(200, { ok: true, on: b.on });
      }

      if (url.pathname === '/api/links' && req.method === 'GET') {
        const loc = url.searchParams.get('loc') || '';
        if (!LOC_RE.test(loc)) return json(400, { ok: false, error: 'No sub-account id' });
        const menus = await allMenus(ghl);
        const prem = await premiumIds(env);
        const links = menus
          .filter(m => !isAdminLink(m) && !isDivider(m))
          .filter(m => !(m.showOnCompany && !m.showOnLocation)) // agency-only links stay out
          .map(m => ({
            id: m.id, title: m.title, url: m.url, userRole: m.userRole, order: Number(m.order) || 0,
            icon: m.icon, everyone: !!(m.showOnLocation && m.showToAllLocations),
            on: isOn(m, loc), premium: prem.includes(m.id),
            count: m.showToAllLocations ? 'all' : (m.locations || []).length
          }))
          .sort((a, b) => (a.order - b.order) || a.title.localeCompare(b.title));
        let name = '';
        const l = await ghl(`/locations/${loc}`);
        if (l.ok) name = ((await l.json()).location || {}).name || '';
        const aiClients = (await aiShow(env)).includes(loc);
        return json(200, { ok: true, loc, name, links, aiClients });
      }

      if (url.pathname === '/api/toggle' && req.method === 'POST') {
        const b = await req.json().catch(() => ({}));
        const { id, loc } = b; const on = b.on === true;
        if (!ID_RE.test(id || '') || !LOC_RE.test(loc || '')) return json(400, { ok: false, error: 'Bad request' });
        const g = await ghl(`/custom-menus/${id}`);
        if (!g.ok) return json(502, { ok: false, error: `HighLevel read failed (${g.status})` });
        const gj = await g.json();
        const m = gj.customMenu || gj;
        if (isAdminLink(m)) return json(422, { ok: false, error: "NSB Admin can't switch itself off" });
        if (isDivider(m)) return json(422, { ok: false, error: "Divider labels can't be switched on" });
        if (isOn(m, loc) === on) return json(200, { ok: true, on, note: 'Already that way' });

        let locations = Array.isArray(m.locations) ? [...m.locations] : [];
        let toAll = !!m.showToAllLocations;
        if (on) {
          if (!locations.includes(loc)) locations.push(loc);
        } else {
          if (toAll) { // was on for everyone: switch to an explicit list minus this one
            const lr = await ghl(`/locations/${loc}`);
            const companyId = lr.ok ? ((await lr.json()).location || {}).companyId : '';
            if (!companyId) return json(502, { ok: false, error: 'Could not read the agency id' });
            locations = await allLocationIds(ghl, companyId);
            toAll = false;
          }
          locations = locations.filter(x => x !== loc);
        }
        const showOnLocation = toAll || locations.length > 0;

        const body = {
          title: m.title, url: m.url,
          icon: m.icon && m.icon.name ? { name: m.icon.name, fontFamily: m.icon.fontFamily || 'fas' } : { name: 'link', fontFamily: 'fas' },
          showOnCompany: !!m.showOnCompany,
          showOnLocation,
          showToAllLocations: toAll,
          openMode: m.openMode || 'iframe',
          locations,
          userRole: m.userRole || 'all',
          allowCamera: !!m.allowCamera,
          allowMicrophone: !!m.allowMicrophone
        };
        const p = await ghl(`/custom-menus/${id}`, { method: 'PUT', body: JSON.stringify(body) });
        if (!p.ok) return json(502, { ok: false, error: `HighLevel save failed (${p.status})`, detail: (await p.text()).slice(0, 300) });

        // Read back so the page shows what HighLevel actually saved
        const c = await ghl(`/custom-menus/${id}`);
        const cj = c.ok ? await c.json() : {};
        const saved = cj.customMenu || cj;
        return json(200, { ok: true, on: c.ok ? isOn(saved, loc) : on });
      }

      return json(405, { ok: false, error: 'Not allowed' });
    } catch (e) {
      return json(500, { ok: false, error: 'Something went wrong' });
    }
  }
};

// ---- Premium tag (V6) ----
async function premiumIds(env) {
  if (!env.KV) return [];
  try { const v = JSON.parse((await env.KV.get('premium')) || '[]'); return Array.isArray(v) ? v.filter(x => ID_RE.test(x)) : []; }
  catch (e) { return []; }
}
// Line + "PREMIUM" label above the first Premium link in each run
// (a Premium link NOT straight after another Premium link).
function premiumCss(ids) {
  if (!ids.length) return '';
  const sel = ids.map(id => `[id="${id}"]`).join(',');
  const first = `nav > a:is(${sel}):not(:is(${sel}) + a)`;
  return `${first} { position: relative !important; margin-top: 38px !important; }
${first}::before { content: "PREMIUM" !important; position: absolute !important; top: -30px !important; left: 12px !important; right: 12px !important; height: auto !important; padding-top: 6px !important; background: none !important; border-top: 1px solid rgba(255,255,255,0.9) !important; font-size: 10px !important; letter-spacing: 0.14em !important; line-height: 1 !important; color: #ffffff !important; opacity: 1 !important; pointer-events: none !important; }`;
}

// ---- PIN lockout (V5) ----
const IP_MAX = 5, IP_LOCK_S = 15 * 60;
const ALL_MAX = 20, ALL_WINDOW_S = 60 * 60;
async function readCount(env, key) {
  try { const v = JSON.parse((await env.KV.get(key)) || 'null'); return v && typeof v.n === 'number' ? v : { n: 0, until: 0 }; }
  catch (e) { return { n: 0, until: 0 }; }
}
async function pinLocked(env, ip) {
  if (!env.KV) return '';
  const now = Date.now();
  const all = await readCount(env, 'pinfail:all');
  if (all.n >= ALL_MAX && all.until > now) return `Too many wrong PINs. Locked for everyone, try again in ${Math.ceil((all.until - now) / 60000)} min`;
  const one = await readCount(env, 'pinfail:' + ip);
  if (one.n >= IP_MAX && one.until > now) return `Too many wrong PINs. Locked, try again in ${Math.ceil((one.until - now) / 60000)} min`;
  return '';
}
async function pinFail(env, ip) {
  if (!env.KV) return;
  const now = Date.now();
  const bump = async (key, max, lockS, windowS) => {
    const c = await readCount(env, key);
    const fresh = !(c.until > now);
    const n = fresh ? 1 : c.n + 1;
    const until = n >= max ? now + lockS * 1000 : (fresh ? now + windowS * 1000 : c.until);
    await env.KV.put(key, JSON.stringify({ n, until }), { expirationTtl: Math.max(60, Math.ceil((until - now) / 1000) + 60) });
  };
  await bump('pinfail:' + ip, IP_MAX, IP_LOCK_S, IP_LOCK_S);
  await bump('pinfail:all', ALL_MAX, ALL_WINDOW_S, ALL_WINDOW_S);
}

async function aiShow(env) {
  if (!env.KV) return [];
  try { const v = JSON.parse((await env.KV.get('ai_show')) || '[]'); return Array.isArray(v) ? v.filter(x => LOC_RE.test(x)) : []; }
  catch (e) { return []; }
}

function isOn(m, loc) {
  if (!m.showOnLocation) return false;
  if (m.showToAllLocations) return true;
  return (m.locations || []).includes(loc);
}

async function allMenus(ghl) {
  const out = [];
  for (let skip = 0; skip < 1000; skip += 100) {
    const r = await ghl(`/custom-menus/?skip=${skip}&limit=100`);
    if (!r.ok) throw new Error('list ' + r.status);
    const j = await r.json();
    const page = j.customMenus || [];
    out.push(...page);
    if (page.length < 100) break;
  }
  return out;
}

async function allLocationIds(ghl, companyId) {
  const ids = [];
  for (let skip = 0; skip < 2000; skip += 100) {
    const r = await ghl(`/locations/search?companyId=${encodeURIComponent(companyId)}&skip=${skip}&limit=100`);
    if (!r.ok) throw new Error('locations ' + r.status);
    const page = (await r.json()).locations || [];
    ids.push(...page.map(l => l.id));
    if (page.length < 100) break;
  }
  return ids;
}

function safeEqual(a, b) {
  a = String(a); b = String(b);
  let diff = a.length ^ b.length;
  for (let i = 0; i < Math.max(a.length, b.length); i++) diff |= (a.charCodeAt(i) || 0) ^ (b.charCodeAt(i) || 0);
  return diff === 0 && a.length > 0;
}
