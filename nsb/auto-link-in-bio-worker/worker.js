/* ============================================================
   AUTO LINK IN BIO WORKER (Version 1) — Cloudflare Worker
   Worker name: nsb-auto-link-in-bio
   Address: https://nsb-auto-link-in-bio.buzz-026.workers.dev
   Reference copy only. The running copy lives in Cloudflare.

   Routes (client = folder name in clients/, e.g. "tansy"):
     GET  /<client>              the client's link-in-bio page
                                 (nsb/auto-link-in-bio/index.html, read
                                 fresh from GitHub, client filled in)
     GET  /listings/<client>     the client's listings (KV, else the
                                 starter clients/<client>/listings.json)
     POST /listings/<client>     add or update one listing (new listing
                                 skill Stage 9b). Needs the write key.
     GET  /go/<client>/<id>      counts the click, then sends people to
                                 the link or listing with that id. Only
                                 URLs from the client's own settings or
                                 listings, never a URL in the request.
     GET  /stats/<client>        click counts by month. Needs the write key.

   Timer (hourly): clients whose settings have listings.feedUrl get
   that feed re-read (outside sites, e.g. WordPress). NSB CRM sites
   push listings with POST instead.

   Bindings:
     ALIB      KV namespace "auto-link-in-bio" (listings + click counts)
   Secrets (set in Cloudflare only, never here):
     WRITE_KEY  one key for POST /listings and /stats. Until it is
                set, those routes refuse everything.
   ============================================================ */

const ROOT = 'https://northshorebuzz.github.io/';
const RAW = 'https://raw.githubusercontent.com/northshorebuzz/northshorebuzz.github.io/main/';
const PAGE = 'nsb/auto-link-in-bio/index.html';
const CLIENT_RE = /^[a-z0-9-]{1,40}$/;
const ID_RE = /^[a-z0-9-]{1,80}$/;

const cors = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Methods': 'GET, POST, OPTIONS', 'Access-Control-Allow-Headers': 'Authorization, Content-Type' };
const json = (status, body, extra = {}) => new Response(JSON.stringify(body), { status, headers: { ...cors, 'Content-Type': 'application/json', 'Cache-Control': 'no-store', ...extra } });

const getJSON = async (url) => { const r = await fetch(url, { cf: { cacheTtl: 60 } }); if (!r.ok) throw new Error(url + ' ' + r.status); return r.json(); };
const settingsFor = (client) => getJSON(RAW + 'clients/' + client + '/settings.json');

async function listingsFor(env, client) {
  const saved = await env.ALIB.get('listings:' + client, 'json');
  if (saved) return saved;
  try { return await getJSON(RAW + 'clients/' + client + '/listings.json'); } catch { return { listings: [] }; }
}

const authed = (req, env) => !!env.WRITE_KEY && req.headers.get('Authorization') === 'Bearer ' + env.WRITE_KEY;
const safeUrl = (u) => typeof u === 'string' && /^https:\/\//.test(u) && u.length < 2000;
const month = () => new Date().toISOString().slice(0, 7);

function cleanListing(h) {
  const id = String(h.id || '').toLowerCase();
  if (!ID_RE.test(id) || !h.address || !safeUrl(h.url)) return null;
  return {
    id, address: String(h.address).slice(0, 120), area: String(h.area || '').slice(0, 80),
    price: String(h.price || '').slice(0, 30), beds: Number(h.beds) || null, baths: Number(h.baths) || null,
    listed: /^\d{4}-\d{2}-\d{2}/.test(h.listed || '') ? h.listed.slice(0, 10) : new Date().toISOString().slice(0, 10),
    status: ['active', 'sold', 'off'].includes(h.status) ? h.status : 'active',
    photo: safeUrl(h.photo) ? h.photo : '', url: h.url
  };
}

async function upsert(env, client, items) {
  const cur = await listingsFor(env, client);
  const byId = new Map((cur.listings || []).map(h => [h.id, h]));
  let n = 0;
  for (const raw of items) { const h = cleanListing(raw); if (h) { byId.set(h.id, { ...byId.get(h.id), ...h }); n++; } }
  const out = { asOf: new Date().toISOString().slice(0, 10), listings: [...byId.values()] };
  await env.ALIB.put('listings:' + client, JSON.stringify(out));
  return n;
}

export default {
  async fetch(req, env) {
    if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors });
    const parts = new URL(req.url).pathname.split('/').filter(Boolean);

    // GET /<client> : the page
    if (parts.length === 1 && req.method === 'GET' && CLIENT_RE.test(parts[0])) {
      const client = parts[0];
      const r = await fetch(RAW + PAGE, { cf: { cacheTtl: 60 } });
      if (!r.ok) return new Response('Page not found', { status: 502 });
      const html = (await r.text()).replace('<html lang="en">', `<html lang="en" data-client="${client}">`);
      return new Response(html, { headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'public, max-age=60' } });
    }

    const [route, client, id] = parts;
    if (!client || !CLIENT_RE.test(client)) return json(404, { error: 'not found' });

    if (route === 'listings' && req.method === 'GET') return json(200, await listingsFor(env, client));

    if (route === 'listings' && req.method === 'POST') {
      if (!authed(req, env)) return json(401, { error: 'key needed' });
      let body; try { body = await req.json(); } catch { return json(400, { error: 'bad JSON' }); }
      const items = Array.isArray(body.listings) ? body.listings : [body];
      const n = await upsert(env, client, items.slice(0, 50));
      return n ? json(200, { saved: n }) : json(400, { error: 'listing needs id, address and an https url' });
    }

    if (route === 'go' && req.method === 'GET' && id && ID_RE.test(id)) {
      let dest = null;
      try {
        if (id.startsWith('listing-')) {
          const h = (await listingsFor(env, client)).listings.find(x => x.id === id.slice(8));
          dest = h && h.url;
        } else {
          const l = ((await settingsFor(client)).links || []).find(x => x.id === id);
          dest = l && l.url;
        }
      } catch { }
      if (!safeUrl(dest)) return Response.redirect(ROOT + 'nsb/auto-link-in-bio/?c=' + client, 302);
      const key = `clicks:${client}:${month()}:${id}`;
      const n = Number(await env.ALIB.get(key)) || 0;
      await env.ALIB.put(key, String(n + 1));   // close enough for link-in-bio volumes
      return Response.redirect(dest, 302);
    }

    if (route === 'stats' && req.method === 'GET') {
      if (!authed(req, env)) return json(401, { error: 'key needed' });
      const out = {};
      let cursor;
      do {
        const page = await env.ALIB.list({ prefix: `clicks:${client}:`, cursor });
        for (const k of page.keys) {
          const [, , m, linkId] = k.name.split(':');
          (out[m] = out[m] || {})[linkId] = Number(await env.ALIB.get(k.name)) || 0;
        }
        cursor = page.list_complete ? null : page.cursor;
      } while (cursor);
      return json(200, { client, clicks: out });
    }

    return json(404, { error: 'not found' });
  },

  // Hourly: re-read outside listing feeds (same JSON shape as listings.json)
  async scheduled(event, env) {
    const clients = (await env.ALIB.get('clients', 'json')) || ['tansy'];
    for (const client of clients) {
      try {
        const s = await settingsFor(client);
        const feed = s.listings && s.listings.feedUrl;
        if (!safeUrl(feed)) continue;
        const data = await getJSON(feed);
        await upsert(env, client, (data.listings || []).slice(0, 50));
      } catch (e) { console.log('feed', client, String(e)); }
    }
  }
};
