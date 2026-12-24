/* ============================================================
   PRODUCT FEED MANAGER WORKER (Version 1) - Cloudflare Worker
   Builds a store's product feed file for Google.
   Reference copy. The running copy lives in Cloudflare, with
   worker.js as its main module, plus rules.js and lightspeed.js.

   Private storage (KV binding STORE), one set per client:
     <client>:settings         that client's rules (see settings.example.json)
     <client>:settings:<date>  dated copies, for undo
     <client>:photos:<n>, <client>:photos, <client>:part:<n>   work in progress
     <client>:feed             the finished file
     ticket:<48 hex>           short-lived pass for a run by hand. Its value
                               is the client, so a ticket opens one client only.

   Routes, all GET, all need a live ticket, anything else is a 404:
     /run/<ticket>             page that runs a full rebuild
     /photos/<ticket>/<n>, /join/<ticket>/<n>,
     /step/<ticket>/<n>, /finish/<ticket>/<n>    the steps it calls
     /feed/<ticket>            the finished file

   The finished file is only replaced once every part is in.
   No keys, client names or client rules in this folder: it is public.
   ============================================================ */
import { prepare, rowsFor, HEADERS } from "./rules.js";
import * as lightspeed from "./lightspeed.js";

const STORES = { lightspeed };
const MAX_PAGES = 60;

async function load(env, client) {
  const rules = prepare(await env.STORE.get(client + ":settings", "json"));
  const connection = Object.hasOwn(STORES, rules.store.type) && STORES[rules.store.type];
  if (!connection) throw new Error("Settings problem: store type");
  return { rules, connection };
}

const allParts = async (env, name, pages, type) => {
  const parts = await Promise.all(Array.from({ length: pages }, (_, i) => env.STORE.get(name + (i + 1), type)));
  if (parts.some((x) => x === null)) throw new Error("A part is missing, the old file stays");
  return parts;
};

async function photos(env, client, page) {
  const { rules, connection } = await load(env, client);
  const got = await connection.photoPage(rules.store, env, page);
  await env.STORE.put(client + ":photos:" + page, JSON.stringify(got.photos).slice(1, -1));
  return { page, sizes: got.count, photos: Object.keys(got.photos).length, last: got.last };
}

async function join(env, client, pages) {
  const parts = await allParts(env, client + ":photos:", pages);
  await env.STORE.put(client + ":photos", "{" + parts.filter(Boolean).join(",") + "}");
  return { done: true };
}

// One page of products per call, so each call stays small.
async function step(env, client, page) {
  const [{ rules, connection }, found] = await Promise.all([load(env, client), env.STORE.get(client + ":photos", "json")]);
  if (!found) throw new Error("Photos are missing, the old file stays");
  const got = await connection.productPage(rules.store, env, page, found);
  const lines = [];
  let leftOut = 0;
  for (const p of got.products) {
    const made = rowsFor(p, rules);
    lines.push(...made.rows);
    leftOut += made.leftOut;
  }
  await env.STORE.put(client + ":part:" + page, lines.join("\n"));
  return { page, products: got.count, visible: got.products.length, rows: lines.length, leftOut, last: got.last };
}

async function finish(env, client, pages) {
  const parts = await allParts(env, client + ":part:", pages, "arrayBuffer");
  const chunks = [new TextEncoder().encode(HEADERS.join("\t")), ...parts.map((x) => new Uint8Array(x)).filter((x) => x.length)];
  if (chunks.length < 2) throw new Error("No products came back, the old file stays");
  const file = new Uint8Array(chunks.reduce((n, x) => n + x.length + 1, 0));
  let at = 0;
  for (const x of chunks) {
    file.set(x, at);
    at += x.length;
    file[at++] = 10;
  }
  await env.STORE.put(client + ":feed", file);
  return { done: true, bytes: file.length };
}

const PAGE = `<!doctype html><title>Feed run</title><pre id=o>Running</pre><script>
(async () => {
  const t = location.pathname.split("/")[2], o = document.getElementById("o"), start = Date.now(), log = [];
  const call = async (name, n) => {
    const r = await fetch("/" + name + "/" + t + "/" + n), x = await r.text();
    log.push(name + " " + n + ": " + r.status + " " + x.slice(0, 160));
    o.textContent = log.join("\\n");
    if (!r.ok) throw 0;
    return JSON.parse(x);
  };
  const pages = async (name) => {
    for (let n = 1; n <= ${MAX_PAGES}; n++) if ((await call(name, n)).last) return n;
    log.push("Too many pages");
    throw 0;
  };
  try {
    await call("join", await pages("photos"));
    await call("finish", await pages("step"));
    log.push("FINISHED in " + (Date.now() - start) / 1000 + "s");
  } catch (e) { log.push("STOPPED"); }
  o.textContent = log.join("\\n");
})();
</script>`;

const ACTIONS = { photos, join, step, finish };

export default {
  async fetch(request, env) {
    const [, action, ticket, n] = new URL(request.url).pathname.split("/");
    const none = () => new Response("Not found", { status: 404 });
    if (request.method !== "GET" || !/^[a-f0-9]{48}$/.test(ticket || "")) return none();
    const client = await env.STORE.get("ticket:" + ticket);
    if (!client) return none();
    try {
      if (action === "run") return new Response(PAGE, { headers: { "Content-Type": "text/html; charset=utf-8", "Referrer-Policy": "no-referrer" } });
      if (action === "feed") {
        const file = await env.STORE.get(client + ":feed", "stream");
        return file ? new Response(file, { headers: { "Content-Type": "text/tab-separated-values; charset=utf-8" } }) : none();
      }
      const page = Number(n);
      if (!Object.hasOwn(ACTIONS, action) || !Number.isInteger(page) || page < 1 || page > MAX_PAGES) return none();
      return Response.json(await ACTIONS[action](env, client, page));
    } catch (e) {
      return new Response(e.message, { status: 502 });
    }
  },
};
