/* ============================================================
   PRODUCT FEED MANAGER WORKER (Version 4) - Cloudflare Worker
   Rebuilds each store's product feed file for Google every night.
   Reference copy. The running copy lives in Cloudflare, with
   worker.js as its main module, plus rules.js and lightspeed.js.

   The job is the Cloudflare Workflow "product-feed-run" (class FeedRun),
   started by this Worker's timer: 0 9 * * * UTC. (A timer on the
   Workflow itself needs the paid plan.) Each step is retried by itself.
     started by the timer      starts one run for each name in "clients"
     started with {"client"}   one run for that client (a run by hand)
   A run hands over to a fresh one every 30 pages, because the free plan
   allows 50 store calls per run.

   Private storage (KV binding STORE):
     clients                   the clients to run, as a list
     <client>:settings         that client's rules (see settings.example.json)
     <client>:settings:<date>  dated copies, for undo
     <client>:photos:<n>, <client>:photos, <client>:part:<n>   work in progress
     <client>:feed             the finished file
     <client>:status           how the last run went, and the last good one

   The finished file is only replaced when every part is in, all from the
   same run, and the row count hasn't dropped too far (maxDropPercent).
   There is no public address: every web request gets a 404.
   No keys, client names or client rules in this folder: it is public.
   ============================================================ */
import { WorkflowEntrypoint } from "cloudflare:workers";
import { NonRetryableError } from "cloudflare:workflows";
import { prepare, rowsFor, HEADERS } from "./rules.js";
import * as lightspeed from "./lightspeed.js";

const STORES = { lightspeed };
const PAGES_PER_RUN = 30;
const MAX_PAGES = 400;
const RETRY = { retries: { limit: 4, delay: "10 seconds", backoff: "exponential" }, timeout: "2 minutes" };

async function load(env, client) {
  try {
    const rules = prepare(await env.STORE.get(client + ":settings", "json"));
    if (!Object.hasOwn(STORES, rules.store.type)) throw new Error("Settings problem: store type");
    return { rules, connection: STORES[rules.store.type] };
  } catch (e) {
    // Trying again won't fix a mistake in the settings.
    if (/^Settings problem/.test(e.message) || e instanceof SyntaxError) throw new NonRetryableError(e.message);
    throw e;
  }
}

// Every part must be there and come from this run, never from an older one.
async function allParts(env, name, pages, run, type) {
  const parts = await Promise.all(Array.from({ length: pages }, (_, i) => env.STORE.getWithMetadata(name + (i + 1), type)));
  if (parts.some((x) => x.value === null || !x.metadata || x.metadata.run !== run)) throw new Error("A part is missing or old");
  return parts;
}

async function photos(env, client, run, page) {
  const { rules, connection } = await load(env, client);
  const got = await connection.photoPage(rules.store, env, page);
  await env.STORE.put(client + ":photos:" + page, JSON.stringify(got.photos).slice(1, -1), { metadata: { run } });
  return { count: got.count, last: got.last };
}

async function join(env, client, run, pages) {
  const parts = await allParts(env, client + ":photos:", pages, run, "text");
  await env.STORE.put(client + ":photos", "{" + parts.map((x) => x.value).filter(Boolean).join(",") + "}", { metadata: { run } });
}

async function products(env, client, run, page) {
  const [{ rules, connection }, found] = await Promise.all([load(env, client), env.STORE.getWithMetadata(client + ":photos", "json")]);
  if (!found.value || !found.metadata || found.metadata.run !== run) throw new Error("Photos are missing or old");
  const got = await connection.productPage(rules.store, env, page, found.value);
  const lines = [];
  let leftOut = 0;
  for (const p of got.products) {
    const made = rowsFor(p, rules);
    lines.push(...made.rows);
    leftOut += made.leftOut;
  }
  await env.STORE.put(client + ":part:" + page, lines.join("\n"), { metadata: { run, rows: lines.length, leftOut } });
  return { count: got.count, rows: lines.length, last: got.last };
}

async function finish(env, client, run, pages) {
  const [{ rules }, parts, before] = await Promise.all([load(env, client),
    allParts(env, client + ":part:", pages, run, "arrayBuffer"), env.STORE.get(client + ":status", "json")]);
  const rows = parts.reduce((n, x) => n + x.metadata.rows, 0);
  const leftOut = parts.reduce((n, x) => n + x.metadata.leftOut, 0);
  const good = before && before.good;
  if (!rows) throw new NonRetryableError("No products came back");
  if (good && rows < good.rows * (1 - rules.maxDropPercent / 100)) {
    throw new NonRetryableError("Only " + rows + " rows, the last good file has " + good.rows);
  }
  const chunks = [new TextEncoder().encode(HEADERS.join("\t")), ...parts.map((x) => new Uint8Array(x.value)).filter((x) => x.length)];
  const file = new Uint8Array(chunks.reduce((n, x) => n + x.length + 1, 0));
  let at = 0;
  for (const x of chunks) {
    file.set(x, at);
    at += x.length;
    file[at++] = 10;
  }
  const now = { run, at: new Date().toISOString(), rows, leftOut, bytes: file.length };
  await env.STORE.put(client + ":feed", file, { metadata: now });
  await env.STORE.put(client + ":status", JSON.stringify({ ok: true, ...now, good: now }));
  return now;
}

async function noteFailure(env, client, run, why) {
  const before = await env.STORE.get(client + ":status", "json");
  await env.STORE.put(client + ":status", JSON.stringify({ ok: false, run, at: new Date().toISOString(), why, good: (before && before.good) || null }));
}

export class FeedRun extends WorkflowEntrypoint {
  async run(event, step) {
    const env = this.env;
    // Returns nothing on purpose: a step can't save the run object it gets back.
    const start = async (id, params) => {
      try {
        await env.FEED_RUN.create({ id, params });
      } catch (e) {
        // Already started by an earlier try of this step: fine.
        await env.FEED_RUN.get(id).catch(() => { throw e; });
      }
    };
    // Cloudflare's API hands over the details of a run by hand as text.
    const given = typeof event.payload === "string" ? JSON.parse(event.payload) : event.payload;
    const { client, run = event.instanceId, phase = "photos", from = 1 } = given || {};

    if (!client) {
      return step.do("start each client", RETRY, async () => {
        const clients = await env.STORE.get("clients", "json");
        if (!Array.isArray(clients)) throw new NonRetryableError("No list of clients");
        for (const name of clients) await start(name + "-" + run, { client: name });
        return clients.length;
      });
    }

    try {
      let now = phase, page = from;
      for (let used = 0; used < PAGES_PER_RUN; used++) {
        if (page > MAX_PAGES) throw new Error("Too many pages");
        const n = page, work = now === "photos" ? photos : products;
        const got = await step.do(now + " " + n, RETRY, () => work(env, client, run, n));
        page++;
        if (!got.last) continue;
        if (now === "products") return await step.do("finish", RETRY, () => finish(env, client, run, n));
        await step.do("join photos", RETRY, () => join(env, client, run, n));
        now = "products";
        page = 1;
      }
      const next = { client, run, phase: now, from: page };
      await step.do("hand over", RETRY, () => start(run + "-" + now + "-" + page, next));
      return next;
    } catch (e) {
      await step.do("note the failure", RETRY, () => noteFailure(env, client, run, String(e.message || e)));
      throw e;
    }
  }
}

export default {
  // One run per timer slot, even if the timer fires twice.
  async scheduled(event, env) {
    const id = "nightly-" + new Date(event.scheduledTime).toISOString().slice(0, 16).replace(/\D/g, "");
    try {
      await env.FEED_RUN.create({ id });
    } catch (e) {
      await env.FEED_RUN.get(id).catch(() => { throw e; });
    }
  },
  fetch: () => new Response("Not found", { status: 404 }),
};
