# Product Feed Manager Worker

Builds a store's product feed file for Google. Version 1.

- `worker.js`: the main module. Routes, storage and building the file
- `rules.js`: turns products into rows, using the client's settings
- `lightspeed.js`: the store connection. A new store type gets its own file
- `settings.example.json`: the shape of a client's settings, with made-up values

This repo is public, so no keys, client names or client rules go in here. A client's rules live in the Worker's private storage (KV) as `<client>:settings`.

## Settings

- `ids`: `own` sends each size under its own ID. `shifted` sends each size under the next size's ID, and the last under the product ID
- `labels`: rules are tried in order and the first that fits wins. Conditions: `brands`, `onSale`, `priceAbove`, `weightAbove`, `weightBelow` (weights in grams)
- `brandLists`: a brand fits when its name contains a name on the list
- `leaveOut.phrases`: products whose text has one of these are left out
- Items with no photo or no price are always left out
- A mistake in the settings stops the run, and the last finished file stays

## Changing it

1. Edit here and push
2. Update the live Worker's three modules, keeping its bindings and secrets
3. Check the live code matches this copy
4. Changing a client's settings: save a dated copy first, as `<client>:settings:<date>`
