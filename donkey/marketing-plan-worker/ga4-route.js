/* GA4 traffic (Buzz, Dec 14, 2026): /ga4?u=<landing page URL>&from=YYYY-MM-DD&to=YYYY-MM-DD -> {ok, users, sessions, views}.
   Needs secrets GA4_SA (Google service account key JSON, given Viewer on each GA4 property) and GA4_PROPS ({"deepcovekayak.com":"123456789","coastoutdoors.ca":"987654321"}).
   No AI. Results cached in KV: finished date ranges for 30 days, ranges that include today for 3 hours. */
const b64u = b => btoa(String.fromCharCode(...new Uint8Array(b))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const b64uStr = s => b64u(new TextEncoder().encode(s));
async function ga4Token(env) {
  const hit = await env.STATE.get('ga4tok');
  if (hit) return hit;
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
  if (!env.GA4_SA || !env.GA4_PROPS) return json({ ok: false, why: 'setup' }, 200, 'no-store');
  let url; try { url = new URL(u.searchParams.get('u') || ''); } catch (e) { return json({ ok: false, why: 'url' }, 400, 'no-store'); }
  const from = u.searchParams.get('from') || '', to = u.searchParams.get('to') || '';
  if (!/^\d{4}-\d{2}-\d{2}$/.test(from) || !/^\d{4}-\d{2}-\d{2}$/.test(to)) return json({ ok: false, why: 'dates' }, 400, 'no-store');
  const props = JSON.parse(env.GA4_PROPS), host = url.hostname.replace(/^www\./, '');
  const prop = props[host] || props['www.' + host];
  if (!prop) return json({ ok: false, why: 'host', host }, 200, 'no-store');
  const path = url.pathname.replace(/\/+$/, '') || '/';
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
    body: JSON.stringify({ dateRanges: [{ startDate: from, endDate: to }], metrics: [{ name: 'totalUsers' }, { name: 'sessions' }, { name: 'screenPageViews' }], dimensionFilter: filter }) });
  const j = await r.json();
  if (!r.ok) return json({ ok: false, why: 'ga4', msg: j.error && j.error.message }, 200, 'no-store');
  const v = ((j.rows || [])[0] || {}).metricValues || [];
  const out = { ok: true, users: +(v[0] || {}).value || 0, sessions: +(v[1] || {}).value || 0, views: +(v[2] || {}).value || 0, prop, path, from, to };
  const today = new Date().toLocaleDateString('en-CA', { timeZone: 'America/Vancouver' });
  await env.STATE.put(ck, JSON.stringify(out), { expirationTtl: to < today ? 2592000 : 10800 });
  return json(out, 200, 'no-store');
}
