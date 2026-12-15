/* ===== DCK ⇄ Inbox sync + Docket (Buzz, Dec 15, 2026) =====
   Lives inside the marketing-plan Worker (this file is the mirror copy). Trello only, no AI.
   Runs every 2 hours (the Worker cron, on even hours UTC).
   1. Campaigns: a card in DCK Marketing › Campaigns with no twin is copied to Inbox › Workblocks (top);
      a DCK-labelled card in Inbox › Workblocks with no twin is copied to DCK Marketing › Campaigns.
      Twins are linked by attachment both ways (a same-name card also counts as the twin).
   2. Ticks: twin campaign cards keep their checklists in step. Whichever side changed since the last
      sweep wins; on the first sweep, ticked wins. New items added on one side are added to the other.
   3. Broken-out cards: a done card (in a Done list, or marked complete) ticks its line on the campaign
      card. Match = it's attached to the campaign card (either way), or its code (e.g. SM D30) plus the
      campaign's name are in its title.
   4. Requests: a card in DCK Marketing › Marketing Team Requests goes to Inbox › Inbox with the
      "DCK Request" label; any Inbox-board card wearing "DCK Request" shows in that list with the
      "Marketing Inbox" label. Done on either side marks the other complete.
   Dry run until Buzz switches it on. Admin link: GET /b/<key>/sync = last report,
   GET /b/<key>/sync?run=1 = run now, POST /b/<key>/sync {"live":true|false} = switch on/off.
   Docket: GET /docket = the Inbox board's Inbox, Doing and Revisions cards (2-min cache) for the page's Docket tab. */
const SY = {
  dckBoard: '6249f4d52c1c180e42133ccd', dckCamp: '6b218a294b1668056e0ad822',
  inBoard: '64fa353d344d8f603747e792', inWB: '66fc45d94ea3fccae1835bb0', inInbox: '64fa379071870151c0340454',
  reqList: 'Marketing Team Requests', reqLabel: 'DCK Request', mirLabel: 'Marketing Inbox', maxWrites: 30
};
const SY_BRANDS = ['Coast Outdoors', 'DCK', 'JBK', 'Cates Park Paddling Centre', 'DCC'];
const syN = s => String(s || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
const SY_STOP = new Set(['campaign', 'camapign', 'campign', 'the', 'a', 'and', 'of', 'for', '2025', '2026', '2027', '2028']);
async function tApi(env, method, path, params) {
  const u = new URL('https://api.trello.com/1' + path);
  for (const [k, v] of Object.entries(params || {})) if (v != null) u.searchParams.set(k, Array.isArray(v) ? v.join(',') : String(v));
  u.searchParams.set('key', env.TRELLO_KEY); u.searchParams.set('token', env.TRELLO_TOKEN);
  const r = await fetch(u.toString(), { method });
  if (!r.ok) throw new Error(method + ' ' + path + ' ' + r.status + ' ' + (await r.text()).slice(0, 120));
  return r.json();
}
async function syBoard(env, id) {
  const [lists, labels, cards] = await Promise.all([
    tApi(env, 'GET', '/boards/' + id + '/lists', { fields: 'name,pos' }),
    tApi(env, 'GET', '/boards/' + id + '/labels', { fields: 'name,color', limit: 200 }),
    tApi(env, 'GET', '/boards/' + id + '/cards/open', { fields: 'name,idList,idLabels,dueComplete,shortLink,shortUrl,desc,due,start', checklists: 'all', checklist_fields: 'name', attachments: 'true', attachment_fields: 'url' })
  ]);
  const ln = {}; for (const l of lists) ln[l.id] = l.name;
  const lab = {}; for (const l of labels) lab[l.id] = l.name;
  for (const c of cards) {
    c.list = ln[c.idList] || ''; c.lbn = (c.idLabels || []).map(x => lab[x]).filter(Boolean);
    c.links = new Set((c.attachments || []).map(a => (/trello\.com\/c\/([A-Za-z0-9]+)/.exec(a.url || '') || [])[1]).filter(Boolean));
    c.done = !!c.dueComplete || /^done$/i.test(c.list);
  }
  return { id, lists, labels, cards };
}
const syLab = (B, name) => (B.labels.find(l => syN(l.name) === syN(name)) || {}).id;
const syLinked = (a, b) => a.links.has(b.shortLink) || b.links.has(a.shortLink);
function syCode(t) {
  const m = /\b(s\s*\/\s*m|sm|ls|gen|em|ig|fb|reel|blog|post|story)\s*[-–:]?\s*([jfmasond])?\s*[-–]?\s*(\d{1,2})\b/i.exec(String(t || ''));
  return m ? { t: m[1].replace(/[^a-z]/gi, '').toUpperCase(), m: (m[2] || '').toUpperCase(), d: +m[3] } : null;
}
const sySame = (a, b) => !!a && !!b && a.t === b.t && a.d === b.d && (!a.m || !b.m || a.m === b.m);
const syCore = n => syN(n).split(' ').filter(w => w && !SY_STOP.has(w));

async function runSync(env, opts) {
  opts = opts || {};
  const live = opts.live != null ? !!opts.live : (await env.STATE.get('sync-live')) === '1';
  const rep = { at: new Date().toISOString(), live, writes: 0, actions: [], errors: [], capped: false };
  let st; try { st = JSON.parse(await env.STATE.get('sync-state') || '{}'); } catch (e) { st = {}; }
  st.items = st.items || {}; st.req = st.req || {}; st.bo = st.bo || {};
  const W = async (what, fn) => {
    if (!live) { rep.actions.push('[dry] ' + what); return null; }
    if (rep.writes >= SY.maxWrites) { rep.capped = true; return null; }
    try { rep.writes++; const r = await fn(); rep.actions.push(what); return r; }
    catch (e) { rep.errors.push(what + ': ' + String(e.message || e)); return null; }
  };
  try {
    const [D, I] = await Promise.all([syBoard(env, SY.dckBoard), syBoard(env, SY.inBoard)]);
    const BD = { [SY.dckBoard]: D, [SY.inBoard]: I };
    const labMap = (src, B, extra) => { const ids = new Set(); for (const n of src.lbn) { const id = syLab(B, n); if (id) ids.add(id); } for (const x of (extra || [])) if (x) ids.add(x); return [...ids]; };
    const copy = async (src, B, idList, labelIds, pos) => {
      const c = await tApi(env, 'POST', '/cards', { idList, idCardSource: src.id, keepFromSource: 'checklists,due,start', name: src.name, desc: src.desc || '', pos: pos || 'top', idLabels: labelIds.length ? labelIds : null });
      await tApi(env, 'POST', '/cards/' + c.id + '/attachments', { url: src.shortUrl });
      await tApi(env, 'POST', '/cards/' + src.id + '/attachments', { url: c.shortUrl });
      return c;
    };
    const ensureLabel = async (B, name, color) => {
      let id = syLab(B, name); if (id) return id;
      const r = await W('Create label "' + name + '" on ' + (B === D ? 'DCK Marketing' : 'Inbox board'), () => tApi(env, 'POST', '/labels', { idBoard: B.id, name, color }));
      if (r) { B.labels.push(r); return r.id; } return null;
    };
    const dckLab = syLab(I, 'DCK');

    /* 1. Campaign twins */
    const dC = D.cards.filter(c => c.idList === SY.dckCamp);
    const iC = I.cards.filter(c => c.idList === SY.inWB && c.idLabels.includes(dckLab) && !/⬇|^gr\s*-/i.test(c.name));
    const twinOf = (c, pool) => pool.find(x => syLinked(c, x)) || pool.find(x => syN(x.name) === syN(c.name));
    const pairs = [];
    for (const d of dC) {
      const t = twinOf(d, I.cards);
      if (t) { pairs.push([d, t]); continue; }
      await W('Copy campaign "' + d.name + '" → Inbox › Workblocks', () => copy(d, I, SY.inWB, labMap(d, I, [dckLab])));
    }
    for (const i of iC) {
      if (pairs.some(p => p[1].id === i.id)) continue;
      const t = twinOf(i, D.cards);
      if (t) { pairs.push([t, i]); continue; }
      await W('Copy campaign "' + i.name + '" → DCK Marketing › Campaigns', () => copy(i, D, SY.dckCamp, labMap(i, D)));
    }

    /* 3. Broken-out cards tick their line on the campaign card (before the tick sync, so it carries across) */
    const doneCards = [...D.cards, ...I.cards].filter(c => c.done);
    for (const cc of pairs.flat()) {
      const core = syCore(cc.name), need = Math.min(2, core.length);
      for (const cl of (cc.checklists || [])) for (const it of (cl.checkItems || [])) {
        if (it.state === 'complete' || st.bo[it.id]) continue;
        const code = syCode(it.name), itN = syN(it.name);
        const hit = doneCards.find(k => {
          if (k.id === cc.id || pairs.some(p => p[0].id === k.id || p[1].id === k.id)) return false;
          const kn = syN(k.name), same = sySame(code, syCode(k.name));
          if (syLinked(cc, k)) return same || (itN.length > 3 && (kn.includes(itN) || itN.includes(kn)));
          return same && need > 0 && core.filter(w => kn.includes(w)).length >= need;
        });
        if (!hit) continue;
        const r = await W('Tick "' + it.name + '" on "' + cc.name + '" (done card: "' + hit.name + '")', () => tApi(env, 'PUT', '/cards/' + cc.id + '/checkItem/' + it.id, { state: 'complete' }));
        if (r || !live) { it.state = 'complete'; if (live) st.bo[it.id] = 1; }
      }
    }

    /* 2. Tick sync between twins */
    for (const [a, b] of pairs) {
      const pk = a.id + '~' + b.id, prev = st.items[pk] || {}, next = {};
      const idx = c => { const m = new Map(); for (const cl of (c.checklists || [])) for (const it of (cl.checkItems || [])) { const k = syN(cl.name) + '|' + syN(it.name); if (!m.has(k)) m.set(k, { cl, it }); } return m; };
      const A = idx(a), Bm = idx(b);
      for (const [k, x] of A) {
        const y = Bm.get(k), as = x.it.state === 'complete';
        if (!y) {
          if (k in prev) continue; /* deleted on b: leave it */
          const r = await W('Add "' + x.it.name + '" to "' + b.name + '"', async () => {
            let cl = (b.checklists || []).find(c => syN(c.name) === syN(x.cl.name));
            if (!cl) { cl = await tApi(env, 'POST', '/cards/' + b.id + '/checklists', { name: x.cl.name }); cl.checkItems = []; (b.checklists = b.checklists || []).push(cl); }
            return tApi(env, 'POST', '/checklists/' + cl.id + '/checkItems', { name: x.it.name, checked: as });
          });
          if (r) next[k] = as ? 1 : 0; continue;
        }
        const bs = y.it.state === 'complete';
        if (as === bs) { next[k] = as ? 1 : 0; continue; }
        const last = prev[k], win = last == null ? true : (as !== !!last ? as : bs);
        const [card, item] = as !== win ? [a, x.it] : [b, y.it];
        const r = await W((win ? 'Tick' : 'Untick') + ' "' + item.name + '" on "' + card.name + '" (twin changed)', () => tApi(env, 'PUT', '/cards/' + card.id + '/checkItem/' + item.id, { state: win ? 'complete' : 'incomplete' }));
        next[k] = (r || !live) ? (win ? 1 : 0) : (last != null ? last : (as ? 1 : 0));
      }
      for (const [k, y] of Bm) {
        if (A.has(k) || k in prev) continue;
        const bs = y.it.state === 'complete';
        const r = await W('Add "' + y.it.name + '" to "' + a.name + '"', async () => {
          let cl = (a.checklists || []).find(c => syN(c.name) === syN(y.cl.name));
          if (!cl) { cl = await tApi(env, 'POST', '/cards/' + a.id + '/checklists', { name: y.cl.name }); cl.checkItems = []; (a.checklists = a.checklists || []).push(cl); }
          return tApi(env, 'POST', '/checklists/' + cl.id + '/checkItems', { name: y.it.name, checked: bs });
        });
        if (r) next[k] = bs ? 1 : 0;
      }
      st.items[pk] = next;
    }

    /* 4. Requests lane */
    let rl = D.lists.find(l => syN(l.name) === syN(SY.reqList));
    if (!rl) {
      const doing = D.lists.find(l => /^doing$/i.test(l.name)), after = doing && D.lists.filter(l => l.pos > doing.pos).sort((x, y) => x.pos - y.pos)[0];
      const pos = doing ? (after ? (doing.pos + after.pos) / 2 : doing.pos + 1000) : 'bottom';
      rl = await W('Create list "' + SY.reqList + '" on DCK Marketing', () => tApi(env, 'POST', '/lists', { name: SY.reqList, idBoard: D.id, pos }));
      if (rl) D.lists.push(rl);
    }
    const reqLab = await ensureLabel(I, SY.reqLabel, 'blue');
    const mirLab = await ensureLabel(D, SY.mirLabel, 'sky');
    const dR = rl ? D.cards.filter(c => c.idList === rl.id) : [];
    const iR = reqLab ? I.cards.filter(c => c.idLabels.includes(reqLab)) : [];
    const rPairs = [];
    for (const d of dR) {
      const t = I.cards.find(x => syLinked(d, x));
      if (t) { rPairs.push([d, t]); continue; }
      if (mirLab && d.idLabels.includes(mirLab)) continue; /* a mirror whose inbox card is gone (archived): leave it */
      const brand = labMap(d, I).filter(id => SY_BRANDS.some(n => syLab(I, n) === id));
      await W('Send request "' + d.name + '" → Inbox › Inbox (DCK Request)', async () => {
        const c = await copy(d, I, SY.inInbox, [...new Set([reqLab, ...(brand.length ? brand : [dckLab])])].filter(Boolean));
        if (mirLab) await tApi(env, 'POST', '/cards/' + d.id + '/idLabels', { value: mirLab });
        return c;
      });
    }
    for (const i of iR) {
      if (rPairs.some(p => p[1].id === i.id)) continue;
      const t = D.cards.find(x => syLinked(i, x));
      if (t) { rPairs.push([t, i]); continue; }
      if (!rl) { rep.actions.push('[waiting for the list] Mirror "' + i.name + '" → ' + SY.reqList); continue; }
      await W('Mirror inbox card "' + i.name + '" → DCK Marketing › ' + SY.reqList, () => copy(i, D, rl.id, labMap(i, D, [mirLab]).filter(id => id === mirLab || SY_BRANDS.some(n => syLab(D, n) === id)), 'bottom'));
    }
    for (const [d, i] of rPairs) {
      const pk = d.id + '~' + i.id, prev = st.req[pk];
      if (d.done === i.done) { st.req[pk] = d.done ? 1 : 0; continue; }
      const win = prev == null ? true : (d.done !== !!prev ? d.done : i.done);
      const c = d.done !== win ? d : i;
      const r = await W('Mark "' + c.name + '" ' + (win ? 'complete' : 'not complete') + ' on ' + (c === d ? 'DCK Marketing' : 'Inbox board'), () => tApi(env, 'PUT', '/cards/' + c.id, { dueComplete: win }));
      st.req[pk] = (r || !live) ? (win ? 1 : 0) : prev;
    }
    rep.pairs = pairs.map(p => p[0].name); rep.requests = rPairs.length;
  } catch (e) { rep.errors.push(String(e.message || e)); }
  if (live) await env.STATE.put('sync-state', JSON.stringify(st));
  await env.STATE.put('sync-report', JSON.stringify(rep));
  return rep;
}

async function docketData(env) {
  const cache = caches.default, key = new Request('https://mp-cache.local/docket-v4');
  const hit = await cache.match(key); if (hit) return hit.json();
  const [lists, labels, cards, members] = await Promise.all([
    tApi(env, 'GET', '/boards/' + SY.inBoard + '/lists', { fields: 'name,pos' }),
    tApi(env, 'GET', '/boards/' + SY.inBoard + '/labels', { fields: 'name,color', limit: 200 }),
    tApi(env, 'GET', '/boards/' + SY.inBoard + '/cards/open', { fields: 'name,idList,idLabels,idMembers,due,dueComplete,shortUrl,dateLastActivity' }),
    tApi(env, 'GET', '/boards/' + SY.inBoard + '/members', { fields: 'fullName' })
  ]);
  const keep = lists.filter(l => /^inbox$|^doing$|^revisions/i.test(l.name)).sort((a, b) => a.pos - b.pos);
  const lab = {}; for (const l of labels) lab[l.id] = { n: l.name, c: l.color };
  const mem = {}; for (const m of members) mem[m.id] = m.fullName;
  const out = {
    at: new Date().toISOString(),
    lists: keep.map(l => ({ id: l.id, n: l.name })),
    cards: cards.filter(c => keep.some(l => l.id === c.idList) && (!/^done$/i.test((keep.find(l => l.id === c.idList) || {}).name || '') || Date.now() - Date.parse(c.dateLastActivity || 0) < 14 * 864e5)).map(c => ({ n: c.name, l: c.idList, lb: (c.idLabels || []).map(x => lab[x]).filter(Boolean), who: (c.idMembers || []).map(x => mem[x]).filter(Boolean), due: c.due, dc: !!c.dueComplete }))  /* no card links: Docket cards aren't clickable (Buzz, Dec 15) */
  };
  await cache.put(key, new Response(JSON.stringify(out), { headers: { 'cache-control': 'max-age=120' } }));
  return out;
}
