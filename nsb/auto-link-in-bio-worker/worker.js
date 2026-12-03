/* ============================================================
   AUTO LINK IN BIO WORKER (Version 20) — Cloudflare Worker
   Worker name: nsb-auto-link-in-bio
   Address: https://nsb-auto-link-in-bio.buzz-026.workers.dev
   Reference copy only. The running copy lives in Cloudflare.

   Routes (client = folder name in clients/, e.g. "tansy"):
     GET  /<client>              the client's link-in-bio page
                                 (nsb/auto-link-in-bio/index.html, read
                                 fresh from GitHub, client filled in)
     GET  /<client>/f            the same page for Facebook: every click
                                 from it is counted as Facebook (V11)
     Client's own address (V11): KV host:<hostname> = client, e.g.
       host:go.moso-bamboo.ca = moso. Then "/" = the page (Instagram)
       and "/f" = the page for Facebook. All other routes work there too.
     S links (V12): GET /<s code> on the client's own address, e.g.
       go.tansysverre.com/4477 = the home whose address starts 4477.
       Counts the click as Facebook, then sends people to the home.
       Also /<client>/<s code> on workers.dev. A clash gets a letter
       (4477b), oldest listing keeps the plain number.
     GET  /listings/<client>     the client's listings (KV, else the
                                 starter clients/<client>/listings.json),
                                 each with its S link code "s" (V12)
     POST /listings/<client>     add or update one listing (new listing
                                 skill Stage 9b). Needs the write key.
     GET  /go/<client>/<id>      counts the click, then sends people to
                                 the button, event or listing with that
                                 id. Only URLs from the client's own
                                 settings or listings, never a URL in the
                                 request. ?s=f = came from Facebook.
     GET  /stats/<client>        click counts by month. Needs the write key
                                 or the client's editor key (X-Edit-Key).
                                 Ids ending "~f" are the Facebook share of
                                 that id (the plain id is the total).
     GET  /<client>/editor?k=KEY the client's editor (nsb/auto-link-in-bio/
                                 editor.html). KEY = KV editkey:<client>.
                                 This URL is the client's NSB CRM menu link.
     GET  /<client>/stats?k=KEY  clicks widget for the client's NSB CRM
                                 dashboard (nsb/auto-link-in-bio/stats.html):
                                 month picker, All / IG / FB. Same key (V13)
     GET  /settings/<client>     live settings (KV, else GitHub settings.json)
     POST /settings/<client>     editor saves name, title, photo, buttons
                                 (+ image), events, listings.pinned (order),
                                 .hidden, .newTag, .max (1-6), .newDays (1-90),
                                 .openHouses {id:{date,start,end}}, and
                                 colours (role -> brand colour name or #hex).
                                 Header X-Edit-Key. Last 10 saves kept in
                                 KV history:<client> for undo.
     POST /upload/<client>       editor image upload into the client's NSB
                                 CRM media library. Header X-Edit-Key.
     GET  /media/<client>        the client's NSB CRM media library images
                                 (newest first) for the editor's image
                                 picker. Header X-Edit-Key. (V11)
     GET  /og/<client>?u=<url>   (V20) the page's share image (og:image)
                                 for a button or event. Header X-Edit-Key.
     GET  /img/<client>?u=<url>  (V19) passes an NSB CRM media image to
                                 the editor's cropper (the media host has
                                 no CORS). Header X-Edit-Key; NSB CRM
                                 media hosts only; images up to 20 MB.

   Timer (hourly): clients whose settings have listings.feedUrl get
   that feed re-read (outside sites, e.g. WordPress). NSB CRM sites
   push listings with POST instead.

   Bindings:
     ALIB      KV namespace "auto-link-in-bio" (listings + click counts)
   Secrets (set in Cloudflare only, never here):
     WRITE_KEY  one key for POST /listings and /stats. Until it is
                set, those routes refuse everything.
     CRM_TOKENS JSON {"<client>":"<NSB CRM private integration token,
                View + Edit Medias>"} for image uploads and the picker.
                Until set, they say "not switched on yet".
     CRM_TOKEN_<CLIENT>  (V16) one secret per client, e.g.
                CRM_TOKEN_MOSO, CRM_TOKEN_BIRG. Checked first; adding
                one never touches another client's token. CRM_TOKENS
                stays as the fallback (Tansy).
   KV keys: listings:<client>, settings:<client>, history:<client>,
     editkey:<client> (the editor link's key; swap it in KV to lock
     an old link out), clicks:<client>:<yyyy-mm>:<id>[~f], clients,
     host:<hostname>
   V2 (Nov 29, 2026): client editor, live settings in KV, photo upload.
   V3 (Nov 29, 2026): pinned listings (order kept, newest fill the rest).
   V4 (Nov 29, 2026): hidden listings, New label switch, homes-shown count.
   V5 (Nov 29, 2026): editor can read its own client's click stats.
   V6 (Nov 29, 2026): how long the New label stays (newDays).
   V7 (Nov 29, 2026): open houses per listing.
   V8 (Nov 29, 2026): adds UTMs (settings.utm) to clicks going to the
     client's own site; utm_content = the button or home id.
   V9 (Nov 29, 2026): editor saves colour roles (Settings > Colours).
   V10 (Nov 29, 2026): WordPress feeds. settings.listings.feedType "wp-json"
     reads a WordPress JSON array (e.g. BIRG bowenislandrealestate.com/
     wp-json/api/v1/properties): status New = active, Sold = sold, blank =
     off; listed = published; price = price_rendered. Photo and url are
     kept once set; a new home gets url = listings.pageBase + id + "/" and
     its page's og:image as the photo (best effort).
   V11 (Nov 30, 2026): Business clients (MOSO first). Client's own address
     (KV host:<hostname>), /f Facebook page, clicks split by Facebook
     (~f), events (settings.events: id, title, url, date, start, end,
     image), button images (links[].image), media picker (/media).
     A Facebook click's UTM source is "facebook".
   V12 (Dec 2, 2026): S links. Each home gets a short code from its
     address number (go.tansysverre.com/4477). The code is worked out
     from the listings every time (never stored): all homes, oldest
     listed first, so a sold home keeps its code and a clash gets b, c.
     An S link click counts as a Facebook click on listing-<id>.
   V13 (Dec 2, 2026): /<client>/stats?k=KEY serves the clicks widget
     (stats.html) for an iframe on the client's NSB CRM dashboard.
   V14 (Dec 2, 2026): /links = the page for Facebook (friendlier than /f,
     e.g. go.tansysverre.com/links). /f still works for links already out.
   V15 (Dec 2, 2026): settings.fbRoot = true flips it for that client:
     plain go.<domain> = Facebook (profile), /links = Instagram (bio).
     Tansy first. /f is always Facebook. Clients without it (MOSO) keep
     plain = Instagram, /links = Facebook.
   V16 (Dec 3, 2026): one photo-upload token secret per client,
     CRM_TOKEN_<CLIENT> (e.g. CRM_TOKEN_MOSO), checked before CRM_TOKENS.
   V17 (Dec 3, 2026): the page is sent already in the client's colours
     (settings + Brand Hub worked out here), so no navy flash first.
   V18 (Dec 3, 2026): S links for buttons and events, both skins:
     go.<domain>/<word> (e.g. go.moso-bamboo.ca/architects), also
     /<client>/<word> on workers.dev. The word is the button or event id
     without its random tail; worked out every time (never stored),
     oldest first so a clash gets -2. Counts as a Facebook click.
     GET /settings adds _s {id: word} for the editor's F buttons.
   V19 (Dec 3, 2026): logos. profile.photoBg (Brand Hub colour name or
     #hex, white if unset) sits behind the logo; profile.photoSrc keeps
     the original logo so Adjust re-frames from it. The page gets
     --photoBg up front. GET /img/<client> feeds the cropper.
   V20 (Dec 3, 2026): button and event images by default. GET /og/<client>
     reads the linked page's og:image (then twitter:image) for the editor.
     links[].noImage / events[].noImage = true (client chose No image)
     is saved so the default never refills it. 'og' reserved.
   ============================================================ */

const ROOT = 'https://northshorebuzz.github.io/';
const RAW = 'https://raw.githubusercontent.com/northshorebuzz/northshorebuzz.github.io/main/';
const PAGE = 'nsb/auto-link-in-bio/index.html';
const EDITOR = 'nsb/auto-link-in-bio/editor.html';
const STATS = 'nsb/auto-link-in-bio/stats.html';
const CLIENT_RE = /^[a-z0-9-]{1,40}$/;
const ID_RE = /^[a-z0-9-]{1,80}$/;

const cors = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Methods': 'GET, POST, OPTIONS', 'Access-Control-Allow-Headers': 'Authorization, Content-Type, X-Edit-Key' };
const json = (status, body, extra = {}) => new Response(JSON.stringify(body), { status, headers: { ...cors, 'Content-Type': 'application/json', 'Cache-Control': 'no-store', ...extra } });

// V12: S link codes, { listingId: '4477' }
const S_RE = /^[0-9]{1,6}[a-z]?$/;
function sCodes(listings) {
  const out = {}, taken = new Set();
  const all = [...(listings || [])].sort((a, b) => String(a.listed || '').localeCompare(String(b.listed || '')) || String(a.id).localeCompare(String(b.id)));
  for (const h of all) {
    const m = String(h.address || '').match(/^\s*(\d{1,6})/);
    if (!m) continue;
    let code = m[1], i = 0;
    while (taken.has(code) && i < 25) code = m[1] + 'bcdefghijklmnopqrstuvwxyz'[i++];
    if (taken.has(code)) continue;
    taken.add(code); out[h.id] = code;
  }
  return out;
}

const getJSON = async (url) => { const r = await fetch(url, { cf: { cacheTtl: 60 } }); if (!r.ok) throw new Error(url + ' ' + r.status); return r.json(); };
async function settingsFor(env, client) {
  const saved = await env.ALIB.get('settings:' + client, 'json');
  return saved || getJSON(RAW + 'clients/' + client + '/settings.json');
}
const editOk = async (req, env, client) => { const k = await env.ALIB.get('editkey:' + client); return !!k && req.headers.get('X-Edit-Key') === k; };
const linkUrl = (u) => typeof u === 'string' && /^(https:\/\/|tel:|mailto:)/.test(u) && u.length < 2000;
const str = (v, n) => String(v == null ? '' : v).trim().slice(0, n);
const esc = (s) => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const crmToken = (env, client) => {
  const own = env['CRM_TOKEN_' + String(client).toUpperCase().replace(/[^A-Z0-9]/g, '_')];
  if (own) return own;
  try { return JSON.parse(env.CRM_TOKENS || '{}')[client] || ''; } catch { return ''; }
};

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
// V11: a click from the Facebook page (?s=f) uses source "facebook".
const withUtm = (u, s, id, fb) => {
  try {
    const U = (s && s.utm) || {};
    if (!U.source || !/^https:\/\//.test(u)) return u;
    const x = new URL(u);
    if (!(U.domains || []).some(d => x.hostname === d || x.hostname.endsWith('.' + d))) return u;
    if (x.searchParams.has('utm_source')) return u;
    x.searchParams.set('utm_source', fb ? 'facebook' : U.source);
    if (U.medium) x.searchParams.set('utm_medium', U.medium);
    if (U.campaign) x.searchParams.set('utm_campaign', U.campaign);
    x.searchParams.set('utm_content', id);
    return x.toString();
  } catch { return u; }
};

// the page, with the client (and Facebook marker) filled in
// V17: the client's colours, worked out here so the page arrives in them
// (no flash of the default navy before settings load)
async function theme(env, client) {
  try {
    const s = await settingsFor(env, client);
    const brand = s.brandFile ? await getJSON(ROOT + s.brandFile).catch(() => ({ colours: [] })) : { colours: [] };
    const hexOf = (v) => { if (!v) return null; if (/^#[0-9a-f]{6}$/i.test(v)) return v; const c = (brand.colours || []).find(c => String(c.name).toLowerCase() === String(v).toLowerCase()); return c && /^#[0-9a-f]{6}$/i.test(c.hex) ? c.hex : null; };
    const map = { background: '--bg', name: '--name', title: '--title', button: '--btn', buttonText: '--btnText', accent: '--accent' };
    const vars = [];
    for (const [role, v] of Object.entries(s.colours || {})) { const h = hexOf(v); if (h && map[role]) vars.push(`${map[role]}:${h}`); }
    const bg = hexOf((s.colours || {}).background) || '#00374B';
    const n = parseInt(bg.slice(1), 16), light = (0.299 * (n >> 16) + 0.587 * (n >> 8 & 255) + 0.114 * (n & 255)) / 255 > 0.6;
    const pb = hexOf(((s.profile || {}).photoBg)); if (pb) vars.push('--photoBg:' + pb);   // V19
    vars.push(light ? '--card:rgba(0,0,0,.03);--line:rgba(0,0,0,.12)' : '--card:rgba(255,255,255,.06);--line:rgba(255,255,255,.14)');
    return { css: `<style id="alib-theme">:root{${vars.join(';')}}html{background:${bg}}</style>`, light };
  } catch { return { css: '', light: false }; }
}

async function page(client, src, env) {
  const [r, t] = await Promise.all([fetch(RAW + PAGE, { cf: { cacheTtl: 60 } }), theme(env, client)]);
  if (!r.ok) return new Response('Page not found', { status: 502 });
  const html = (await r.text()).replace('<html lang="en">', `<html lang="en" data-client="${client}"${src ? ` data-src="${src}"` : ''}>`)
    .replace('</head>', t.css + '</head>').replace('<body>', t.light ? '<body class="light">' : '<body>');
  return new Response(html, { headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'public, max-age=60' } });
}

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

// V10: WordPress listings feed (settings.listings.feedType = "wp-json")
const slug = (s) => String(s || '').toLowerCase().replace(/&amp;/g, 'and').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 80);
const unent = (s) => String(s || '').replace(/&amp;/g, '&').replace(/&#039;|&#39;/g, "'").replace(/&quot;/g, '"');
async function fromWordPress(env, client, s, rows) {
  const cur = await listingsFor(env, client);
  const old = new Map((cur.listings || []).map(h => [h.id, h]));
  const base = (s.listings && s.listings.pageBase) || '';
  const out = [];
  for (const r of rows.slice(0, 200)) {
    if (!r || !r.title) continue;
    const id = slug(unent(r.title));
    if (!id) continue;
    const status = r.status === 'New' ? 'active' : r.status === 'Sold' ? 'sold' : 'off';
    const prev = old.get(id) || {};
    const url = prev.url || (base && r.id ? base + r.id + '/' : '');
    let photo = prev.photo || '';
    if (!photo && status === 'active' && safeUrl(url)) {
      try {
        const p = await fetch(url, { headers: { 'User-Agent': 'Mozilla/5.0 (compatible; NSB Auto Link in Bio)' } });
        const m = (await p.text()).match(/<meta[^>]+property=["']og:image["'][^>]+content=["']([^"']+)["']/i);
        if (m) photo = m[1];
      } catch (e) { console.log('og:image', id, String(e)); }
    }
    out.push({ id, address: unent(r.title), area: unent(r.neighbourhood) || 'Bowen Island', price: r.price_rendered || '', beds: r.bedrooms, baths: r.bathrooms, listed: r.published || '', status, photo, url });
  }
  return out;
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

// count the click, then send people on (V12: shared by /go and S links)
async function go(env, client, id, fb) {
  let dest = null, s = {};
  try { s = await settingsFor(env, client); } catch { }
  try {
    if (id.startsWith('listing-')) {
      const h = (await listingsFor(env, client)).listings.find(x => x.id === id.slice(8));
      dest = h && h.url;
    } else if (id.startsWith('event-')) {
      const e = (s.events || []).find(x => x.id === id.slice(6));
      dest = e && e.url;
    } else {
      const l = (s.links || []).find(x => x.id === id);
      dest = l && l.url;
    }
  } catch { }
  if (!linkUrl(dest)) return Response.redirect(ROOT + 'nsb/auto-link-in-bio/?c=' + client, 302);
  const key = `clicks:${client}:${month()}:${id}`;
  const n = Number(await env.ALIB.get(key)) || 0;
  await env.ALIB.put(key, String(n + 1));   // close enough for link-in-bio volumes
  if (fb) { const fk = key + '~f'; await env.ALIB.put(fk, String((Number(await env.ALIB.get(fk)) || 0) + 1)); }
  return Response.redirect(withUtm(dest, s, id, fb), 302);
}

// V15: which page a path is. '' = Instagram, 'f' = Facebook.
// /f is always Facebook. settings.fbRoot flips plain vs /links.
async function srcFor(env, client, seg) {
  if (seg === 'f') return 'f';
  let fbRoot = false;
  try { fbRoot = !!(await settingsFor(env, client)).fbRoot; } catch { }
  const fb = seg === 'links' ? !fbRoot : fbRoot;
  return fb ? 'f' : '';
}

// V12: an S link code → that home, counted as Facebook
// V18: S link words for buttons and events, { id: 'architects' }
const W_RE = /^[a-z][a-z0-9-]{0,60}$/;
const RESERVED = new Set(['f', 'links', 'editor', 'stats', 'go', 'settings', 'listings', 'media', 'upload', 'img', 'og']);
function wordCodes(s) {
  const tail = /-(?=[a-z0-9]*\d)([a-z0-9]{6,10})$/;
  const items = [...(s.links || []).map(l => l.id), ...(s.events || []).map(e => 'event-' + e.id)];
  const age = (id) => { const m = id.match(tail); return m ? m[1] : ''; };   // the tail is when it was made
  items.sort((a, b) => age(a).localeCompare(age(b)) || a.localeCompare(b));
  const out = {}, taken = new Set();
  for (const id of items) {
    const raw = id.startsWith('event-') ? id.slice(6) : id;
    let base = raw.replace(tail, '') || raw;
    if (!W_RE.test(base)) continue;
    let code = base, i = 2;
    while (taken.has(code) || RESERVED.has(code)) code = base + '-' + i++;
    taken.add(code); out[id] = code;
  }
  return out;
}
async function wordLink(env, client, code) {
  let s = {}; try { s = await settingsFor(env, client); } catch { }
  const codes = wordCodes(s);
  const id = Object.keys(codes).find(k => codes[k] === code);
  if (!id) return Response.redirect(ROOT + 'nsb/auto-link-in-bio/?c=' + client, 302);
  return go(env, client, id, true);
}

async function sLink(env, client, code) {
  const L = await listingsFor(env, client);
  const codes = sCodes(L.listings);
  const hid = Object.keys(codes).find(k => codes[k] === code);
  if (!hid) return Response.redirect(ROOT + 'nsb/auto-link-in-bio/?c=' + client, 302);
  return go(env, client, 'listing-' + hid, true);
}

export default {
  async fetch(req, env) {
    if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors });
    const U = new URL(req.url);
    const parts = U.pathname.split('/').filter(Boolean);

    // V11: the client's own address, e.g. go.moso-bamboo.ca → moso
    if (req.method === 'GET' && !U.hostname.endsWith('.workers.dev') && (parts.length === 0 || (parts.length === 1 && (parts[0] === 'f' || parts[0] === 'links')))) {
      const hc = await env.ALIB.get('host:' + U.hostname);
      if (hc && CLIENT_RE.test(hc)) return page(hc, await srcFor(env, hc, parts[0] || ''), env);
    }
    // V12: S link on the client's own address, e.g. go.tansysverre.com/4477
    if (req.method === 'GET' && !U.hostname.endsWith('.workers.dev') && parts.length === 1 && S_RE.test(parts[0])) {
      const hc = await env.ALIB.get('host:' + U.hostname);
      if (hc && CLIENT_RE.test(hc)) return sLink(env, hc, parts[0]);
    }
    // V18: S link word on the client's own address, e.g. go.moso-bamboo.ca/architects
    if (req.method === 'GET' && !U.hostname.endsWith('.workers.dev') && parts.length === 1 && W_RE.test(parts[0]) && !RESERVED.has(parts[0])) {
      const hc = await env.ALIB.get('host:' + U.hostname);
      if (hc && CLIENT_RE.test(hc)) return wordLink(env, hc, parts[0]);
    }
    // V12: S link on workers.dev, /<client>/<code>
    if (parts.length === 2 && req.method === 'GET' && CLIENT_RE.test(parts[0]) && S_RE.test(parts[1])) return sLink(env, parts[0], parts[1]);

    // GET /<client> : the page
    if (parts.length === 1 && req.method === 'GET' && CLIENT_RE.test(parts[0])) return page(parts[0], '', env);
    // GET /<client>/f : the page for Facebook
    if (parts.length === 2 && (parts[1] === 'f' || parts[1] === 'links') && req.method === 'GET' && CLIENT_RE.test(parts[0])) return page(parts[0], await srcFor(env, parts[0], parts[1]), env);

    // GET /<client>/editor?k=KEY : the client's editor (V13: /stats = clicks widget)
    if (parts.length === 2 && (parts[1] === 'editor' || parts[1] === 'stats') && req.method === 'GET' && CLIENT_RE.test(parts[0])) {
      const client = parts[0];
      const k = U.searchParams.get('k') || '';
      const want = await env.ALIB.get('editkey:' + client);
      if (!want || k !== want) return new Response('This editor link has expired. Ask Buzz for a new one.', { status: 403, headers: { 'Content-Type': 'text/plain; charset=utf-8' } });
      const r = await fetch(RAW + (parts[1] === 'stats' ? STATS : EDITOR), { cf: { cacheTtl: 60 } });
      if (!r.ok) return new Response('Page not found', { status: 502 });
      const html = (await r.text()).replace('<html lang="en">', `<html lang="en" data-client="${esc(client)}" data-key="${esc(k)}">`);
      return new Response(html, { headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer' } });
    }

    // V18: S link word on workers.dev, /<client>/<word>
    if (parts.length === 2 && req.method === 'GET' && CLIENT_RE.test(parts[0]) && !RESERVED.has(parts[0]) && W_RE.test(parts[1]) && !RESERVED.has(parts[1])) return wordLink(env, parts[0], parts[1]);

    const [route, client, id] = parts;
    if (!client || !CLIENT_RE.test(client)) return json(404, { error: 'not found' });

    if (route === 'settings' && req.method === 'GET') {
      try { const s = await settingsFor(env, client); return json(200, { ...s, _s: wordCodes(s) }); } catch { return json(404, { error: 'no settings' }); }
    }

    if (route === 'settings' && req.method === 'POST') {
      if (!(await editOk(req, env, client))) return json(401, { error: 'This editor link has expired. Reload or ask Buzz.' });
      let b; try { b = await req.json(); } catch { return json(400, { error: 'bad JSON' }); }
      const cur = await settingsFor(env, client);
      const p = b.profile || {};
      const name = str(p.name, 60), title = str(p.title, 60), photo = str(p.photo, 2000);
      if (!name) return json(400, { error: "Your name can't be empty." });
      if (photo && !safeUrl(photo)) return json(400, { error: 'Photo must be an https link.' });
      // V19: logo background colour + the original logo for re-framing
      const photoBg = str(p.photoBg, 40), photoSrc = str(p.photoSrc, 2000);
      const pOut = {};
      if (/^#[0-9a-f]{6}$/i.test(photoBg) || /^[A-Za-z0-9 ]{1,40}$/.test(photoBg)) pOut.photoBg = photoBg;
      if (safeUrl(photoSrc)) pOut.photoSrc = photoSrc;
      const links = [];
      for (const l of (Array.isArray(b.links) ? b.links : []).slice(0, 12)) {
        const lid = str(l.id, 80).toLowerCase(), label = str(l.label, 40), url = str(l.url, 2000), image = str(l.image, 2000);
        if (!ID_RE.test(lid) || lid.startsWith('listing-') || lid.startsWith('event-') || !label || !linkUrl(url)) return json(400, { error: 'Every button needs text and a link starting with https://' });
        if (!links.some(x => x.id === lid)) links.push(safeUrl(image) ? { id: lid, label, url, image } : l.noImage === true ? { id: lid, label, url, noImage: true } : { id: lid, label, url });
      }
      // V11: events (date + start/end, glow on the page, gone once over)
      const events = [];
      for (const e of (Array.isArray(b.events) ? b.events : []).slice(0, 10)) {
        const eid = str(e.id, 70).toLowerCase(), etitle = str(e.title, 60), url = str(e.url, 2000), image = str(e.image, 2000);
        const date = str(e.date, 10), start = str(e.start, 5), end = str(e.end, 5);
        if (!ID_RE.test(eid) || !etitle || !/^\d{4}-\d{2}-\d{2}$/.test(date)) return json(400, { error: 'Every event needs a name and a date.' });
        if (url && !linkUrl(url)) return json(400, { error: 'Event links must start with https://' });
        if ((start && !/^\d{2}:\d{2}$/.test(start)) || (end && !/^\d{2}:\d{2}$/.test(end))) return json(400, { error: 'Check the event times.' });
        if (!events.some(x => x.id === eid)) events.push({ id: eid, title: etitle, url, date, start, end, ...(safeUrl(image) ? { image } : e.noImage === true ? { noImage: true } : {}) });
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
      const listings = cur.kind === 'business' ? L0 : { ...L0, pinned: pinned.filter(x => !hidden.includes(x)), hidden, newTag, max, newDays, openHouses };
      const next = { ...cur, profile: { ...cur.profile, name, title, photo: photo || cur.profile.photo, ...pOut }, links, events, listings, colours };
      const hist = (await env.ALIB.get('history:' + client, 'json')) || [];
      hist.unshift({ at: new Date().toISOString(), settings: cur });
      await env.ALIB.put('history:' + client, JSON.stringify(hist.slice(0, 10)));
      await env.ALIB.put('settings:' + client, JSON.stringify(next));
      return json(200, { saved: true });
    }

    if (route === 'upload' && req.method === 'POST') {
      if (!(await editOk(req, env, client))) return json(401, { error: 'This editor link has expired. Reload or ask Buzz.' });
      const token = crmToken(env, client);
      if (!token) return json(503, { error: "Image upload isn't switched on yet. Ask Buzz." });
      const form = await req.formData();
      const file = form.get('file');
      if (!file || typeof file === 'string' || !/^image\/(jpeg|png|webp)$/.test(file.type) || file.size > 8e6) return json(400, { error: 'Use a JPG, PNG or WebP under 8 MB.' });
      const up = new FormData();
      up.append('file', file, file.name || 'image.jpg');
      up.append('name', 'link-in-bio-' + Date.now() + '-' + (file.name || 'image.jpg'));
      const r = await fetch('https://services.leadconnectorhq.com/medias/upload-file', { method: 'POST', headers: { Authorization: 'Bearer ' + token, Version: '2021-07-28', Accept: 'application/json' }, body: up });
      const j = await r.json().catch(() => ({}));
      if (!r.ok || !safeUrl(j.url)) return json(502, { error: 'The NSB CRM upload failed. Try again.' });
      return json(200, { url: j.url });
    }

    // V20: the share image (og:image) of the page a button or event links to, so each gets a picture by default
    if (route === 'og' && req.method === 'GET') {
      if (!(await editOk(req, env, client))) return json(401, { error: 'This editor link has expired. Reload or ask Buzz.' });
      const u = U.searchParams.get('u') || '';
      if (!safeUrl(u)) return json(400, { error: 'Links must start with https://' });
      try {
        const r = await fetch(u, { headers: { 'User-Agent': 'Mozilla/5.0 (compatible; NSB-LinkInBio/1.0)', Accept: 'text/html' }, redirect: 'follow', cf: { cacheTtl: 3600 } });
        if (!r.ok || !/html/i.test(r.headers.get('content-type') || '')) return json(200, { image: '' });
        const html = (await r.text()).slice(0, 400000);
        const tag = (n) => {
          for (const m of html.matchAll(/<meta\b[^>]*>/gi)) {
            const k = (m[0].match(/\b(?:property|name)\s*=\s*["']([^"']+)["']/i) || [])[1];
            if (k && k.toLowerCase() === n) { const c = (m[0].match(/\bcontent\s*=\s*["']([^"']+)["']/i) || [])[1]; if (c) return c.trim(); }
          }
          return '';
        };
        let img = (tag('og:image:secure_url') || tag('og:image') || tag('twitter:image')).replace(/&amp;/g, '&');
        if (img) img = new URL(img, r.url || u).href.replace(/^http:\/\//, 'https://');
        return json(200, { image: safeUrl(img) ? img : '' });
      } catch (e) { console.log('og', u, String(e)); return json(200, { image: '' }); }
    }

    // V19: an NSB CRM media image for the editor's cropper (same origin, so the canvas can read it)
    if (route === 'img' && req.method === 'GET') {
      if (!(await editOk(req, env, client))) return json(401, { error: 'This editor link has expired. Reload or ask Buzz.' });
      const u = U.searchParams.get('u') || '';
      let h = ''; try { h = new URL(u).hostname; } catch { }
      if (!safeUrl(u) || !/(^|\.)(leadconnectorhq\.com|filesafe\.space|msgsndr\.com|storage\.googleapis\.com)$/.test(h)) return json(400, { error: "That image can't be opened here." });
      const r = await fetch(u, { cf: { cacheTtl: 300 } });
      const type = r.headers.get('content-type') || '';
      if (!r.ok || !/^image\//.test(type) || Number(r.headers.get('content-length') || 0) > 20e6) return json(502, { error: "Couldn't open that image." });
      return new Response(r.body, { headers: { ...cors, 'Content-Type': type, 'Cache-Control': 'no-store' } });
    }

    // V11: the client's NSB CRM media library images, newest first
    if (route === 'media' && req.method === 'GET') {
      if (!(await editOk(req, env, client))) return json(401, { error: 'This editor link has expired. Reload or ask Buzz.' });
      const token = crmToken(env, client);
      if (!token) return json(503, { error: "Your media library isn't switched on yet. Ask Buzz." });
      let s = {}; try { s = await settingsFor(env, client); } catch { }
      if (!s.locationId) return json(503, { error: "Your media library isn't switched on yet. Ask Buzz." });
      const q = new URLSearchParams({ altId: s.locationId, altType: 'location', sortBy: 'createdAt', sortOrder: 'desc', type: 'file', limit: '100' });
      const r = await fetch('https://services.leadconnectorhq.com/medias/files?' + q, { headers: { Authorization: 'Bearer ' + token, Version: '2021-07-28', Accept: 'application/json' } });
      const j = await r.json().catch(() => ({}));
      if (!r.ok) return json(502, { error: "Couldn't open your media library. Try again." });
      const files = (j.files || j.medias || []).filter(f => f && safeUrl(f.url) && (/^image\//.test(f.contentType || f.mimeType || '') || /\.(jpe?g|png|webp|gif|avif)(\?|$)/i.test(f.url)))
        .slice(0, 100).map(f => ({ name: str(f.name, 120), url: f.url }));
      return json(200, { files });
    }

    if (route === 'listings' && req.method === 'GET') {
      const L = await listingsFor(env, client), codes = sCodes(L.listings);
      return json(200, { ...L, listings: (L.listings || []).map(h => codes[h.id] ? { ...h, s: codes[h.id] } : h) });
    }

    if (route === 'listings' && req.method === 'POST') {
      if (!authed(req, env)) return json(401, { error: 'key needed' });
      let body; try { body = await req.json(); } catch { return json(400, { error: 'bad JSON' }); }
      const items = Array.isArray(body.listings) ? body.listings : [body];
      const n = await upsert(env, client, items.slice(0, 50));
      return n ? json(200, { saved: n }) : json(400, { error: 'listing needs id, address and an https url' });
    }

    if (route === 'go' && req.method === 'GET' && id && ID_RE.test(id)) return go(env, client, id, U.searchParams.get('s') === 'f');

    if (route === 'stats' && req.method === 'GET') {
      if (!authed(req, env) && !(await editOk(req, env, client))) return json(401, { error: 'key needed' });
      const out = {};
      let cursor;
      do {
        const pg = await env.ALIB.list({ prefix: `clicks:${client}:`, cursor });
        for (const k of pg.keys) {
          const [, , m, linkId] = k.name.split(':');
          (out[m] = out[m] || {})[linkId] = Number(await env.ALIB.get(k.name)) || 0;
        }
        cursor = pg.list_complete ? null : pg.cursor;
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
        const items = s.listings.feedType === 'wp-json' ? await fromWordPress(env, client, s, Array.isArray(data) ? data : []) : (data.listings || []).slice(0, 50);
        await upsert(env, client, items.slice(0, 80));
      } catch (e) { console.log('feed', client, String(e)); }
    }
  }
};
