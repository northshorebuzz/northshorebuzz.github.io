# Product Feed Manager Worker

Rebuilds each store's product feed file for Google every night. Version 4.

- `worker.js`: the main module. The nightly job (a Cloudflare Workflow, `product-feed-run`), storage and building the file
- `rules.js`: turns products into rows, using the client's settings
- `lightspeed.js`: the store connection. A new store type gets its own file
- `settings.example.json`: the shape of a client's settings, with made-up values

This repo is public, so no keys, client names or client rules go in here. A client's rules live in the Worker's private storage (KV) as `<client>:settings`.

## The nightly run

- Timer: `0 9 * * *` UTC, set on the Worker (a timer on the Workflow itself needs the paid plan). It starts one run for each name in the `clients` list in storage
- By hand: start the Workflow with `{"client": "<client>"}`
- 25 products a step, to stay inside the free plan's 10 ms. A failed step is tried again up to 4 times
- `<client>:status` says how the last run went, and keeps the last good one
- The finished file is only replaced when every part is in and the row count hasn't dropped too far
- No public address: every web request gets a 404

## Settings

- `maxDropPercent`: how far the row count may drop from the last good file before the run stops. 20 if left out
- `ids`: `own` sends each size under its own ID. `shifted` sends each size under the next size's ID, and the last under the product ID
- `labels`: rules are tried in order and the first that fits wins. Conditions: `brands`, `onSale`, `priceAbove`, `weightAbove`, `weightBelow` (weights in grams)
- `brandLists`: a brand fits when its name contains a name on the list
- `leaveOut.phrases`: products whose text has one of these are left out
- Items with no photo or no price are always left out
- A mistake in the settings stops the run, and the last finished file stays

## Changing it

1. Edit here and push
2. Update the live Worker's three modules, keeping its bindings (`STORE`, `FEED_RUN`) and secrets. The timer stays as it is
3. Check the live code matches this copy
4. Changing a client's settings: save a dated copy first, as `<client>:settings:<date>`
