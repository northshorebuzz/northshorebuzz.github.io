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
        deps.push({ w: m ? m[1] : '', t: m ? (m[2] || t) : t, x: trDone(it) ? 1 : 0, ci: [it.id] });
      }
      continue;
    }
    g[cl.name] = its.map(it => {
      const t = trClean(it.name), k = trKind(t, cl.name);
      const o = { d: trPtDay(it.due) || trTextDate(t, now), k, t, x: trDone(it) ? 1 : 0, ci: [it.id] };
      if (/week of/i.test(t)) o.wk = 1;
      if (k === 'LS') o.b = ['coast'];
      if (k === 'GEN') o.b = ['dck'];
      return o;
    });
  }
  return { g, deps };
}

function trQuarter(day) {
  const d = day ? new Date(day + 'T12:00:00Z') : new Date();
  return 'Q' + (Math.floor(d.getUTCMonth() / 3) + 1) + ' ' + d.getUTCFullYear();
}

/* cards: Trello REST cards (with checklists, labels, attachments, list name in .list).
   reg: campaigns.json "campaigns". extra: cards fetched by shortLink (register cards outside the lists). */
function trBuild(cards, reg, extra = [], now = Date.now()) {
  const byShort = {};
  [...cards, ...extra].forEach(c => { byShort[c.shortLink] = c; });
  const regOf = s => Object.entries(reg || {}).find(([, r]) => (r.cards || []).includes(s));
  const wb = cards.filter(c => c.list === 'Workblocks').sort((a, b) => a.pos - b.pos);
  const stop = wb.findIndex(c => /dept\.?\s*campaigns/i.test(c.name));
  const camps = [], used = new Set();
  for (const c of (stop >= 0 ? wb.slice(0, stop) : wb)) {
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
    for (const at of (c.attachments || [])) { const m = /trello\.com\/c\/([A-Za-z0-9]{8})/.exec(at.url || ''); if (m) moreS.add(m[1]); }
    for (const s of moreS) {
      const m = byShort[s];
      if (!m || m.shortLink === c.shortLink) continue;
      used.add(s);
      camp.more.push({
        n: trClean(m.name), u: s, card: m.id, list: m.list || '', done: !!m.dueComplete || m.list === 'Done',
        d: trPtDay(m.due) || trTextDate(m.name, now), desc: String(m.desc || '').slice(0, 2000), g: trGroups(m, now).g
      });
    }
    camps.push(camp);
  }
  const loose = [];
  for (const c of cards) {
    if (!['Inbox', 'Doing'].includes(c.list) || used.has(c.shortLink)) continue;
    const b = trBrands(c), t = trClean(c.name);
    if (!b.length || /^(RE|RH|GB):/i.test(t) || /^(LS|LSN|GEN)\b/i.test(t)) continue;
    const { deps } = trGroups(c, now);
    const o = { d: trPtDay(c.due) || trTextDate(t, now), k: trKind(t), t, x: c.dueComplete ? 1 : 0, b, u: c.shortLink };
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
    const cache = caches.default, key = new Request('https://mp-cache.local/trello-v1');
    let live, hit = await cache.match(key);
    if (hit) live = await hit.json();
    else {
      const reg = (JSON.parse(await fromGitHub('campaigns.json')).campaigns) || {};
      const T = `key=${env.TRELLO_KEY}&token=${env.TRELLO_TOKEN}`;
      const F = 'fields=name,desc,shortLink,due,dueComplete,idList,labels,pos&checklists=all&checklist_fields=name,pos&attachments=true&attachment_fields=url';
      const lists = await (await fetch(`https://api.trello.com/1/boards/${TR_INBOX}/lists?filter=open&fields=name&${T}`)).json();
      const per = await Promise.all(lists.filter(l => TR_LISTS.includes(l.name)).map(l =>
        fetch(`https://api.trello.com/1/lists/${l.id}/cards?${F}&${T}`).then(r => r.json()).then(cs => cs.map(c => ({ ...c, list: l.name })))));
      const cards = per.flat(), have = new Set(cards.map(c => c.shortLink));
      const need = [...new Set(Object.values(reg).flatMap(r => r.cards || []))].filter(s => !have.has(s)).slice(0, 30);
      const extra = (await Promise.all(need.map(s => fetch(`https://api.trello.com/1/cards/${s}?${F}&list=true&list_fields=name&${T}`)
        .then(r => r.ok ? r.json() : null).catch(() => null)))).filter(Boolean).map(c => ({ ...c, list: (c.list && c.list.name) || '' }));
      live = { ...trBuild(cards, reg, extra), at: new Date().toISOString() };
      await cache.put(key, new Response(JSON.stringify(live), { headers: { 'cache-control': 'max-age=120' } }));
    }
    if (live.campaigns && live.campaigns.length) {
      base.campaigns = live.campaigns; base.loose = live.loose; base.updated = live.at;
      base.source = 'Campaigns + loose cards live from Trello (' + live.at + '); emails live from Mailchimp; posts, PPC and hours from the last data.json push.';
    }
  } catch (e) { base.trelloError = String(e.message || e); }
  return base;
}

if (typeof module !== 'undefined') module.exports = { trBuild, trTextDate, trKind, trNear };
