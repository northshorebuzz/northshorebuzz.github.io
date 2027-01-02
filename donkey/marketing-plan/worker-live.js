/* MIRROR of the live marketing-plan Worker, Dec 22, 2026 (with the social feed). No keys or admin links in here.
   One change from live: the owner's sign-in email is masked as OWNER_EMAIL_MASKED. Never deploy this file as is; patch the live script. */
/* ============================================================
   MARKETING PLAN WORKER (Version 16 + GA4 + email lite + approve + 1-click) — Cloudflare Worker
   Coast Outdoors + Deep Cove Kayak marketing calendar.
   Built by Buzz, Marketing Director & Media Buyer.

   Routes (all GET, read only):
     /                    -> team view (clean, no toggles)
     /b/<BUZZ_KEY>        -> Buzz's view (Everything view + switches)
     /data.json           -> the calendar data the sync writes
     /campaigns.json      -> campaign register (Buzz's word beats Trello)
     /hidden              -> ids Buzz switched off (team view hides them)
   POST /b/<BUZZ_KEY>/hidden  {id, hidden:true|false} -> saves a switch
     /overrides           -> dates Buzz set with the 📅 button
   POST /b/<BUZZ_KEY>/override {id,start,goal_day,end,goal} -> saves them
     /ticks               -> recent ticks made on the page
   POST /b/<BUZZ_KEY>/tick {card, items:[ids], done} -> ticks the
                             boxes in Trello (only on campaign cards
                             listed in data.json). Buzz + Ash only.
     /mailchimp/lists     -> Mailchimp audience names
     /mailchimp/campaigns -> ?list=<name>&since=<ISO> campaign names,
                             dates, status, preview links (no content)

   The page (donkey/marketing-plan/index.html) and the data
   (donkey/marketing-plan/data.json) are read fresh from GitHub, so
   a push goes live with no redeploy (GitHub's raw cache: ~5 min).
   The Worker tells the page which view to show (window.MP_MODE).

   Secrets (set in Cloudflare, never in code or GitHub):
     MAILCHIMP_KEY  Mailchimp API key (also in Bitwarden)
     BUZZ_KEY       the secret part of Buzz's link (shared with Ash)
     TRELLO_KEY     Trello API key (Buzz's)
     TRELLO_TOKEN   Trello token (Buzz's), needed to tick boxes
   KV binding:
     STATE          namespace "marketing-plan-state", key "hidden" = JSON
                    list of switched-off ids. The sync never touches it,
                    so hidden stays hidden across syncs. Key "overrides"
                    = {id:{start,goal_day,end,goal,set_by}} from the 📅
                    button; beats campaigns.json and Trello. Key "ticks"
                    = {itemId:{done,at}}: page ticks, shown until the
                    next sync brings Trello's own state.
   V1 (Dec 7, 2026): Mailchimp routes only.
   V2 (Dec 7, 2026): serves the page + data from GitHub.
   V3 (Dec 7, 2026): hide/show switches saved in KV.
   V4 (Dec 7, 2026): serves campaigns.json (campaign register).
   V5 (Dec 7, 2026): 📅 date overrides saved in KV.
   V6 (Dec 7, 2026): tick checklist boxes in Trello from the page.
   V7 (Dec 7, 2026): team marks own dependency done + note -> Trello
                     comment + Slack ping.
   V8 (Dec 7, 2026): GET /b/<BUZZ_KEY>/test-ping sends one test Slack message.
   V9 (Dec 7, 2026): POST /comment (team comments with name picker) + comments on/off switch.
   V10 (Dec 7, 2026): ticks also allowed on a campaign's extra cards (data.json "more").
   V11 (Dec 7, 2026): POST /b/<key>/settings also takes {ppcName:{id,name}} -> KV settings.ppcNames (Buzz's names for ad campaigns; empty name clears).
  V12 (Dec 10, 2026): POST /b/<key>/hours {camp, cards, weeks, unassigned, general} -> KV "hours" (merged week by week, every
  other week kept; the copy before each save sits in KV "hours-prev"). GET /b/<key>/hours reads it.
  /data.json hours = GitHub data.json hours + KV hours (KV wins). The Planyway hours run saves here
  (runs that need Buzz's computer can't push to GitHub).
   ============================================================ */

/* ==================================================================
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
     that aren't part of a campaign. LS/GEN email cards are skipped (emails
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
    const d = String(c.desc || '');
    /* Buzz, Dec 14: a social post sent to HighLevel "in review" shows as waiting for his approval, with an [Approve in HighLevel](url) link */
    const st = inDone ? 'done' : L.some(x => /addition|tweak/.test(x)) ? 'tweak' : (!c.dueComplete && /waiting for (your )?approval/i.test(d)) ? 'approve' : L.some(x => /check\s*req/.test(x)) ? 'check' : c.dueComplete ? 'ok' : 'build';
    const hl = (/\[[^\]]*?Approve in (?:HighLevel|CRM)\]\((https?:\/\/[^)\s]+)\)/i.exec(d) || [])[1] || '';
    const hlid = [...[...d.matchAll(/HighLevel post ID[^:\n]*:\s*\**\s*([a-zA-Z0-9]{10,40})/gi)].map(m => m[1]), ...((/[#&?]posts=([a-zA-Z0-9,]+)/.exec(d) || [])[1] || '').split(',').filter(Boolean)].filter((v, i, A) => A.indexOf(v) === i).join(',');
    const mc = (/\((https:\/\/[a-z0-9.]*mailchimp\.com\/[^)\s]+)\)/i.exec(d) || [])[1] || '';
    const sec = h => ((new RegExp('#\\s*' + h + '\\s*\\n+([^\\n#][^\\n]*)', 'i')).exec(d) || [])[1] || '';
    out.push({ w: /social/i.test(m[1]) ? 'post' : 'email', code: m[2].trim(), cn: (m[3] || '').trim(), b: trBrands(c), d: trPtDay(c.due), st, u: c.shortLink, mc, sj: sec('Subject').trim(), pv: sec('Preview text').trim(), hl, hlid, cap: (sec('IG caption') || sec('Caption')).trim(), capf: ((/#\s*(?:IG\s+)?Caption\s*\n+([\s\S]*?)(?:\n-{3,}|\n#{1,3}\s)/i.exec(d) || [])[1] || '').trim().slice(0, 3000), img: (/Image(?: URL)?(?:\]\(|:\s*\**\s*)(https?:\/\/[^\s)]+\.(?:jpe?g|png|webp|gif)(?:\?[^\s)]*)?)/i.exec(d) || [])[1] || '' });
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
/* Tweaks (Buzz, Dec 23, 2026): every card with the Additions / Tweaks or a Revisions (RE) label, plus RE / RH cards in the Revisions list,
   whatever list it sits in, with or without a due date, attached to a campaign or not. Active in the last 60 days. Only feeds the tally; never adds to the calendar. */
function trTweaks(cards, now = Date.now()) {
  const seen = new Set(), out = [];
  for (const c of cards) {
    const L = (c.labels || []).map(l => String(l.name || ''));
    const hit = L.some(n => /addition|tweak|^RE\s*-\s*(revision|hang)/i.test(n)) || (c.list === 'Revisions' && /^\s*(RE|RH)\s*[-:]/.test(c.name || ''));
    if (!hit || seen.has(c.shortLink) || Date.parse(c.dateLastActivity || 0) < now - 60 * 864e5) continue;
    seen.add(c.shortLink);
    const b = trBrands(c);
    out.push({ d: trPtDay(c.due), t: trClean(c.name), x: (c.dueComplete || c.list === 'Done') ? 1 : 0, b: b.length ? b : ['coast'], u: c.shortLink, tw: 1, la: trPtDay(c.dateLastActivity) });
  }
  return out;
}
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
    const cache = caches.default, key = new Request('https://mp-cache.local/trello-v19');
    let live, hit = await cache.match(key);
    if (hit) live = await hit.json();
    else {
      const reg = (JSON.parse(await fromGitHub('campaigns.json')).campaigns) || {};
      const T = `key=${env.TRELLO_KEY}&token=${env.TRELLO_TOKEN}`;
      const F = 'fields=name,desc,shortLink,due,dueComplete,idList,labels,pos,dateLastActivity&checklists=all&checklist_fields=name,pos&attachments=true&attachment_fields=url';
      const lists = await (await fetch(`https://api.trello.com/1/boards/${TR_INBOX}/lists?filter=open&fields=name&${T}`)).json();
      const per = await Promise.all(lists.filter(l => TR_LISTS.includes(l.name)).map(l =>
        fetch(`https://api.trello.com/1/lists/${l.id}/cards?${F}&${T}`).then(r => r.json()).then(cs => cs.map(c => ({ ...c, list: l.name })))));
      let doneAll = [];
      const dl = lists.find(l => l.name === 'Done');
      const done = dl ? await fetch(`https://api.trello.com/1/lists/${dl.id}/cards?fields=name,shortLink,due,dueComplete,labels,dateLastActivity&${T}`)
        .then(r => r.ok ? r.json() : []).then(cs => (doneAll = cs.map(c => ({ ...c, list: 'Done' })), cs).filter(c => c.due || trPin(c)).map(c => ({ ...c, list: 'Done' }))).catch(() => []) : [];
      const have = new Set(per.flat().map(c => c.shortLink)), cards = per.flat().concat(done.filter(c => !have.has(c.shortLink)));
      const need = [...new Set(Object.values(reg).flatMap(r => r.cards || []))].filter(s => !have.has(s)).slice(0, 30);
      const extra = (await Promise.all(need.map(s => fetch(`https://api.trello.com/1/cards/${s}?${F}&list=true&list_fields=name&${T}`)
        .then(r => r.ok ? r.json() : null).catch(() => null)))).filter(Boolean).map(c => ({ ...c, list: (c.list && c.list.name) || '' }));
      const rvl = lists.find(l => /^Revisions - Execution/i.test(l.name));
      const rvc = rvl ? await fetch(`https://api.trello.com/1/lists/${rvl.id}/cards?fields=name,desc,shortLink,due,dueComplete,labels,dateLastActivity&${T}`).then(r => r.ok ? r.json() : []).catch(() => []) : [];
      live = { ...trBuild(cards, reg, extra), tweaks: trTweaks([...cards, ...doneAll, ...rvc.map(c => ({ ...c, list: 'Revisions' }))]), grunt: trGrunt(rvc, done), at: new Date().toISOString() };
      await cache.put(key, new Response(JSON.stringify(live), { headers: { 'cache-control': 'max-age=120' } }));
    }
    if (live.campaigns && live.campaigns.length) {
      base.campaigns = live.campaigns; base.loose = live.loose; base.tweaks = live.tweaks || []; base.grunt = live.grunt || []; base.updated = live.at;
      base.source = 'Campaigns + loose cards live from Trello (' + live.at + '); emails live from Mailchimp; posts live from HighLevel; PPC and hours from the last data.json push.';
    }
  } catch (e) { base.trelloError = String(e.message || e); }
  try {
    const reg = (JSON.parse(await fromGitHub('campaigns.json')).campaigns) || {};
    const lp = await livePosts(env, base.campaigns, reg);
    /* Dec 16 (Buzz): views from Meta onto each post's per-platform stats */ try { const mv = await metaViews(env); for (const ps of Object.values(lp.brands || {})) for (const p of ps) for (const [pl, url] of p.l || []) { const k = mvKey(pl, url), n = mv.v[k]; if (n == null) continue; const plat = String(pl).toLowerCase(); p.ins = p.ins || {}; p.ins[plat] = Object.assign({ l: 0, c: 0, s: 0 }, p.ins[plat], { v: n }, (mv.r || {})[k] != null ? { r: mv.r[k] } : {}); } if (mv.errors.length) base.viewsError = mv.errors; base.viewsAt = mv.at; const mb = await metaBoosts(env, mv.igid || {}); for (const ps of Object.values(lp.brands || {})) for (const p of ps) { const capk = 'cap:' + String(p.cap || '').toLowerCase().replace(/[^a-z0-9]/g, '').slice(0, 25); for (const [pl, url] of [...(p.l || []), ['cap', capk]]) { const bo = pl === 'cap' ? mb.b[Object.keys(mb.b).find(k => k.startsWith('cap:') && url.startsWith(k)) || ''] : mb.b[mvKey(pl, url)]; /* ad names cut the caption short, so match on its start */ if (bo && (!p.boost || bo.spend > p.boost.spend)) p.boost = Object.assign({}, bo); /* same boost can match by link and by caption: keep one, never add twice */ } } if (mb.errors.length) base.boostsError = mb.errors; } catch (e) { base.viewsError = String(e.message || e); }
    for (const [b, ps] of Object.entries(lp.brands || {})) base.posts = [...(base.posts || []).filter(p => p.b !== b), ...ps];
    if (Object.keys(lp.errors || {}).length) base.postsError = lp.errors;
    base.postsAt = lp.at;
    if (lp.review && lp.review.length) { const have = new Set((base.grunt || []).flatMap(g => String(g.hlid || '').split(',')).filter(Boolean)); const capById = {}; for (const x of lp.review) for (const c of x.caps || []) capById[c.id] = c; for (const g of base.grunt || []) { const cs = String(g.hlid || '').split(',').map(i => capById[i]).filter(Boolean); if (cs.length) g.caps = cs; } base.grunt = [...(base.grunt || []), ...lp.review.filter(x => !x.hlid.split(',').some(i => have.has(i)))]; }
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

/* HighLevel Social Planner posts, live (Dec 9, 2026). Keys: GHL_COAST_KEY, GHL_DCK_KEY
   (Private Integrations, scope "View social media posts" only). Published posts from the
   last 150 days; Instagram + Facebook copies of one post (same parentPostId) become one
   post with both links. Cached 5 min. Campaign guess = campaigns.json aliases + campaign
   names in the caption; Buzz's 🔗 binds on the page still win. */
/* ==================================================================
   SOCIAL FEED (Buzz, Dec 22, 2026): one read-only door for the social media report. Separate from the calendar: own key, own cache, own
   location list. Reads Meta only, stores nothing beyond its 30-minute cache.
     GET /social/<key>/posts?loc=coast&from=2026-12-14&to=2026-12-20             by date (Vancouver days, up to 62 days)
     GET /social/<key>/byid?loc=coast&platform=instagram&ids=1,2,3               by post (up to 50 ids, any age)
   The key sits in Cloudflare KV (STATE namespace, entry "social-feed-key"), never in code or GitHub. A blank (null) = Meta didn't say. Never 0 for that.
   ================================================================== */
const SF_G = 'https://graph.facebook.com/v24.0/';
const SF_LOCS = { coast: { name: 'Coast Outdoors', page: '243413074748', ads: '810062792912294' }, dck: { name: 'Deep Cove Kayak', page: '183953998322829', ads: '257188931606951' } };
/* Meta only holds part of the numbers for older posts (checked Dec 22, 2026). Before these dates a number is a scrap, so it goes out blank with a note. */
const SF_FROM = { fbViews: '2025-01-01', fbReach: '2025-05-01', igViews: '2024-07-02', igReach: '2025-01-01' };
const SF_IG = 'id,caption,timestamp,permalink,media_type,media_product_type,like_count,comments_count,collaborators{username,invite_status},boost_ads_list,owner', SF_IGI = 'insights.metric(views,reach,shares)';
const SF_FB = 'id,created_time,message,story,status_type,permalink_url,shares,attachments{media_type},reactions.limit(0).summary(total_count),comments.filter(stream).limit(0).summary(total_count)', SF_FBI = 'insights.metric(post_media_view).breakdown(is_from_ads)';
const sfClean = x => String((x && x.message) || x || '').replace(/access_token=[^\s"&]+/g, 'access_token=…').replace(/EAA[A-Za-z0-9]{20,}/g, '…').slice(0, 240);
function sfOff(ms) { if (ms >= Date.UTC(2026, 2, 8, 10)) return -7; const p = new Intl.DateTimeFormat('en-US', { timeZone: 'America/Vancouver', timeZoneName: 'shortOffset' }).formatToParts(new Date(ms)).find(x => x.type === 'timeZoneName'); return parseInt((p ? p.value : 'GMT-8').replace('GMT', ''), 10) || -8; }
const sfDay = t => { const ms = Date.parse(String(t || '').replace(/\+0000$/, 'Z')); return isNaN(ms) ? null : new Date(ms + sfOff(ms) * 3600e3).toISOString().slice(0, 10); };
const sfIns = (m, name) => { const d = ((m.insights || {}).data || []).find(x => x.name === name && x.period === 'lifetime'); const v = d && (d.values || [])[0]; return v && typeof v.value === 'number' ? v.value : null; };
async function sfGet(path, tk) { const r = await fetch(SF_G + path + (path.includes('?') ? '&' : '?') + 'access_token=' + encodeURIComponent(tk)); const j = await r.json(); if (j.error) { const e = new Error(j.error.message); e.code = j.error.code; e.sub = j.error.error_subcode; throw e; } return j; }
async function sfBatch(paths, tk) { const out = []; for (let i = 0; i < paths.length; i += 50) { const f = new URLSearchParams({ access_token: tk, include_headers: 'false', batch: JSON.stringify(paths.slice(i, i + 50).map(p => ({ method: 'GET', relative_url: 'v24.0/' + p }))) }); const r = await fetch('https://graph.facebook.com/', { method: 'POST', body: f }); const j = await r.json(); if (!Array.isArray(j)) throw new Error((j.error || {}).message || 'Meta batch failed'); for (const x of j) { let b = null; try { b = JSON.parse(x.body); } catch (e) {} out.push(b && !b.error ? { ok: b } : { err: (b && b.error) || { message: x ? 'no answer' : 'timed out' } }); } while (out.length < Math.min(i + 50, paths.length)) out.push({ err: { message: 'no answer' } }); } return out; }
async function sfList(path, tk, errors, what) { let j = await sfGet(path, tk); const all = [...(j.data || [])]; for (let n = 0; j.paging && j.paging.next && (j.data || []).length; n++) { if (n >= 5) { errors.push(what + ': more posts than one call can read, ask for fewer days'); break; } j = await sfGet(path + '&after=' + encodeURIComponent(((j.paging || {}).cursors || {}).after || ''), tk); all.push(...(j.data || [])); } return all; }
async function sfAds(L, env, errors) { try { const a = await sfList('act_' + L.ads + '/ads?fields=creative{effective_object_story_id,effective_instagram_media_id,source_instagram_media_id}&limit=400', env.META_TOKEN, errors, 'ads'); const s = new Set(); for (const x of a) { const c = x.creative || {}; for (const k of [c.effective_object_story_id, c.effective_instagram_media_id, c.source_instagram_media_id]) if (k) s.add(String(k)); } return s; } catch (e) { errors.push('ads: ' + sfClean(e)); return null; } }
const sfCap = s => String(s || '').replace(/\s+/g, ' ').trim().slice(0, 100) || null;
function sfRowIG(loc, m, ads) {
  const d = sfDay(m.timestamp), note = []; let v = sfIns(m, 'views'), rc = sfIns(m, 'reach'); const sh = sfIns(m, 'shares');
  if (d && d < SF_FROM.igViews) { v = null; note.push('Instagram has no full views this far back'); } else if (v === 0 && (m.like_count > 0 || rc > 0)) v = null;
  if (d && d < SF_FROM.igReach) { rc = null; note.push('Instagram has no full reach this far back'); }
  const b = ((m.boost_ads_list || {}).data || []).length || (ads && ads.has(String(m.id))) ? 'yes' : ads ? 'no' : 'unknown';
  if (b === 'yes') note.push('Instagram gives organic views only, so no total on a boosted post');
  return { location: loc, platform: 'instagram', id: String(m.id), date: d, type: m.media_product_type === 'REELS' ? 'reel' : ({ CAROUSEL_ALBUM: 'carousel', IMAGE: 'image', VIDEO: 'video' }[m.media_type] || null), caption: sfCap(m.caption), link: m.permalink || null, views: b === 'no' ? v : null, organic: v, reach: rc, likes: m.like_count == null ? null : m.like_count, comments: m.comments_count == null ? null : m.comments_count, shares: sh, boosted: b, collaborators: ((m.collaborators || {}).data || []).map(c => ({ name: c.username, status: String(c.invite_status || '').toLowerCase() || null })), ...(note.length ? { note: note.join('. ') } : {}) };
}
function sfRowFB(loc, m, ads) {
  const d = sfDay(m.created_time), note = [], vs = ((((m.insights || {}).data || []).find(x => x.name === 'post_media_view') || {}).values) || [];
  const pick = k => { const x = vs.find(y => String(y.is_from_ads) === k); return x && typeof x.value === 'number' ? x.value : null; }; let org = pick('0'), paid = pick('1'); let tot = org == null && paid == null ? null : (org || 0) + (paid || 0);
  const lk = ((m.reactions || {}).summary || {}).total_count, cm = ((m.comments || {}).summary || {}).total_count, old = d && d < SF_FROM.fbViews;
  if (old) { tot = org = null; note.push('Facebook has no full views this far back'); } else if (tot === 0 && lk > 0) tot = org = null;
  const inAds = ads && ads.has(String(m.id)), b = paid > 0 || inAds ? 'yes' : (paid == null || old || !ads) ? 'unknown' : 'no';
  let rc = b === 'yes' ? null : (m.sfReach == null ? null : m.sfReach); if (d && d < SF_FROM.fbReach) { rc = null; note.push('Facebook has no full reach this far back'); } if (rc === 0 && tot > 0) rc = null;
  const at = (((m.attachments || {}).data || [])[0] || {}).media_type;
  return { location: loc, platform: 'facebook', id: String(m.id), date: d, type: /\/reel\//.test(m.permalink_url || '') ? 'reel' : ({ photo: 'image', album: 'carousel', video: 'video', link: 'link', event: 'event' }[at] || (at ? String(at) : 'text')), caption: sfCap(m.message || m.story), link: m.permalink_url || null, views: tot, organic: org, reach: rc, likes: lk == null ? null : lk, comments: cm == null ? null : cm, shares: m.shares && m.shares.count != null ? m.shares.count : null, boosted: b, collaborators: null, ...(note.length ? { note: note.join('. ') } : {}) };
}
const sfBlank = (loc, platform, id, reason) => ({ location: loc, platform, id, date: null, type: null, caption: null, link: null, views: null, organic: null, reach: null, likes: null, comments: null, shares: null, boosted: 'unknown', collaborators: null, reason });
async function sfReach(rows, tk, errors) { if (!rows.length) return; try { const b = await sfBatch(rows.map(m => m.id + '/insights?metric=post_total_media_view_unique&period=lifetime'), tk); let bad = 0; rows.forEach((m, i) => { if (b[i] && b[i].ok) m.sfReach = sfIns({ insights: b[i].ok }, 'post_total_media_view_unique'); else bad++; }); if (bad) errors.push('facebook reach: ' + bad + ' posts not answered'); } catch (e) { errors.push('facebook reach: ' + sfClean(e)); } }
async function sfByDate(env, loc, from, to) {
  const L = SF_LOCS[loc], errors = [], since = Math.floor(Date.parse(from + 'T00:00:00Z') / 1000) - 86400, until = Math.floor(Date.parse(to + 'T00:00:00Z') / 1000) + 3 * 86400;
  const pg = await sfGet(L.page + '?fields=access_token,instagram_business_account', env.META_TOKEN), tk = pg.access_token, ig = (pg.instagram_business_account || {}).id; if (!tk) throw new Error('no Page access');
  const inWin = t => { const d = sfDay(t); return d && d >= from && d <= to; };
  const read = async (what, base, fields, ins, timeKey) => { const q = base + '?since=' + since + '&until=' + until + '&limit=50&fields='; let list, noIns = false; try { list = await sfList(q + fields + ',' + ins, tk, errors, what); } catch (e) { /* one odd post can make Meta refuse the whole list: read the list bare, then the numbers post by post */ try { list = await sfList(q + fields, tk, errors, what); noIns = true; } catch (e2) { errors.push(what + ': ' + sfClean(e2)); return null; } } list = list.filter(m => inWin(m[timeKey])); const seen = new Set(); list = list.filter(m => !seen.has(m.id) && seen.add(m.id)); if (noIns && list.length) { const b = await sfBatch(list.map(m => m.id + '?fields=id,' + ins), tk); let bad = 0; list.forEach((m, i) => { if (b[i] && b[i].ok) m.insights = b[i].ok.insights; else bad++; }); if (bad) errors.push(what + ': no numbers for ' + bad + ' posts'); } return list; };
  const [igl, fbl, ads] = await Promise.all([ig ? read('instagram', ig + '/media', SF_IG, SF_IGI, 'timestamp') : (errors.push('instagram: no account linked'), null), read('facebook', L.page + '/posts', SF_FB, SF_FBI, 'created_time'), sfAds(L, env, errors)]);
  if (fbl) await sfReach(fbl, tk, errors);
  const posts = [...(igl || []).map(m => sfRowIG(loc, m, ads)), ...(fbl || []).map(m => sfRowFB(loc, m, ads))].sort((a, b) => a.date < b.date ? -1 : a.date > b.date ? 1 : a.platform < b.platform ? 1 : -1);
  return { posts, errors, read: { instagram: igl ? igl.length : null, facebook: fbl ? fbl.length : null } };
}
async function sfById(env, loc, platform, ids) {
  const L = SF_LOCS[loc], errors = [], pg = await sfGet(L.page + '?fields=access_token,instagram_business_account', env.META_TOKEN), tk = pg.access_token, ig = String((pg.instagram_business_account || {}).id || ''); if (!tk) throw new Error('no Page access');
  const isIG = platform === 'instagram', full = ids.map(x => isIG || x.includes('_') ? x : L.page + '_' + x), F = isIG ? SF_IG : SF_FB, I = isIG ? SF_IGI : SF_FBI, mine = full.map(x => isIG ? !x.includes('_') : x.startsWith(L.page + '_'));
  const [ads, first] = await Promise.all([sfAds(L, env, errors), sfBatch(full.map((x, i) => mine[i] ? x + '?fields=' + F + ',' + I : 'me?fields=id'), tk)]);
  const again = full.map((x, i) => i).filter(i => mine[i] && first[i].err); if (again.length) { const b = await sfBatch(again.map(i => full[i] + '?fields=' + F), tk); again.forEach((i, n) => { if (b[n].ok) { first[i] = b[n]; errors.push(full[i] + ': Meta gave the post but not its views'); } else first[i] = b[n]; }); }
  if (!isIG) await sfReach(first.filter((x, i) => mine[i] && x.ok).map(x => x.ok), tk, errors);
  const posts = full.map((x, i) => { if (!mine[i]) return sfBlank(loc, platform, ids[i], 'not a ' + L.name + ' ' + platform + ' post'); const r = first[i]; if (r.err) { const e = r.err, gone = e.code === 100 || e.code === 10; if (!gone) errors.push(x + ': ' + sfClean(e)); return sfBlank(loc, platform, x, gone ? 'deleted, or not one of our posts' : 'Meta error: ' + sfClean(e)); } if (isIG && r.ok.owner && String(r.ok.owner.id) !== ig) return sfBlank(loc, platform, x, 'not a ' + L.name + ' ' + platform + ' post'); return isIG ? sfRowIG(loc, r.ok, ads) : sfRowFB(loc, r.ok, ads); });
  return { posts, errors, read: { asked: ids.length, found: posts.filter(p => !p.reason).length } };
}
async function socialFeed(req, env, p, okKey) {
  const J = (o, s) => new Response(JSON.stringify(o), { status: s || 200, headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', 'x-robots-tag': 'noindex' } });
  const m = /^\/social\/([A-Za-z0-9_-]{20,80})\/(posts|byid)$/.exec(p), key = okKey || await env.STATE.get('social-feed-key'); if (!m || !key || m[1] !== key) return J({ ok: false, error: 'not found' }, 404);
  const u = new URL(req.url), g = k => String(u.searchParams.get(k) || '').trim(), loc = g('loc').toLowerCase(); if (!Object.prototype.hasOwnProperty.call(SF_LOCS, loc)) return J({ ok: false, error: 'loc must be one of: ' + Object.keys(SF_LOCS).join(', ') }, 400);
  let ask, run;
  if (m[2] === 'posts') { const from = g('from'), to = g('to'), good = d => /^\d{4}-\d{2}-\d{2}$/.test(d) && !isNaN(Date.parse(d + 'T00:00:00Z')); if (!good(from) || !good(to) || from > to) return J({ ok: false, error: 'needs from and to as yyyy-mm-dd' }, 400); if ((Date.parse(to) - Date.parse(from)) / 864e5 > 61) return J({ ok: false, error: 'up to 62 days per call' }, 400); ask = { location: loc, from, to }; run = () => sfByDate(env, loc, from, to); }
  else { const platform = { instagram: 'instagram', ig: 'instagram', facebook: 'facebook', fb: 'facebook' }[g('platform').toLowerCase()], ids = [...new Set(g('ids').split(',').map(x => x.trim()).filter(Boolean))]; if (!platform) return J({ ok: false, error: 'platform must be instagram or facebook' }, 400); if (!ids.length || ids.length > 50 || ids.some(x => !/^\d{5,25}(_\d{5,25})?$/.test(x))) return J({ ok: false, error: 'needs 1 to 50 post ids (numbers), split by commas' }, 400); ask = { location: loc, platform, ids: ids.length }; run = () => sfById(env, loc, platform, ids); }
  if (!env.META_TOKEN) return J({ ok: false, error: 'Meta is not connected' }, 503);
  const cache = caches.default, ck = new Request('https://mp-cache.local/social-feed-v1/' + encodeURIComponent(JSON.stringify([m[2], loc, g('from'), g('to'), g('platform').toLowerCase(), g('ids')]))), hit = await cache.match(ck); if (hit) return J({ ...(await hit.json()), cached: true });
  let r; try { r = await run(); } catch (e) { return J({ ok: false, ...ask, error: 'Meta: ' + sfClean(e) }, 502); }
  const sum = k => r.posts.reduce((a, x) => a + (x[k] || 0), 0), out = { ok: !r.errors.length, ...ask, at: new Date().toISOString(), count: r.posts.length, read: r.read, totalViews: sum('views'), organicViews: sum('organic'), noViews: r.posts.filter(x => x.organic == null).length, errors: r.errors, cached: false, posts: r.posts };
  if (!r.errors.length) await cache.put(ck, new Response(JSON.stringify(out), { headers: { 'cache-control': 'max-age=1800' } })); return J(out);
}
/* Dec 16 (Buzz): post views straight from Meta (META_TOKEN, system user "Calendar", Buzzy app). Instagram 'views' and Facebook 'post_impressions' per post, keyed by IG shortcode / FB post id. Cached 1 hour. */
const mvGet = (m, names) => { for (const d of ((m.insights || {}).data || [])) if (names.includes(d.name)) { const v = (d.values || [])[0]; return v ? +v.value || 0 : 0; } return null; };
/* Dec 22 (Buzz): the calendar only ever reads these two Pages and ad accounts, whatever else the Meta user can see later. */
const CAL_PAGES = ['243413074748', '183953998322829'], CAL_ADS = ['810062792912294', '257188931606951'];
async function metaViews(env) {
  const cache = caches.default, key = new Request('https://mp-cache.local/meta-views-v7');
  const hit = await cache.match(key); if (hit) return hit.json();
  const out = { at: new Date().toISOString(), v: {}, errors: [] };
  if (!env.META_TOKEN) { out.errors.push('META_TOKEN not set'); return out; }
  const G = 'https://graph.facebook.com/v21.0/';
  const acc = await (await fetch(G + 'me/accounts?fields=name,id,access_token,instagram_business_account&limit=50&access_token=' + encodeURIComponent(env.META_TOKEN))).json();
  for (const pg of (acc.data || []).filter(x => CAL_PAGES.includes(String(x.id)))) {
    const tk = pg.access_token || env.META_TOKEN;
    if (pg.instagram_business_account) {
      try {
        const ig = pg.instagram_business_account.id;
        let j = await (await fetch(G + ig + '/media?fields=permalink,insights.metric(views,reach)&limit=60&access_token=' + encodeURIComponent(tk))).json();
        if (j.error) { j = await (await fetch(G + ig + '/media?fields=permalink&limit=60&access_token=' + encodeURIComponent(tk))).json(); out.errors.push('ig ' + pg.name + ': nested insights refused, per post'); for (const m of (j.data || []).slice(0, 40)) { try { const ij = await (await fetch(G + m.id + '/insights?metric=views,reach&access_token=' + encodeURIComponent(tk))).json(); m.insights = ij; } catch (e) {} } }
        for (const m of j.data || []) { const code = (/\/(?:p|reel|tv)\/([^/?#]+)/.exec(m.permalink || '') || [])[1]; const n = mvGet(m, ['views']) || 0, rc = mvGet(m, ['reach']); if (code) { out.v['ig:' + code] = n; if (rc != null) (out.r = out.r || {})['ig:' + code] = rc; (out.igid = out.igid || {})[m.id] = code; } }
        if (j.error) out.errors.push('ig ' + pg.name + ': ' + j.error.message);
      } catch (e) { out.errors.push('ig ' + pg.name + ': ' + e.message); }
    }
    try {
      let j = {}; for (const met of ['post_media_view', 'post_impressions']) { j = await (await fetch(G + pg.id + '/posts?fields=permalink_url,insights.metric(' + met + ')&limit=60&access_token=' + encodeURIComponent(tk))).json(); if (!j.error) { out.fbm = met; break; } } /* one odd post can make Meta refuse the whole list: fall back to post by post for the latest 25 */ if (j.error) { try { const lj = await (await fetch(G + pg.id + '/posts?fields=id&limit=25&access_token=' + encodeURIComponent(tk))).json(); const got = []; for (const m of lj.data || []) { const ij = await (await fetch(G + m.id + '/insights?metric=post_media_view,post_impressions_unique&access_token=' + encodeURIComponent(tk))).json(); if (!ij.error) { m.insights = ij; got.push(m); } } if (got.length) { j = { data: got }; out.errors.push('fb ' + pg.name + ': list refused, read ' + got.length + ' posts one by one'); } } catch (e) {} } /* reach in its own call: Meta refuses mixed metric lists on some pages */ try { const rj = await (await fetch(G + pg.id + '/posts?fields=insights.metric(post_impressions_unique)&limit=60&access_token=' + encodeURIComponent(tk))).json(); for (const m of rj.data || []) { const rc = mvGet(m, ['post_impressions_unique']); const pid = String(m.id || '').split('_').pop(); if (pid && rc != null) (out.r = out.r || {})['fb:' + pid] = rc; } } catch (e) {}
      if (j.error) out.errors.push('fb ' + pg.name + ': ' + j.error.message);
      for (const m of j.data || []) { const n = mvGet(m, ['post_media_view', 'post_impressions']) || 0, rc = mvGet(m, ['post_impressions_unique']); const pid = String(m.id || '').split('_').pop(); if (pid) { out.v['fb:' + pid] = n; if (rc != null) (out.r = out.r || {})['fb:' + pid] = rc; } }
    } catch (e) { out.errors.push('fb ' + pg.name + ': ' + e.message); }
  }
  await cache.put(key, new Response(JSON.stringify(out), { headers: { 'cache-control': 'max-age=3600' } }));
  return out;
}
/* Dec 16 (Buzz): boosted posts (and ads built on an existing post) from the Coast + DCK ad accounts: dates, spend, reach, clicks per post. Cached 1 hour. */
async function metaBoosts(env, igid) {
  const cache = caches.default, key = new Request('https://mp-cache.local/meta-boosts-v4');
  const hit = await cache.match(key); if (hit) return hit.json();
  const out = { at: new Date().toISOString(), b: {}, errors: [] };
  if (!env.META_TOKEN) return out;
  const G = 'https://graph.facebook.com/v21.0/', t = encodeURIComponent(env.META_TOKEN);
  const since = Math.floor((Date.now() - 150 * 864e5) / 1000);
  const aj = await (await fetch(G + 'me/adaccounts?fields=account_id&limit=50&access_token=' + t)).json();
  for (const a of (aj.data || []).filter(x => CAL_ADS.includes(String(x.account_id)))) {
    try {
      const j = await (await fetch(G + 'act_' + a.account_id + '/ads?fields=name,effective_status,creative{effective_object_story_id,effective_instagram_media_id},adset{start_time,end_time},insights.date_preset(maximum){spend,reach,clicks,impressions}&filtering=' + encodeURIComponent(JSON.stringify([{ field: 'updated_time', operator: 'GREATER_THAN', value: since }])) + '&limit=200&access_token=' + t)).json();
      if (j.error) { out.errors.push(a.account_id + ': ' + j.error.message); continue; }
      for (const ad of j.data || []) {
        const cr = ad.creative || {}, ks = [];
        if (cr.effective_object_story_id) ks.push('fb:' + String(cr.effective_object_story_id).split('_').pop());
        if (cr.effective_instagram_media_id && igid && igid[cr.effective_instagram_media_id]) ks.push('ig:' + igid[cr.effective_instagram_media_id]);
        /* boosts named 'Instagram post: <caption>' also match by caption start */ { const nm = /^(?:Instagram|Facebook) post:\s*(.+)$/i.exec(ad.name || ''); if (nm) { const c = String(nm[1]).replace(/\.{2,}$|…$/, '').toLowerCase().replace(/[^a-z0-9]/g, '').slice(0, 25); if (c.length >= 12) ks.push('cap:' + c); } }
        if (!ks.length) continue;
        const ins = ((ad.insights || {}).data || [])[0] || {}, as = ad.adset || {};
        const from = as.start_time ? new Date(new Date(as.start_time).getTime() - 8 * 3600e3).toISOString().slice(0, 10) : '';
        const to = as.end_time ? new Date(new Date(as.end_time).getTime() - 8 * 3600e3).toISOString().slice(0, 10) : '';
        const rec = { from, to, live: ad.effective_status === 'ACTIVE', spend: +ins.spend || 0, reach: +ins.reach || 0, clicks: +ins.clicks || 0, imp: +ins.impressions || 0, name: ad.name || '' };
        for (const k of ks) { const o = out.b[k]; out.b[k] = o ? { from: [o.from, rec.from].filter(Boolean).sort()[0] || '', to: (o.to && rec.to) ? [o.to, rec.to].sort()[1] : '', live: o.live || rec.live, spend: o.spend + rec.spend, reach: o.reach + rec.reach, clicks: o.clicks + rec.clicks, imp: (o.imp || 0) + rec.imp, name: o.name } : rec; }
      }
    } catch (e) { out.errors.push(a.account_id + ': ' + e.message); }
  }
  await cache.put(key, new Response(JSON.stringify(out), { headers: { 'cache-control': 'max-age=3600' } }));
  return out;
}
const mvKey = (pl, url) => { url = String(url || ''); if (/insta/i.test(pl) || /instagram\.com/.test(url)) { const c = (/\/(?:p|reel|tv)\/([^/?#]+)/.exec(url) || [])[1]; return c ? 'ig:' + c : ''; } const m = /(?:posts|videos|permalink|story_fbid=|fbid=|_)(?:\/)?(\d{8,})/.exec(url) || /(\d{8,})\/?(?:[?#].*)?$/.exec(url); return m ? 'fb:' + m[1] : ''; };
const GHL_LOC = { coast: ['M7w1IRiJWp1LHRWWuBf6', 'GHL_COAST_KEY'], dck: ['s853r0q9paUe8vypa2AQ', 'GHL_DCK_KEY'] };
async function livePosts(env, camps, reg) {
  const cache = caches.default, key = new Request('https://mp-cache.local/ghl-posts-v10');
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
          ins: Object.fromEntries(ps.filter(x => x.insights).map(x => [x.platform, { l: +x.insights.like || 0, c: +x.insights.comment || 0, s: +x.insights.share || 0, v: +(x.insights.views || x.insights.view || x.insights.video_views || x.insights.plays || x.insights.impressions || x.insights.impression || x.insights.reach) || 0 }])),
          bl: [...new Set(ps.flatMap(x => String(x.summary || '').match(/https?:\/\/bit\.ly\/[A-Za-z0-9]+/g) || []))]
        };
      }).sort((x, y) => (x.at < y.at ? 1 : -1));
      /* Buzz, Dec 16, 2026: any post sitting "in review" in the CRM Social Planner (made by hand or by a run) shows on the calendar as waiting for approval, with the image + caption pop-up, Approve and Open in the CRM. Grunt cards with the same post ids win. */
      try {
        const rv = [];
        /* Dec 16 (Buzz): approved-but-not-yet-live posts (scheduled) show too, so a post doesn't vanish between Approve and going live */
        for (const ty of ['in_review', 'scheduled']) {
        const r2 = await fetch(`https://services.leadconnectorhq.com/social-media-posting/${loc}/posts/list`, {
          method: 'POST',
          headers: { Authorization: 'Bearer ' + tok, Version: '2021-07-28', 'content-type': 'application/json', accept: 'application/json' },
          body: JSON.stringify({ type: ty, limit: '100', skip: '0', fromDate: new Date(Date.now() - 60 * 864e5).toISOString(), toDate: new Date(Date.now() + 120 * 864e5).toISOString() })
        });
        if (r2.ok) { const j2 = await r2.json(); rv.push(...(((j2.results || {}).posts) || [])); } else out.errors[b + '_' + ty] = 'HighLevel ' + r2.status;
        }
        const g2 = {};
        const seen = new Set(); for (const p of rv) { const pid = p._id || p.id; if (p.deleted || !['in_review', 'scheduled'].includes(p.status) || seen.has(pid)) continue; seen.add(pid); const cz = nz(p.summary).slice(0, 40); const g = p.status + '|' + trPtDay(p.scheduleDate || p.displayDate || p.createdAt) + '|' + (cz || pid); (g2[g] = g2[g] || []).push(p); }
        out.review = out.review || [];
        for (const ps of Object.values(g2)) {
          const p = ps[0], cap = p.summary || '', when = p.scheduleDate || p.displayDate || p.createdAt, m = (p.media || [])[0] || {};
          const k = nz(cap), c = (AL.find(a => k.includes(a[0])) || [])[1] || '', cn = ((camps || []).find(x => x.id === c) || {}).n || '';
          const ids = ps.map(x => x._id || x.id).filter(Boolean), d = trPtDay(when), dd = new Date(d + 'T12:00:00Z');
          out.review.push({ w: 'post', code: 'SM ' + 'JFMAMJJASOND'[dd.getUTCMonth()] + dd.getUTCDate(), cn, c, b: [b], d, st: p.status === 'scheduled' ? 'ok' : 'approve', u: '', crm: 1,
            hl: `https://app.gohighlevel.com/v2/location/${loc}/marketing/social-planner#posts=${ids.join(',')}`, hlid: ids.join(','), cap, capf: cap.slice(0, 3000), img: m.url || p.thumbnail || '', caps: ps.map(x => ({ id: x._id || x.id, pl: String(x.platform || ''), cap: String(x.summary || '') })) });
        }
        /* Dec 16 (Buzz): find the post's own Trello card (e.g. Marketing Manager "BW – S/M D24") by its date code, for the Canva link + card link */
        if (env.TRELLO_KEY) for (const it of out.review.filter(x => x.b[0] === b && x.canva === undefined)) {
          it.canva = ''; const dc = it.code.replace(/^SM\s*/, '');
          try {
            const sr = await fetch(`https://api.trello.com/1/search?query=${encodeURIComponent(dc)}&modelTypes=cards&card_fields=name,desc,shortLink,dateLastActivity&cards_limit=30&key=${env.TRELLO_KEY}&token=${env.TRELLO_TOKEN}`);
            const sj = sr.ok ? await sr.json() : {};
            const re = new RegExp('\\bS\\s*/?\\s*M\\b[^\\n]{0,12}\\b' + dc + '\\b', 'i');
            const hit = (sj.cards || []).filter(c => re.test(c.name || '') || re.test(String(c.desc || '').slice(0, 200))).sort((a, z) => (/canva\.com/i.test(z.desc || '') - /canva\.com/i.test(a.desc || '')) || (a.dateLastActivity < z.dateLastActivity ? 1 : -1))[0];
            if (hit) { it.mmu = hit.shortLink; it.canva = ((/\((https:\/\/(?:www\.)?canva\.com\/design\/[^)\s"]+)/i.exec(hit.desc || '') || /(https:\/\/(?:www\.)?canva\.com\/design\/[^\s)"\]]+)/i.exec(hit.desc || '') || [])[1] || ''); }
          } catch (e) {}
        }
      } catch (e) { out.errors[b + '_review'] = String(e.message || e); }
    } catch (e) { out.errors[b] = String(e.message || e); }
  }
  await cache.put(key, new Response(JSON.stringify(out), { headers: { 'cache-control': 'max-age=300' } }));
  return out;
}


const RAW = 'https://raw.githubusercontent.com/northshorebuzz/northshorebuzz.github.io/main/donkey/marketing-plan/';

const json = (d, s = 200, cache = 'max-age=300') => new Response(JSON.stringify(d, null, 2), {
  status: s,
  headers: { 'content-type': 'application/json', 'cache-control': cache }
});

/* GA4 traffic (Buzz, Dec 14, 2026): /ga4?u=<landing page URL>&from=YYYY-MM-DD&to=YYYY-MM-DD -> {ok, users, sessions, views}.
   Needs secrets GA4_SA (Google service account key JSON, given Viewer on each GA4 property) and GA4_PROPS ({"deepcovekayak.com":"123456789","coastoutdoors.ca":"987654321"}).
   No AI. Results cached in KV: finished date ranges for 30 days, ranges that include today for 3 hours. */
const b64u = b => btoa(String.fromCharCode(...new Uint8Array(b))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const b64uStr = s => b64u(new TextEncoder().encode(s));
async function ga4Token(env) {
  const hit = await env.STATE.get('ga4tok');
  if (hit) return hit;
  /* Dec 14 (Buzz): GA4 read via his own Google sign-in (OAuth refresh token in KV 'ga4_rt'); the service account route is the fallback. */
  const rt = env.GA4_CLIENT_ID ? await env.STATE.get('ga4_rt') : null;
  if (rt) { const r0 = await fetch('https://oauth2.googleapis.com/token', { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ client_id: env.GA4_CLIENT_ID, client_secret: env.GA4_CLIENT_SECRET, refresh_token: rt, grant_type: 'refresh_token' }).toString() }); const j0 = await r0.json(); if (!j0.access_token) throw new Error('GA4 sign-in failed: ' + (j0.error_description || j0.error || r0.status)); await env.STATE.put('ga4tok', j0.access_token, { expirationTtl: 3000 }); return j0.access_token; }
  if (!env.GA4_SA) throw new Error('GA4 not connected');
  const sa = JSON.parse(env.GA4_SA);
  const pem = sa.private_key.replace(/-----[^-]+-----/g, '').replace(/\s+/g, '');
  const der = Uint8Array.from(atob(pem), c => c.charCodeAt(0));
  const key = await crypto.subtle.importKey('pkcs8', der, { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, false, ['sign']);
  const now = Math.floor(Date.now() / 1000);
  const unsigned = b64uStr(JSON.stringify({ alg: 'RS256', typ: 'JWT' })) + '.' + b64uStr(JSON.stringify({ iss: sa.client_email, scope: 'https://www.googleapis.com/auth/analytics.readonly', aud: 'https://oauth2.googleapis.com/token', iat: now, exp: now + 3600 }));
  const sig = await crypto.subtle.sign('RSASSA-PKCS1-v1_5', key, new TextEncoder().encode(unsigned));
  const r = await fetch('https://oauth2.googleapis.com/token', { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: 'grant_type=urn%3Aietf%3Aparams%3Aoauth%3Agrant-type%3Ajwt-bearer&assertion=' + unsigned + '.' + b64u(sig) });
  const j = await r.json();
  if (!j.access_token) throw new Error('GA4 sign-in failed: ' + (j.error_description || j.error || r.status));
  await env.STATE.put('ga4tok', j.access_token, { expirationTtl: 3000 });
  return j.access_token;
}
async function ga4Route(u, env) {
  if (!env.GA4_PROPS || !(env.GA4_SA || (env.GA4_CLIENT_ID && await env.STATE.get('ga4_rt')))) return json({ ok: false, why: 'setup' }, 200, 'no-store');
  let url; try { url = new URL(u.searchParams.get('u') || ''); } catch (e) { return json({ ok: false, why: 'url' }, 400, 'no-store'); }
  const from = u.searchParams.get('from') || '', to = u.searchParams.get('to') || '';
  if (!/^\d{4}-\d{2}-\d{2}$/.test(from) || !/^\d{4}-\d{2}-\d{2}$/.test(to)) return json({ ok: false, why: 'dates' }, 400, 'no-store');
  const props = JSON.parse(env.GA4_PROPS), host = url.hostname.replace(/^www\./, '');
  const prop = props[host] || props['www.' + host];
  if (!prop) return json({ ok: false, why: 'host', host }, 200, 'no-store');
  const all = u.searchParams.get('all') === '1'; /* Dec 14 (Buzz): all=1 = whole site (brand month scoreboard) */
  const path = all ? '*' : (url.pathname.replace(/\/+$/, '') || '/');
  const ck = 'ga4|' + prop + '|' + path + '|' + from + '|' + to;
  const hit = await env.STATE.get(ck);
  if (hit) return json(JSON.parse(hit), 200, 'no-store');
  const tok = await ga4Token(env);
  const filter = path === '/' ? { filter: { fieldName: 'pagePath', stringFilter: { matchType: 'EXACT', value: '/' } } }
    : { orGroup: { expressions: [
        { filter: { fieldName: 'pagePath', stringFilter: { matchType: 'EXACT', value: path } } },
        { filter: { fieldName: 'pagePath', stringFilter: { matchType: 'BEGINS_WITH', value: path + '/' } } },
        { filter: { fieldName: 'pagePath', stringFilter: { matchType: 'BEGINS_WITH', value: path + '?' } } }] } };
  const r = await fetch(`https://analyticsdata.googleapis.com/v1beta/properties/${prop}:runReport`, { method: 'POST', headers: { authorization: 'Bearer ' + tok, 'content-type': 'application/json' },
    body: JSON.stringify({ dateRanges: [{ startDate: from, endDate: to }], metrics: [{ name: 'totalUsers' }, { name: 'sessions' }, { name: 'screenPageViews' }], ...(all ? {} : { dimensionFilter: filter }) }) });
  const j = await r.json();
  if (!r.ok) return json({ ok: false, why: 'ga4', msg: j.error && j.error.message }, 200, 'no-store');
  const v = ((j.rows || [])[0] || {}).metricValues || [];
  const out = { ok: true, users: +(v[0] || {}).value || 0, sessions: +(v[1] || {}).value || 0, views: +(v[2] || {}).value || 0, prop, path, from, to };
  const today = new Date().toLocaleDateString('en-CA', { timeZone: 'America/Vancouver' });
  await env.STATE.put(ck, JSON.stringify(out), { expirationTtl: to < today ? 2592000 : 10800 });
  return json(out, 200, 'no-store');
}

/* What's in each email (Buzz, Dec 14, 2026): /mailchimp/lite?ids=a,b -> {id: trimmed HTML} with only what the page's slot splitter reads (dividers, headings, paragraphs, button links, image src, uppercase style). Saved in KV: sent emails 30 days, drafts 1 hour. */
function liteHtml(h) {
  h = String(h || '').replace(/<head[\s\S]*?<\/head>/i, '').replace(/<(style|script)[\s\S]*?<\/\1>/gi, '').replace(/<!--[\s\S]*?-->/g, '').replace(/<!DOCTYPE[^>]*>/i, '');
  h = h.replace(/<(\/?)([a-zA-Z0-9]+)([^>]*)>/g, (m, cl, tag, attrs) => {
    tag = tag.toLowerCase();
    const c = /class="([^"]*)"/i.exec(attrs), keepC = c ? (c[1].match(/mceDividerBlock|mceButtonLink/g) || []).join(' ') : '';
    if (/mceDividerBlock/.test(keepC) && !cl) return '<div class="mceDividerBlock"></div>';
    const keepTag = /^(h[1-4]|p|a|img|br)$/.test(tag);
    if (!keepTag) return /^(span|strong|em|b|i|u|font|sup|sub)$/.test(tag) ? '' : ' ';
    if (cl) return '</' + tag + '>';
    let k = /mceButtonLink/.test(keepC) ? ' class="mceButtonLink"' : '';
    if (/text-transform:\s*uppercase/i.test(attrs)) k += ' style="text-transform:uppercase"';
    if (tag === 'img') { const s = /src="([^"]*)"/i.exec(attrs); if (s) k += ' src="' + s[1] + '"'; }
    if (tag === 'a') { const hr = /href="([^"]*)"/i.exec(attrs); if (hr && /^https?:/i.test(hr[1])) k += ' href="' + hr[1] + '"'; }
    return '<' + tag + k + '>';
  });
  return '<html><body>' + h.replace(/\s+/g, ' ') + '</body></html>';
}
async function mc(env, path) {
  const key = env.MAILCHIMP_KEY;
  if (!key) throw new Error('MAILCHIMP_KEY secret not set yet');
  const dc = key.split('-').pop();
  const r = await fetch(`https://${dc}.api.mailchimp.com/3.0${path}`, {
    headers: { Authorization: 'Basic ' + btoa('sync:' + key) }
  });
  if (!r.ok) throw new Error(`Mailchimp ${r.status}`);
  return r.json();
}

/* V15: find the email's open Trello card on the Inbox board (LS/GEN + a day in that week),
   append a block to its description; if none and make=true, create one in Inbox. */
async function emailCard(env, kind, ws, code, block, make) {
  if (!env.TRELLO_KEY || !env.TRELLO_TOKEN) return null;
  try {
    const T = `key=${env.TRELLO_KEY}&token=${env.TRELLO_TOKEN}`, BOARD = '64fa353d344d8f603747e792', INBOX = '64fa379071870151c0340454', DONE = '64fa392534c65559266da92d';
    const M = ['J','F','M','A','M','J','J','A','S','O','N','D'], d0 = new Date(ws + 'T12:00:00Z');
    const days = [...Array(7)].map((_, i) => { const d = new Date(d0.getTime() + i * 864e5); return M[d.getUTCMonth()] + d.getUTCDate(); });
    code = /^[A-Z]{1,3}\d{1,2}$/.test(String(code || '')) ? String(code) : '';
    const cs = await (await fetch(`https://api.trello.com/1/boards/${BOARD}/cards/open?fields=name,desc,shortUrl,idList,dueComplete&${T}`)).json();
    const hit = (cs || []).find(c => { const n = String(c.name).toUpperCase().replace(/\s+/g, ' '); if (!n.startsWith(kind) || c.dueComplete || c.idList === DONE || Date.now() - parseInt(String(c.id).slice(0, 8), 16) * 1000 > 120 * 864e5) return false; const toks = n.replace(/WEEK OF/g, '').match(/\b[A-Z]{1,3} ?\d{1,2}\b/g) || []; return toks.some(t => { t = t.replace(' ', ''); return days.includes(t) || (code && t === code); }); });
    if (hit) { if (block) await fetch(`https://api.trello.com/1/cards/${hit.id}?${T}`, { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ desc: (hit.desc || '').trimEnd() + block }) }); return { id: hit.id, url: hit.shortUrl, name: hit.name, made: false }; }
    if (!make) return null;
    const nm = `${kind} ${code || 'week of ' + days[0]}`;
    const j = await (await fetch(`https://api.trello.com/1/cards?${T}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ idList: INBOX, name: nm, desc: block.trim(), pos: 'top' }) })).json();
    return j.id ? { id: j.id, url: j.shortUrl, name: nm, made: true } : null;
  } catch (e) { return null; }
}

/* V16: LMP = last minute panic: a running order or feedback that lands less than 21 days
   before the email goes out. Logged in KV 'lmp' and the card gets an orange "LMP" label. */
async function markLMP(env, card, entry) {
  let log = []; try { log = JSON.parse(await env.STATE.get('lmp') || '[]'); } catch (e) {}
  log.push(entry); await env.STATE.put('lmp', JSON.stringify(log.slice(-300)));
  if (!card || !card.id || !env.TRELLO_KEY || !env.TRELLO_TOKEN) return;
  try {
    const T = `key=${env.TRELLO_KEY}&token=${env.TRELLO_TOKEN}`, BOARD = '64fa353d344d8f603747e792';
    const ls = await (await fetch(`https://api.trello.com/1/boards/${BOARD}/labels?fields=name&limit=200&${T}`)).json();
    let lab = (ls || []).find(l => String(l.name).trim().toUpperCase() === 'LMP');
    if (!lab) lab = await (await fetch(`https://api.trello.com/1/labels?name=LMP&color=orange&idBoard=${BOARD}&${T}`, { method: 'POST' })).json();
    if (lab && lab.id) await fetch(`https://api.trello.com/1/cards/${card.id}/idLabels?value=${lab.id}&${T}`, { method: 'POST' });
  } catch (e) {}
}
/* V18: Buzz taps the LMP pill on the page: add or remove the LMP label on the linked Trello card. */
async function lmpLabel(env, ref, on) {
  if (!env.TRELLO_KEY || !env.TRELLO_TOKEN || !ref) return null;
  try {
    const T = `key=${env.TRELLO_KEY}&token=${env.TRELLO_TOKEN}`, BOARD = '64fa353d344d8f603747e792';
    let id = null, m = String(ref).match(/^em:(LS|GEN):(\d{4}-\d{2}-\d{2}):([A-Z0-9]*)$/);
    if (m) { const c = await emailCard(env, m[1], m[2], m[3], '', false); id = c && c.id; }
    else if (/^[A-Za-z0-9]{8,24}$/.test(String(ref))) { const c = await (await fetch(`https://api.trello.com/1/cards/${ref}?fields=id&${T}`)).json(); id = c && c.id; }
    if (!id) return null;
    const ls = await (await fetch(`https://api.trello.com/1/boards/${BOARD}/labels?fields=name&limit=200&${T}`)).json();
    let lab = (ls || []).find(l => String(l.name).trim().toUpperCase() === 'LMP');
    if (!lab && on) lab = await (await fetch(`https://api.trello.com/1/labels?name=LMP&color=orange&idBoard=${BOARD}&${T}`, { method: 'POST' })).json();
    if (!lab || !lab.id) return null;
    const r = on ? await fetch(`https://api.trello.com/1/cards/${id}/idLabels?value=${lab.id}&${T}`, { method: 'POST' }) : await fetch(`https://api.trello.com/1/cards/${id}/idLabels/${lab.id}?${T}`, { method: 'DELETE' });
    return r.ok || r.status === 400 ? id : null;
  } catch (e) { return null; }
}
const isLMP = d => /^\d{4}-\d{2}-\d{2}$/.test(String(d || '')) && (new Date(d + 'T12:00:00Z') - Date.now()) < 21 * 864e5;

async function fromGitHub(file) {
  const r = await fetch(RAW + file, { cf: { cacheTtl: 60 } });
  if (!r.ok) throw new Error(`GitHub ${r.status} for ${file}`);
  return r.text();
}

async function page(mode) {
  const html = await fromGitHub('index.html');
  const tag = `<script>window.MP_MODE=${JSON.stringify(mode)};</script>`;
  return new Response(html.replace('</head>', tag + '</head>'), {
    headers: {
      'content-type': 'text/html; charset=utf-8',
      'cache-control': 'no-store',
      'x-robots-tag': 'noindex'
    }
  });
}


/* Docket (Buzz, Dec 15): GET /docket = Inbox board's Inbox and Doing cards (no Revisions, Buzz Dec 15), read-only, 2-min cache. Mirror: worker-sync.js */
const DK_BOARD = '64fa353d344d8f603747e792';
async function dkApi(env, path, params) {
  const u = new URL('https://api.trello.com/1' + path);
  for (const [k, v] of Object.entries(params || {})) u.searchParams.set(k, String(v));
  u.searchParams.set('key', env.TRELLO_KEY); u.searchParams.set('token', env.TRELLO_TOKEN);
  const r = await fetch(u.toString()); if (!r.ok) throw new Error(path + ' ' + r.status); return r.json();
}
async function docketData(env) {
  const cache = caches.default, key = new Request('https://mp-cache.local/docket-v4');
  const hit = await cache.match(key); if (hit) return hit.json();
  const [lists, labels, cards, members] = await Promise.all([
    dkApi(env, '/boards/' + DK_BOARD + '/lists', { fields: 'name,pos' }),
    dkApi(env, '/boards/' + DK_BOARD + '/labels', { fields: 'name,color', limit: 200 }),
    dkApi(env, '/boards/' + DK_BOARD + '/cards/open', { fields: 'name,idList,idLabels,idMembers,due,dueComplete,shortUrl,dateLastActivity' }),
    dkApi(env, '/boards/' + DK_BOARD + '/members', { fields: 'fullName' })
  ]);
  const keep = lists.filter(l => /^inbox$|^doing$|^done$/i.test(l.name)).sort((a, b) => a.pos - b.pos);
  const lab = {}; for (const l of labels) lab[l.id] = { n: l.name, c: l.color };
  const mem = {}; for (const m of members) mem[m.id] = m.fullName;
  const out = { at: new Date().toISOString(), lists: keep.map(l => ({ id: l.id, n: l.name })),
    cards: cards.filter(c => keep.some(l => l.id === c.idList) && (!/^done$/i.test((keep.find(l => l.id === c.idList) || {}).name || '') || Date.now() - Date.parse(c.dateLastActivity || 0) < 14 * 864e5)).map(c => ({ n: c.name, l: c.idList, lb: (c.idLabels || []).map(x => lab[x]).filter(Boolean), who: (c.idMembers || []).map(x => mem[x]).filter(Boolean), due: c.due, dc: !!c.dueComplete })) };
  await cache.put(key, new Response(JSON.stringify(out), { headers: { 'cache-control': 'max-age=120' } }));
  return out;
}
export default {
  async fetch(req, env) {
    const u = new URL(req.url);
    const p = u.pathname.replace(/\/+$/, '') || '/';
    /* Bind (Buzz, Dec 15): admin only. Attaches each ticked card's link to the campaign card, so it folds in as an extra card. */
    if (req.method === 'POST' && env.BUZZ_KEY && p === `/b/${env.BUZZ_KEY}/bind`) {
      let b; try { b = await req.json(); } catch (e) { return new Response('bad body', { status: 400 }); }
      const card = String(b.card || ''), links = (b.links || []).map(String).filter(x => /^[A-Za-z0-9]{8}$/.test(x)).slice(0, 30);
      if (!/^[a-f0-9]{24}$/.test(card) || !links.length) return new Response('bad input', { status: 400 });
      const done = [];
      for (const l of links) {
        const u = new URL('https://api.trello.com/1/cards/' + card + '/attachments');
        u.searchParams.set('url', 'https://trello.com/c/' + l); u.searchParams.set('key', env.TRELLO_KEY); u.searchParams.set('token', env.TRELLO_TOKEN);
        const rr = await fetch(u.toString(), { method: 'POST' }); if (rr.ok) done.push(l);
      }
      return new Response(JSON.stringify({ ok: done.length === links.length, bound: done }), { status: done.length ? 200 : 502, headers: { 'content-type': 'application/json', 'cache-control': 'no-store' } });
    }
    if (req.method === 'GET' && p === '/docket') { try { return new Response(JSON.stringify(await docketData(env)), { headers: { 'content-type': 'application/json', 'cache-control': 'no-store' } }); } catch (e) { return new Response(JSON.stringify({ error: String(e.message || e) }), { status: 502, headers: { 'content-type': 'application/json' } }); } }
    const getHidden = async () => { try { return JSON.parse(await env.STATE.get('hidden') || '[]'); } catch (e) { return []; } };
    if (req.method === 'POST' && env.BUZZ_KEY && p === `/b/${env.BUZZ_KEY}/hidden`) {
      let b; try { b = await req.json(); } catch (e) { return json({ error: 'bad body' }, 400, 'no-store'); }
      const id = String(b.id || '').slice(0, 80);
      if (!/^[A-Za-z0-9:_-]+$/.test(id)) return json({ error: 'bad id' }, 400, 'no-store');
      const h = new Set(await getHidden());
      if (b.hidden) h.add(id); else h.delete(id);
      await env.STATE.put('hidden', JSON.stringify([...h]));
      return json({ ok: true, hidden: [...h] }, 200, 'no-store');
    }
    if (req.method === 'POST' && env.BUZZ_KEY && p === `/b/${env.BUZZ_KEY}/override`) {
      let b; try { b = await req.json(); } catch (e) { return json({ error: 'bad body' }, 400, 'no-store'); }
      const id = String(b.id || '').slice(0, 80);
      if (!/^[A-Za-z0-9:_-]+$/.test(id)) return json({ error: 'bad id' }, 400, 'no-store');
      const ok = v => v === '' || v == null || /^\d{4}-\d{2}-\d{2}$/.test(v);
      if (![b.start, b.goal_day, b.end].every(ok)) return json({ error: 'bad date' }, 400, 'no-store');
      let all = {}; try { all = JSON.parse(await env.STATE.get('overrides') || '{}'); } catch (e) {}
      const o = { start: b.start || '', goal_day: b.goal_day || '', end: b.end || '', goal: String(b.goal || '').slice(0, 140) };
      if (!o.start && !o.goal_day && !o.end && !o.goal) delete all[id];
      else all[id] = { ...o, set_by: 'Buzz, ' + new Date().toLocaleDateString('en-CA', { timeZone: 'America/Vancouver', month: 'short', day: 'numeric', year: 'numeric' }) };
      await env.STATE.put('overrides', JSON.stringify(all));
      return json({ ok: true, override: all[id] || null }, 200, 'no-store');
    }
    if (req.method === 'POST' && env.BUZZ_KEY && p === `/b/${env.BUZZ_KEY}/tick`) {
      if (!env.TRELLO_KEY || !env.TRELLO_TOKEN) return json({ error: 'Trello key not set yet' }, 503, 'no-store');
      let b; try { b = await req.json(); } catch (e) { return json({ error: 'bad body' }, 400, 'no-store'); }
      const hex = v => /^[a-f0-9]{24}$/.test(String(v));
      const items = Array.isArray(b.items) ? b.items.slice(0, 10) : [];
      if (!hex(b.card) || !items.length || !items.every(hex)) return json({ error: 'bad ids' }, 400, 'no-store');
      let data; try { data = (await liveData(env)); } catch (e) { return json({ error: 'no data' }, 500, 'no-store'); }
      if (!(data.campaigns || []).some(c => c.card === b.card || (c.more || []).some(m => m.card === b.card))) return json({ error: 'not a campaign card' }, 403, 'no-store');
      const state = b.done ? 'complete' : 'incomplete';
      for (const it of items) {
        const r = await fetch(`https://api.trello.com/1/cards/${b.card}/checkItem/${it}?state=${state}&key=${env.TRELLO_KEY}&token=${env.TRELLO_TOKEN}`, { method: 'PUT' });
        if (!r.ok) return json({ error: `Trello ${r.status}` }, 502, 'no-store');
      }
      let t = {}; try { t = JSON.parse(await env.STATE.get('ticks') || '{}'); } catch (e) {}
      const at = new Date().toISOString();
      for (const it of items) t[it] = { done: !!b.done, at };
      await env.STATE.put('ticks', JSON.stringify(t));
      return json({ ok: true }, 200, 'no-store');
    }
    if (req.method === 'POST' && env.BUZZ_KEY && p === `/b/${env.BUZZ_KEY}/mkcard`) { /* Dec 14: Match it -> Buzz edits the proposed card, Submit makes it in Trello (Workblocks), or adds the checklists to this year's card if it exists */
      if (!env.TRELLO_KEY || !env.TRELLO_TOKEN) return json({ error: 'Trello key not set yet' }, 503, 'no-store');
      let b; try { b = await req.json(); } catch (e) { return json({ error: 'bad body' }, 400, 'no-store'); }
      const T = `key=${env.TRELLO_KEY}&token=${env.TRELLO_TOKEN}`, TR = 'https://api.trello.com/1';
      const name = String(b.name || '').trim().slice(0, 200), desc = String(b.desc || '').slice(0, 8000);
      const lists = (Array.isArray(b.lists) ? b.lists : []).slice(0, 12).map(l => ({ n: String(l && l.n || '').trim().slice(0, 120), items: (Array.isArray(l && l.items) ? l.items : []).map(x => String(x || '').trim().slice(0, 400)).filter(Boolean).slice(0, 40) })).filter(l => l.n && l.items.length);
      const LB = { coast: '64fa353d4410395e0d1937bf', dck: '64fa353d4410395e0d1937ca', work: '6a721e38a6afa1fb5dda8a06' };
      let id = /^[a-f0-9]{24}$/.test(String(b.card || '')) ? String(b.card) : null, url = null, made = false;
      if (!id) {
        if (!name) return json({ error: 'name needed' }, 400, 'no-store');
        const labs = [...new Set((Array.isArray(b.labels) ? b.labels : []).filter(x => LB[x]).map(x => LB[x]).concat([LB.work]))].join(',');
        const r1 = await fetch(`${TR}/cards?${T}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ idList: '66fc45d94ea3fccae1835bb0', name, desc, idLabels: labs, pos: 'top' }) });
        if (!r1.ok) return json({ error: `Trello ${r1.status}` }, 502, 'no-store');
        const c = await r1.json(); id = c.id; url = c.shortUrl; made = true;
      } else if (desc && b.descToo) { await fetch(`${TR}/cards/${id}?${T}`, { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ desc }) }); }
      for (const l of lists) {
        const r2 = await fetch(`${TR}/checklists?${T}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ idCard: id, name: l.n }) });
        if (!r2.ok) continue; const cl = await r2.json();
        for (const it of l.items) await fetch(`${TR}/checklists/${cl.id}/checkItems?${T}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ name: it }) });
      }
      if (!url) { try { const c = await (await fetch(`${TR}/cards/${id}?fields=shortUrl&${T}`)).json(); url = c.shortUrl; } catch (e) {} }
      await fetch(`${TR}/cards/${id}/actions/comments?${T}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ text: (made ? '🧩 Made with Match it on the Marketing Plan' : '🧩 Checklists added with Match it on the Marketing Plan') + ' (' + lists.length + ' lists)' }) });
      return json({ ok: true, url, made, id }, 200, 'no-store');
    }
    if (req.method === 'POST' && p === '/dep') {
      if (!env.TRELLO_KEY || !env.TRELLO_TOKEN) return json({ error: 'Trello key not set yet' }, 503, 'no-store');
      let b; try { b = await req.json(); } catch (e) { return json({ error: 'bad body' }, 400, 'no-store'); }
      const hex = v => /^[a-f0-9]{24}$/.test(String(v));
      const note = String(b.note || '').trim().slice(0, 400);
      if (!hex(b.card) || !hex(b.item) || note.length < 3) return json({ error: 'bad input' }, 400, 'no-store');
      let data; try { data = (await liveData(env)); } catch (e) { return json({ error: 'no data' }, 500, 'no-store'); }
      const camp = (data.campaigns || []).find(c => c.card === b.card);
      const dep = camp && (camp.deps || []).find(d => (d.ci || []).includes(b.item));
      if (!dep) return json({ error: 'not a dependency' }, 403, 'no-store');
      const T = `key=${env.TRELLO_KEY}&token=${env.TRELLO_TOKEN}`;
      const r1 = await fetch(`https://api.trello.com/1/cards/${b.card}/checkItem/${b.item}?state=complete&${T}`, { method: 'PUT' });
      if (!r1.ok) return json({ error: `Trello ${r1.status}` }, 502, 'no-store');
      const msg = `✅ ${dep.w} marked done: ${dep.t}\n"${note}"\n(via Marketing Plan)`;
      await fetch(`https://api.trello.com/1/cards/${b.card}/actions/comments?${T}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ text: msg }) });
      if (env.SLACK_WEBHOOK) await fetch(env.SLACK_WEBHOOK, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ text: `✅ *${dep.w}* marked done: ${dep.t} — ${camp.n}\n>${note}\n<https://trello.com/c/${camp.u}|Open card>` }) });
      let t = {}; try { t = JSON.parse(await env.STATE.get('ticks') || '{}'); } catch (e) {}
      t[b.item] = { done: true, at: new Date().toISOString() };
      await env.STATE.put('ticks', JSON.stringify(t));
      return json({ ok: true }, 200, 'no-store');
    }
    /* Email sales (Dec 22, 2026): the audit sheet's "Email Sales - Printed" tab. The Monday audit run posts the whole tab here after printing it; the last good copy stays in KV. The open route gives only the emails the calendar page shows; the admin link gives all. Never fetched from Mailchimp or Lightspeed. */
    if (env.BUZZ_KEY && p === `/b/${env.BUZZ_KEY}/email-sales`) {
      if (req.method === 'GET') return new Response(await env.STATE.get('email-sales') || '{}', { headers: { 'content-type': 'application/json', 'cache-control': 'no-store' } });
      if (req.method !== 'POST') return json({ error: 'GET or POST' }, 405, 'no-store');
      let b; try { b = await req.json(); } catch (e) { return json({ error: 'bad body' }, 400, 'no-store'); }
      const rows = b && b.rows, ok = r => Array.isArray(r) && r.length === 8 && /^\d{4}-\d{2}-\d{2}$/.test(r[0]) && /^[a-f0-9]{10}(,[a-f0-9]{10})*$/.test(r[2]) && Number.isFinite(r[3]) && Number.isInteger(r[4]) && /^\d{4}-\d{2}-\d{2}$/.test(r[6]) && (r[7] === 'Final' || r[7] === 'Still counting');
      if (!Array.isArray(rows) || !rows.length || rows.length > 2000) return json({ error: 'rows missing' }, 400, 'no-store');
      const badAt = rows.findIndex(r => !ok(r)); if (badAt >= 0) return json({ error: 'row ' + (badAt + 1) + ' is not valid; nothing saved' }, 400, 'no-store');
      const prev = await env.STATE.get('email-sales'); let had = 0; try { had = (JSON.parse(prev || '{}').rows || []).length; } catch (e) {}
      if (rows.length < had) return json({ error: 'only ' + rows.length + ' rows, last good copy has ' + had + '; nothing saved' }, 409, 'no-store');
      const shown = new Set([...(await fromGitHub('index.html')).matchAll(/mc:'([a-f0-9]{10})'/g)].map(m => m[1])), pub = {};
      for (const r of rows) for (const id of r[2].split(',')) if (shown.has(id)) pub[id] = [r[3], r[4], r[5], r[7]];
      const at = new Date().toISOString();
      if (prev) await env.STATE.put('email-sales-prev', prev);
      await env.STATE.put('email-sales', JSON.stringify({ at, rows })); await env.STATE.put('email-sales-pub', JSON.stringify({ at, rows: pub }));
      return json({ ok: true, at, emails: rows.length, onCalendar: Object.keys(pub).length }, 200, 'no-store');
    }
    if (req.method === 'GET' && p === '/email-sales') return new Response(await env.STATE.get('email-sales-pub') || '{"rows":{}}', { headers: { 'content-type': 'application/json', 'cache-control': 'public, max-age=300' } });
    /* Scoreboard (Buzz, Dec 22, 2026): the Coast - Monthly Scoreboard sheet's own script sends its two small tabs here once a day (Months + So Far). Kept in private KV, never GitHub. Only Buzz's Google account can write (Google identity token, script pinned on first use); only the admin link can read. */
    if (req.method === 'POST' && p === '/scoreboard') { const tk = (req.headers.get('authorization') || '').replace(/^Bearer /, ''); if (!tk || tk.length > 4000) return json({ error: 'no sign-in' }, 401, 'no-store'); const g = await fetch('https://oauth2.googleapis.com/tokeninfo?id_token=' + encodeURIComponent(tk)); if (!g.ok) return json({ error: 'sign-in not valid' }, 401, 'no-store'); const who = await g.json(); if (who.email !== 'OWNER_EMAIL_MASKED' || String(who.email_verified) !== 'true' || !who.aud) return json({ error: 'not allowed' }, 403, 'no-store'); const pin = await env.STATE.get('scoreboard-aud'); if (pin && pin !== who.aud) return json({ error: 'another script' }, 403, 'no-store'); const tx = await req.text(); if (tx.length > 200000) return json({ error: 'too big' }, 413, 'no-store'); let b; try { b = JSON.parse(tx); } catch (e) { return json({ error: 'bad body' }, 400, 'no-store'); } const ok = a => Array.isArray(a) && a.length > 1 && a.every(x => Array.isArray(x)); if (!b || !ok(b.months) || !ok(b.soFar) || b.months[0][0] !== 'Month' || b.soFar[0][0] !== 'Period') return json({ error: 'not the scoreboard' }, 400, 'no-store'); if (!pin) await env.STATE.put('scoreboard-aud', who.aud); await env.STATE.put('scoreboard', JSON.stringify({ at: new Date().toISOString(), months: b.months, soFar: b.soFar, ads: ok(b.ads) ? b.ads : [] })); return json({ ok: true, months: b.months.length - 1 }, 200, 'no-store'); }
    /* Customers by month (Buzz, Jan 2, 2027): new and returning customers, Google and Meta spend and claimed sales, for Head To Head > NC vs RC. Counts only, no names. Kept in private KV, never GitHub. Buzz: everyone with the team link can see it. */
    if (req.method === 'GET' && p === '/customers') { const v = await env.STATE.get('customers'); return new Response(v || '{}', { headers: { 'content-type': 'application/json', 'cache-control': 'no-store', 'x-robots-tag': 'noindex' } }); }
    if (req.method === 'GET' && env.BUZZ_KEY && p === `/b/${env.BUZZ_KEY}/scoreboard`) { const v = await env.STATE.get('scoreboard'); return new Response(v || '{}', { headers: { 'content-type': 'application/json', 'cache-control': 'no-store' } }); }
    if (req.method === 'POST' && env.BUZZ_KEY && p === `/b/${env.BUZZ_KEY}/hours`) { let b; try { b = await req.json(); } catch (e) { return json({ error: 'bad body' }, 400, 'no-store'); } if (!b || typeof b !== 'object' || Array.isArray(b)) return json({ error: 'bad body' }, 400, 'no-store'); const inc = {}; for (const k of ['camp', 'cards', 'weeks', 'unassigned', 'general']) if (b[k] && typeof b[k] === 'object') inc[k] = b[k]; if (!Object.keys(inc).length) return json({ error: 'nothing to save: send camp, cards, weeks, unassigned and/or general' }, 400, 'no-store'); const prev = await env.STATE.get('hours'); let cur = {}; try { cur = JSON.parse(prev || '{}'); } catch (e) {} const nx = mergeHours(cur, inc); nx.at = new Date().toISOString(); if (prev) await env.STATE.put('hours-prev', prev); await env.STATE.put('hours', JSON.stringify(nx)); return json({ ok: true, at: nx.at, campaigns: Object.keys(nx.camp || {}).length, cards: Object.keys(nx.cards || {}).length, weeks: Object.keys(nx.weeks || {}).sort() }, 200, 'no-store'); }     /* Hours add (Buzz, Dec 15, 2026): admin form to queue hours as Trello cards on Marketing Manager › Donkey Graft. Multi-part (e.g. Coast 4 + DCK 4). The Planyway hours run logs each ⏳ card in Planyway, then swaps ⏳ for ✅. */
    if (env.BUZZ_KEY && p === `/b/${env.BUZZ_KEY}/hours-add`) {
      const HA_LIST = '6afb21a72c76f842df9f60d1', HA_MEMBER = '5c3044f07e4c5284c8a32e68', HA_GRAFT = '6afb220fb86e27568ba4a9b1';
      const HA_CO = { coast: { n: 'Coast Outdoors', l: '69386787b752e881cc21437b', s: 'Coast' }, dck: { n: 'Deep Cove Kayak', l: '6938677567a55ac27b73cb10', s: 'DCK' }, jbk: { n: 'Jericho Beach Kayak', l: '6938677dfe53e8762f93d3e4', s: 'JBK' } };
      if (req.method === 'POST') {
        let b; try { b = await req.json(); } catch (e) { return json({ ok: false, error: 'bad body' }, 400, 'no-store'); }
        const date = /^\d{4}-\d{2}-\d{2}$/.test(String(b.date || '')) ? String(b.date) : '';
        const rows = (Array.isArray(b.rows) ? b.rows : []).slice(0, 8).map(r => ({ co: String(r && r.co || ''), h: Math.round((+r.h || 0) * 4) / 4, task: String(r && r.task || '').replace(/\s+/g, ' ').trim().slice(0, 80) })).filter(r => HA_CO[r.co] && r.h > 0 && r.h <= 16);
        if (!date || !rows.length) return json({ ok: false, error: 'need a date and at least one row with a company and hours' }, 400, 'no-store');
        const graft = b.graft !== false;
        const md = new Date(date + 'T12:00:00Z').toLocaleDateString('en-CA', { month: 'short', day: 'numeric', timeZone: 'UTC' });
        const hs = h => { const H = Math.floor(h), M = Math.round((h - H) * 60); return (H ? H + 'h' : '') + (M ? (H ? ' ' : '') + M + 'm' : ''); };
        const made = [];
        for (const r of rows) {
          const c = HA_CO[r.co], task = r.task || c.n;
          const name = md + ' · ' + c.s + (r.task ? ' · ' + r.task : '');
          const desc = '⏳ Hours to log: ' + hs(r.h) + '\nTask: ' + task + '\nDate: ' + date + '\nMember: Buzz Harries\n\nAdded from the Marketing Plan. The Planyway hours run logs this time in Planyway, then swaps ⏳ for ✅.';
          const q = new URLSearchParams({ key: env.TRELLO_KEY, token: env.TRELLO_TOKEN, idList: HA_LIST, name, desc, pos: 'top', idLabels: (graft ? [HA_GRAFT, c.l] : [c.l]).join(','), idMembers: HA_MEMBER });
          const tr = await fetch('https://api.trello.com/1/cards?' + q.toString(), { method: 'POST' });
          let j = {}; try { j = await tr.json(); } catch (e) {}
          made.push(tr.ok && j.id ? { ok: true, name, h: r.h, url: j.shortUrl } : { ok: false, name, error: 'Trello ' + tr.status });
        }
        return json({ ok: made.every(m => m.ok), made }, made.some(m => m.ok) ? 200 : 502, 'no-store');
      }
      const today = new Date(Date.now() - 7 * 3600e3).toISOString().slice(0, 10);
      const page = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Add hours · Marketing Plan</title><style>
body{font-family:-apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,sans-serif;background:#f6f7f9;color:#1d2430;margin:0;padding:24px}
.box{max-width:520px;margin:0 auto;background:#fff;border-radius:14px;box-shadow:0 2px 14px rgba(0,0,0,.07);padding:22px}
h1{font-size:20px;margin:0 0 14px}label{font-size:13px;color:#5a6472}input,select{font:inherit;padding:9px 10px;border:1px solid #d7dce3;border-radius:9px;background:#fff}
.row{display:flex;gap:8px;margin:8px 0;align-items:center}.row select{flex:0 0 150px}.row .h{flex:0 0 80px}.row .t{flex:1;min-width:0}
.x{border:0;background:none;color:#9aa3af;font-size:18px;cursor:pointer}.add{border:1px dashed #c4cbd5;background:#fafbfc;border-radius:9px;padding:8px 12px;cursor:pointer;color:#4b5563;margin-top:4px}
.go{margin-top:16px;width:100%;padding:12px;border:0;border-radius:10px;background:#1f7a4d;color:#fff;font-size:16px;font-weight:600;cursor:pointer}
.tot{margin-top:10px;font-size:14px;color:#374151}.msg{margin-top:14px;font-size:14px;line-height:1.6}.msg a{color:#1f6feb}.top{display:flex;gap:14px;align-items:end;flex-wrap:wrap}
</style></head><body><div class="box"><h1>🫏 Add hours</h1>
<div class="top"><div><label>Day</label><br><input type="date" id="d" value="${today}"></div><div><label><input type="checkbox" id="g" checked> 🫏 Graft (on the clock)</label></div></div>
<div id="rows"></div><button class="add" id="add">＋ Add a split</button>
<div class="tot" id="tot"></div><button class="go" id="go">Add to Donkey Graft</button><div class="msg" id="msg"></div></div>
<script>
const R=document.getElementById('rows');
function row(co,h){const d=document.createElement('div');d.className='row';d.innerHTML='<select><option value="coast">Coast Outdoors</option><option value="dck">DCK</option><option value="jbk">JBK</option></select><input class="h" type="number" min="0.25" max="16" step="0.25" placeholder="hrs"><input class="t" placeholder="Task (optional)"><button class="x" title="Remove">✕</button>';d.querySelector('select').value=co||'coast';d.querySelector('.h').value=h||'';d.querySelector('.x').onclick=()=>{d.remove();tot()};d.querySelectorAll('input,select').forEach(e=>e.oninput=tot);R.appendChild(d);tot()}
function rows(){return [...R.children].map(d=>({co:d.querySelector('select').value,h:+d.querySelector('.h').value||0,task:d.querySelector('.t').value}))}
function tot(){const t=rows().reduce((a,r)=>a+r.h,0);document.getElementById('tot').textContent='Total: '+t+'h'}
document.getElementById('add').onclick=()=>row('dck','');
row('coast',8);
document.getElementById('go').onclick=async()=>{const m=document.getElementById('msg'),b=document.getElementById('go');const rs=rows().filter(r=>r.h>0);if(!rs.length){m.textContent='Add some hours first.';return}b.disabled=true;m.textContent='Adding…';
try{const r=await fetch(location.pathname,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({date:document.getElementById('d').value,graft:document.getElementById('g').checked,rows:rs})});const j=await r.json();
m.innerHTML=(j.made||[]).map(x=>x.ok?'✅ <a href="'+x.url+'" target="_blank">'+x.name+'</a> · '+x.h+'h':'🔴 '+x.name+': '+x.error).join('<br>')||('🔴 '+(j.error||'Failed'));if(j.ok){R.innerHTML='';row('coast','')}}catch(e){m.textContent='🔴 '+e.message}b.disabled=false};
</script></body></html>`;
      return new Response(page, { headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' } });
    }
    if (req.method === 'POST' && env.BUZZ_KEY && p === `/b/${env.BUZZ_KEY}/settings`) {
      let b; try { b = await req.json(); } catch (e) { return json({ error: 'bad body' }, 400, 'no-store'); }
      let st = {}; try { st = JSON.parse(await env.STATE.get('settings') || '{}'); } catch (e) {}
      if (typeof b.comments === 'boolean') st.comments = b.comments; /* Dec 14 (Buzz): bind a past post to its original Canva design + page, so Go again reuses that exact graphic */ if (b.canva && typeof b.canva.k === 'string' && b.canva.k.length < 90) { st.canva = st.canva || {}; const u = String(b.canva.u || '').trim(); if (/^https:\/\/(www\.)?canva\.com\/[^\s]{5,300}$/.test(u)) st.canva[b.canva.k] = { u, p: Math.max(0, Math.min(999, Math.round(+b.canva.p || 0))) }; else if (!u) delete st.canva[b.canva.k]; }
      if (b.ppcName && typeof b.ppcName.id === 'string' && b.ppcName.id.length < 40) { st.ppcNames = st.ppcNames || {}; const nm = String(b.ppcName.name || '').trim().slice(0, 60); if (nm) st.ppcNames[b.ppcName.id] = nm; else delete st.ppcNames[b.ppcName.id]; }
      if (b.lmpMark && typeof b.lmpMark.k === 'string' && b.lmpMark.k.length < 90) { const set = new Set(st.lmpMarks || []); if (b.lmpMark.on) set.add(b.lmpMark.k); else set.delete(b.lmpMark.k); st.lmpMarks = [...set].slice(-500); }
      if (b.bind && typeof b.bind.k === 'string' && b.bind.k.length < 90) { /* Dec 14: ga4|<campaign>|<n> holds a page URL (or empty = remove); before this, URLs were silently refused */ const v = String(b.bind.c == null ? '' : b.bind.c).trim(); st.binds = st.binds || {}; if (b.bind.k.startsWith('ga4|') && (v === '' || /^https?:\/\/[^\s"'<>]{3,300}$/.test(v))) { st.binds[b.bind.k] = v; } else if (/^[\w:-]{1,60}$/.test(v)) { st.binds[b.bind.k] = v; } }
      if (b.ppcChange && /^[gm]\|\d{4}-\d{2}-\d{2}$/.test(String(b.ppcChange.k))) { st.ppcChanges = st.ppcChanges || {}; const nt = String(b.ppcChange.note || '').trim().slice(0, 600); if (nt) st.ppcChanges[b.ppcChange.k] = nt; else delete st.ppcChanges[b.ppcChange.k]; }
      if (Array.isArray(b.stakes)) { const num = v => Math.max(0, Math.min(1e7, Math.round(+v || 0))); st.stakes = b.stakes.slice(0, 60).map(i => ({ t: String(i && i.t || '').slice(0, 120), ty: ['needle', 'dept', 'cost'].includes(i && i.ty) ? i.ty : 'needle', who: String(i && i.who || '').slice(0, 60), dis: Math.max(0, Math.min(3, Math.round(+(i && i.dis) || 0))), cost: num(i && i.cost), lossC: num(i && i.lossC), lossO: num(i && i.lossO) })).filter(i => i.t); }
      if (b.theme && typeof b.theme.k === 'string' && b.theme.k.length < 90) { st.themes = st.themes || {}; if (['ski', 'paddle', 'none', 'needle'].includes(b.theme.v)) st.themes[b.theme.k] = b.theme.v; else delete st.themes[b.theme.k]; }
      const labelled = b.lmpMark && b.lmpMark.ref ? await lmpLabel(env, b.lmpMark.ref, String(b.lmpMark.k).startsWith('!') ? !b.lmpMark.on : !!b.lmpMark.on) : null; /* '!' = switched-off mark: adding it removes the Trello LMP label */
      await env.STATE.put('settings', JSON.stringify(st));
      return json({ ok: true, settings: st, labelled: typeof labelled === 'undefined' ? null : labelled }, 200, 'no-store');
    }
    if (req.method === 'POST' && env.BUZZ_KEY && p === `/b/${env.BUZZ_KEY}/roreset`) {
      let b; try { b = await req.json(); } catch (e) { return json({ error: 'bad body' }, 400, 'no-store'); }
      const kind = b.kind === 'GEN' ? 'GEN' : b.kind === 'LS' ? 'LS' : null, ws = String(b.ws || '');
      if (!kind || !/^\d{4}-\d{2}-\d{2}$/.test(ws)) return json({ error: 'bad input' }, 400, 'no-store');
      let data; try { data = (await liveData(env)); } catch (e) { return json({ error: 'no data' }, 500, 'no-store'); }
      const wk = (((data.runorder || {})[kind] || {}).weeks || {})[ws];
      if (!wk) return json({ error: 'unknown week' }, 404, 'no-store');
      let sheet = false;
      if (env.RO_URL && env.RO_TOKEN) { try { const r = await fetch(env.RO_URL, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ token: env.RO_TOKEN, kind, label: wk.n, who: 'Buzz', edit: true, slots: ['', '', ''], note: 'Running order reset' }) }); const j = await r.json(); sheet = !!j.ok; } catch (e) {} }
      let all = {}; try { all = JSON.parse(await env.STATE.get('rosub') || '{}'); } catch (e) {}
      delete all[kind + ':' + ws]; await env.STATE.put('rosub', JSON.stringify(all));
      return json({ ok: true, sheet }, 200, 'no-store');
    }
    if (req.method === 'POST' && p === '/runorder') {
      let b; try { b = await req.json(); } catch (e) { return json({ error: 'bad body' }, 400, 'no-store'); }
      const kind = b.kind === 'GEN' ? 'GEN' : b.kind === 'LS' ? 'LS' : null, ws = String(b.ws || '');
      if (!kind || !/^\d{4}-\d{2}-\d{2}$/.test(ws)) return json({ error: 'bad input' }, 400, 'no-store');
      const who = String(b.who || '').trim(), note = String(b.note || '').trim().slice(0, 2000), prev = (Array.isArray(b.prev) ? b.prev : []).slice(0, 6).map(x => String(x || '').trim().slice(0, 200)).filter(Boolean), okOnly = /^Happy with the running order/i.test(note);
      if (b.edit && !okOnly && note.length < 3) return json({ error: 'add a comment saying what is changing' }, 400, 'no-store');
      const slots = (Array.isArray(b.slots) ? b.slots : []).slice(0, 6).map(x => String(x || '').trim().slice(0, 200));
      if (!slots.some(Boolean)) return json({ error: 'add at least one slot' }, 400, 'no-store');
      let data, reg; try { data = (await liveData(env)); reg = JSON.parse(await fromGitHub('campaigns.json')); } catch (e) { return json({ error: 'no data' }, 500, 'no-store'); }
      if (!(reg.team || []).includes(who)) return json({ error: 'pick a name' }, 400, 'no-store');
      const book = (data.runorder || {})[kind] || {}, wk = (book.weeks || {})[ws];
      if (!wk) return json({ error: 'unknown week' }, 404, 'no-store');
      let sheet = false;
      if (env.RO_URL && env.RO_TOKEN) { try { const r = await fetch(env.RO_URL, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ token: env.RO_TOKEN, kind, label: wk.n, who, edit: !!b.edit, slots: slots.slice(0, 3), note: [slots.slice(3).filter(Boolean).map((t, i) => `Slot ${i + 4}: ${t}`).join('; '), note].filter(Boolean).join(' | ') }) }); const j = await r.json(); sheet = !!j.ok; } catch (e) {} }
      const stamp = new Date().toLocaleDateString('en-CA', { timeZone: 'America/Vancouver', month: 'short', day: 'numeric' });
      const block = `\n\n---\n**\ud83d\udce8 Running order from ${who}** (${stamp}, via Marketing Plan)\n` + slots.map((t, i) => t ? `- Slot ${i + 1}: ${t}` : '').filter(Boolean).join('\n') + (note ? `\n- Note: ${note}` : '');
      const lmp = isLMP(b.d);
      /* V19 (Dec 14, 2026, Buzz): running orders go on the email's card as a Trello COMMENT, written so a person or the Grunt run can act on it cold. */
      const card = await emailCard(env, kind, ws, b.code, '', true);
      const now = slots.filter(Boolean), was = prev, nz = t => t.toLowerCase().replace(/[^a-z0-9]/g, '');
      const added = now.filter(t => !was.some(w => nz(w) === nz(t))), removed = was.filter(w => !now.some(t => nz(t) === nz(w)));
      const em = kind + ' ' + (b.code || wk.n || ws);
      let cm;
      if (okOnly) cm = '✅ Running order confirmed by ' + who + ' (via Marketing Plan' + (lmp ? ', ⚡ LMP' : '') + ')\n\nEmail: ' + em + '\n' + now.map((t, i) => (i + 1) + '. ' + t).join('\n');
      else cm = '✏️ Running order ' + (was.length ? 'change' : 'from') + ' ' + who + ' (via Marketing Plan' + (lmp ? ', ⚡ LMP' : '') + ')\n\nEmail: ' + em
        + (was.length ? '\n\nWas:\n' + was.map((t, i) => (i + 1) + '. ' + t).join('\n') : '')
        + '\n\nNow:\n' + now.map((t, i) => (i + 1) + '. ' + t).join('\n')
        + (added.length ? '\n\nAdded: ' + added.join(', ') : '') + (removed.length ? '\nRemoved: ' + removed.join(', ') : '')
        + (note ? '\n\n' + who + "'s note, word for word:\n> " + note.replace(/\n/g, '\n> ') : '')
        + '\n\nThe job (if this card gets Grunt + Additions / Tweaks): make the email\'s slots match "Now", in that order. Build any added slot from ' + who + "'s note. Don't touch anything else.";
      if (card && env.TRELLO_KEY) { const T = 'key=' + env.TRELLO_KEY + '&token=' + env.TRELLO_TOKEN; try { await fetch('https://api.trello.com/1/cards/' + card.id + '/actions/comments?' + T, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ text: cm }) }); if (!okOnly && was.length && !card.made) { const lb = await (await fetch('https://api.trello.com/1/boards/64fa353d344d8f603747e792/labels?fields=name&limit=1000&' + T)).json(); const tw = (lb || []).find(l => /addition|tweak/i.test(l.name || '')); if (tw) await fetch('https://api.trello.com/1/cards/' + card.id + '/idLabels?value=' + tw.id + '&' + T, { method: 'POST' }); } } catch (e) {} }
      if (lmp) await markLMP(env, card, { at: new Date().toISOString(), type: b.edit ? 'running order change' : 'running order', kind, ws, code: String(b.code || ''), who });
      let all = {}; try { all = JSON.parse(await env.STATE.get('rosub') || '{}'); } catch (e) {}
      all[kind + ':' + ws] = { who, slots, note, at: new Date().toISOString(), sheet, card, lmp };
      await env.STATE.put('rosub', JSON.stringify(all));
      if (env.SLACK_WEBHOOK) await fetch(env.SLACK_WEBHOOK, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ text: (lmp ? '\u26a1 *LMP* \u00b7 ' : '') + (okOnly ? `✅ *${who}* confirmed the running order for ${em}\n` : `✏️ *${who}* ${was.length ? 'changed' : 'sent'} the running order for ${em}\n` + (was.length ? '>Was: ' + was.join(' · ') + '\n' : '')) + '>Now: ' + now.join(' · ') + (note && !okOnly ? `\n>_${note.replace(/\n/g, ' ')}_` : '') + (sheet ? '\n✅ Added to the request sheet' : '\n🟠 Not in the sheet yet') + (card ? `\n<${card.url}|${card.made ? 'New Trello card' : 'Trello card'}: ${card.name}>` : '')+ (book.sheet ? `\n<${book.sheet}|Open the sheet>` : '') }) });
      return json({ ok: true, sheet, card, lmp }, 200, 'no-store');
    }
    if (req.method === 'POST' && p === '/feedback') {
      let b; try { b = await req.json(); } catch (e) { return json({ error: 'bad body' }, 400, 'no-store'); }
      const kind = b.kind === 'GEN' ? 'GEN' : b.kind === 'LS' ? 'LS' : null, ws = String(b.ws || '');
      const who = String(b.who || '').trim(), text = String(b.text || '').trim().slice(0, 800);
      if (!kind || !/^\d{4}-\d{2}-\d{2}$/.test(ws) || text.length < 2) return json({ error: 'bad input' }, 400, 'no-store');
      let reg; try { reg = JSON.parse(await fromGitHub('campaigns.json')); } catch (e) { return json({ error: 'no data' }, 500, 'no-store'); }
      if (!(reg.team || []).includes(who)) return json({ error: 'pick a name' }, 400, 'no-store');
      const code = String(b.code || '').slice(0, 6), stamp = new Date().toLocaleDateString('en-CA', { timeZone: 'America/Vancouver', month: 'short', day: 'numeric' });
      const lmp = isLMP(b.d);
      const card = await emailCard(env, kind, ws, code, `\n\n---\n**\ud83d\udcac Feedback from ${who}** (${stamp}, via Marketing Plan${lmp ? ') \u26a1 LMP' : ')'}\n${text}`, true);
      if (lmp) await markLMP(env, card, { at: new Date().toISOString(), type: 'feedback', kind, ws, code, who });
      if (env.SLACK_WEBHOOK) await fetch(env.SLACK_WEBHOOK, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ text: (lmp ? '\u26a1 *LMP* \u00b7 ' : '') + `\ud83d\udcac *${who}* left feedback on ${kind} ${code || 'week of ' + ws}:\n>${text.replace(/\n/g, '\n>')}` + (card ? `\n<${card.url}|Trello card: ${card.name}>` : '') }) });
      return json({ ok: true, card, lmp }, 200, 'no-store');
    }
    if (req.method === 'POST' && p === '/comment') {
      { let st = {}; try { st = JSON.parse(await env.STATE.get('settings') || '{}'); } catch (e) {} if (st.comments === false) return json({ error: 'comments are switched off' }, 403, 'no-store'); }
      if (!env.TRELLO_KEY || !env.TRELLO_TOKEN) return json({ error: 'Trello key not set yet' }, 503, 'no-store');
      let b; try { b = await req.json(); } catch (e) { return json({ error: 'bad body' }, 400, 'no-store'); }
      const text = String(b.text || '').trim().slice(0, 600), who = String(b.who || '').trim();
      if (!/^[a-f0-9]{24}$/.test(String(b.card)) || text.length < 2) return json({ error: 'bad input' }, 400, 'no-store');
      let data, reg; try { data = (await liveData(env)); reg = JSON.parse(await fromGitHub('campaigns.json')); } catch (e) { return json({ error: 'no data' }, 500, 'no-store'); }
      const camp = (data.campaigns || []).find(c => c.card === b.card);
      if (!camp) return json({ error: 'not a campaign card' }, 403, 'no-store');
      if (!(reg.team || []).includes(who)) return json({ error: 'pick a name' }, 400, 'no-store');
      const T = `key=${env.TRELLO_KEY}&token=${env.TRELLO_TOKEN}`;
      const r = await fetch(`https://api.trello.com/1/cards/${b.card}/actions/comments?${T}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ text: `\ud83d\udcac ${who} says (via Marketing Plan):\n${text}` }) });
      if (!r.ok) return json({ error: `Trello ${r.status}` }, 502, 'no-store');
      if (env.SLACK_WEBHOOK) await fetch(env.SLACK_WEBHOOK, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ text: `\ud83d\udcac *${who}* on ${camp.n}:\n>${text.replace(/\n/g, '\n>')}\n<https://trello.com/c/${camp.u}|Open card>` }) });
      return json({ ok: true }, 200, 'no-store');
    }
    /* Checklist builder (Buzz, Dec 16, 2026): POST /b/<key>/checklist {card: Trello shortLink, name, items: [...]}. Admin link only. Finds the checklist with that name on the card (any case) or makes it at the bottom, then adds each item. No Claude runs. Clears the Trello cache so the calendar shows it on the next load. */
    if (req.method === 'POST' && env.BUZZ_KEY && p === `/b/${env.BUZZ_KEY}/checklist`) { let b; try { b = await req.json(); } catch (e) { return json({ error: 'bad body' }, 400, 'no-store'); }
      const card = String((b && b.card) || '').replace(/[^A-Za-z0-9]/g, '').slice(0, 24), name = String((b && b.name) || '').trim().slice(0, 120), items = ((b && b.items) || []).map(x => String(x || '').trim().slice(0, 300)).filter(Boolean).slice(0, 40);
      if (!card || !name) return json({ error: 'card and name needed' }, 400, 'no-store');
      const T = `key=${env.TRELLO_KEY}&token=${env.TRELLO_TOKEN}`;
      const cr = await fetch(`https://api.trello.com/1/cards/${card}/checklists?fields=name&${T}`); if (!cr.ok) return json({ error: 'card not found', status: cr.status }, 502, 'no-store');
      const cls = await cr.json(); let cl = cls.find(x => String(x.name || '').trim().toLowerCase() === name.toLowerCase()), made = false;
      if (!cl) { const r = await fetch(`https://api.trello.com/1/cards/${card}/checklists?name=${encodeURIComponent(name)}&pos=bottom&${T}`, { method: 'POST' }); if (!r.ok) return json({ error: 'could not make checklist', status: r.status }, 502, 'no-store'); cl = await r.json(); made = true; }
      let added = 0; for (const it of items) { const r = await fetch(`https://api.trello.com/1/checklists/${cl.id}/checkItems?name=${encodeURIComponent(it)}&pos=bottom&${T}`, { method: 'POST' }); if (r.ok) added++; }
      try { await caches.default.delete(new Request('https://mp-cache.local/trello-v19')); } catch (e) {}
      return json({ ok: true, made, added, of: items.length, checklist: cl.name }, 200, 'no-store'); }
    /* Team ping (Buzz, Dec 11, 2026): scheduled runs post one line to the team Slack through the same webhook the calendar uses, so nothing doubles up with Trello's own alerts. Admin link only. */
    if (req.method === 'POST' && env.BUZZ_KEY && p === `/b/${env.BUZZ_KEY}/ping`) { if (!env.SLACK_WEBHOOK) return json({ error: 'SLACK_WEBHOOK not set' }, 503, 'no-store'); let b; try { b = await req.json(); } catch (e) { return json({ error: 'bad body' }, 400, 'no-store'); } const text = String((b && b.text) || '').trim().slice(0, 1500); if (!text) return json({ error: 'no text' }, 400, 'no-store'); const sr = await fetch(env.SLACK_WEBHOOK, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ text }) }); return json({ ok: sr.ok, slack: sr.status }, sr.ok ? 200 : 502, 'no-store'); }
    /* Approve (Buzz, Dec 14, 2026): POST /b/<key>/approve {b: 'coast'|'dck', id: HighLevel post id, card: Trello shortLink}. Admin link only. Reads the post; only an in_review post is touched: status scheduled + approval approved, same content/accounts/date. Then ticks the Trello card and comments. */
    /* Dec 16 (Buzz): add a URL to a whole card (e.g. the landing page on a 'build landing page' card). POST /b/<key>/cardlink {card, url}: saved in settings binds 'ga4|lp:<card>' (so the calendar shows it) and attached to the Trello card. Admin only. */
    if (req.method === 'POST' && env.BUZZ_KEY && p === `/b/${env.BUZZ_KEY}/cardlink`) { let b; try { b = await req.json(); } catch (e) { return json({ error: 'bad body' }, 400, 'no-store'); }
      const card = String(b.card || '').replace(/[^a-zA-Z0-9]/g, '').slice(0, 30), url = String(b.url || '').trim();
      if (!card || !/^https?:\/\/[^\s"'<>]{3,300}$/.test(url)) return json({ ok: false, error: 'needs a web link (https://…)' }, 400, 'no-store');
      let st = {}; try { st = JSON.parse(await env.STATE.get('settings') || '{}'); } catch (e) {} st.binds = st.binds || {}; st.binds['ga4|lp:' + card] = url; await env.STATE.put('settings', JSON.stringify(st));
      let att = false; try { const q = 'key=' + env.TRELLO_KEY + '&token=' + env.TRELLO_TOKEN; const ar = await fetch(`https://api.trello.com/1/cards/${card}/attachments?${q}&name=${encodeURIComponent('Landing page')}&url=${encodeURIComponent(url)}`, { method: 'POST' }); att = ar.ok; } catch (e) {}
      return json({ ok: true, trello: att }, 200, 'no-store'); }
    /* Dec 16 (Buzz): add a link (Canva, landing page, anything) to any to-do. POST /b/<key>/itemlink {card, ci, url}: the Trello checklist item becomes [its name](canva link). Admin only. */
    if (req.method === 'POST' && env.BUZZ_KEY && p === `/b/${env.BUZZ_KEY}/itemlink`) { let b; try { b = await req.json(); } catch (e) { return json({ error: 'bad body' }, 400, 'no-store'); }
      const card = String(b.card || '').replace(/[^a-zA-Z0-9]/g, ''), ci = String(b.ci || '').replace(/[^a-zA-Z0-9]/g, ''), url = String(b.url || '').trim();
      if (!card || !ci || !/^https?:\/\/[^\s()]{4,500}$/.test(url)) return json({ ok: false, error: 'needs a web link (https://…)' }, 400, 'no-store');
      const q = 'key=' + env.TRELLO_KEY + '&token=' + env.TRELLO_TOKEN;
      const gr = await fetch(`https://api.trello.com/1/cards/${card}/checkItem/${ci}?${q}`); if (!gr.ok) return json({ ok: false, error: 'Trello read ' + gr.status }, 502, 'no-store');
      const it = await gr.json(); const nm0 = String(it.name || ''); const m = /^\[([^\]]+)\]\([^)]*\)(.*)$/.exec(nm0); const name = m ? '[' + m[1] + '](' + url + ')' + m[2] : '[' + nm0 + '](' + url + ')';
      const pr = await fetch(`https://api.trello.com/1/cards/${card}/checkItem/${ci}?${q}&name=` + encodeURIComponent(name), { method: 'PUT' }); if (!pr.ok) return json({ ok: false, error: 'Trello save ' + pr.status }, 502, 'no-store');
      await caches.default.delete(new Request('https://mp-cache.local/trello-v19'));
      return json({ ok: true, name }, 200, 'no-store'); }
    /* Dec 16 (Buzz): caption edit from the calendar. POST /edit (team, name required) or /b/<key>/edit {b, id, summary, who, code, card}. One post (Instagram or Facebook) at a time; only in_review posts; it stays waiting for approval. */
    if (req.method === 'POST' && ((env.BUZZ_KEY && p === `/b/${env.BUZZ_KEY}/edit`) || p === '/edit')) { let b; try { b = await req.json(); } catch (e) { return json({ error: 'bad body' }, 400, 'no-store'); }
      const who = String((b && b.who) || '').replace(/[<>\n]/g, '').trim().slice(0, 40); if (p === '/edit' && !who) return json({ ok: false, error: 'pick your name first' }, 400, 'no-store');
      const LOC = { coast: ['M7w1IRiJWp1LHRWWuBf6', env.GHL_COAST_KEY], dck: ['s853r0q9paUe8vypa2AQ', env.GHL_DCK_KEY] }[b && b.b];
      const id = String((b && b.id) || '').replace(/[^a-zA-Z0-9]/g, ''), summary = String((b && b.summary) || '').slice(0, 2200);
      if (!LOC || !LOC[1] || !id || !summary.trim()) return json({ ok: false, error: 'missing brand, key, post id or caption' }, 400, 'no-store');
      const H = { authorization: 'Bearer ' + LOC[1], version: '2021-07-28', accept: 'application/json', 'content-type': 'application/json' };
      const base = `https://services.leadconnectorhq.com/social-media-posting/${LOC[0]}/posts/${id}`;
      const gr = await fetch(base, { headers: H }); const gt = await gr.text(); if (!gr.ok) return json({ ok: false, error: 'CRM read ' + gr.status + ': ' + gt.slice(0, 200) }, 502, 'no-store');
      let post = {}; try { const j = JSON.parse(gt); post = (j.results && (j.results.post || j.results)) || j.post || j; } catch (e) {}
      if (!['in_review', 'scheduled'].includes(post.status)) return json({ ok: false, error: 'post is ' + (post.status || 'unknown') + ', it can only be edited before it goes out' }, 409, 'no-store');
      const body = { accountIds: post.accountIds, summary, media: post.media, type: post.type || 'post', scheduleDate: post.scheduleDate, status: post.status, mediaOptimization: false, userId: String(post.userId || post.createdBy || 'BylVZ2DEzcGlbMScmqcQ') };
      if (post.postApprovalDetails) { const a = Object.assign({}, post.postApprovalDetails); delete a.approverUser; body.postApprovalDetails = a; }
      const pr = await fetch(base, { method: 'PUT', headers: H, body: JSON.stringify(body) }); const pt = await pr.text(); if (!pr.ok) return json({ ok: false, error: 'CRM edit ' + pr.status + ': ' + pt.slice(0, 300) }, 502, 'no-store');
      const card = String((b && b.card) || '').replace(/[^a-zA-Z0-9]/g, ''), pl = String(post.platform || b.pl || '').replace(/^./, c => c.toUpperCase());
      if (card && env.TRELLO_KEY) { const q = 'key=' + env.TRELLO_KEY + '&token=' + env.TRELLO_TOKEN; await fetch(`https://api.trello.com/1/cards/${card}/actions/comments?${q}&text=` + encodeURIComponent('✏️ ' + (String(b.code || '').trim() || 'Post') + ' ' + (pl || '') + ' caption edited' + (who ? ' by ' + who : '') + ' from the Marketing Plan. Now reads:\n\n' + summary), { method: 'POST' }); }
      await caches.default.delete(new Request('https://mp-cache.local/ghl-posts-v10'));
      return json({ ok: true, who }, 200, 'no-store'); }
    /* Dec 16 (Buzz): the team link can approve too (POST /approve), but only with a name; who approved goes on the Trello comment and into KV 'approvals'. Only in_review posts are ever touched. */
    if (req.method === 'POST' && ((env.BUZZ_KEY && p === `/b/${env.BUZZ_KEY}/approve`) || p === '/approve')) { let b; try { b = await req.json(); } catch (e) { return json({ error: 'bad body' }, 400, 'no-store'); }
      const who = String((b && b.who) || '').replace(/[<>\n]/g, '').trim().slice(0, 40); if (p === '/approve' && !who) return json({ ok: false, error: 'pick your name first' }, 400, 'no-store');
      /* Dec 14 (Buzz): id may be a comma list (separate Instagram + Facebook posts); optional date yyyy-mm-dd = approve for another day (same time of day). */
      const LOC = { coast: ['M7w1IRiJWp1LHRWWuBf6', env.GHL_COAST_KEY], dck: ['s853r0q9paUe8vypa2AQ', env.GHL_DCK_KEY] }[b && b.b];
      const ids = String((b && b.id) || '').split(',').map(x => x.replace(/[^a-zA-Z0-9]/g, '')).filter(Boolean).slice(0, 4); if (!LOC || !LOC[1] || !ids.length) return json({ ok: false, error: 'missing brand, key or post id' }, 400, 'no-store');
      const nd = /^\d{4}-\d{2}-\d{2}$/.test(String(b.date || '')) ? String(b.date) : '';
      const H = { authorization: 'Bearer ' + LOC[1], version: '2021-07-28', accept: 'application/json', 'content-type': 'application/json' };
      let when = '';
      for (const id of ids) {
        const base = `https://services.leadconnectorhq.com/social-media-posting/${LOC[0]}/posts/${id}`;
        const gr = await fetch(base, { headers: H }); const gt = await gr.text(); if (!gr.ok) return json({ ok: false, error: 'HighLevel read ' + gr.status + ': ' + gt.slice(0, 200) }, 502, 'no-store');
        let post = {}; try { const j = JSON.parse(gt); post = (j.results && (j.results.post || j.results)) || j.post || j; } catch (e) {}
        if (post.status !== 'in_review') return json({ ok: false, error: 'post is ' + (post.status || 'unknown') + ', not waiting for approval' }, 409, 'no-store');
        let sd = post.scheduleDate; if (nd && sd) { const old = new Date(sd), oldDay = new Date(old.getTime() - 8 * 3600e3).toISOString().slice(0, 10); const diff = (Date.parse(nd + 'T12:00:00Z') - Date.parse(oldDay + 'T12:00:00Z')); sd = new Date(old.getTime() + diff).toISOString(); }
        const body = { accountIds: post.accountIds, summary: post.summary, media: post.media, type: post.type || 'post', scheduleDate: sd, status: 'scheduled', mediaOptimization: false, postApprovalDetails: (() => { const a = Object.assign({}, post.postApprovalDetails || {}, { approvalStatus: 'approved' }); delete a.approverUser; return a; })(), userId: String(post.userId || post.createdBy || 'BylVZ2DEzcGlbMScmqcQ') }; /* Dec 16: HighLevel 422 wanted userId and no approverUser */
        const pr = await fetch(base, { method: 'PUT', headers: H, body: JSON.stringify(body) }); const pt = await pr.text(); if (!pr.ok) return json({ ok: false, error: 'HighLevel approve ' + pr.status + ': ' + pt.slice(0, 200) }, 502, 'no-store');
        when = sd || when;
      }
      const card = String((b && b.card) || '').replace(/[^a-zA-Z0-9]/g, '');
      if (card && env.TRELLO_KEY) { const q = 'key=' + env.TRELLO_KEY + '&token=' + env.TRELLO_TOKEN; if (!b.cmt) await fetch(`https://api.trello.com/1/cards/${card}?${q}&dueComplete=true` + (nd && when ? '&due=' + encodeURIComponent(when) : ''), { method: 'PUT' }); await fetch(`https://api.trello.com/1/cards/${card}/actions/comments?${q}&text=` + encodeURIComponent('✅ ' + (String(b.code || '').trim() ? String(b.code).trim().slice(0, 20) + ' approved' : 'Approved') + (who ? ' by ' + who : '') + ' from the Marketing Plan' + (nd ? ' (moved to ' + nd + ')' : '') + '. Scheduled in HighLevel for ' + (when || 'its date') + (ids.length > 1 ? ' (' + ids.length + ' posts)' : '') + '.'), { method: 'POST' }); }
      try { const AL = JSON.parse(await env.STATE.get('approvals') || '[]'); AL.push({ ids: ids.join(','), code: String(b.code || ''), who: who || 'Buzz', at: new Date().toISOString(), when }); await env.STATE.put('approvals', JSON.stringify(AL.slice(-300))); } catch (e) {}
      /* Dec 17 (Buzz): approve must show on the calendar straight away: clear the saved CRM posts + Trello cards so the next load reads fresh (post turns solid with a tick) */
      try { await caches.default.delete(new Request('https://mp-cache.local/ghl-posts-v10')); await caches.default.delete(new Request('https://mp-cache.local/trello-v19')); } catch (e) {}
      return json({ ok: true, when, who }, 200, 'no-store'); }
    /* V17 (Dec 14, 2026, Buzz): POST /b/<key>/grunt {name, desc, due, brand} -> new Grunt card at the top of Inbox board > Revisions - Execution, labels Grunt + Coast Outdoors (or DCK). The cheat code button calls this; a Grunt run picks the card up. */
    if (req.method === 'POST' && env.BUZZ_KEY && p === `/b/${env.BUZZ_KEY}/grunt`) { let b; try { b = await req.json(); } catch (e) { return json({ error: 'bad body' }, 400, 'no-store'); } const name = String((b && b.name) || '').trim().slice(0, 300); if (!name) return json({ error: 'no name' }, 400, 'no-store'); const LBL = { grunt: '6b1aa2764c7e6cba9218c9de', coast: '64fa353d4410395e0d1937bf', dck: '64fa353d4410395e0d1937ca' }; const q = new URLSearchParams({ key: env.TRELLO_KEY, token: env.TRELLO_TOKEN, idList: '6ab181f2641b2a8f6716f48c', name, desc: String(b.desc || '').slice(0, 16000), pos: 'top', idLabels: [LBL.grunt, b.brand === 'dck' ? LBL.dck : LBL.coast].join(',') }); if (b.due) q.set('due', String(b.due)); const tr = await fetch('https://api.trello.com/1/cards?' + q.toString(), { method: 'POST' }); const tx = await tr.text(); if (!tr.ok) return json({ ok: false, status: tr.status, error: tx.slice(0, 300) }, 502, 'no-store'); let c = {}; try { c = JSON.parse(tx); } catch (e) {} return json({ ok: true, id: c.id, url: c.shortUrl || c.url }, 200, 'no-store'); }
    /* V18.1 (Dec 14, 2026, Buzz): POST /tweak {name, desc, text, brand, who, kind, ws, code, d} from the email pop-up's ✏️ Request change → Save + submit (team + admin links).
       If the email already has a Trello card (e.g. Ash's "GEN D21"), the request goes on THAT card as a comment + the Additions / Tweaks label, and the card stays in its list.
       Only when no card exists: new Grunt card at the top of Inbox board > Revisions - Execution. Always pings the team Slack (LMP-flagged inside 2 weeks). */
    if (req.method === 'POST' && p === '/tweak') { let b; try { b = await req.json(); } catch (e) { return json({ error: 'bad body' }, 400, 'no-store'); } const name = String((b && b.name) || '').trim().slice(0, 300), who = String((b && b.who) || '').trim().slice(0, 60), text = String((b && b.text) || '').trim().slice(0, 4000); if (!name || !who || !text) return json({ error: 'name, who and changes needed' }, 400, 'no-store'); const T = 'key=' + env.TRELLO_KEY + '&token=' + env.TRELLO_TOKEN, BOARD = '64fa353d344d8f603747e792'; let tw = ''; try { const lb = await (await fetch('https://api.trello.com/1/boards/' + BOARD + '/labels?fields=name&limit=1000&' + T)).json(); const hit = (lb || []).find(l => /addition|tweak/i.test(l.name || '')); if (hit) tw = hit.id; } catch (e) {} const kind = b.kind === 'GEN' ? 'GEN' : b.kind === 'LS' ? 'LS' : null, ws = String(b.ws || ''); let card = null; /* Dec 14: social Go again pop-up sends the Grunt card's shortLink: comment + Additions / Tweaks on THAT card */ if (/^[A-Za-z0-9]{6,12}$/.test(String(b.card || ''))) { try { const r0 = await fetch('https://api.trello.com/1/cards/' + b.card + '?fields=id,shortUrl,name&' + T); if (r0.ok) { const c0 = await r0.json(); card = { id: c0.id, url: c0.shortUrl, name: c0.name }; } } catch (e) {} } if (!card && kind && /^\d{4}-\d{2}-\d{2}$/.test(ws)) card = await emailCard(env, kind, ws, String(b.code || '').slice(0, 6), '', b.mode === 'comment'); const lmp = b.d ? isLMP(b.d) : false; if (card) { const isCm = b.mode === 'comment'; const cr = await fetch('https://api.trello.com/1/cards/' + card.id + '/actions/comments?' + T, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ text: (isCm ? '💬 Comment from ' : '✏️ Change request from ') + who + ' (via Marketing Plan)' + (lmp ? ' ⚡ LMP' : '') + '\n\n' + text }) }); if (!cr.ok) return json({ ok: false, error: 'Trello comment ' + cr.status }, 502, 'no-store'); if (tw && !isCm) await fetch('https://api.trello.com/1/cards/' + card.id + '/idLabels?value=' + tw + '&' + T, { method: 'POST' }); } else { const ids = ['6b1aa2764c7e6cba9218c9de', b.brand === 'dck' ? '64fa353d4410395e0d1937ca' : '64fa353d4410395e0d1937bf']; if (tw) ids.push(tw); const q = new URLSearchParams({ key: env.TRELLO_KEY, token: env.TRELLO_TOKEN, idList: '6ab181f2641b2a8f6716f48c', name, desc: String(b.desc || '').slice(0, 16000), pos: 'top', idLabels: ids.join(',') }); const tr = await fetch('https://api.trello.com/1/cards?' + q.toString(), { method: 'POST' }); const tx = await tr.text(); if (!tr.ok) return json({ ok: false, status: tr.status, error: tx.slice(0, 300) }, 502, 'no-store'); let c = {}; try { c = JSON.parse(tx); } catch (e) {} card = { id: c.id, url: c.shortUrl || c.url, name, made: true }; } if (lmp && card) { try { await markLMP(env, card, { at: new Date().toISOString(), type: 'tweak', kind, ws, code: b.code, who }); } catch (e) {} } let slack = 0; if (env.SLACK_WEBHOOK) { const sr = await fetch(env.SLACK_WEBHOOK, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ text: (lmp ? '⚡ *LMP* · ' : '') + (b.mode === 'comment' ? '💬 *' + who + '* commented on ' : '✏️ *' + who + '* requested changes to ') + (kind ? kind + ' ' + (b.code || '') : name) + ':\n>' + text.replace(/\n/g, '\n>') + (card ? '\n<' + card.url + '|Trello card: ' + card.name + '>' : '') }) }); slack = sr.status; } return json({ ok: true, url: card && card.url, name: card && card.name, existing: !!(card && !card.made), tweakLabel: !!tw, slack, lmp }, 200, 'no-store'); }
    if (req.method !== 'GET') return json({ error: 'read only' }, 405);
    /* Dec 22 (Buzz): read-only social feed for the social media report (own key, own cache) */
    if (p.startsWith('/social/')) return socialFeed(req, env, p);
    if (req.method === 'GET' && env.BUZZ_KEY && p === `/b/${env.BUZZ_KEY}/test-ping`) {
      if (!env.SLACK_WEBHOOK) return json({ error: 'SLACK_WEBHOOK not set' }, 503, 'no-store');
      const r = await fetch(env.SLACK_WEBHOOK, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ text: '\ud83e\uddea *Test from Marketing Plan* (no action needed)\nWhen someone marks their dependency done on the Marketing Plan, it will show here like this:\n\u2705 *Bram* marked done: T&C \u2014 Give a Gift, Get a Gift\n>sent the T&C over by email\n<https://trello.com/c/fkPivLl3|Open card>' }) });
      return json({ ok: r.ok, slack: r.status }, r.ok ? 200 : 502, 'no-store');
    }

    try {
      /* Dec 16 (Buzz): Meta token check: which Pages and Instagram accounts the calendar's Meta token can see (names only, never the token) */
      if (p === '/metaviews') { const mv = await metaViews(env); const lp = await livePosts(env, [], {}); const links = Object.values(lp.brands || {}).flat().slice(0, 6).flatMap(x => x.l || []); const all = Object.values(lp.brands || {}).flat().flatMap(x => x.l || []), ks = all.map(l => mvKey(l[0], l[1])); return json({ n: Object.keys(mv.v).length, fbm: mv.fbm || null, errors: mv.errors, igMatched: ks.filter(k => k.startsWith('ig:') && mv.v[k] != null).length, igLinks: ks.filter(k => k.startsWith('ig:')).length, fbMatched: ks.filter(k => k.startsWith('fb:') && mv.v[k] != null).length, fbLinks: ks.filter(k => k.startsWith('fb:')).length, fbSample: Object.entries(mv.v).filter(e => e[0].startsWith('fb:')).slice(0, 3), fbLinkKeys: ks.filter(k => k.startsWith('fb:')).slice(0, 3) }, 200, 'no-store'); }
      if (p === '/metaboosts') { const mv = await metaViews(env); const mb = await metaBoosts(env, mv.igid || {}); const lp = await livePosts(env, [], {}); const d11 = Object.values(lp.brands || {}).flat().filter(x => x.d >= '2026-12-10' && x.d <= '2026-12-12').map(x => ({ d: x.d, capk: 'cap:' + String(x.cap || '').toLowerCase().replace(/[^a-z0-9]/g, '').slice(0, 25), keys: (x.l || []).map(l => mvKey(l[0], l[1])) })); return json({ n: Object.keys(mb.b).length, capKeys: Object.keys(mb.b).filter(k => k.startsWith('cap:') || k.startsWith('ig:')), live: Object.entries(mb.b).filter(e => e[1].live).map(e => [e[0], e[1].name, e[1].from, e[1].to]), igidN: Object.keys(mv.igid || {}).length, d11, errors: mb.errors }, 200, 'no-store'); }
      if (p === '/metaads') { const G = 'https://graph.facebook.com/v21.0/'; const t = encodeURIComponent(env.META_TOKEN || ''); const aj = await (await fetch(G + 'me/adaccounts?fields=name,account_id&limit=50&access_token=' + t)).json(); return json({ accounts: (aj.data || []).map(x => x.name + ' ' + x.account_id), error: aj.error ? aj.error.message : null }, 200, 'no-store'); }
      if (p === '/metacheck') { if (!env.META_TOKEN) return json({ ok: false, error: 'META_TOKEN not set' }, 200, 'no-store'); const mr = await fetch('https://graph.facebook.com/v21.0/me/accounts?fields=name,id,instagram_business_account{username,id}&limit=50&access_token=' + encodeURIComponent(env.META_TOKEN)); const mj = await mr.json(); return json({ ok: mr.ok, pages: (mj.data || []).map(x => ({ name: x.name, id: x.id, ig: x.instagram_business_account ? x.instagram_business_account.username : null })), error: mj.error ? mj.error.message : null }, 200, 'no-store'); }
      if (p === '/hidden') return json(await getHidden(), 200, 'no-store');
      if (p === '/settings') { let st = {}; try { st = JSON.parse(await env.STATE.get('settings') || '{}'); } catch (e) {} return json(st, 200, 'no-store'); }
      if (p === '/lmp') { let t = []; try { t = JSON.parse(await env.STATE.get('lmp') || '[]'); } catch (e) {} return json(t, 200, 'no-store'); }
      if (p === '/rosub') { let t = {}; try { t = JSON.parse(await env.STATE.get('rosub') || '{}'); } catch (e) {} return json(t, 200, 'no-store'); }
      if (p === '/runorder-live') {
        if (!env.RO_URL || !env.RO_TOKEN) return json({ rows: null }, 200, 'no-store');
        try { const r = await fetch(env.RO_URL + '?token=' + encodeURIComponent(env.RO_TOKEN), { cf: { cacheTtl: 120, cacheEverything: true } }); const j = await r.json(); return json({ rows: j.rows || null }, 200, 'no-store'); } catch (e) { return json({ rows: null }, 200, 'no-store'); }
      }
      if (p === '/ticks') { let t = {}; try { t = JSON.parse(await env.STATE.get('ticks') || '{}'); } catch (e) {} return json(t, 200, 'no-store'); }
      if (p === '/overrides') { let o = {}; try { o = JSON.parse(await env.STATE.get('overrides') || '{}'); } catch (e) {} return json(o, 200, 'no-store'); }
      if (env.BUZZ_KEY && p === `/b/${env.BUZZ_KEY}/hours`) { let h = {}; try { h = JSON.parse(await env.STATE.get('hours') || '{}'); } catch (e) {} return json(h, 200, 'no-store'); } if (p === '/') return page('team');
      if (env.BUZZ_KEY && p === `/b/${env.BUZZ_KEY}`) return page('buzz');
      if (p === '/data.json') return new Response(JSON.stringify(await liveData(env)), { headers: { 'content-type': 'application/json', 'cache-control': 'no-store' } });
      if (p === '/data-github.json') return new Response(await fromGitHub('data.json'), { headers: { 'content-type': 'application/json', 'cache-control': 'no-store' } });
      if (p === '/data.json' || p === '/campaigns.json') {
        return new Response(await fromGitHub(p.slice(1)), {
          headers: { 'content-type': 'application/json', 'cache-control': 'no-store' }
        });
      }
      if (p === '/health') return json({ ok: true, mailchimp_key_set: !!env.MAILCHIMP_KEY, buzz_key_set: !!env.BUZZ_KEY }, 200, 'no-store');
      if (p === '/mailchimp/lists') {
        const d = await mc(env, '/lists?count=50&fields=lists.id,lists.name');
        return json(d.lists.map(l => l.name));
      }
      if (p === '/mailchimp/campaigns') {
        const name = u.searchParams.get('list') || 'Coast Outdoors Newsletter';
        const since = u.searchParams.get('since') || '';
        const lists = await mc(env, '/lists?count=50&fields=lists.id,lists.name');
        const list = lists.lists.find(l => l.name.toLowerCase() === name.toLowerCase());
        if (!list) return json({ error: 'list not found', list: name }, 404);
        const f = 'campaigns.id,campaigns.web_id,campaigns.status,campaigns.send_time,campaigns.create_time,campaigns.settings.title,campaigns.settings.subject_line,campaigns.archive_url,campaigns.long_archive_url,campaigns.type';
        let q = `/campaigns?list_id=${list.id}&count=200&sort_field=create_time&sort_dir=DESC&fields=${f}`;
        if (since) q += `&since_create_time=${encodeURIComponent(since)}`;
        const d = await mc(env, q);
        return json(d.campaigns.map(c => ({
          name: c.settings?.title, subject: c.settings?.subject_line, status: c.status,
          sent: c.send_time || null, created: c.create_time, type: c.type,
          preview: c.long_archive_url || c.archive_url || null, web_id: c.web_id, id: c.id
        })));
      }
      /* Buzz, Dec 13: Request change form prefill — subject, preview text and the email HTML (page splits it into slots) */
      if (p === '/mailchimp/content') {
        const id = (u.searchParams.get('id') || '').replace(/[^a-z0-9]/gi, '');
        if (!id) return json({ error: 'id needed' }, 400);
        const c = await mc(env, `/campaigns/${id}?fields=settings.subject_line,settings.preview_text,settings.title`);
        const h = await mc(env, `/campaigns/${id}/content?fields=html`);
        return json({ sj: c.settings?.subject_line || '', pt: c.settings?.preview_text || '', name: c.settings?.title || '', html: h.html || '' }, 200, 'no-store');
      }
      if (p === '/mailchimp/lite') {
        const ids = (u.searchParams.get('ids') || '').split(',').map(x => x.replace(/[^a-z0-9]/gi, '')).filter(Boolean).slice(0, 15);
        const out = {};
        await Promise.all(ids.map(async id => {
          const k = 'mclite|' + id; let h = await env.STATE.get(k);
          if (h == null) { try { const c = await mc(env, `/campaigns/${id}?fields=status`); const x = await mc(env, `/campaigns/${id}/content?fields=html`); h = liteHtml(x.html || ''); await env.STATE.put(k, h, { expirationTtl: c.status === 'sent' ? 2592000 : 3600 }); } catch (e) { h = ''; } }
          out[id] = h;
        }));
        return json(out, 200, 'no-store');
      }
      /* Dec 14 (Buzz): one-time GA4 sign-in. Admin link /b/<key>/ga4/connect -> Google consent (analytics.readonly, offline) -> /ga4/callback stores the refresh token in KV. */
      if (env.BUZZ_KEY && env.GA4_CLIENT_ID && p === `/b/${env.BUZZ_KEY}/ga4/connect`) { const st = crypto.randomUUID(); await env.STATE.put('ga4_state', st, { expirationTtl: 900 }); const q = new URLSearchParams({ client_id: env.GA4_CLIENT_ID, redirect_uri: u.origin + '/ga4/callback', response_type: 'code', scope: 'https://www.googleapis.com/auth/analytics.readonly', access_type: 'offline', prompt: 'consent', state: st }); return Response.redirect('https://accounts.google.com/o/oauth2/v2/auth?' + q.toString(), 302); }
      if (p === '/ga4/callback' && env.GA4_CLIENT_ID) { const st = await env.STATE.get('ga4_state'); const code = u.searchParams.get('code') || ''; const page = (t) => new Response('<!doctype html><meta name=viewport content="width=device-width"><body style="font:16px system-ui;padding:40px;background:#fff">' + t + '</body>', { headers: { 'content-type': 'text/html; charset=utf-8' } }); if (!st || u.searchParams.get('state') !== st || !code) return page('🔴 GA4 sign-in link expired or invalid. Start again from the Marketing Plan.'); const tr = await fetch('https://oauth2.googleapis.com/token', { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ code, client_id: env.GA4_CLIENT_ID, client_secret: env.GA4_CLIENT_SECRET, redirect_uri: u.origin + '/ga4/callback', grant_type: 'authorization_code' }).toString() }); const tj = await tr.json(); if (!tj.refresh_token) return page('🔴 Google didn\'t send a refresh token (' + (tj.error_description || tj.error || tr.status) + '). Try again.'); await env.STATE.put('ga4_rt', tj.refresh_token); await env.STATE.delete('ga4_state'); if (tj.access_token) await env.STATE.put('ga4tok', tj.access_token, { expirationTtl: 3000 }); return page('✅ GA4 connected (read-only). You can close this tab.'); }
      if (p === '/ga4') return await ga4Route(u, env);
      return json({ error: 'not found' }, 404);
    } catch (e) {
      return json({ error: String(e.message || e) }, 500, 'no-store');
    }
  }
};
