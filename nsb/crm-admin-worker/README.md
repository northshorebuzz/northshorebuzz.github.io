# NSB Admin Worker

Reference copy of the Cloudflare Worker behind the "NSB Admin" menu link.
The running copy lives in Cloudflare. The page it serves is `nsb/crm-admin/index.html`.

- Cloudflare account: buzz@nsbmarketing.ca
- Worker name: `nsb-crm-admin`
- Menu link URL: `https://nsb-crm-admin.buzz-026.workers.dev/?loc={{location.id}}` (Admin only, every sub-account, iFrame)

Secrets live in Cloudflare only (Worker → Settings → Variables and Secrets), never here:
`GHL_TOKEN` (agency Private Integration Token: custom-menu-link.readonly + .write, locations.readonly) and `ADMIN_PIN`. KV binding `KV` (namespace nsb-crm-admin) holds the CSS on/off flag.

V3: also serves the agency CRM CSS at `/crm.css` (Agency Custom CSS imports this URL).
No vars needed (V2).

To change it: Claude edits `worker.js` here, pushes, and redeploys it to Cloudflare. Page changes = push the HTML, no redeploy.
