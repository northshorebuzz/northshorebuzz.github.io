# Marketing Plan (Coast Outdoors + Deep Cove Kayak)

Team calendar for Coast Outdoors and Deep Cove Kayak campaigns, posts and emails.

- Page: Cloudflare (Worker: marketing-plan), served from this folder. Push = live.
- Data: one data file written by the daily sync (Trello + HighLevel Social Planner + Mailchimp). Not built yet.
- Two views: team link (clean, no toggles) and Buzz's link (Everything view + on/off switches).

Built by Buzz, Marketing Director & Media Buyer.


## How the data gets in
(Kept here, not on the page: the team page doesn't show it.)

- This page reads one data file (data.json) from GitHub: northshorebuzz/northshorebuzz.github.io › donkey/marketing-plan/. The marketing-plan Cloudflare Worker serves both.
- Campaigns = Trello cards in the Workblocks list on "Inbox - Marketing Team / Requests" (Coast Outdoors or DCK label). Steps = their checklists. Done = ticked in Trello. "Can't run until" = checklists named Dependancy/Dependencies.
- Posts: published (solid) and scheduled (dashed) Instagram + Facebook posts from the HighLevel Social Planner, Coast + DCK.
- Emails: Coast LS and DCK GEN from the Mailchimp API (names, dates, status, preview links; no content). Drafts and scheduled show dashed.
- To refresh: the daily sync (not built yet) rewrites data.json before 5am PT. If this page goes stale, check the "updated" date at the top, then the sync's Slack DM.
- Live from the Worker on each page load: Trello campaigns, HighLevel published posts, Mailchimp emails, running order (/runorder-live, once the Apps Script is set up).
- Daily scheduled runs write data.json: stories + scheduled/Instagram-only/collab posts (posts2), Webscorer sign-ups (regs). Weekly: Planyway hours (hours).
