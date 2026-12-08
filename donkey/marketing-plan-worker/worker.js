/* ============================================================
   MARKETING PLAN WORKER (Version 16) — Cloudflare Worker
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
   POST /dep {card, item, note} -> team link: ticks ONE dependency item
                             (must be a dependency in data.json), posts
                             the note as a Trello comment, pings Slack.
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
     SLACK_WEBHOOK  Slack incoming-webhook URL for dependency pings
     RO_URL         Apps Script web app URL (running-order sheets, LS + GEN)
     RO_TOKEN       the secret word pasted into that Apps Script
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
   V9 (Dec 7, 2026): POST /comment {card, who, text}: posts "<who> says" on the
                     Trello card + Slack ping. Names must be in campaigns.json team.
                     KV "settings" {comments:false} switches comments off
                     (Buzz's link: POST /b/<BUZZ_KEY>/settings; GET /settings).
   V10 (Dec 7, 2026): ticks also allowed on a campaign's extra cards (data.json "more").
   V11 (Dec 7, 2026): POST /b/<key>/settings also takes {ppcName:{id,name}} -> KV settings.ppcNames (Buzz's names for ad campaigns; empty name clears).
   V12 (Dec 8, 2026): POST /runorder {kind LS|GEN, ws, who, slots[3], note}: team sends
                     a running order -> Apps Script writes it into the request sheet,
                     KV 'rosub', Slack ping. GET /rosub, GET /runorder-live (sheet status).
   V13 (Dec 8, 2026): running order also lands in the email's Trello card description
                     (Inbox board, open card named LS/GEN + a day in that week); none -> new
                     card in Inbox. Slack ping links the card.
   V14 (Dec 8, 2026): card match skips Done-list / completed cards and cards older than 120 days.
   V22 (Dec 8, 2026): running order stages. POST /b/<key>/settings {roStage:{k:'LS:yyyy-mm-dd', v:'test'|'locked'|''}} -> KV settings.roStage;
     locked running orders refuse POST /runorder (423); /roreset also clears the stage.
   V15 (Dec 8, 2026): POST /feedback {kind, ws, code, who, text} -> Slack + the email's Trello card;
                     running order takes up to 6 slots (4+ go into the sheet note); emailCard() helper.
   V16 (Dec 8, 2026): LMP flag (running order / feedback < 21 days before the email): KV 'lmp' log,
                     GET /lmp, orange LMP label on the Trello card, ⚡ LMP in Slack + card block; edit flag to sheet.
   ============================================================ */

const RAW = 'https://raw.githubusercontent.com/northshorebuzz/northshorebuzz.github.io/main/donkey/marketing-plan/';

const json = (d, s = 200, cache = 'max-age=300') => new Response(JSON.stringify(d, null, 2), {
  status: s,
  headers: { 'content-type': 'application/json', 'cache-control': cache }
});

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

export default {
  async fetch(req, env) {
    const u = new URL(req.url);
    const p = u.pathname.replace(/\/+$/, '') || '/';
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
      let data; try { data = JSON.parse(await fromGitHub('data.json')); } catch (e) { return json({ error: 'no data' }, 500, 'no-store'); }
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
    if (req.method === 'POST' && p === '/dep') {
      if (!env.TRELLO_KEY || !env.TRELLO_TOKEN) return json({ error: 'Trello key not set yet' }, 503, 'no-store');
      let b; try { b = await req.json(); } catch (e) { return json({ error: 'bad body' }, 400, 'no-store'); }
      const hex = v => /^[a-f0-9]{24}$/.test(String(v));
      const note = String(b.note || '').trim().slice(0, 400);
      if (!hex(b.card) || !hex(b.item) || note.length < 3) return json({ error: 'bad input' }, 400, 'no-store');
      let data; try { data = JSON.parse(await fromGitHub('data.json')); } catch (e) { return json({ error: 'no data' }, 500, 'no-store'); }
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
    if (req.method === 'POST' && env.BUZZ_KEY && p === `/b/${env.BUZZ_KEY}/settings`) {
      let b; try { b = await req.json(); } catch (e) { return json({ error: 'bad body' }, 400, 'no-store'); }
      let st = {}; try { st = JSON.parse(await env.STATE.get('settings') || '{}'); } catch (e) {}
      if (typeof b.comments === 'boolean') st.comments = b.comments;
      if (b.ppcName && typeof b.ppcName.id === 'string' && b.ppcName.id.length < 40) { st.ppcNames = st.ppcNames || {}; const nm = String(b.ppcName.name || '').trim().slice(0, 60); if (nm) st.ppcNames[b.ppcName.id] = nm; else delete st.ppcNames[b.ppcName.id]; }
      if (b.lmpMark && typeof b.lmpMark.k === 'string' && b.lmpMark.k.length < 90) { const set = new Set(st.lmpMarks || []); if (b.lmpMark.on) set.add(b.lmpMark.k); else set.delete(b.lmpMark.k); st.lmpMarks = [...set].slice(-500); }
      if (b.bind && typeof b.bind.k === 'string' && b.bind.k.length < 90 && /^[\w:-]{1,60}$/.test(String(b.bind.c))) { st.binds = st.binds || {}; st.binds[b.bind.k] = String(b.bind.c); }
      if (b.roStage && /^(LS|GEN):\d{4}-\d{2}-\d{2}$/.test(String(b.roStage.k))) { st.roStage = st.roStage || {}; if (['test', 'locked'].includes(b.roStage.v)) st.roStage[b.roStage.k] = { v: b.roStage.v, at: new Date().toISOString() }; else delete st.roStage[b.roStage.k]; }
      if (b.theme && typeof b.theme.k === 'string' && b.theme.k.length < 90) { st.themes = st.themes || {}; if (['ski', 'paddle', 'none'].includes(b.theme.v)) st.themes[b.theme.k] = b.theme.v; else delete st.themes[b.theme.k]; }
      const labelled = b.lmpMark && b.lmpMark.ref ? await lmpLabel(env, b.lmpMark.ref, !!b.lmpMark.on) : null;
      await env.STATE.put('settings', JSON.stringify(st));
      return json({ ok: true, settings: st, labelled: typeof labelled === 'undefined' ? null : labelled }, 200, 'no-store');
    }
    if (req.method === 'POST' && env.BUZZ_KEY && p === `/b/${env.BUZZ_KEY}/roreset`) {
      let b; try { b = await req.json(); } catch (e) { return json({ error: 'bad body' }, 400, 'no-store'); }
      const kind = b.kind === 'GEN' ? 'GEN' : b.kind === 'LS' ? 'LS' : null, ws = String(b.ws || '');
      if (!kind || !/^\d{4}-\d{2}-\d{2}$/.test(ws)) return json({ error: 'bad input' }, 400, 'no-store');
      let data; try { data = JSON.parse(await fromGitHub('data.json')); } catch (e) { return json({ error: 'no data' }, 500, 'no-store'); }
      const wk = (((data.runorder || {})[kind] || {}).weeks || {})[ws];
      if (!wk) return json({ error: 'unknown week' }, 404, 'no-store');
      let sheet = false;
      if (env.RO_URL && env.RO_TOKEN) { try { const r = await fetch(env.RO_URL, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ token: env.RO_TOKEN, kind, label: wk.n, who: 'Buzz', edit: true, slots: ['', '', ''], note: 'Running order reset' }) }); const j = await r.json(); sheet = !!j.ok; } catch (e) {} }
      let all = {}; try { all = JSON.parse(await env.STATE.get('rosub') || '{}'); } catch (e) {}
      delete all[kind + ':' + ws]; await env.STATE.put('rosub', JSON.stringify(all));
      { let st = {}; try { st = JSON.parse(await env.STATE.get('settings') || '{}'); } catch (e) {} if (st.roStage && st.roStage[kind + ':' + ws]) { delete st.roStage[kind + ':' + ws]; await env.STATE.put('settings', JSON.stringify(st)); } }
      return json({ ok: true, sheet }, 200, 'no-store');
    }
    if (req.method === 'POST' && p === '/runorder') {
      let b; try { b = await req.json(); } catch (e) { return json({ error: 'bad body' }, 400, 'no-store'); }
      const kind = b.kind === 'GEN' ? 'GEN' : b.kind === 'LS' ? 'LS' : null, ws = String(b.ws || '');
      if (!kind || !/^\d{4}-\d{2}-\d{2}$/.test(ws)) return json({ error: 'bad input' }, 400, 'no-store');
      const who = String(b.who || '').trim(), note = String(b.note || '').trim().slice(0, 400);
      const slots = (Array.isArray(b.slots) ? b.slots : []).slice(0, 6).map(x => String(x || '').trim().slice(0, 200));
      if (!slots.some(Boolean)) return json({ error: 'add at least one slot' }, 400, 'no-store');
      let data, reg; try { data = JSON.parse(await fromGitHub('data.json')); reg = JSON.parse(await fromGitHub('campaigns.json')); } catch (e) { return json({ error: 'no data' }, 500, 'no-store'); }
      if (!(reg.team || []).includes(who)) return json({ error: 'pick a name' }, 400, 'no-store');
      { let st = {}; try { st = JSON.parse(await env.STATE.get('settings') || '{}'); } catch (e) {} if (((st.roStage || {})[kind + ':' + ws] || {}).v === 'locked') return json({ error: 'This running order is locked. Ask Buzz to unlock it.' }, 423, 'no-store'); }
      const book = (data.runorder || {})[kind] || {}, wk = (book.weeks || {})[ws];
      if (!wk) return json({ error: 'unknown week' }, 404, 'no-store');
      let sheet = false;
      if (env.RO_URL && env.RO_TOKEN) { try { const r = await fetch(env.RO_URL, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ token: env.RO_TOKEN, kind, label: wk.n, who, edit: !!b.edit, slots: slots.slice(0, 3), note: [slots.slice(3).filter(Boolean).map((t, i) => `Slot ${i + 4}: ${t}`).join('; '), note].filter(Boolean).join(' | ') }) }); const j = await r.json(); sheet = !!j.ok; } catch (e) {} }
      const stamp = new Date().toLocaleDateString('en-CA', { timeZone: 'America/Vancouver', month: 'short', day: 'numeric' });
      const block = `\n\n---\n**\ud83d\udce8 Running order from ${who}** (${stamp}, via Marketing Plan)\n` + slots.map((t, i) => t ? `- Slot ${i + 1}: ${t}` : '').filter(Boolean).join('\n') + (note ? `\n- Note: ${note}` : '');
      const lmp = isLMP(b.d);
      const card = await emailCard(env, kind, ws, b.code, block.replace('(via Marketing Plan)', lmp ? '(via Marketing Plan) \u26a1 LMP' : '(via Marketing Plan)'), true);
      if (lmp) await markLMP(env, card, { at: new Date().toISOString(), type: b.edit ? 'running order change' : 'running order', kind, ws, code: String(b.code || ''), who });
      let all = {}; try { all = JSON.parse(await env.STATE.get('rosub') || '{}'); } catch (e) {}
      all[kind + ':' + ws] = { who, slots, note, at: new Date().toISOString(), sheet, card, lmp };
      await env.STATE.put('rosub', JSON.stringify(all));
      if (env.SLACK_WEBHOOK) await fetch(env.SLACK_WEBHOOK, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ text: (lmp ? '\u26a1 *LMP* \u00b7 ' : '') + `📨 *${who}* ${b.edit ? 'changed' : 'sent'} the running order for ${kind} ${wk.n} (week of ${ws})\n` + slots.map((t, i) => t ? `>Slot ${i + 1}: ${t}` : '').filter(Boolean).join('\n') + (note ? `\n>_${note}_` : '') + (sheet ? '\n✅ Added to the request sheet' : '\n🟠 Not in the sheet yet') + (card ? `\n<${card.url}|${card.made ? 'New Trello card' : 'Trello card'}: ${card.name}>` : '')+ (book.sheet ? `\n<${book.sheet}|Open the sheet>` : '') }) });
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
      let data, reg; try { data = JSON.parse(await fromGitHub('data.json')); reg = JSON.parse(await fromGitHub('campaigns.json')); } catch (e) { return json({ error: 'no data' }, 500, 'no-store'); }
      const camp = (data.campaigns || []).find(c => c.card === b.card);
      if (!camp) return json({ error: 'not a campaign card' }, 403, 'no-store');
      if (!(reg.team || []).includes(who)) return json({ error: 'pick a name' }, 400, 'no-store');
      const T = `key=${env.TRELLO_KEY}&token=${env.TRELLO_TOKEN}`;
      const r = await fetch(`https://api.trello.com/1/cards/${b.card}/actions/comments?${T}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ text: `\ud83d\udcac ${who} says (via Marketing Plan):\n${text}` }) });
      if (!r.ok) return json({ error: `Trello ${r.status}` }, 502, 'no-store');
      if (env.SLACK_WEBHOOK) await fetch(env.SLACK_WEBHOOK, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ text: `\ud83d\udcac *${who}* on ${camp.n}:\n>${text.replace(/\n/g, '\n>')}\n<https://trello.com/c/${camp.u}|Open card>` }) });
      return json({ ok: true }, 200, 'no-store');
    }
    if (req.method !== 'GET') return json({ error: 'read only' }, 405);
    if (req.method === 'GET' && env.BUZZ_KEY && p === `/b/${env.BUZZ_KEY}/test-ping`) {
      if (!env.SLACK_WEBHOOK) return json({ error: 'SLACK_WEBHOOK not set' }, 503, 'no-store');
      const r = await fetch(env.SLACK_WEBHOOK, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ text: '\ud83e\uddea *Test from Marketing Plan* (no action needed)\nWhen someone marks their dependency done on the Marketing Plan, it will show here like this:\n\u2705 *Bram* marked done: T&C \u2014 Give a Gift, Get a Gift\n>sent the T&C over by email\n<https://trello.com/c/fkPivLl3|Open card>' }) });
      return json({ ok: r.ok, slack: r.status }, r.ok ? 200 : 502, 'no-store');
    }

    try {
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
      if (p === '/') return page('team');
      if (env.BUZZ_KEY && p === `/b/${env.BUZZ_KEY}`) return page('buzz');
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
        const f = 'campaigns.web_id,campaigns.status,campaigns.send_time,campaigns.create_time,campaigns.settings.title,campaigns.settings.subject_line,campaigns.archive_url,campaigns.long_archive_url,campaigns.type';
        let q = `/campaigns?list_id=${list.id}&count=200&sort_field=create_time&sort_dir=DESC&fields=${f}`;
        if (since) q += `&since_create_time=${encodeURIComponent(since)}`;
        const d = await mc(env, q);
        return json(d.campaigns.map(c => ({
          name: c.settings?.title, subject: c.settings?.subject_line, status: c.status,
          sent: c.send_time || null, created: c.create_time, type: c.type,
          preview: c.long_archive_url || c.archive_url || null, web_id: c.web_id
        })));
      }
      return json({ error: 'not found' }, 404);
    } catch (e) {
      return json({ error: String(e.message || e) }, 500, 'no-store');
    }
  }
};
