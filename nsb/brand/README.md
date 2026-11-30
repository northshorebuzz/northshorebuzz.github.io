# NSB Brand Hub

One page that shows a client's brand inside the NSB CRM: quick links, fonts, tap-to-copy colours and logos.

## How it works

- `index.html` is the one template for every client.
- `brands/<location id>.json` holds one client's details.
- One custom menu link in the NSB CRM opens:
  `https://northshorebuzz.github.io/nsb/brand/?id={{location.id}}`
  HighLevel fills in the sub-account's ID, so each client sees their own brand.
- No file for that ID → the page says "No brand set up for this account yet."

## Add a brand

1. Ask Buzz: "Have you done the brand board?" The client's Brand Board in the NSB CRM (Marketing → Brand Boards) is the starting point.
2. Read it in Chrome: heading font, body font, colours, logos.
3. If the client has a proper logos folder in Drive, copy a tidy set of the Digital PNGs (transparent) into `assets/<client>/`. Otherwise use the brand board logos.
4. Copy `brands/BvXZfZS8sKPUOtmyHiRj.json` to `brands/<their location id>.json` and fill it in.
5. Only add a link or section if the thing exists (no logos folder = no logos button).
6. Commit and push. Live in ~1–10 minutes.

Fields:
- `links[].open`: `tab` opens a new tab, `crm` opens inside the CRM. Brand board goes last (right) and opens in a new tab.
- `fonts[]`: Google Fonts names + role (Headings / Body).
- `colours[]`: 6-digit hex, no alpha.
- `logos[]`: `url` (relative to brand/) + `bg` tile colour. White logos go on the brand's dark colour.
- `logos[].files[]` (optional): `{ type, url }` format buttons under the tile (e.g. PNG, SVG, EPS). Relative files download; full URLs (Drive EPS) open in a new tab.
- `social[]`: square profile pictures `{ label, url, note }`, shown as circles. Default for every client: `facebook-white.png` (logo on white). Optional extra on the brand's dark colour. Make them with `tools/make-social.py` (1080×1080, logo kept inside the circle crop). Also drop copies in the client's Drive Logos folder.
- `dev[]`: developer code (site script lines). Shown in a closed "Developer code" section at the bottom.
- `template`: the site's template, e.g. `realtor/v1`. The page then shows that template's class names (`templates/<template>/classes.json`) with tap-to-copy. Leave it out for bespoke (Level 3) sites.
- `classes[]`: optional client-only class groups, same shape as a group in classes.json (`name`, `where`, `items[]` of `name`/`does`/`alias`). Shown after the template's list, marked "<client> only".

When Claude adds a class to a template's master.css, it adds a row to that template's classes.json in the same push. A client-only class goes in that client's brand file under `classes`.

The page shows an "Open in new tab" button when it's inside the CRM, so it can sit beside a build.

## Admin page (NSB only)

`admin.html` lists every sub-account from `accounts.json` with a status dot (🟢 live, 🟠 brand file done but not in their sidebar, ⚪ not set up) and a Copy prompt button. Buzz pastes the prompt into the Brand Hub Claude project, which runs the onboarding (or a check-up). Opened from the agency-sidebar menu link "Brand Hub Admin": `https://northshorebuzz.github.io/nsb/brand/admin.html`.

When a sub-account is added, or one gets ticked on the Branding & Logos menu link, update `accounts.json` in the same push. Future: a Build button that fires the onboarding scheduled task directly.

## Coming: logo uploads

Per Tools Gold Standard V3 (Images rule): logos will be uploaded inside the Brand Hub, not through Media. A Worker puts the file in the client's NSB CRM media library and writes the URL into `logos[]` in their brand file. Not built yet; Auto Link in Bio's editor gets the same upload for headshots.

## Brands

| Client | Location ID | Added |
|---|---|---|
| BIRG | BvXZfZS8sKPUOtmyHiRj | 2026-11-21 |
| Tansy Sverre | gjbfEVD4yOjW0MzRQBif | 2026-11-24 (full logo set 2026-11-28) |
| MOSO Bamboo Canada | ygWJrQgN18T8KnmLmDHr | 2026-11-28 (2026 logo set, Drive Logos folder, Facebook picture, menu link 2026-11-30) |
