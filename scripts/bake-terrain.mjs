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
  const cfg = new Function('small', 'return ' + cfgText)(small);
  const file = zlib.gzipSync(pack(await compute(cfg, () => {}), cfg), { level: 9 });
  const name = `terrain-${cfg.W}.bin`;
  fs.writeFileSync(new URL(name, dir), file);
  console.log(name, Math.round(file.length / 1024) + ' KB');
}));
console.log(tiles.size, 'tiles,', Math.round((await Promise.all(tiles.values())).reduce((n, b) => n + b.byteLength, 0) / 1e6) + ' MB that visitors no longer download');
