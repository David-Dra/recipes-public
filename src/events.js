// Event pages with a vote (e.g. a family dinner menu): data/events/<slug>.html is served at /<slug>, its votes live in
// data/events/<slug>.votes.json. The page files are pushed onto the CT like impressum.toml and never go into this repo.
//
// GET  /api/votes/<slug>  -> {voters: [{name, picks, mine?}]}   (never the tokens)
// POST /api/votes/<slug>  {token, name, picks}  -> {ok: true}     one ballot per token; empty picks removes it
// The token is a random string the page keeps in the visitor's browser: no accounts, so anyone with the link can
// vote, and a ballot can only be changed from the browser that cast it (or by editing the file on the CT).
import { readFileSync, writeFileSync, renameSync, existsSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { join } from 'node:path';

export const SLUG = /^\/([a-z0-9-]{1,40})$/;
const VOTES = /^\/api\/votes\/([a-z0-9-]{1,40})$/;
const TOKEN = /^[A-Za-z0-9]{16,64}$/;
const PICK = /^[A-Za-z0-9_-]{1,60}$/;
export const MAX_VOTERS = 200;
const MAX_PICKS = 60;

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
  return { voters: Object.entries(load(dataDir, slug)).map(([t, { name, picks }]) => ({ name, picks, ...(t === token ? { mine: true } : {}) })) };
}

// Checks a ballot; returns an error text for the visitor, or null when it is fine.
export function checkBallot(b) {
  if (!b || typeof b !== 'object') return 'Ungültige Anfrage.';
  if (typeof b.token !== 'string' || !TOKEN.test(b.token)) return 'Ungültige Anfrage.';
  const name = typeof b.name === 'string' ? b.name.trim() : '';
  if (!name || name.length > 40 || /[\u0000-\u001f<>]/.test(name)) return 'Bitte gib einen Namen mit höchstens 40 Zeichen ein.';
  if (!Array.isArray(b.picks) || b.picks.length > MAX_PICKS || !b.picks.every((p) => typeof p === 'string' && PICK.test(p))) return 'Ungültige Auswahl.';
  return null;
}

// Saves one ballot. Writes go through a temp file and a rename, so a crash never leaves half a file.
export function saveBallot(dataDir, slug, b) {
  const all = load(dataDir, slug);
  const picks = [...new Set(b.picks)];
  if (!picks.length) delete all[b.token];
  else {
    if (!all[b.token] && Object.keys(all).length >= MAX_VOTERS) return { status: 429, message: 'Es haben schon zu viele abgestimmt.' };
    all[b.token] = { name: b.name.trim(), picks, at: new Date().toISOString() };
  }
  const file = votesPath(dataDir, slug);
  writeFileSync(`${file}.tmp`, JSON.stringify(all, null, 1));
  renameSync(`${file}.tmp`, file);
  return { status: 200 };
}

export function votesRoute(path) { return VOTES.exec(path)?.[1] ?? null; }
