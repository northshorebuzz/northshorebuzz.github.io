/* ============================================================
   AUTO LINK IN BIO WORKER (Version 9) — Cloudflare Worker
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
     GET  /stats/<client>        click counts by month. Needs the write key
                                 or the client's editor key (X-Edit-Key).
     GET  /<client>/editor?k=KEY the client's editor (nsb/auto-link-in-bio/
                                 editor.html). KEY = KV editkey:<client>.
                                 This URL is the client's NSB CRM menu link.
     GET  /settings/<client>     live settings (KV, else GitHub settings.json)
     POST /settings/<client>     editor saves name, title, photo, buttons,
                                 listings.pinned (order), .hidden, .newTag,
                                 .max (homes shown, 1-6), .newDays (1-90),
                                 .openHouses {id:{date,start,end}}, and
                                 colours (role -> brand colour name or #hex).
                                 Header X-Edit-Key. Last 10 saves kept in
                                 KV history:<client> for undo.
     POST /upload/<client>       editor photo upload into the client's NSB
                                 CRM media library. Header X-Edit-Key.

   Timer (hourly): clients whose settings have listings.feedUrl get
   that feed re-read (outside sites, e.g. WordPress). NSB CRM sites
   push listings with POST instead.

   Bindings:
     ALIB      KV namespace "auto-link-in-bio" (listings + click counts)
   Secrets (set in Cloudflare only, never here):
     WRITE_KEY  one key for POST /listings and /stats. Until it is
                set, those routes refuse everything.
     CRM_TOKENS JSON {"<client>":"<NSB CRM private integration token,
                media write>"} for photo uploads. Until set, uploads
                say "not switched on yet".
   KV keys: listings:<client>, settings:<client>, history:<client>,
     editkey:<client> (the editor link's key; swap it in KV to lock
     an old link out), clicks:<client>:<yyyy-mm>:<id>, clients
   V2 (Nov 29, 2026): client editor, live settings in KV, photo upload.
   V3 (Nov 29, 2026): pinned listings (order kept, newest fill the rest).
   V4 (Nov 29, 2026): hidden listings, New label switch, homes-shown count.
   V5 (Nov 29, 2026): editor can read its own client's click stats.
   V6 (Nov 29, 2026): how long the New label stays (newDays).
   V7 (Nov 29, 2026): open houses per listing.
   V8 (Nov 29, 2026): adds UTMs (settings.utm) to clicks going to the
     client's own site; utm_content = the button or home id.
   V9 (Nov 29, 2026): editor saves colour roles (Settings > Colours).
   ============================================================ */

const ROOT = 'https://northshorebuzz.github.io/';
const RAW = 'https://raw.githubusercontent.com/northshorebuzz/northshorebuzz.github.io/main/';
const PAGE = 'nsb/auto-link-in-bio/index.html';
const EDITOR = 'nsb/auto-link-in-bio/editor.html';
const CLIENT_RE = /^[a-z0-9-]{1,40}$/;
const ID_RE = /^[a-z0-9-]{1,80}$/;

const cors = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Methods': 'GET, POST, OPTIONS', 'Access-Control-Allow-Headers': 'Authorization, Content-Type' };
const json = (status, body, extra = {}) => new Response(JSON.stringify(body), { status, headers: { ...cors, 'Content-Type': 'application/json', 'Cache-Control': 'no-store', ...extra } });

const getJSON = async (url) => { const r = await fetch(url, { cf: { cacheTtl: 60 } }); if (!r.ok) throw new Error(url + ' ' + r.status); return r.json(); };
async function settingsFor(env, client) {
  const saved = await env.ALIB.get('settings:' + client, 'json');
  return saved || getJSON(RAW + 'clients/' + client + '/settings.json');
}
const editOk = async (req, env, client) => { const k = await env.ALIB.get('editkey:' + client); return !!k && req.headers.get('X-Edit-Key') === k; };
const linkUrl = (u) => typeof u === 'string' && /^(https:\/\/|tel:|mailto:)/.test(u) && u.length < 2000;
const str = (v, n) => String(v == null ? '' : v).trim().slice(0, n);
const esc = (s) => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

async function listingsFor(env, client) {
  const saved = await env.ALIB.get('listings:' + client, 'json');
  if (saved) return saved;
  try { return await getJSON(RAW + 'clients/' + client + '/listings.json'); } catch { return { listings: [] }; }
}

const authed = (req, env) => !!env.WRITE_KEY && req.headers.get('Authorization') === 'Bearer ' + env.WRITE_KEY;
const safeUrl = (u) => typeof u === 'string' && /^https:\/\//.test(u) && u.length < 2000;
const month = () => new Date().toISOString().slice(0, 7);
// settings.utm = { source, medium, campaign, domains: ['tansysverre.com'] }
// Only links to those domains get tagged, and never if they already carry UTMs.
const withUtm = (u, s, id) => {
  try {
    const U = (s && s.utm) || {};
    if (!U.source || !/^https:\/\//.test(u)) return u;
    const x = new URL(u);
    if (!(U.domains || []).some(d => x.hostname === d || x.hostname.endsWith('.' + d))) return u;
    if (x.searchParams.has('utm_source')) return u;
    x.searchParams.set('utm_source', U.source);
    if (U.medium) x.searchParams.set('utm_medium', U.medium);
    if (U.campaign) x.searchParams.set('utm_campaign', U.campaign);
    x.searchParams.set('utm_content', id);
    return x.toString();
  } catch { return u; }
};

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

    // GET /<client>/editor?k=KEY : the client's editor
    if (parts.length === 2 && parts[1] === 'editor' && req.method === 'GET' && CLIENT_RE.test(parts[0])) {
      const client = parts[0];
      const k = new URL(req.url).searchParams.get('k') || '';
      const want = await env.ALIB.get('editkey:' + client);
      if (!want || k !== want) return new Response('This editor link has expired. Ask Buzz for a new one.', { status: 403, headers: { 'Content-Type': 'text/plain; charset=utf-8' } });
      const r = await fetch(RAW + EDITOR, { cf: { cacheTtl: 60 } });
      if (!r.ok) return new Response('Editor not found', { status: 502 });
      const html = (await r.text()).replace('<html lang="en">', `<html lang="en" data-client="${esc(client)}" data-key="${esc(k)}">`);
      return new Response(html, { headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer' } });
    }

    const [route, client, id] = parts;
    if (!client || !CLIENT_RE.test(client)) return json(404, { error: 'not found' });

    if (route === 'settings' && req.method === 'GET') {
      try { return json(200, await settingsFor(env, client)); } catch { return json(404, { error: 'no settings' }); }
    }

    if (route === 'settings' && req.method === 'POST') {
      if (!(await editOk(req, env, client))) return json(401, { error: 'This editor link has expired. Reload or ask Buzz.' });
      let b; try { b = await req.json(); } catch { return json(400, { error: 'bad JSON' }); }
      const cur = await settingsFor(env, client);
      const p = b.profile || {};
      const name = str(p.name, 60), title = str(p.title, 60), photo = str(p.photo, 2000);
      if (!name) return json(400, { error: "Your name can't be empty." });
      if (photo && !safeUrl(photo)) return json(400, { error: 'Photo must be an https link.' });
      const links = [];
      for (const l of (Array.isArray(b.links) ? b.links : []).slice(0, 12)) {
        const lid = str(l.id, 80).toLowerCase(), label = str(l.label, 40), url = str(l.url, 2000);
        if (!ID_RE.test(lid) || lid.startsWith('listing-') || !label || !linkUrl(url)) return json(400, { error: 'Every button needs text and a link starting with https://' });
        if (!links.some(x => x.id === lid)) links.push({ id: lid, label, url });
      }
      const pinned = [];
      for (const pid of (b.listings && Array.isArray(b.listings.pinned) ? b.listings.pinned : []).slice(0, 12)) {
        const v = str(pid, 80).toLowerCase();
        if (ID_RE.test(v) && !pinned.includes(v)) pinned.push(v);
      }
      const hidden = [];
      for (const hid of (b.listings && Array.isArray(b.listings.hidden) ? b.listings.hidden : []).slice(0, 50)) {
        const v = str(hid, 80).toLowerCase();
        if (ID_RE.test(v) && !hidden.includes(v)) hidden.push(v);
      }
      const L0 = cur.listings || {}, Lb = b.listings || {};
      const newTag = typeof Lb.newTag === 'boolean' ? Lb.newTag : L0.newTag !== false;
      const max = Math.min(6, Math.max(1, Math.round(Number(Lb.max || L0.max || 3)) || 3));
      const newDays = Math.min(90, Math.max(1, Math.round(Number(Lb.newDays || L0.newDays || 14)) || 14));
      const openHouses = {};
      const ohIn = Lb.openHouses && typeof Lb.openHouses === 'object' ? Lb.openHouses : {};
      for (const [oid, o] of Object.entries(ohIn).slice(0, 30)) {
        const k = str(oid, 80).toLowerCase();
        const date = str(o && o.date, 10), start = str(o && o.start, 5), end = str(o && o.end, 5);
        if (!ID_RE.test(k) || !/^\d{4}-\d{2}-\d{2}$/.test(date)) continue;
        if ((start && !/^\d{2}:\d{2}$/.test(start)) || (end && !/^\d{2}:\d{2}$/.test(end))) continue;
        openHouses[k] = { date, start, end };
      }
      const colours = { ...(cur.colours || {}) };
      for (const role of ['background', 'name', 'title', 'button', 'buttonText', 'accent']) {
        const v = b.colours && typeof b.colours[role] === 'string' ? b.colours[role].trim() : null;
        if (v && (/^#[0-9a-f]{6}$/i.test(v) || /^[A-Za-z0-9 ]{1,40}$/.test(v))) colours[role] = v;
      }
      const next = { ...cur, profile: { ...cur.profile, name, title, photo: photo || cur.profile.photo }, links, listings: { ...L0, pinned: pinned.filter(x => !hidden.includes(x)), hidden, newTag, max, newDays, openHouses }, colours };
      const hist = (await env.ALIB.get('history:' + client, 'json')) || [];
      hist.unshift({ at: new Date().toISOString(), settings: cur });
      await env.ALIB.put('history:' + client, JSON.stringify(hist.slice(0, 10)));
      await env.ALIB.put('settings:' + client, JSON.stringify(next));
      return json(200, { saved: true });
    }

    if (route === 'upload' && req.method === 'POST') {
      if (!(await editOk(req, env, client))) return json(401, { error: 'This editor link has expired. Reload or ask Buzz.' });
      let tokens = {}; try { tokens = JSON.parse(env.CRM_TOKENS || '{}'); } catch { }
      if (!tokens[client]) return json(503, { error: "Photo upload isn't switched on yet. Ask Buzz." });
      const form = await req.formData();
      const file = form.get('file');
      if (!file || typeof file === 'string' || !/^image\/(jpeg|png|webp)$/.test(file.type) || file.size > 8e6) return json(400, { error: 'Use a JPG, PNG or WebP under 8 MB.' });
      const up = new FormData();
      up.append('file', file, file.name || 'headshot.jpg');
      up.append('name', 'link-in-bio-' + Date.now() + '-' + (file.name || 'headshot.jpg'));
      const r = await fetch('https://services.leadconnectorhq.com/medias/upload-file', { method: 'POST', headers: { Authorization: 'Bearer ' + tokens[client], Version: '2021-07-28', Accept: 'application/json' }, body: up });
      const j = await r.json().catch(() => ({}));
      if (!r.ok || !safeUrl(j.url)) return json(502, { error: 'The NSB CRM upload failed. Try again.' });
      return json(200, { url: j.url });
    }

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
          const l = ((await settingsFor(env, client)).links || []).find(x => x.id === id);
          dest = l && l.url;
        }
      } catch { }
      if (!linkUrl(dest)) return Response.redirect(ROOT + 'nsb/auto-link-in-bio/?c=' + client, 302);
      const key = `clicks:${client}:${month()}:${id}`;
      const n = Number(await env.ALIB.get(key)) || 0;
      await env.ALIB.put(key, String(n + 1));   // close enough for link-in-bio volumes
      let s = {}; try { s = await settingsFor(env, client); } catch { }
      return Response.redirect(withUtm(dest, s, id), 302);
    }

    if (route === 'stats' && req.method === 'GET') {
      if (!authed(req, env) && !(await editOk(req, env, client))) return json(401, { error: 'key needed' });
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
        const s = await settingsFor(env, client);
        const feed = s.listings && s.listings.feedUrl;
        if (!safeUrl(feed)) continue;
        const data = await getJSON(feed);
        await upsert(env, client, (data.listings || []).slice(0, 50));
      } catch (e) { console.log('feed', client, String(e)); }
    }
  }
};
