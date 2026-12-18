/* ============================================================
   NSB TO-DO TIMELINE WORKER (Version 2) — Cloudflare Worker
   One tool, many clients. Serves the page and keeps shared ticks.

   Routes (<client> = folder name in clients/, e.g. "moso"):
     GET  /<client>?k=<key>   -> the page (nsb/todo-timeline/index.html,
                                read fresh from GitHub) with the
                                client's settings filled in. This URL
                                is what goes in the CRM sidebar.
     GET  /<client>/data      -> { plan, state, brand }
                                plan  = clients/<client>/todo.json (GitHub)
                                state = ticks, notes, added to-dos, order (KV)
                                brand = font + accent from the Brand Hub file
     POST /<client>/state     -> one change to the shared state (KV)
   /data and /state need header  X-Key: <key>

   Storage (KV binding TODO):
     key:<client>    the client's access key (set by Claude, never in GitHub)
     state:<client>  { items:{id:{d,a,by,at}}, added:[...], order:{tab:[ids]} }
   Plan content (steps, info, Copy prompts) lives in GitHub, not KV.
   Optional secret GITHUB_TOKEN: read GitHub without the CDN delay.

   V1 (Dec 18, 2026): Setup, Marketing, Big picture; shared ticks,
   notes, add a to-do, drag order. Contacts tab = placeholder.
   V2 (Dec 18, 2026): tabs are Setup, Marketing, Requests
   (Contacts dropped, Big picture became Requests).
   ============================================================ */

const REPO = 'northshorebuzz/northshorebuzz.github.io';
const PAGE = 'nsb/todo-timeline/index.html';
const MAX = 20000;            // bytes per POST
const TABS = ['setup', 'marketing', 'requests'];

export default {
  async fetch(req, env) {
    const url = new URL(req.url);
    const m = url.pathname.match(/^\/([a-z0-9-]+)(?:\/(data|state))?\/?$/);
    const json = (status, body) => new Response(JSON.stringify(body), {
      status, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' }
    });
    if (!m) return new Response('Not found', { status: 404 });
    const client = m[1], route = m[2] || 'page';

    const realKey = await env.TODO.get('key:' + client);
    if (!realKey) return new Response('Not found', { status: 404 });
    const given = route === 'page' ? url.searchParams.get('k') : req.headers.get('X-Key');
    if (!given || !same(given, realKey)) {
      return route === 'page'
        ? new Response('Open this from your NSB CRM menu.', { status: 403, headers: { 'Content-Type': 'text/plain' } })
        : json(401, { ok: false, error: 'Wrong or missing key' });
    }

    const gh = async (path) => {
      if (env.GITHUB_TOKEN) {
        const r = await fetch(`https://api.github.com/repos/${REPO}/contents/${path}?ref=main`, {
          headers: { 'Authorization': `Bearer ${env.GITHUB_TOKEN}`, 'Accept': 'application/vnd.github.raw', 'User-Agent': 'nsb-todo-timeline' }
        });
        return r.ok ? r.text() : null;
      }
      const r = await fetch(`https://raw.githubusercontent.com/${REPO}/main/${path}?t=${Date.now()}`, { cf: { cacheTtl: 0 } });
      return r.ok ? r.text() : null;
    };

    if (route === 'page') {
      if (req.method !== 'GET') return new Response('GET only', { status: 405 });
      const html = await gh(PAGE);
      if (!html) return new Response('The to-do timeline is not available right now.', { status: 503 });
      const cfg = JSON.stringify({ client, api: `/${client}`, key: realKey }).replace(/</g, '\\u003c');
      return new Response(html.replace('</head>', `<script>window.NSB_TODO=${cfg};</script>\n</head>`), {
        headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer' }
      });
    }

    const loadState = async () => {
      let s = null;
      try { s = JSON.parse(await env.TODO.get('state:' + client) || 'null'); } catch (e) {}
      s = s || {};
      s.items = s.items || {}; s.added = s.added || []; s.order = s.order || {};
      return s;
    };

    if (route === 'data') {
      if (req.method !== 'GET') return json(405, { ok: false, error: 'GET only' });
      const planText = await gh(`clients/${client}/todo.json`);
      if (!planText) return json(502, { ok: false, error: 'Plan not found' });
      let plan; try { plan = JSON.parse(planText); } catch (e) { return json(502, { ok: false, error: 'Plan is not valid JSON' }); }
      let brand = null;
      if (plan.locationId && /^[A-Za-z0-9]+$/.test(plan.locationId)) {
        try {
          const b = JSON.parse(await gh(`nsb/brand/brands/${plan.locationId}.json`) || 'null');
          if (b) brand = { font: (b.fonts && b.fonts[0] && b.fonts[0].name) || null, accent: (b.colours && b.colours[0] && b.colours[0].hex) || null };
        } catch (e) {}
      }
      return json(200, { ok: true, plan, state: await loadState(), brand });
    }

    // POST /state
    if (req.method !== 'POST') return json(405, { ok: false, error: 'POST only' });
    const raw = await req.text();
    if (raw.length > MAX) return json(413, { ok: false, error: 'Too big' });
    let b; try { b = JSON.parse(raw); } catch (e) { return json(400, { ok: false, error: 'Not valid JSON' }); }
    const s = await loadState();
    const who = str(b.who, 40), at = new Date().toISOString();
    const okId = (x) => typeof x === 'string' && /^[a-z0-9_-]{1,40}$/i.test(x);

    if (b.op === 'set') {
      if (!okId(b.id)) return json(400, { ok: false, error: 'Bad id' });
      const cur = s.items[b.id] || {};
      if ('d' in b) cur.d = !!b.d;
      if ('a' in b) cur.a = str(b.a, 4000);
      cur.by = who; cur.at = at;
      s.items[b.id] = cur;
    } else if (b.op === 'add') {
      if (!TABS.includes(b.tab)) return json(400, { ok: false, error: 'Bad tab' });
      const title = str(b.title, 200).trim();
      if (!title) return json(400, { ok: false, error: 'Add a title' });
      if (s.added.length >= 300) return json(400, { ok: false, error: 'Too many added to-dos' });
      const id = 'u' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
      s.added.push({ id, tab: b.tab, title, who: str(b.forWho, 60), notes: str(b.notes, 4000), by: who, at });
    } else if (b.op === 'remove') {
      if (!okId(b.id)) return json(400, { ok: false, error: 'Bad id' });
      s.added = s.added.filter(x => x.id !== b.id);
      delete s.items[b.id];
    } else if (b.op === 'order') {
      if (!TABS.includes(b.tab) || !Array.isArray(b.order) || b.order.length > 400 || !b.order.every(okId)) return json(400, { ok: false, error: 'Bad order' });
      s.order[b.tab] = b.order;
    } else {
      return json(400, { ok: false, error: 'Unknown op' });
    }
    await env.TODO.put('state:' + client, JSON.stringify(s));
    return json(200, { ok: true, state: s });
  }
};

function str(v, n) { return String(v == null ? '' : v).slice(0, n); }
function same(a, b) {
  if (a.length !== b.length) return false;
  let r = 0; for (let i = 0; i < a.length; i++) r |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return r === 0;
}
