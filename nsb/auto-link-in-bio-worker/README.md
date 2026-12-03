# Auto Link in Bio Worker · Version 18

Reference copy of the Cloudflare Worker behind Auto Link in Bio. The running copy lives in Cloudflare.

- Cloudflare account: buzz@nsbmarketing.ca
- Worker name: `nsb-auto-link-in-bio`
- Address: https://nsb-auto-link-in-bio.buzz-026.workers.dev
- Client page: `https://nsb-auto-link-in-bio.buzz-026.workers.dev/<client>` (e.g. /tansy)
- KV namespace: `auto-link-in-bio` (binding `ALIB`): listings and monthly click counts
- Timer: hourly, re-reads `listings.feedUrl` for outside sites

Secrets (Cloudflare only, never here): `WRITE_KEY` (POST listings, read stats) and `CRM_TOKENS` (photo uploads, JSON per client, Tansy) and, from V16, one `CRM_TOKEN_<CLIENT>` secret per client (e.g. `CRM_TOKEN_MOSO`), checked first.

Clicks widget (V13): `/<client>/stats?k=<key>` (same key as the editor), an iframe for the client's NSB CRM dashboard: month picker, All / IG / FB.

Client editor: `/<client>/editor?k=<key>` (key = KV `editkey:<client>`; swap it to lock an old link out). Saves go to KV `settings:<client>`, last 10 in `history:<client>`.

To change it: Claude edits `worker.js` here, pushes, and redeploys the same code to Cloudflare, keeping bindings and secrets.

V11 (Nov 30, 2026): Business clients (MOSO first, `kind: business`, no homes). A client's own address via KV `host:<hostname>` (e.g. `host:go.moso-bamboo.ca` = `moso`): `/` = page (Instagram), `/f` = page for Facebook. Also `/<client>/f`. Clicks from the Facebook page are counted again under `<id>~f` and get UTM source `facebook`. Events (`settings.events`), button images (`links[].image`), and `GET /media/<client>` (the client's NSB CRM media library for the image picker, needs `CRM_TOKENS`).

V12 (Dec 2, 2026): S links. `go.<client domain>/<address number>` (e.g. go.tansysverre.com/4477) counts a Facebook click on that home and sends people to it. Also `/<client>/<code>` on workers.dev. Codes are worked out from the listings (oldest keeps the plain number, a clash gets b, c); `GET /listings` shows each home's code as `s`. The editor's F button on each home copies it.

V14 (Dec 2, 2026): `/links` = the page for Facebook (e.g. go.tansysverre.com/links), friendlier than `/f`, which still works. The editor's top f button copies /links.

V15 (Dec 2, 2026): `settings.fbRoot: true` flips a client's own domain: plain = Facebook (profile), `/links` = Instagram (bio). Tansy first. `/f` is always Facebook. Without it (MOSO): plain = Instagram, `/links` = Facebook.

V16 (Dec 3, 2026): one photo-upload token secret per client, `CRM_TOKEN_<CLIENT>` (e.g. `CRM_TOKEN_MOSO`), so Buzz adds a new client's token in Cloudflare himself without touching anyone else's. Falls back to `CRM_TOKENS` (Tansy). Tokens never go in chat or the repo.

V17 (Dec 3, 2026): the page is sent already in the client's colours (worked out from their settings and Brand Hub file), so it no longer flashes the default navy before switching (MOSO's white).

V18 (Dec 3, 2026): S links for buttons and events, both skins. `go.<domain>/<word>` (e.g. go.moso-bamboo.ca/architects, go.tansysverre.com/contact), also `/<client>/<word>` on workers.dev. The word is the button or event id without its random tail, worked out every time; counted as a Facebook click. `GET /settings` adds `_s` so the editor's F buttons can copy them.
