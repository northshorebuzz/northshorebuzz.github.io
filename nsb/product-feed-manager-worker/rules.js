/* PRODUCT FEED MANAGER - RULES (Version 2)
   Turns one product into feed rows, using the client's own settings.
   No client names, brands or labels in here: those are settings.
   Loaded by worker.js:  import { prepare, rowsFor, HEADERS } from "./rules.js"; */

export const HEADERS = ["id", "title", "description", "link", "image_link", "availability", "price", "sale_price", "brand", "gtin", "mpn",
  "item_group_id", "shipping_weight", "color", "size", "google_product_category", "product_type", "custom_label_2", "custom_label_3", "custom_label_4", "quantity"];
const LABELS = ["custom_label_2", "custom_label_3", "custom_label_4"];
const CONDITIONS = ["value", "brands", "onSale", "priceAbove", "weightAbove", "weightBelow"];

const escape = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
export const clean = (s) => String(s || "").replace(/<[^>]*>/g, " ").replace(/&nbsp;/g, " ").replace(/&amp;/g, "&").replace(/\s+/g, " ").trim();

// Checks the settings and gets them ready. A mistake stops the run, so the old file stays.
export function prepare(settings) {
  const bad = (why) => { throw new Error("Settings problem: " + why); };
  if (!settings) bad("none saved");
  const { store, currency, brandLists, labels, leaveOut, categories, ids, maxDropPercent = 20 } = settings;
  if (!store || !store.type || !store.linkBase || !store.imageBase) bad("store");
  if (!/^[A-Z]{3}$/.test(currency || "")) bad("currency");
  if (!["own", "shifted"].includes(ids)) bad("ids");
  if (!leaveOut || !Array.isArray(leaveOut.phrases) || !leaveOut.phrases.every((p) => typeof p === "string" && p.trim())) bad("leaveOut");
  if (!Array.isArray(categories)) bad("categories");
  if (typeof maxDropPercent !== "number" || !(maxDropPercent >= 0 && maxDropPercent <= 100)) bad("maxDropPercent");
  const lists = {};
  for (const [name, brands] of Object.entries(brandLists || {})) {
    // An empty name would match every brand.
    if (!Array.isArray(brands) || !brands.length || !brands.every((b) => typeof b === "string" && b.trim())) bad("brand list " + name);
    lists[name] = brands.map((b) => b.trim().toLowerCase());
  }
  for (const column of Object.keys(labels || {})) if (!LABELS.includes(column)) bad("label " + column);
  const ready = LABELS.map((column) => ((labels || {})[column] || []).map((rule) => {
    if (!rule.value) bad(column + " has no value");
    for (const key of Object.keys(rule)) if (!CONDITIONS.includes(key)) bad(column + " has an unknown condition, " + key);
    for (const key of ["priceAbove", "weightAbove", "weightBelow"]) if (key in rule && typeof rule[key] !== "number") bad(column + " " + key);
    if ("onSale" in rule && typeof rule.onSale !== "boolean") bad(column + " onSale");
    if ("brands" in rule && !Object.hasOwn(lists, rule.brands)) bad(column + " uses a missing brand list");
    return rule;
  }));
  return {
    store, currency, lists, maxDropPercent, labels: ready, shifted: ids === "shifted",
    // Finds a phrase even with tags or &nbsp; between its words.
    phrases: leaveOut.phrases.map((p) => new RegExp(p.trim().split(/\s+/).map(escape).join("(\\s|&nbsp;|<[^>]*>)+"), "i")),
    categories: categories.map((c) => {
      if (!c.value || !Array.isArray(c.titleHas) || !c.titleHas.length || !c.titleHas.every((w) => typeof w === "string" && w.trim())) bad("categories");
      return { value: c.value, test: new RegExp(c.titleHas.map(escape).join("|"), "i") };
    }),
  };
}

// Rules are tried in order. The first one that fits wins.
function label(rules, item, onList) {
  for (const r of rules) {
    if ("brands" in r && !onList[r.brands]) continue;
    if ("onSale" in r && r.onSale !== item.sale > 0) continue;
    if ("priceAbove" in r && !(item.regular > r.priceAbove)) continue;
    if ("weightAbove" in r && !(item.weight > r.weightAbove)) continue;
    if ("weightBelow" in r && !(item.weight < r.weightBelow)) continue;
    return r.value;
  }
  return "";
}

/* product (made by the store connection):
   { id, title, brand, description, content, type, url, image,
     sizes: [{ id, title, now, old, weight, stock, gtin, mpn, color, size, image }] } */
export function rowsFor(p, rules) {
  const low = p.brand.toLowerCase();
  const onList = {};
  for (const name in rules.lists) onList[name] = rules.lists[name].some((b) => low.includes(b));
  const description = clean(p.description);
  if (rules.phrases.some((x) => x.test(description) || x.test(p.content))) return { rows: [], leftOut: p.sizes.length };
  const rows = [];
  p.sizes.forEach((v, i) => {
    // "shifted": each size goes out under the next one's ID, the last under the product ID.
    const id = !rules.shifted ? v.id : i + 1 < p.sizes.length ? p.sizes[i + 1].id : p.id;
    const regular = v.old || v.now, sale = v.old && v.old > v.now ? v.now : 0;
    const image = v.image || p.image;
    if (!image || !(regular > 0)) return;
    const title = clean(p.title + " - " + v.title + " | " + p.brand);
    const category = rules.categories.find((c) => c.test.test(title));
    const item = { regular, sale, weight: v.weight };
    rows.push([id, title, description || title + ". " + p.type, p.url + v.id, image,
      v.stock > 0 ? "in stock" : "out of stock", regular.toFixed(2) + " " + rules.currency, sale ? sale.toFixed(2) + " " + rules.currency : "",
      p.brand, v.gtin, v.mpn, p.id, v.weight + " g", v.color, v.size,
      category ? category.value : "", p.type, ...rules.labels.map((l) => label(l, item, onList)), v.stock].join("\t"));
  });
  return { rows, leftOut: p.sizes.length - rows.length };
}
