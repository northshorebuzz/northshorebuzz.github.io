# Marketing Plan Worker

Reference copy of the Cloudflare Worker that serves the Marketing Plan page.
The running copy lives in Cloudflare.

- Cloudflare account: Buzz's (buzz@nsbmarketing.ca)
- Worker name: `marketing-plan`
- Address: https://marketing-plan.buzz-026.workers.dev
- Team link: the address above (`/`)
- Buzz's link: `/b/<BUZZ_KEY>` (not shared)
- Page: `donkey/marketing-plan/index.html` · Data: `donkey/marketing-plan/data.json` (read fresh from GitHub, push = live)

Secrets live in Cloudflare only (Worker → Settings → Variables and Secrets), never here:
`MAILCHIMP_KEY` (also in Bitwarden), `BUZZ_KEY`, `TRELLO_KEY` and `TRELLO_TOKEN` (Buzz makes these; Claude never handles them) and `SLACK_WEBHOOK` (Coast Kayak Slack app "Marketing Plan", posts to #1-marketing_team).
KV namespace `marketing-plan-state` (binding `STATE`) holds the hide/show switches (key `hidden`).

To change it: Claude edits `worker.js` here, pushes, and redeploys it to Cloudflare with the same code. Secrets are kept on redeploy.
