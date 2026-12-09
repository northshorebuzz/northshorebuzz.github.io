/* Marketing Plan: running-order bridge (LS + GEN email request sheets)
   Paste into a new Apps Script project (script.google.com), set TOKEN to your own
   secret word, Deploy > New deployment > Web app (Execute as: Me, Who has access: Anyone).
   Put the web app URL in Cloudflare as RO_URL and the same secret word as RO_TOKEN.
   GET  ?token=...  -> every "Email N" row with its confirmed tick and topics
   POST {token, kind, label, who, slots[3], note} -> writes slots into Topic 1-3
        of that row and adds a note in the notes column. Never ticks "confirmed". */

const TOKEN = 'PASTE-YOUR-SECRET-WORD-HERE';
// Tabs are per year ("LS Emails - 2026", "2026 GEN"): this year's tab is read, plus next year's once it exists.
const BOOKS = {
  LS:  { id: '1FveUepBN4RJpTyjlhZ4sa_GfomZNiaHNlBrC6qIpGIg', tab: y => 'LS Emails - ' + y },
  GEN: { id: '1nS68nTzVEdYFhOTx6dGt5d6Bce5uUhiVXXHA_Un2CYY', tab: y => y + ' GEN' }
};
function years_() { const y = new Date().getFullYear(); return [y, y + 1]; }
// Columns: A label, B week of, C set by marketing (tick), D send date, E-G topics 1-3, H topic 4, I date released, J notes
const TOPIC_COL = 5, NOTES_COL = 10;

function sheets_(kind) {
  const b = BOOKS[kind], ss = SpreadsheetApp.openById(b.id);
  return years_().map(y => ss.getSheetByName(b.tab(y))).filter(Boolean)
    .map(sh => ({ sh, v: sh.getDataRange().getDisplayValues() }));
}

function doGet(e) {
  if ((e.parameter.token || '') !== TOKEN) return out_({ error: 'no' });
  const rows = [];
  for (const kind in BOOKS) {
    sheets_(kind).forEach(({ v }) => v.forEach(r => {
      if (/^Email \d+/.test(String(r[0]).trim())) rows.push({
        kind, label: String(r[0]).trim(), week: r[1], ok: /✅|true|yes/i.test(r[2] || ''), date: String(r[3] || '').trim(), mk: String(r[2] || '').trim(),
        topics: [r[4], r[5], r[6], r[7]].map(x => String(x || '').trim()).filter(Boolean)
      });
    }));
  }
  return out_({ rows });
}

function doPost(e) {
  const b = JSON.parse(e.postData.contents || '{}');
  if (b.token !== TOKEN || !BOOKS[b.kind]) return out_({ error: 'no' });
  const lock = LockService.getScriptLock(); lock.waitLock(10000);
  try {
    // this year's tab first; next year's only if the row isn't in this year's
    let sh = null, i = -1;
    for (const t of sheets_(b.kind)) { i = t.v.findIndex(r => String(r[0]).trim() === b.label); if (i >= 0) { sh = t.sh; break; } }
    if (!sh) return out_({ error: 'row not found' });
    const row = i + 1;
    // edit = true: the person changed what they sent, so write all 3 (an emptied slot clears)
    (b.slots || []).slice(0, 3).forEach((t, j) => { if (t || b.edit) sh.getRange(row, TOPIC_COL + j).setValue(String(t || '').slice(0, 200)); });
    const stamp = 'Running order from ' + b.who + ' via Marketing Plan (' +
      Utilities.formatDate(new Date(), 'America/Vancouver', 'MMM d') + ')' + (b.note ? ': ' + String(b.note).slice(0, 400) : '');
    const cell = sh.getRange(row, NOTES_COL), old = cell.getDisplayValue();
    cell.setValue(old ? old + '\n' + stamp : stamp);
    return out_({ ok: true, row });
  } finally { lock.releaseLock(); }
}

function out_(o) {
  return ContentService.createTextOutput(JSON.stringify(o)).setMimeType(ContentService.MimeType.JSON);
}
