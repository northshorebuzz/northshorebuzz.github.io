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
- Planyway hours (from Dec 10, 2026): the weekly run needs Buzz's computer, so it can't push to GitHub. It sends the hours through Buzz's admin link (POST /b/<key>/hours) and the Worker keeps them in Cloudflare KV ("hours"; the copy before each save is "hours-prev"). The page's hours = data.json hours + KV hours (KV wins), every week kept. Check what's saved at /b/<key>/hours. If hours go stale: check the run's Slack line, then that link.
- Last year layer (Dec 13, 2026, admin link only): 📜 Previous years button (click cycles vs 2025 → vs 2024 → off) + Last year panel; email rows open their Mailchimp preview (Worker /mailchimp/campaigns, since Dec 2024), Instagram posts open inline with Match it / Beat it (look-only, writes nothing yet). Its data is the LYD block inside index.html, a one-off pull: emails from the Drive Email Archive month docs, social + Meta from the Social Media Report artifact (to Nov 12, 2026), Google Ads from the Google Ads connection on Buzz's computer (Coast account, Google's own conversion value). Nothing refreshes by itself; add a campaign by adding an entry to LYD. LYD now holds Boxing Week, XC TNR and Give a Gift, Get a Gift (added Dec 14, 2026: DCK + Coast, b can be a list of brands; emails without a saved copy preview live from Mailchimp by send date).
- Grunt build status (Dec 14, 2026): the Worker reads Grunt cards ("GR - Email Work - <code> · <campaign>") from the Inbox board's Revisions (RE/RH) list and Done, inside the same 2-minute Trello cache, and serves them as data.json "grunt". The page matches each to its slot by code (J4, LS J5…) plus campaign or send day, and shows it as built with a status badge: ⏳ queued · 👀 check required · 🔧 tweaks · ✅ approved / done. The pop-up shows subject, preview text, the Mailchimp draft link and the card, all read off the card description. Works on every browser and the team link. If statuses look stale: check the card name still starts "GR - Email Work - " and its labels.
- Docket tab + DCK ⇄ Inbox sync (Dec 15, 2026): the page's Docket tab reads the Worker's /docket (Inbox board's Inbox, Doing, Revisions; 2-min cache). The 2-hourly sync (campaign twins, tick sync, broken-out cards, Marketing Team Requests lane) lives in the Worker; mirror copy in worker-sync.js. Dry run until switched on at /b/<key>/sync. If the Docket says "isn't switched on yet", the Worker part isn't deployed.
- Head To Head (Dec 21, 2026): ⚔️ button = Both, Coast or DCK, 2024 on. Four big buttons (Traffic, Emails, Social Media, NC vs RC); nothing shows until one is picked. Visitors are live GA4 (Worker /ga4). Emails, posts and likes up to the cut-off dates in headtohead.json (emTo, smTo) are a one-off pull: Email Archive Index + DCK Newsletter Master Index + Coast newsletter report, and the Social Media Report post history (an IG + FB pair counts once). Later days are counted live from Mailchimp and the CRM posts (the CRM feed only goes back 150 days, so refresh headtohead.json before about May 2027). Coast emails Jan to Sep 2024 came straight from Mailchimp (Worker /mailchimp/campaigns?list=Coast Outdoors Newsletter&since=2023-12-01); every month 2024 to 2026 matches Mailchimp. DCK sent none in Jan 2024. The "gads" block (Google Ads matched orders new/returning by month from the Source of Truth sheet; yearly customers, purchases, cost and return from the Coast Advertising Report) is static: update it by hand or a run.
