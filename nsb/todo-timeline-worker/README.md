# NSB To-Do Timeline Worker

Reference copy of the Cloudflare Worker behind the To-Do Timeline tool.
The running copy lives in Cloudflare; edit here, push, then patch the live Worker.

- Cloudflare account: buzz@nsbmarketing.ca
- Worker name: `nsb-todo-timeline`
- Address: https://nsb-todo-timeline.buzz-026.workers.dev/<client>?k=<key>
- KV namespace: `todo-timeline` (binding `TODO`): `key:<client>` and `state:<client>`
- Page: `nsb/todo-timeline/index.html` (read fresh from GitHub, no redeploy)
- Plan per client: `clients/<client>/todo.json` (screenshots in `clients/<client>/todo-img/`)

No secrets in the code. Optional Worker secret `GITHUB_TOKEN` (read-only is enough) skips GitHub's CDN delay.
Client keys live only in KV; the Evernote note "To-Do Timeline — URLs & Logins" says where.
