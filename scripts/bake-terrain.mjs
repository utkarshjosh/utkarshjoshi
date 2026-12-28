/* Runs the homepage terrain calculation once and saves the result, so visitors do not have to.
   Usage: node scripts/bake-terrain.mjs   (run again after changing CFG in static/home/main.js) */
import fs from 'node:fs';
import zlib from 'node:zlib';
const dir = new URL('../static/home/', import.meta.url);
const main = fs.readFileSync(new URL('main.js', dir), 'utf8'), worker = fs.readFileSync(new URL('terrain-worker.js', dir), 'utf8');
const cfgText = main.match(/const CFG = (\{[\s\S]*?\n\});/)[1];

// Both sizes use the same tiles, so fetch each one once and retry dropped connections.
const tiles = new Map(), realFetch = fetch;
globalThis.fetch = async url => {
  if (!tiles.has(url)) tiles.set(url, (async () => {
    for (let n = 0; ; n++) try {
      const r = await realFetch(url, { signal: AbortSignal.timeout(15000) });
      if (!r.ok) throw new Error(url + ' ' + r.status);
      return await r.arrayBuffer();
    } catch (e) { if (n === 5) throw e; await new Promise(r => setTimeout(r, 300 * 2 ** n)); }
  })());
  return new Response((await tiles.get(url)).slice(0));
};

const { compute, pack } = new Function(worker + '\nreturn { compute, pack };')();
await Promise.all([true, false].map(async small => {
  const cfg = new Function('small', 'return ' + cfgText)(small); cfg.fine = true;
  const file = zlib.gzipSync(pack(await compute(cfg, () => {}), cfg), { level: 9 });
  const name = `terrain-${cfg.W}.bin`;
  fs.writeFileSync(new URL(name, dir), file);
  console.log(name, Math.round(file.length / 1024) + ' KB');
}));
console.log(tiles.size, 'tiles,', Math.round((await Promise.all(tiles.values())).reduce((n, b) => n + b.byteLength, 0) / 1e6) + ' MB that visitors no longer download');

// The same skyline as a small drawing, used as the lower edge of every inner page's header.
const { unpack } = new Function(worker + '\nreturn { unpack };')();
const big = new Function('small', 'return ' + cfgText)(false), raw = zlib.gunzipSync(fs.readFileSync(new URL('terrain-3648.bin', dir)));
const { sky } = unpack(raw.buffer.slice(raw.byteOffset, raw.byteOffset + raw.length), big), N = 420, pts = [];
for (let i = 0; i <= N; i++) { const el = sky[Math.round(i / N * (big.W - 1))]; pts.push(`${(i / N * 1600).toFixed(1)} ${(150 - (el + .3) * 42).toFixed(1)}`); }
fs.writeFileSync(new URL('../../layouts/partials/ridge.html', dir), `{{- /* Real skyline from Mukteshwar, made by scripts/bake-terrain.mjs */ -}}\n<svg class="ridge" viewBox="0 0 1600 160" preserveAspectRatio="none" aria-hidden="true"><path d="M0 160L${pts.join('L')}L1600 160Z"/></svg>\n`);
