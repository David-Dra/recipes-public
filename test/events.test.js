import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createHash } from 'node:crypto';
import { createApp } from '../src/server.js';
import { DEFAULTS } from '../src/settings.js';
import { MAX_VOTERS, EXTRA_EVERY, extraDishes } from '../src/events.js';

const SCRIPT = 'console.log(1)';
const PAGE = `<title>Fest</title><p>Menü</p><script>${SCRIPT}</script>`;

async function start(t, hub = undefined) {
  const dataDir = mkdtempSync(join(tmpdir(), 'ev-'));
  mkdirSync(join(dataDir, 'events'));
  writeFileSync(join(dataDir, 'events', 'fest.html'), PAGE);
  const app = createApp({ settings: DEFAULTS, dataDir, getIndex: () => null, ...(hub ? { hub } : {}) });
  await new Promise((r) => app.listen(0, '127.0.0.1', r));
  t.after(() => new Promise((r) => app.close(r)));
  return { base: `http://127.0.0.1:${app.address().port}`, dataDir };
}
const vote = (base, body, headers = {}) => fetch(`${base}/api/votes/fest`, {
  method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify(body) });
const TOKEN = 'a'.repeat(20);

test('serves the event page with a CSP that allows only its own script', async (t) => {
  const { base } = await start(t);
  const r = await fetch(`${base}/fest`);
  assert.equal(r.status, 200);
  assert.equal(await r.text(), PAGE);
  const hash = createHash('sha256').update(SCRIPT).digest('base64');
  assert.match(r.headers.get('content-security-policy'), new RegExp(`script-src 'sha256-${hash.replace(/[+/]/g, '\\$&')}';`));
  assert.equal((await fetch(`${base}/nope`)).status, 404);
  assert.equal((await fetch(`${base}/api/votes/nope`)).status, 404);
});

test('a page saved with CRLF gets the hash browsers compute (LF)', async (t) => {
  const { base, dataDir } = await start(t);
  writeFileSync(join(dataDir, 'events', 'fest.html'), '<p>x</p>\r\n<script>\r\nlet a = 1;\r\n</script>\r\n');
  const hash = createHash('sha256').update('\nlet a = 1;\n').digest('base64');
  assert.ok((await fetch(`${base}/fest`)).headers.get('content-security-policy').includes(`'sha256-${hash}'`));
});

test('a ballot is saved, changed, shown without its token and removed when empty', async (t) => {
  const { base, dataDir } = await start(t);
  assert.deepEqual(await (await fetch(`${base}/api/votes/fest`)).json(), { voters: [] });
  assert.equal((await vote(base, { token: TOKEN, name: ' Oma ', picks: ['a-0', 'b-1', 'a-0'] })).status, 200);
  assert.equal((await vote(base, { token: 'b'.repeat(20), name: 'Tom', picks: ['b-1'] })).status, 200);
  assert.equal((await vote(base, { token: TOKEN, name: 'Oma', picks: ['c-2'] })).status, 200);
  const got = await (await fetch(`${base}/api/votes/fest`)).json();
  assert.deepEqual(got, { voters: [{ name: 'Oma', picks: ['c-2'], adds: [] }, { name: 'Tom', picks: ['b-1'], adds: [] }] });
  assert.ok(!JSON.stringify(got).includes(TOKEN));
  const mine = await (await fetch(`${base}/api/votes/fest`, { headers: { 'x-vote-token': TOKEN } })).json();
  assert.deepEqual(mine.voters.map((v) => v.mine ?? false), [true, false]);
  assert.equal((await vote(base, { token: TOKEN, name: 'Oma', picks: [] })).status, 200);
  assert.deepEqual(Object.keys(JSON.parse(readFileSync(join(dataDir, 'events', 'fest.votes.json'), 'utf8'))), ['b'.repeat(20)]);
});

test('bad ballots and other sites are refused', async (t) => {
  const { base } = await start(t);
  for (const b of [null, { token: 'short', name: 'A', picks: [] }, { token: TOKEN, name: '', picks: ['a'] },
    { token: TOKEN, name: 'x'.repeat(41), picks: ['a'] }, { token: TOKEN, name: '<b>', picks: ['a'] },
    { token: TOKEN, name: 'A', picks: ['a b'] }, { token: TOKEN, name: 'A', picks: 'a' }]) {
    assert.equal((await vote(base, b)).status, 400, JSON.stringify(b));
  }
  assert.equal((await vote(base, { token: TOKEN, name: 'A', picks: ['a'] }, { origin: 'https://evil.example' })).status, 403);
  const big = await fetch(`${base}/api/votes/fest`, { method: 'POST', body: 'x'.repeat(9000) });
  assert.equal(big.status, 413);
  assert.equal((await fetch(`${base}/api/votes/fest`, { method: 'PUT' })).status, 405);
});

test('typed-in dishes travel with the ballot, are checked, and keep it alive without picks', async (t) => {
  const { base } = await start(t);
  const rotkohl = { id: 'add-abc123', name: ' Rotkohl ', course: 'Beilagen', ingredients: ['1 Rotkohl', ' 2 Äpfel'] };
  assert.equal((await vote(base, { token: TOKEN, name: 'Ana', picks: [], adds: [rotkohl] })).status, 200);
  assert.deepEqual((await (await fetch(`${base}/api/votes/fest`)).json()).voters,
    [{ name: 'Ana', picks: [], adds: [{ id: 'add-abc123', name: 'Rotkohl', course: 'Beilagen', ingredients: ['1 Rotkohl', '2 Äpfel'] }] }]);
  for (const adds of [[{ ...rotkohl, id: 'abc-0' }], [{ ...rotkohl, name: '<script>' }], [{ ...rotkohl, ingredients: Array(16).fill('x') }],
    Array(6).fill(rotkohl), 'x']) {
    assert.equal((await vote(base, { token: TOKEN, name: 'Ana', picks: [], adds })).status, 400, JSON.stringify(adds));
  }
  assert.equal((await vote(base, { token: TOKEN, name: 'Ana', picks: [], adds: [] })).status, 200);
  assert.deepEqual((await (await fetch(`${base}/api/votes/fest`)).json()).voters, []);
});

test('new voters stop at the cap, existing ones can still change', async (t) => {
  const { base, dataDir } = await start(t);
  const full = Object.fromEntries(Array.from({ length: MAX_VOTERS }, (_, i) => [`t${String(i).padStart(19, '0')}`, { name: 'x', picks: ['a'] }]));
  writeFileSync(join(dataDir, 'events', 'fest.votes.json'), JSON.stringify(full));
  assert.equal((await vote(base, { token: TOKEN, name: 'Neu', picks: ['a'] })).status, 429);
  assert.equal((await vote(base, { token: `t${'0'.repeat(19)}`, name: 'x', picks: ['b'] })).status, 200);
});

// A hub stand-in: answers (or not) like hub.js's event() / eventImage()
function fakeHub() {
  const h = { configured: false, down: false, cached: () => null, queue: async () => null, calls: 0, up: true,
    async event(slug) { h.calls += 1; return h.up ? { dishes: [
      { id: 'AAA111-0', shortcode: 'AAA111', name: ' Garnelen-Tacos ', course: 'Hauptgerichte', recipeYield: 4,
        recipeIngredient: ['400 g Garnelen', 7], recipeInstructions: ['Braten.'], secret: 'x' },
      { id: 'bad id', shortcode: 'AAA111', name: 'x', course: 'Beilagen' }] } : null; },
    async eventImage(slug, sc) { return h.up && sc === 'AAA111' ? Buffer.from([0xff, 0xd8, 1]) : null; } };
  return h;
}

test('extra dishes come from the hub, cleaned, cached and kept for when the hub is down', async (t) => {
  const hub = fakeHub();
  const { base, dataDir } = await start(t, hub);
  const got = await (await fetch(`${base}/api/events/fest/dishes`)).json();
  assert.deepEqual(got, { dishes: [{ id: 'AAA111-0', shortcode: 'AAA111', name: 'Garnelen-Tacos', course: 'Hauptgerichte',
    recipeYield: 4, recipeIngredient: ['400 g Garnelen'], recipeInstructions: ['Braten.'] }] });
  await fetch(`${base}/api/events/fest/dishes`);
  assert.equal(hub.calls, 1);                                     // cached for a few minutes
  assert.ok(readFileSync(join(dataDir, 'events', 'fest.extra.json'), 'utf8').includes('Garnelen'));
  const img = await fetch(`${base}/api/events/fest/img/AAA111.jpg`);
  assert.equal(img.status, 200);
  assert.equal(img.headers.get('content-type'), 'image/jpeg');
  hub.up = false;
  assert.equal((await fetch(`${base}/api/events/fest/img/AAA111.jpg`)).status, 200);   // kept on disk
  assert.equal((await fetch(`${base}/api/events/fest/img/ZZZ999.jpg`)).status, 404);
  assert.equal((await fetch(`${base}/api/events/nope/dishes`)).status, 404);
});

test('without the hub the page gets the dishes saved last time, or none', async (t) => {
  const hub = fakeHub();
  hub.up = false;
  const { base, dataDir } = await start(t, hub);
  assert.deepEqual(await (await fetch(`${base}/api/events/fest/dishes`)).json(), { dishes: [] });
  const saved = { dishes: [{ id: 'B-0', name: 'Alt' }] };
  writeFileSync(join(dataDir, 'events', 'fest.extra.json'), JSON.stringify(saved));
  const later = Date.now() + EXTRA_EVERY + 1;   // past the cache: asks the hub (down) and falls back to the file
  assert.deepEqual(await extraDishes(dataDir, 'fest', hub, later), saved);
  assert.equal(hub.calls, 2);
});
