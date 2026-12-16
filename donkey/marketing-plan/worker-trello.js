/* ============================================================
   LIVE TRELLO (Dec 9, 2026) — pasted into the marketing-plan Worker.
   This file in GitHub is the readable copy; the Worker runs its own copy.
   /data.json = GitHub data.json with "campaigns" and "loose" rebuilt live
   from Trello (cached 2 min). No daily run needed for Trello.

   If-then rules (carried over from the old Trello sync, Dec 9):
   - Campaigns = open cards in the Inbox board's Workblocks list, above the
     "⬇️ Dept. Campaigns" divider, with the Coast Outdoors or DCK label,
     not marked complete.
   - Campaign id = its key in campaigns.json when the card is listed there
     (so hide switches, binds and 📅 overrides keep working), else c_<shortLink>.
   - Checklists named Dependancy/Dependencies = "Can't run until" items
     ("Need X to give Y" -> who X, what Y). Every other checklist = a step group,
     named as in Trello.
   - Item dates: item due date, else a month + day in the text ("Nov. 20",
     "Week of Dec 7"), else a code (LS/GEN/SM + month letter + day, e.g.
     "SM N18"). J/M/A pick the nearest of Jan/Jun/Jul, Mar/May, Apr/Aug.
   - Item kind: GEN -> DCK, LS -> Coast; s/m, social, post, reel -> SM;
     email/newsletter -> Email; web/landing/page -> Web; poster/print -> Poster.
   - Extra cards ("more") = the register's other cards for that campaign, plus
     any card that attaches a link to the campaign card (Ash's spin-offs).
   - Loose = open cards in Inbox / Doing with the Coast Outdoors or DCK label
     that aren't part of a campaign. Plus Done cards with that label AND a due
     date in the last 30 days (shown ticked on the due date; Buzz's filter, Dec 9).
     Cards with the "additions/tweaks" label get tw:1 (+ la = last activity day); done tweak
     cards stay for 60 days even without a due date, for the Staff hours tweaks list. LS/GEN email cards are skipped (emails
     come live from Mailchimp). Cards starting RE:/RH:/GB: are revisions: skipped.
   - LMP label on a campaign card -> c.lmp = true.
   ============================================================ */

const TR_INBOX = '64fa353d344d8f603747e792';
const TR_LISTS = ['Inbox', 'Doing', 'Workblocks'];
const MNAMES = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
const MLET = { J: [0, 5, 6], F: [1], M: [2, 4], A: [3, 7], S: [8], O: [9], N: [10], D: [11] };

const trPtDay = iso => iso ? new Date(new Date(iso).getTime() - 7 * 3600e3).toISOString().slice(0, 10) : null;
function trNear(months, d, now = Date.now()) {
  let best = null;
  const y0 = new Date(now).getUTCFullYear();
  for (const y of [y0 - 1, y0, y0 + 1]) for (const m of months) {
    const t = Date.UTC(y, m, d);
    if (best == null || Math.abs(t - now) < Math.abs(best - now)) best = t;
  }
  return new Date(best).toISOString().slice(0, 10);
}
function trTextDate(s, now) {
  s = String(s || '');
  let m = /\b(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\.?\s*(\d{1,2})(?!\d)/i.exec(s);
  if (m) return trNear([MNAMES.indexOf(m[1].slice(0, 3).toLowerCase())], +m[2], now);
  m = /(?:^|[^A-Za-z])(?:LSN|LS|GEN|SM|S\/M|CSM|DSM)\s*[-–]?\s*([JFMASOND])\s*(\d{1,2})(?!\d)/i.exec(s);
  if (m) return trNear(MLET[m[1].toUpperCase()], +m[2], now);
  /* Buzz, Dec 13: bare leading code, Ash's style "D17 - Bibs are in" */
  m = /^\s*([JFMASOND])\s?(\d{1,2})\s*(?:[-–:]|$)/.exec(s);
  if (m) return trNear(MLET[m[1]], +m[2], now);
  return null;
}
function trKind(t, list = '') {
  const s = list + ' ' + t;
  if (/\bGEN\b/i.test(t)) return 'GEN';
  if (/\b(LS|LSN)\b|lightspeed/i.test(t)) return 'LS';
  if (/\bGEN\b/i.test(list)) return 'GEN';
  if (/\bLS\b/i.test(list)) return 'LS';
  if (/s\/m|social|\bposts?\b|reel|stor(y|ies)|insta|\bSM\b|tiktok/i.test(s)) return 'SM';
  if (/e-?mail|newsletter/i.test(s)) return 'Email';
  if (/poster|print|flyer/i.test(s)) return 'Poster';
  if (/web|landing|\bpage\b|site|seo/i.test(s)) return 'Web';
  return 'Task';
}
const trClean = t => String(t || '').replace(/\[([^\]]*)\]\([^)]*\)/g, '$1').replace(/\s+/g, ' ').trim();
const trBrands = c => {
  const n = (c.labels || []).map(l => l.name);
  return [n.includes('Coast Outdoors') && 'coast', n.includes('DCK') && 'dck'].filter(Boolean);
};
const trDone = it => it.state === 'complete' || it.state === 'COMPLETE';

function trGroups(card, now) {
  const g = {}, deps = [];
  const cls = [...(card.checklists || [])].sort((a, b) => (a.pos || 0) - (b.pos || 0));
  for (const cl of cls) {
    const its = [...(cl.checkItems || [])].sort((a, b) => (a.pos || 0) - (b.pos || 0));
    if (/^\s*depend[ae]n(cy|cies|t)/i.test(cl.name)) {
      for (const it of its) {
        const t = trClean(it.name);
        const m = /^need\s+(.+?)\s+to\s+(?:give|send|provide|get|confirm|share|approve)?\s*(.*)$/i.exec(t);
        const dp = { w: m ? m[1] : '', t: m ? (m[2] || t) : t, x: trDone(it) ? 1 : 0, ci: [it.id] };
        if (/\]\(https?:/.test(it.name || '')) { const r = String(it.name).replace(/\s+/g, ' ').trim(), mr = /^need\s+(.+?)\s+to\s+(?:give|send|provide|get|confirm|share|approve)?\s*(.*)$/i.exec(r); dp.h = mr ? (mr[2] || r) : r; } /* Buzz, Dec 13: keep links */
        deps.push(dp);
      }
      continue;
    }
    g[cl.name] = its.map(it => {
      const t = trClean(it.name), k = trKind(t, cl.name);
      const o = { d: trPtDay(it.due) || trTextDate(t, now), k, t, x: trDone(it) ? 1 : 0, ci: [it.id] };
      if (/\]\(https?:/.test(it.name || '')) o.h = String(it.name).replace(/\s+/g, ' ').trim(); /* Buzz, Dec 13: keep Trello [text](url) links for the page */
      if (/week of/i.test(t)) o.wk = 1;
      if (k === 'LS') o.b = ['coast'];
      if (k === 'GEN') o.b = ['dck'];
      return o;
    });
  }
  return { g, deps };
}

/* Grunt cards -> calendar status (Buzz, Dec 14, 2026). Lean: Trello labels only, no AI, no Mailchimp read.
   "GR - Email Work - <code> · <campaign>" in Revisions (RE/RH) or Done. Status: Additions / Tweaks = tweak,
   Check Required = check, ticked = ok (approved to schedule), in Done = done, else build (queued). */
function trGrunt(rv, done) {
  const out = [];
  const one = (c, inDone) => {
    const m = /^GR\s*-\s*(Email|Social)\s*Work\s*-\s*(.+?)(?:\s*·\s*(.+))?$/i.exec(String(c.name || '').trim());
    if (!m) return;
    const L = (c.labels || []).map(l => String(l.name || '').toLowerCase());
    const st = inDone ? 'done' : L.some(x => /addition|tweak/.test(x)) ? 'tweak' : L.some(x => /check\s*req/.test(x)) ? 'check' : c.dueComplete ? 'ok' : 'build';
    const d = String(c.desc || '');
    const mc = (/\((https:\/\/[a-z0-9.]*mailchimp\.com\/[^)\s]+)\)/i.exec(d) || [])[1] || '';
    const sec = h => ((new RegExp('#\\s*' + h + '\\s*\\n+([^\\n#][^\\n]*)', 'i')).exec(d) || [])[1] || '';
    out.push({ w: /social/i.test(m[1]) ? 'post' : 'email', code: m[2].trim(), cn: (m[3] || '').trim(), b: trBrands(c), d: trPtDay(c.due), st, u: c.shortLink, mc, sj: sec('Subject').trim(), pv: sec('Preview text').trim() });
  };
  (rv || []).forEach(c => one(c, false));
  (done || []).forEach(c => one(c, true));
  return out;
}

function trQuarter(day) {
  const d = day ? new Date(day + 'T12:00:00Z') : new Date();
  return 'Q' + (Math.floor(d.getUTCMonth() / 3) + 1) + ' ' + d.getUTCFullYear();
}

/* cards: Trello REST cards (with checklists, labels, attachments, list name in .list).
   reg: campaigns.json "campaigns". extra: cards fetched by shortLink (register cards outside the lists). */
/* Pinned to the calendar (Buzz, Dec 13): CAL label or "landing page" in the name. */
const trPin = c => (c.labels || []).some(l => /^cal$/i.test(String(l.name || '').trim())) || /landing\s*page/i.test(c.name || '');
function trBuild(cards, reg, extra = [], now = Date.now()) {
  const byShort = {};
  [...cards, ...extra].forEach(c => { byShort[c.shortLink] = c; });
  const regOf = s => Object.entries(reg || {}).find(([, r]) => (r.cards || []).includes(s));
  const wb = cards.filter(c => c.list === 'Workblocks').sort((a, b) => a.pos - b.pos);
  const stop = wb.findIndex(c => /dept\.?\s*campaigns/i.test(c.name));
  const camps = [], used = new Set(), usedBy = {};
  /* Breakout cards (Buzz, Dec 15): a Workblocks card linked to another is folded into the one with more brand labels, never its own campaign. */
  const wbList = (stop >= 0 ? wb.slice(0, stop) : wb).slice().sort((x, y) => (trBrands(y).length - trBrands(x).length) || (x.pos - y.pos));
  for (const c of wbList) {
    if (used.has(c.shortLink)) continue;
    const b = trBrands(c);
    if (!b.length || c.dueComplete) continue;
    const r = regOf(c.shortLink);
    const id = r ? r[0] : 'c_' + c.shortLink;
    const { g, deps } = trGroups(c, now);
    const days = [...String(c.desc || '').matchAll(/event day\s*\d+\s*[-–:]\s*([a-z]{3,})\.?\s*(\d{1,2})/gi)]
      .map(m => trNear([MNAMES.indexOf(m[1].slice(0, 3).toLowerCase())], +m[2], now)).filter(Boolean);
    const a = trPtDay(c.due && c.due.date !== undefined ? c.due.date : c.due) || days[0] || null;
    const camp = {
      id, n: trClean(c.name).replace(/\s*(holiday\s+)?cam[a-z]*\s*$/i, '').trim() || c.name,
      b, a, u: c.shortLink, q: trQuarter(a), deps, g, card: c.id,
      desc: String(c.desc || '').slice(0, 4000), more: []
    };
    if (!a) camp.an = 'No date on card yet';
    if (days.length) camp.days = days;
    if ((c.labels || []).some(l => l.name === 'LMP')) camp.lmp = true;
    used.add(c.shortLink);
    const moreS = new Set((r ? r[1].cards : []).filter(s => s !== c.shortLink));
    for (const o of cards) if ((o.attachments || []).some(at => String(at.url || '').includes('/c/' + c.shortLink))) moreS.add(o.shortLink);
    /* Buzz, Dec 15: a card whose description has a 'Parent campaign:' line linking this card is its breakout (no attachment needed) */
    for (const o of cards) if (o.shortLink !== c.shortLink && new RegExp('parent campaign:?\\**\\s*\\[?[^\\n]*trello\\.com/c/' + c.shortLink, 'i').test(o.desc || '')) moreS.add(o.shortLink);
    for (const at of (c.attachments || [])) { const m = /trello\.com\/c\/([A-Za-z0-9]{8})/.exec(at.url || ''); if (m) moreS.add(m[1]); }
    for (const s of moreS) {
      const m = byShort[s];
      if (!m || m.shortLink === c.shortLink) continue;
      used.add(s); usedBy[s] = id;
      camp.more.push({
        n: trClean(m.name), u: s, card: m.id, b: trBrands(m), list: m.list || '', done: !!m.dueComplete || m.list === 'Done',
        d: trPtDay(m.due) || trTextDate(m.name, now), desc: String(m.desc || '').slice(0, 2000), g: trGroups(m, now).g
      });
    }
    camps.push(camp);
  }
  camps.sort((x, y) => ((byShort[x.u] || {}).pos || 0) - ((byShort[y.u] || {}).pos || 0));
  const loose = [];
  for (const c of cards) {
    const pin = trPin(c);
    if (!['Inbox', 'Doing', 'Done'].includes(c.list) || (used.has(c.shortLink) && !pin)) continue;
    // Done cards only count with a due date in the last 30 days (Buzz's filter: due date = it lands on the calendar)
    const tw = (c.labels || []).some(l => /addition|tweak/i.test(l.name || ''));
    if (c.list === 'Done') { const dd = c.due && Date.parse(c.due), la = Date.parse(c.dateLastActivity || 0); const okDue = dd && dd >= now - 30 * 864e5 && (c.dueComplete || dd <= now + 864e5); if (!okDue && !((tw || pin) && la >= now - 60 * 864e5)) continue; }
    let b = trBrands(c); const t = trClean(c.name);
    if (!b.length && tw) b = ['coast'];
    if (!b.length && pin && usedBy[c.shortLink]) { const cc = camps.find(x => x.id === usedBy[c.shortLink]); if (cc) b = cc.b; }
    if (!b.length || /^(RE|RH|GB):/i.test(t) || /^(LS|LSN|GEN)\b/i.test(t)) continue;
    const { deps } = trGroups(c, now);
    const o = { d: trPtDay(c.due) || trTextDate(t, now), k: trKind(t), t, x: (c.dueComplete || c.list === 'Done') ? 1 : 0, b, u: c.shortLink, dd: c.due ? 1 : 0 };
    if (tw) { o.tw = 1; o.la = trPtDay(c.dateLastActivity); }
    if (pin) { o.pin = 1; o.la = trPtDay(c.dateLastActivity); if (usedBy[c.shortLink]) o.cid = usedBy[c.shortLink]; }
    const dep = deps.find(x => !x.x);
    if (dep) o.dep = dep.w ? dep.w + ': ' + dep.t : dep.t;
    loose.push(o);
  }
  return { campaigns: camps, loose };
}

/* GitHub data.json with campaigns + loose rebuilt live from Trello (cached 2 min).
   If Trello fails, the GitHub copy is served as-is (with trelloError set). */
async function liveData(env) {
  const base = JSON.parse(await fromGitHub('data.json'));
  try {
    const cache = caches.default, key = new Request('https://mp-cache.local/trello-v5');
    let live, hit = await cache.match(key);
    if (hit) live = await hit.json();
    else {
      const reg = (JSON.parse(await fromGitHub('campaigns.json')).campaigns) || {};
      const T = `key=${env.TRELLO_KEY}&token=${env.TRELLO_TOKEN}`;
      const F = 'fields=name,desc,shortLink,due,dueComplete,idList,labels,pos,dateLastActivity&checklists=all&checklist_fields=name,pos&attachments=true&attachment_fields=url';
      const lists = await (await fetch(`https://api.trello.com/1/boards/${TR_INBOX}/lists?filter=open&fields=name&${T}`)).json();
      const per = await Promise.all(lists.filter(l => TR_LISTS.includes(l.name)).map(l =>
        fetch(`https://api.trello.com/1/lists/${l.id}/cards?${F}&${T}`).then(r => r.json()).then(cs => cs.map(c => ({ ...c, list: l.name })))));
      // Done list: light fields only (it's big); trBuild keeps labelled cards with a due date in the last 30 days
      const dl = lists.find(l => l.name === 'Done');
      const done = dl ? await fetch(`https://api.trello.com/1/lists/${dl.id}/cards?fields=name,shortLink,due,dueComplete,labels,dateLastActivity&${T}`)
        .then(r => r.ok ? r.json() : []).then(cs => cs.filter(c => c.due || trPin(c)).map(c => ({ ...c, list: 'Done' }))).catch(() => []) : [];
      const have = new Set(per.flat().map(c => c.shortLink)), cards = per.flat().concat(done.filter(c => !have.has(c.shortLink)));
      const need = [...new Set(Object.values(reg).flatMap(r => r.cards || []))].filter(s => !have.has(s)).slice(0, 30);
      const extra = (await Promise.all(need.map(s => fetch(`https://api.trello.com/1/cards/${s}?${F}&list=true&list_fields=name&${T}`)
        .then(r => r.ok ? r.json() : null).catch(() => null)))).filter(Boolean).map(c => ({ ...c, list: (c.list && c.list.name) || '' }));
      live = { ...trBuild(cards, reg, extra), at: new Date().toISOString() };
      await cache.put(key, new Response(JSON.stringify(live), { headers: { 'cache-control': 'max-age=120' } }));
    }
    if (live.campaigns && live.campaigns.length) {
      base.campaigns = live.campaigns; base.loose = live.loose; base.updated = live.at;
      base.source = 'Campaigns + loose cards live from Trello (' + live.at + '); emails live from Mailchimp; posts live from HighLevel; PPC and hours from the last data.json push.';
    }
  } catch (e) { base.trelloError = String(e.message || e); }
  try {
    const reg = (JSON.parse(await fromGitHub('campaigns.json')).campaigns) || {};
    const lp = await livePosts(env, base.campaigns, reg);
    for (const [b, ps] of Object.entries(lp.brands || {})) base.posts = [...(base.posts || []).filter(p => p.b !== b), ...ps];
    if (Object.keys(lp.errors || {}).length) base.postsError = lp.errors;
    base.postsAt = lp.at;
  } catch (e) { base.postsError = String(e.message || e); }
  /* Planyway hours saved through POST /b/<key>/hours live in KV "hours" and win over the GitHub copy (Dec 10, 2026). */
  try { const kh = JSON.parse(await env.STATE.get('hours') || 'null'); if (kh) base.hours = mergeHours(base.hours, kh); } catch (e) { base.hoursError = String(e.message || e); }
  return base;
}

/* Merge hours: camp[id] merged week by week; weeks merged by week; cards (a list) replaced card by card
   (matched on u, else n); unassigned/general replaced. Every week not sent is kept. */
function mergeHours(a, b) {
  const o = JSON.parse(JSON.stringify(a || {}));
  const key = c => (c && (c.u || c.n)) || JSON.stringify(c);
  for (const [k, v] of Object.entries(b || {})) {
    if (k === 'camp') { o.camp = o.camp || {}; for (const [id, w] of Object.entries(v || {})) o.camp[id] = Object.assign({}, o.camp[id], w); }
    else if (k === 'weeks') o.weeks = Object.assign({}, o.weeks, v);
    else if (k === 'cards' && Array.isArray(v)) { const m = new Map((Array.isArray(o.cards) ? o.cards : []).map(c => [key(c), c])); for (const c of v) m.set(key(c), c); o.cards = [...m.values()]; }
    else if (k === 'cards' && v && typeof v === 'object') o.cards = Object.assign({}, Array.isArray(o.cards) ? {} : o.cards, v);
    else o[k] = v;
  }
  return o;
}

/* Routes added in the main Worker (Dec 10, 2026, V12):
   POST /b/<BUZZ_KEY>/hours {camp, cards, weeks, unassigned, general} -> merged into KV "hours"
     (copy before each save in KV "hours-prev"). GET /b/<BUZZ_KEY>/hours reads it.
   Why: the Planyway hours run needs Buzz's computer (Chrome), and those runs can't push to GitHub. */

/* HighLevel Social Planner posts, live (Dec 9, 2026). Keys: GHL_COAST_KEY, GHL_DCK_KEY
   (Private Integrations, scope "View social media posts" only). Published posts from the
   last 150 days; Instagram + Facebook copies of one post (same parentPostId) become one
   post with both links. Cached 5 min. Campaign guess = campaigns.json aliases + campaign
   names in the caption; Buzz's 🔗 binds on the page still win. */
const GHL_LOC = { coast: ['M7w1IRiJWp1LHRWWuBf6', 'GHL_COAST_KEY'], dck: ['s853r0q9paUe8vypa2AQ', 'GHL_DCK_KEY'] };
async function livePosts(env, camps, reg) {
  const cache = caches.default, key = new Request('https://mp-cache.local/ghl-posts-v3');
  const hit = await cache.match(key);
  if (hit) return hit.json();
  const nz = x => String(x || '').toLowerCase().replace(/[^a-z0-9]/g, '');
  const AL = [];
  for (const c of camps || []) [c.n, ...(((reg || {})[c.id] || {}).aliases || [])].forEach(a => { const k = nz(a); if (k.length >= 4) AL.push([k, c.id]); });
  const out = { at: new Date().toISOString(), brands: {}, errors: {} };
  const from = new Date(Date.now() - 150 * 864e5).toISOString(), to = new Date(Date.now() + 864e5).toISOString();
  for (const [b, [loc, kname]] of Object.entries(GHL_LOC)) {
    const tok = env[kname];
    if (!tok) { out.errors[b] = kname + ' not set'; continue; }
    try {
      const raw = [];
      for (let skip = 0; skip < 400; skip += 100) {
        const r = await fetch(`https://services.leadconnectorhq.com/social-media-posting/${loc}/posts/list`, {
          method: 'POST',
          headers: { Authorization: 'Bearer ' + tok, Version: '2021-07-28', 'content-type': 'application/json', accept: 'application/json' },
          body: JSON.stringify({ type: 'published', limit: '100', skip: String(skip), fromDate: from, toDate: to })
        });
        if (!r.ok) throw new Error('HighLevel ' + r.status);
        const j = await r.json(), ps = ((j.results || {}).posts) || [];
        raw.push(...ps);
        if (ps.length < 100) break;
      }
      const groups = {};
      for (const p of raw) { if (p.deleted || p.status !== 'published') continue; const cz = nz(p.summary).slice(0, 40); const g = cz ? trPtDay(p.publishedAt || p.displayDate || p.createdAt) + '|' + cz : (p.parentPostId || p._id); (groups[g] = groups[g] || []).push(p); }
      out.brands[b] = Object.values(groups).map(ps => {
        const p = ps[0], cap = p.summary || '', when = p.publishedAt || p.displayDate || p.createdAt;
        const m = (p.media || [])[0] || {};
        const k = nz(cap), c = (AL.find(a => k.includes(a[0])) || [])[1] || '';
        return {
          d: trPtDay(when), b, c, cap, img: m.url || p.thumbnail || '', th: m.thumbnail || p.thumbnail || '',
          l: ps.filter(x => x.previewLink).map(x => [x.platform.charAt(0).toUpperCase() + x.platform.slice(1), x.previewLink]),
          t: cap.replace(/\s+/g, ' ').trim().slice(0, 60), at: when, k: (p.type || 'post'),
          ins: Object.fromEntries(ps.filter(x => x.insights).map(x => [x.platform, { l: +x.insights.like || 0, c: +x.insights.comment || 0, s: +x.insights.share || 0 }])),
          bl: [...new Set(ps.flatMap(x => String(x.summary || '').match(/https?:\/\/bit\.ly\/[A-Za-z0-9]+/g) || []))]
        };
      }).sort((x, y) => (x.at < y.at ? 1 : -1));
    } catch (e) { out.errors[b] = String(e.message || e); }
  }
  await cache.put(key, new Response(JSON.stringify(out), { headers: { 'cache-control': 'max-age=300' } }));
  return out;
}

if (typeof module !== 'undefined') module.exports = { trBuild, trTextDate, trKind, trNear };

/* Team ping (Buzz, Dec 11, 2026), live in the "marketing-plan" Worker just before the read-only GET guard.
   Scheduled runs (e.g. Coast Tag Curation) post one line to the team Slack through the same SLACK_WEBHOOK
   the calendar's comment / dependency pings use, so nothing doubles up with Trello's own Slack alerts.
   Admin link only. Cache keys bumped to trello-v9, ghl-posts-v5.
if (req.method === 'POST' && env.BUZZ_KEY && p === `/b/${env.BUZZ_KEY}/ping`) {
  if (!env.SLACK_WEBHOOK) return json({ error: 'SLACK_WEBHOOK not set' }, 503, 'no-store');
  let b; try { b = await req.json(); } catch (e) { return json({ error: 'bad body' }, 400, 'no-store'); }
  const text = String((b && b.text) || '').trim().slice(0, 1500);
  if (!text) return json({ error: 'no text' }, 400, 'no-store');
  const sr = await fetch(env.SLACK_WEBHOOK, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ text }) });
  return json({ ok: sr.ok, slack: sr.status }, sr.ok ? 200 : 502, 'no-store');
}
*/

/* V17 (Dec 14, 2026, Buzz) — mirrored from the live Worker, sits just before the "read only" line in fetch():
   POST /b/<key>/grunt {name, desc, due, brand} -> new card at the top of Inbox board > "Revisions - Execution (RE) / Revisions - Hang Time (RH)"
   (list 6ab181f2641b2a8f6716f48c), labels Grunt (6b1aa2764c7e6cba9218c9de) + Coast Outdoors (64fa353d4410395e0d1937bf) or DCK (64fa353d4410395e0d1937ca).
   Uses TRELLO_KEY / TRELLO_TOKEN. Returns {ok, id, url}. Called by 🎮 Apply cheat code on the admin link. */

/* V18 (Dec 14, 2026, Buzz) — mirrored from the live Worker, sits just before the "read only" line in fetch(), after /grunt:
   POST /tweak {name, desc, brand, who} — public (team + admin links). Called by ✏️ Request change → Save + submit in the email pop-up.
   New card at the top of Inbox board > Revisions - Execution (6ab181f2641b2a8f6716f48c), labels Grunt + Coast Outdoors (or DCK)
   + the board's "Additions / Tweaks" label (looked up by name each submit). Returns {ok, id, url, tweakLabel}. No sign-off step. */
/* V18 (Dec 14, 2026, Buzz) — mirrored from the live Worker (cache key now trello-v12):
   inside liveData's Trello fetch, after trBuild:
     const rvl = lists.find(l => /^Revisions - Execution/i.test(l.name));
     const rvc = rvl ? await fetch(`https://api.trello.com/1/lists/${rvl.id}/cards?fields=name,desc,shortLink,due,dueComplete,labels&${T}`).then(r => r.ok ? r.json() : []).catch(() => []) : [];
     live = { ...trBuild(cards, reg, extra), grunt: trGrunt(rvc, done), at: new Date().toISOString() };
   and base.grunt = live.grunt || [] next to base.campaigns. One extra Trello call per 2-minute cache miss; no AI, no Mailchimp read. */
/* V18.1 (Dec 14, 2026, Buzz): /tweak now finds the email's existing card first (emailCard, same match as /feedback: kind + slot code or week)
   and posts the request there as a comment + Additions / Tweaks label, leaving the card in its list. New Grunt card only when none exists.
   Always pings the team Slack via SLACK_WEBHOOK (LMP-flagged + markLMP inside the LMP window). Returns {ok, url, name, existing, tweakLabel, slack, lmp}. */
/* V19 (Dec 14, 2026, Buzz): /runorder posts a Trello COMMENT on the email's card (no more description append):
   confirmed = "✅ Running order confirmed by <who>" + the slots; change = Was / Now / Added / Removed + <who>'s note word for word
   + "The job" line for the Grunt run; a change on an existing card also gets Additions / Tweaks. A change needs a note (400 without).
   Body adds prev (old slots). /tweak mode 'comment' = "💬 Comment from <who>", no label, makes the plain email card if none exists. */

/* Docket (Buzz, Dec 15, 2026): LIVE. GET /docket deployed on its own (read-only), using docketData from worker-sync.js
   with its own tiny Trello helper (dkApi). The two-way DCK <-> Inbox sync and its cron are still NOT deployed. */

/* Bind (Buzz, Dec 15, 2026): LIVE. POST /b/<key>/bind {card: <24-hex Trello id>, links: [shortLinks]} attaches
   https://trello.com/c/<shortLink> to the campaign card for each (max 30), so the next build folds them in as extra cards.
   Route sits just before GET /docket in the live Worker. */

/* V19 (Dec 16, 2026, Buzz) — mirrored from the live Worker, sits just before the "Team ping" route in fetch():
   POST /b/<BUZZ_KEY>/checklist {card: Trello card id or shortLink, name, items: [...]} — admin link only.
   Finds the checklist with that name on the card (any case) or makes it at the bottom, adds each item (max 40),
   then clears the trello-v18 cache so the calendar shows it on the next load. Uses TRELLO_KEY / TRELLO_TOKEN.
   Returns {ok, made, added, of, checklist}. Called by ＋ Add To Checklist in the campaign panel's To-dos box.
if (req.method === 'POST' && env.BUZZ_KEY && p === `/b/${env.BUZZ_KEY}/checklist`) { let b; try { b = await req.json(); } catch (e) { return json({ error: 'bad body' }, 400, 'no-store'); }
  const card = String((b && b.card) || '').replace(/[^A-Za-z0-9]/g, '').slice(0, 24), name = String((b && b.name) || '').trim().slice(0, 120), items = ((b && b.items) || []).map(x => String(x || '').trim().slice(0, 300)).filter(Boolean).slice(0, 40);
  if (!card || !name) return json({ error: 'card and name needed' }, 400, 'no-store');
  const T = `key=${env.TRELLO_KEY}&token=${env.TRELLO_TOKEN}`;
  const cr = await fetch(`https://api.trello.com/1/cards/${card}/checklists?fields=name&${T}`); if (!cr.ok) return json({ error: 'card not found', status: cr.status }, 502, 'no-store');
  const cls = await cr.json(); let cl = cls.find(x => String(x.name || '').trim().toLowerCase() === name.toLowerCase()), made = false;
  if (!cl) { const r = await fetch(`https://api.trello.com/1/cards/${card}/checklists?name=${encodeURIComponent(name)}&pos=bottom&${T}`, { method: 'POST' }); if (!r.ok) return json({ error: 'could not make checklist', status: r.status }, 502, 'no-store'); cl = await r.json(); made = true; }
  let added = 0; for (const it of items) { const r = await fetch(`https://api.trello.com/1/checklists/${cl.id}/checkItems?name=${encodeURIComponent(it)}&pos=bottom&${T}`, { method: 'POST' }); if (r.ok) added++; }
  try { await caches.default.delete(new Request('https://mp-cache.local/trello-v18')); } catch (e) {}
  return json({ ok: true, made, added, of: items.length, checklist: cl.name }, 200, 'no-store'); }
*/
