# NSB Admin Worker

Reference copy of the Cloudflare Worker behind the "NSB Admin" menu link.
The running copy lives in Cloudflare. The page it serves is `nsb/crm-admin/index.html`.

- Cloudflare account: buzz@nsbmarketing.ca
- Worker name: `nsb-crm-admin`
- Menu link URL: `https://nsb-crm-admin.buzz-026.workers.dev/?loc={{location.id}}` (Admin only, every sub-account, iFrame)

Secrets live in Cloudflare only (Worker → Settings → Variables and Secrets), never here:
`GHL_TOKEN` (agency Private Integration Token: custom-menu-link.readonly + .write, locations.readonly) and `ADMIN_PIN`.
Vars: `COMPANY_ID` (agency id), `ADMIN_LINK_ID` (the NSB Admin link's own id).

To change it: Claude edits `worker.js` here, pushes, and redeploys it to Cloudflare. Page changes = push the HTML, no redeploy.
