# Auto Link in Bio · Version 1

A link in bio that updates itself: a realtor's newest three listings sit on top on their own.

- Page: `index.html` (shared, no client data). Open with `?c=<client>`, e.g.
  `https://northshorebuzz.github.io/nsb/auto-link-in-bio/?c=tansy`
- Client data: `clients/<client>/settings.json` (+ `listings.json` until the Worker exists)
- Look: colour roles in settings name colours from the client's Brand Hub file (`nsb/brand/brands/<locationId>.json`)
- Coming: Cloudflare Pages hosting, a Worker for listings, click counting and image uploads into the client's NSB CRM media library. Secrets live only in the Worker.

Rules: NSB Gold Standard — Building Tools. Progress Report: Claude - 006 > NSB (internal) > Tools > Auto Link in Bio.
