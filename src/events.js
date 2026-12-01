// Event pages with a vote (e.g. a family dinner menu): data/events/<slug>.html is served at /<slug>, its votes live in
// data/events/<slug>.votes.json. The page files are pushed onto the CT like impressum.toml and never go into this repo.
//
// GET  /api/votes/<slug>  -> {voters: [{name, picks, adds, mine?}]}   (never the tokens)
// POST /api/votes/<slug>  {token, name, picks, adds?}  -> {ok: true}   one ballot per token; empty picks and adds remove it
// `adds` are dishes a visitor typed in (no reel): [{id: "add-…", name, course, ingredients: [..]}], at most MAX_ADDS.
// The token is a random string the page keeps in the visitor's browser: no accounts, so anyone with the link can
// vote, and a ballot can only be changed from the browser that cast it (or by editing the file on the CT).
import { readFileSync, writeFileSync, renameSync, existsSync, mkdirSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { join } from 'node:path';

export const SLUG = /^\/([a-z0-9-]{1,40})$/;
const VOTES = /^\/api\/votes\/([a-z0-9-]{1,40})$/;
const TOKEN = /^[A-Za-z0-9]{16,64}$/;
const PICK = /^[A-Za-z0-9_-]{1,60}$/;
export const MAX_VOTERS = 200;
const MAX_PICKS = 60;
export const MAX_ADDS = 5;
const ADD_ID = /^add-[A-Za-z0-9]{6,16}$/;
const plain = (s, n) => typeof s === 'string' && s.trim() && s.length <= n && !/[\u0000-\u001f<>]/.test(s);

const pagePath = (dataDir, slug) => join(dataDir, 'events', `${slug}.html`);
const votesPath = (dataDir, slug) => join(dataDir, 'events', `${slug}.votes.json`);

export function hasEvent(dataDir, slug) { return existsSync(pagePath(dataDir, slug)); }

// The page's inline scripts are allowed by their hash only, so nothing else can run on it.
export function eventPage(dataDir, slug) {
  const html = readFileSync(pagePath(dataDir, slug), 'utf8');
  const hashes = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)]
    // browsers hash the script after turning CRLF/CR into LF, so a page saved on Windows must be hashed the same way
    .map((m) => `'sha256-${createHash('sha256').update(m[1].replace(/\r\n?/g, '\n')).digest('base64')}'`);
  const csp = `default-src 'self'; img-src 'self' data:; style-src 'self' 'unsafe-inline'; script-src ${hashes.join(' ') || "'none'"}; connect-src 'self'; frame-ancestors 'none'`;
  return { html, csp };
}

function load(dataDir, slug) {
  try { return JSON.parse(readFileSync(votesPath(dataDir, slug), 'utf8')); } catch { return {}; }
}

// `token` (from the x-vote-token header) marks the asking browser's own ballot as mine: true.
export function publicVotes(dataDir, slug, token) {
  return { voters: Object.entries(load(dataDir, slug)).map(([t, { name, picks, adds = [] }]) => ({ name, picks, adds, ...(t === token ? { mine: true } : {}) })) };
}

// Checks a ballot; returns an error text for the visitor, or null when it is fine.
export function checkBallot(b) {
  if (!b || typeof b !== 'object') return 'Ungültige Anfrage.';
  if (typeof b.token !== 'string' || !TOKEN.test(b.token)) return 'Ungültige Anfrage.';
  const name = typeof b.name === 'string' ? b.name.trim() : '';
  if (!name || name.length > 40 || /[\u0000-\u001f<>]/.test(name)) return 'Bitte gib einen Namen mit höchstens 40 Zeichen ein.';
  if (!Array.isArray(b.picks) || b.picks.length > MAX_PICKS || !b.picks.every((p) => typeof p === 'string' && PICK.test(p))) return 'Ungültige Auswahl.';
  const adds = b.adds ?? [];
  if (!Array.isArray(adds) || adds.length > MAX_ADDS) return `Höchstens ${MAX_ADDS} eigene Gerichte.`;
  for (const a of adds) {
    if (!a || typeof a.id !== 'string' || !ADD_ID.test(a.id)) return 'Ungültige Anfrage.';
    if (!plain(a.name, 60) || !plain(a.course, 40)) return 'Bitte gib dem Gericht einen Namen mit höchstens 60 Zeichen.';
    const ing = a.ingredients ?? [];
    if (!Array.isArray(ing) || ing.length > 15 || !ing.every((i) => plain(i, 80))) return 'Höchstens 15 Zutaten mit je 80 Zeichen.';
  }
  return null;
}

// Saves one ballot. Writes go through a temp file and a rename, so a crash never leaves half a file.
export function saveBallot(dataDir, slug, b) {
  const all = load(dataDir, slug);
  const picks = [...new Set(b.picks)];
  const adds = (b.adds ?? []).map((a) => ({ id: a.id, name: a.name.trim(), course: a.course.trim(), ingredients: (a.ingredients ?? []).map((i) => i.trim()) }));
  if (!picks.length && !adds.length) delete all[b.token];
  else {
    if (!all[b.token] && Object.keys(all).length >= MAX_VOTERS) return { status: 429, message: 'Es haben schon zu viele abgestimmt.' };
    all[b.token] = { name: b.name.trim(), picks, adds, at: new Date().toISOString() };
  }
  const file = votesPath(dataDir, slug);
  writeFileSync(`${file}.tmp`, JSON.stringify(all, null, 1));
  renameSync(`${file}.tmp`, file);
  return { status: 200 };
}

export function votesRoute(path) { return VOTES.exec(path)?.[1] ?? null; }

// Extra dishes from the hub (reels saved in an Instagram folder, written up in German there). Asked at most every
// few minutes; the last good answer is kept on disk, so the page still shows them while the hub is down.
// GET /api/events/<slug>/dishes -> {dishes: [{id, shortcode, name, course, recipeYield?, recipeIngredient, recipeInstructions}]}
// GET /api/events/<slug>/img/<shortcode>.jpg -> the dish picture (fetched once, then served from disk)
const EXTRA = /^\/api\/events\/([a-z0-9-]{1,40})\/(dishes|img\/([A-Za-z0-9_-]{1,40})\.jpg)$/;
const ID = /^[A-Za-z0-9_-]{1,40}-\d{1,2}$/;
export const EXTRA_EVERY = 3 * 60_000;
export function extraRoute(path) {
  const m = EXTRA.exec(path);
  return m ? { slug: m[1], shortcode: m[3] ?? null } : null;
}

const str = (v, n) => (typeof v === 'string' ? v.trim().slice(0, n) : '');
const strs = (a, n, k) => (Array.isArray(a) ? a.map((x) => str(x, n)).filter(Boolean).slice(0, k) : []);
// The hub is trusted, but its answer still goes onto a public page: keep only the fields the page uses, as text.
export function cleanDishes(body) {
  return (Array.isArray(body?.dishes) ? body.dishes : []).filter((d) => d && ID.test(d.id) && PICK.test(d.shortcode || '')).map((d) => ({
    id: d.id, shortcode: d.shortcode, name: str(d.name, 120), course: str(d.course, 40),
    ...(Number.isInteger(d.recipeYield) ? { recipeYield: d.recipeYield } : {}),
    recipeIngredient: strs(d.recipeIngredient, 200, 40), recipeInstructions: strs(d.recipeInstructions, 600, 30),
  })).filter((d) => d.name && d.course);
}

const extraPath = (dataDir, slug) => join(dataDir, 'events', `${slug}.extra.json`);
const cache = new Map();   // data folder + slug -> {at, value}
export async function extraDishes(dataDir, slug, hub, now = Date.now()) {
  const key = `${dataDir}|${slug}`;
  const c = cache.get(key);
  if (c && now - c.at < EXTRA_EVERY) return c.value;
  let value = null;
  const fresh = await hub.event(slug);
  if (fresh) {
    value = { dishes: cleanDishes(fresh) };
    try {
      writeFileSync(`${extraPath(dataDir, slug)}.tmp`, JSON.stringify(value));
      renameSync(`${extraPath(dataDir, slug)}.tmp`, extraPath(dataDir, slug));
    } catch { /* the page still gets them now */ }
  } else {
    try { value = JSON.parse(readFileSync(extraPath(dataDir, slug), 'utf8')); } catch { value = { dishes: [] }; }
  }
  cache.set(key, { at: now, value });
  return value;
}

export async function extraImage(dataDir, slug, shortcode, hub) {
  const file = join(dataDir, 'events', `${slug}-img`, `${shortcode}.jpg`);
  try { return readFileSync(file); } catch { /* not fetched yet */ }
  const img = await hub.eventImage(slug, shortcode);
  if (img) {
    try { mkdirSync(join(dataDir, 'events', `${slug}-img`), { recursive: true }); writeFileSync(file, img); } catch { /* served anyway */ }
  }
  return img;
}
