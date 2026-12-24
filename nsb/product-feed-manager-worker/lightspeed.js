/* PRODUCT FEED MANAGER - LIGHTSPEED ECOM CONNECTION (Version 2)
   Reads products and photos from a Lightspeed eCom store. Only ever reads.
   Another store type (Shopify) gets its own file with the same two functions:
     photoPage(store, env, page)            -> { photos: {sizeId: photoId}, count, last }
     productPage(store, env, page, photos)  -> { products, count, last }
   Loaded by worker.js:  import * as lightspeed from "./lightspeed.js"; */
import { clean } from "./rules.js";

// Small pages keep each step inside the free plan's 10 ms.
const PER_PAGE = 25;
const PHOTOS_PER_PAGE = 250;
const values = (o) => (o ? Object.values(o) : []);

// The settings only name the two secrets. The values stay in the Worker's encrypted secrets.
async function read(store, env, path) {
  const key = env[store.keySecret], secret = env[store.passSecret];
  if (typeof key !== "string" || typeof secret !== "string") throw new Error("Store key missing");
  const r = await fetch("https://api.shoplightspeed.com/" + (store.language || "en") + "/" + path, {
    headers: { Authorization: "Basic " + btoa(key.trim() + ":" + secret.trim()), Accept: "application/json" } });
  if (!r.ok) throw new Error("Lightspeed answered " + r.status);
  return r.json();
}

function options(text) {
  let color = "";
  const sizes = [];
  for (const part of text.split('","')) {
    const m = part.match(/^\s*([^:]+?)\s*:\s*(.+?)\s*$/);
    if (!m) continue;
    if (/colou?r/i.test(m[1])) color = color || m[2];
    else if (/waist/i.test(m[1])) sizes.unshift(m[2]);
    else if (/size|length|\bleg\b|dimension|cockpit|tunnel/i.test(m[1])) sizes.push(m[2]);
  }
  return { color, size: sizes.join(" / ") };
}

function productType(categories) {
  const seen = values(categories).filter((c) => c.isVisible);
  const deepest = seen.sort((a, b) => b.depth - a.depth)[0];
  if (!deepest) return "";
  const byUrl = Object.fromEntries(seen.map((c) => [c.url, clean(c.title)]));
  const steps = deepest.url.split("/");
  return steps.map((_, i) => byUrl[steps.slice(0, i + 1).join("/")]).filter(Boolean).join(" > ");
}

// Each colour's own photo. The product list only carries the main photo.
export async function photoPage(store, env, page) {
  const { variants } = await read(store, env, "variants.json?fields=id,image&limit=" + PHOTOS_PER_PAGE + "&page=" + page);
  const photos = {};
  for (const v of variants) {
    const m = v.image && JSON.stringify(v.image).match(/files\/(\d+)\//);
    if (m) photos[v.id] = Number(m[1]);
  }
  return { photos, count: variants.length, last: variants.length < PHOTOS_PER_PAGE };
}

export function toProduct(p, store, photos) {
  const photo = (id) => (id ? store.imageBase + id + "/image.jpg" : "");
  return {
    id: p.id, title: p.title, brand: (p.brand && p.brand.title) || "", description: p.description, content: p.content || "",
    type: productType(p.categories), url: store.linkBase + p.url + ".html?id=", image: photo(p.image && p.image.id),
    sizes: values(p.variants).sort((a, b) => a.id - b.id).map((v) => {
      const title = clean(String(v.title || "Default").replace(/^"|"$/g, ""));
      return { id: v.id, title, now: Number(v.priceIncl), old: Number(v.oldPriceIncl), weight: Number(v.weight) || 0,
        stock: v.stockLevel, gtin: v.ean || "", mpn: v.sku || "", image: photo(photos[v.id]), ...options(title) };
    }),
  };
}

export async function productPage(store, env, page, photos) {
  const { products } = await read(store, env, "catalog.json?limit=" + PER_PAGE + "&page=" + page);
  return { products: products.filter((p) => p.isVisible).map((p) => toProduct(p, store, photos)), count: products.length, last: products.length < PER_PAGE };
}
