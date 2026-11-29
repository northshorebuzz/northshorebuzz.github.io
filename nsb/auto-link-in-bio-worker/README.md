# Auto Link in Bio Worker · Version 1

Reference copy of the Cloudflare Worker behind Auto Link in Bio. The running copy lives in Cloudflare.

- Cloudflare account: buzz@nsbmarketing.ca
- Worker name: `nsb-auto-link-in-bio`
- Address: https://nsb-auto-link-in-bio.buzz-026.workers.dev
- Client page: `https://nsb-auto-link-in-bio.buzz-026.workers.dev/<client>` (e.g. /tansy)
- KV namespace: `auto-link-in-bio` (binding `ALIB`): listings and monthly click counts
- Timer: hourly, re-reads `listings.feedUrl` for outside sites

Secret (Cloudflare only, never here): `WRITE_KEY`, needed to POST listings and read stats.

To change it: Claude edits `worker.js` here, pushes, and redeploys the same code to Cloudflare, keeping bindings and secrets.
