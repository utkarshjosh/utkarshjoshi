/* Computes what you would see looking north from a point, using public elevation tiles.
   Output: a panorama where every pixel knows its slope, distance and height. */
const TILE = z => (x, y) => `https://s3.amazonaws.com/elevation-tiles-prod/terrarium/${z}/${x}/${y}.png`;
const RAD = Math.PI / 180, R = 6371000, REFRACTION = 0.13;
const merc = (lat, lon, z) => {
  const n = 2 ** z * 256;
  return [(lon + 180) / 360 * n, (1 - Math.asinh(Math.tan(lat * RAD)) / Math.PI) / 2 * n];
};
const destination = (lat, lon, brg, d) => {
  const a = d / R, p = lat * RAD, t = brg * RAD;
  const q = Math.asin(Math.sin(p) * Math.cos(a) + Math.cos(p) * Math.sin(a) * Math.cos(t));
  return [q / RAD, lon + Math.atan2(Math.sin(t) * Math.sin(a) * Math.cos(p), Math.cos(a) - Math.sin(p) * Math.sin(q)) / RAD];
};
const SUNWARD = k => 60 + k * 240 / 7;
const f32 = new Float32Array(1), u32 = new Uint32Array(f32.buffer);
const half = v => {
  f32[0] = v; const x = u32[0], s = (x >>> 16) & 0x8000, e = ((x >>> 23) & 255) - 112;
  return e <= 0 ? s : e >= 31 ? s | 0x7bff : s | (e << 10) | ((x >>> 13) & 0x3ff);
};

/* Reads the 256 px RGB tiles without a canvas. Privacy browsers add noise to canvas pixels,
   and one step in the red channel is 256 m of mountain. */
async function decode(buf) {
  const v = new DataView(buf), parts = [];
  if (v.getUint32(16) !== 256 || v.getUint32(20) !== 256 || v.getUint32(24) !== 0x08020000) throw new Error('unexpected tile format');
  for (let o = 8; o < buf.byteLength; o += 12 + v.getUint32(o)) if (v.getUint32(o + 4) === 0x49444154) parts.push(new Uint8Array(buf, o + 8, v.getUint32(o)));
  const p = new Uint8Array(await new Response(new Blob(parts).stream().pipeThrough(new DecompressionStream('deflate'))).arrayBuffer());
  for (let y = 0; y < 256; y++) {
    const r = y * 769, f = p[r];
    for (let i = 1; i < 769; i++) {
      const a = i > 3 ? p[r + i - 3] : 0, b = y ? p[r + i - 769] : 0, c = i > 3 && y ? p[r + i - 772] : 0;
      let add = 0;
      if (f === 1) add = a; else if (f === 2) add = b; else if (f === 3) add = (a + b) >> 1;
      else if (f === 4) { const q = a + b - c, pa = Math.abs(q - a), pb = Math.abs(q - b), pc = Math.abs(q - c); add = pa <= pb && pa <= pc ? a : pb <= pc ? b : c; }
      p[r + i] += add;
    }
  }
  return p;
}

async function loadLevel(cfg, z, dMin, dMax, tick) {
  const want = new Set();
  for (let b = cfg.az0 - 1; b <= cfg.az1 + 1; b += 0.5)
    for (let d = dMin; d <= dMax; d += 2500) {
      const [px, py] = merc(...destination(cfg.lat, cfg.lon, b, d), z);
      for (const ox of [-3, 3]) for (const oy of [-3, 3]) want.add(((px + ox) >> 8) + ',' + ((py + oy) >> 8));
    }
  const list = [...want].map(s => s.split(',').map(Number));
  const x0 = Math.min(...list.map(t => t[0])), x1 = Math.max(...list.map(t => t[0]));
  const y0 = Math.min(...list.map(t => t[1])), y1 = Math.max(...list.map(t => t[1]));
  const w = (x1 - x0 + 1) * 256, h = (y1 - y0 + 1) * 256, data = new Float32Array(w * h);
  tick(0, list.length);
  let next = 0;
  await Promise.all(Array.from({ length: 12 }, async () => {
    while (next < list.length) {
      const [tx, ty] = list[next++];
      const res = await fetch(TILE(z)(tx, ty));
      if (!res.ok) throw new Error('elevation tile ' + res.status);
      const p = await decode(await res.arrayBuffer()), ox = (tx - x0) * 256, oy = (ty - y0) * 256;
      for (let j = 0; j < 256; j++) for (let i = 0; i < 256; i++) {
        const k = j * 769 + 1 + i * 3;
        data[(oy + j) * w + ox + i] = p[k] * 256 + p[k + 1] + p[k + 2] / 256 - 32768;
      }
      tick(1, 0);
    }
  }));
  const ox = x0 * 256 + 0.5, oy = y0 * 256 + 0.5;
  const at = (px, py) => {
    const x = px - ox, y = py - oy, i = Math.max(0, Math.min(w - 2, x | 0)), j = Math.max(0, Math.min(h - 2, y | 0));
    const u = x - i, v = y - j, k = j * w + i;
    return (data[k] * (1 - u) + data[k + 1] * u) * (1 - v) + (data[k + w] * (1 - u) + data[k + w + 1] * u) * v;
  };
  const k11 = 2 ** (z - 11);
  return { z, at, x0: x0 * 256 / k11 + 1, x1: (x1 + 1) * 256 / k11 - 1, y0: y0 * 256 / k11 + 1, y1: (y1 + 1) * 256 / k11 - 1, mpp: 2 * Math.PI * R * Math.cos((cfg.lat + 0.5) * RAD) / (2 ** z * 256) };
}

/* Forest on the nearer hills, so their edges are treetops and not bare curves. Heights in metres. */
const rnd = (i, j) => { const v = Math.sin(i * 127.1 + j * 311.7) * 43758.5453; return v - Math.floor(v); };
function trees(x, y) {
  const i = Math.floor(x), j = Math.floor(y), stand = rnd(i >> 4, j >> 4), t = rnd(i, j);
  return 5 + 9 * stand + 13 * t * t;
}

async function compute(cfg, post) {
    let done = 0, total = 0;
    const tick = (a, b) => { done += a; total += b; post({ type: 'progress', done, total }); };
    const NEAR = 14000, FAR = 150000, FZ = cfg.fine ? 12 : 11, FS = 2 ** (FZ - 11); // the saved view uses finer tiles than the live fallback
    const [near, far] = await Promise.all([loadLevel(cfg, 12, 0, NEAR + 1500, tick), loadLevel(cfg, FZ, NEAR - 1500, FAR, tick)]);

    // Stand on the highest ground within 700 m of the given point.
    let eye = { h: -1 };
    for (let b = 0; b < 360; b += 10) for (let d = 0; d <= 700; d += 50) {
      const [la, lo] = destination(cfg.lat, cfg.lon, b, d), h = near.at(...merc(la, lo, 12));
      if (h > eye.h) eye = { h, lat: la, lon: lo };
    }
    const h0 = eye.h + 12;
    const { W, H, az0, az1, el0, el1 } = cfg;
    const g = new Uint16Array(W * H * 4), sky = new Float32Array(W), skyD = new Float32Array(W), skyH = new Float32Array(W);
    const pw = W >> 2, ph = H >> 2, pick = new Float32Array(pw * ph * 2);
    const drop = d => d * d / (2 * R) * (1 - REFRACTION);
    const NODE = 1000, nodes = Math.ceil(FAR / NODE) + 2;
    const nx11 = new Float64Array(nodes), ny11 = new Float64Array(nodes);

    for (let c = 0; c < W; c++) {
      const az = az0 + (c + 0.5) / W * (az1 - az0);
      for (let n = 0; n < nodes; n++) [nx11[n], ny11[n]] = merc(...destination(eye.lat, eye.lon, az, n * NODE), 11);
      let top = -90, row = 0, ph_ = 0, pd = 0, hiddenBefore = true;
      for (let d = 120; d < FAR; d += Math.max(25, Math.min(90, d * 0.0025))) {
        const n = d / NODE | 0, f = d / NODE - n;
        const mx = nx11[n] + (nx11[n + 1] - nx11[n]) * f, my = ny11[n] + (ny11[n + 1] - ny11[n]) * f;
        const lv = d < NEAR ? near : far, s = d < NEAR ? 2 : FS, x = mx * s, y = my * s;
        const ground = lv.at(x, y), h = ground + (d > 500 && d < 16000 && ground < 2900 ? trees(x * 6, y * 6) : 0), a = Math.atan2(h - h0 - drop(d), d) / RAD;
        if (a > top) {
          const r1 = Math.min(H, Math.ceil((a - el0) / (el1 - el0) * H));
          if (r1 > row) {
            const e = 1.0, k = 1 / (2 * e * lv.mpp);
            let gx = (lv.at(x + e, y) - lv.at(x - e, y)) * k, gy = (lv.at(x, y - e) - lv.at(x, y + e)) * k;
            const l = 1 / Math.hypot(gx, gy, 1); gx *= -l; gy *= -l;
            const hx = half(gx), hy = half(gy), span = r1 - row;
            for (let r = row; r < r1; r++) {
              const t = hiddenBefore ? 1 : (r - row + 1) / span, o = (r * W + c) * 4;
              const dd = pd + (d - pd) * t, hh = ph_ + (h - ph_) * t;
              g[o] = hx; g[o + 1] = hy; g[o + 2] = half(dd / 1000); g[o + 3] = half(hh / 1000);
              if (!(c & 3) && !(r & 3) && (c >> 2) < pw && (r >> 2) < ph) { const q = ((r >> 2) * pw + (c >> 2)) * 2; pick[q] = dd; pick[q + 1] = hh; }
            }
            row = r1;
          }
          top = a; skyD[c] = d; skyH[c] = h; hiddenBefore = false;
        } else hiddenBefore = true;
        pd = d; ph_ = h;
      }
      sky[c] = top;
      // Carry the last terrain pixel upward so filtering at the ridge has no halo.
      if (row > 0) for (let r = row; r < Math.min(H, row + 6); r++) g.copyWithin((r * W + c) * 4, ((row - 1) * W + c) * 4, ((row - 1) * W + c) * 4 + 4);
    }

    // For every third pixel, how high the ground rises in eight directions. The shader compares that with the sun to cast shadows.
    const sw = Math.floor(W / 3), sh = Math.floor(H / 3), shade = new Uint8Array(sw * sh * 8), cosL = Math.cos((eye.lat + .5) * RAD);
    const mAt = 2 * Math.PI * R * cosL / (2 ** 11 * 256);
    for (let c = 0; c < sw; c++) for (let r = 0; r < sh; r++) {
      const o = ((r * 3 + 1) * W + c * 3 + 1) * 4, d = unhalf(g[o + 2]) * 1000, h = unhalf(g[o + 3]) * 1000;
      if (!d) continue;
      const [x, y] = merc(...destination(eye.lat, eye.lon, az0 + (c * 3 + 1.5) / W * (az1 - az0), d), 11);
      for (let k = 0; k < 8; k++) {
        const b = SUNWARD(k) * RAD, sx = Math.sin(b) / mAt, sy = -Math.cos(b) / mAt; let t = 0;
        for (let q = 90; q < 32000; q *= 1.09) {
          const qx = x + sx * q, qy = y + sy * q, f = (qy - far.y0) > 0 && qx > far.x0 && qx < far.x1 && qy < far.y1 ? far.at(qx * FS, qy * FS) : -1e4;
          if (f > -500) t = Math.max(t, (f - h - 6 - drop(q)) / q);
        }
        shade[(k * sh + r) * sw + c] = Math.min(63, Math.round(Math.sqrt(Math.atan(t) / RAD / 64) * 63)) * 4; // finest near the horizon, where low sun is fussy
      }
    }

    // Snap each published coordinate to the local summit, then test whether it can really be seen.
    const peaks = cfg.peaks.map(p => {
      let best = { h: -1 };
      for (let i = -20 * FS; i <= 20 * FS; i++) for (let j = -20 * FS; j <= 20 * FS; j++) {
        const [px, py] = merc(p.lat, p.lon, FZ), h = far.at(px + i, py + j);
        if (h > best.h) best = { h, px: px + i, py: py + j };
      }
      const n = 2 ** FZ * 256, lon = best.px / n * 360 - 180, lat = Math.atan(Math.sinh(Math.PI * (1 - 2 * best.py / n))) / RAD;
      const dLat = (lat - eye.lat) * RAD, dLon = (lon - eye.lon) * RAD, p1 = eye.lat * RAD, p2 = lat * RAD;
      const s = Math.sin(dLat / 2) ** 2 + Math.cos(p1) * Math.cos(p2) * Math.sin(dLon / 2) ** 2;
      const dist = 2 * R * Math.asin(Math.sqrt(s));
      let brg = Math.atan2(Math.sin(dLon) * Math.cos(p2), Math.cos(p1) * Math.sin(p2) - Math.sin(p1) * Math.cos(p2) * Math.cos(dLon)) / RAD;
      const el = Math.atan2(best.h - h0 - drop(dist), dist) / RAD;
      const col = Math.round((brg - az0) / (az1 - az0) * W);
      let ridge = -90; for (let q = -5; q <= 5; q++) ridge = Math.max(ridge, sky[col + q] ?? -90);
      return { ...p, brg, dist, el, demHeight: best.h, blockedBy: ridge - el, visible: ridge - el < 0.06 };
    });

    const target = peaks.find(p => p.name === cfg.cutThrough), prof = [];
    for (let i = 0; i <= 480; i++) {
      const d = i / 480 * (target.dist + 9000), [px, py] = merc(...destination(eye.lat, eye.lon, target.brg, d), 11);
      prof.push([d, d < NEAR ? near.at(px * 2, py * 2) : far.at(px * FS, py * FS)]);
    }
    return { type: 'done', g, sky, skyD, skyH, pick, pw, ph, shade, sw, sh, eye: { ...eye, stand: h0 }, peaks, prof, target: target.name };
}

/* Saved form: JSON header, the skyline and readout arrays, then slope x, slope y, distance and
   height as one byte each, stored as differences from the row below so they compress well. */
const unhalf = h => { const e = (h >> 10) & 31, m = h & 1023, s = h & 0x8000 ? -1 : 1; return s * (e ? 2 ** (e - 15) * (1 + m / 1024) : 0); };
const CODE = [0, 1].map(() => [v => Math.round(v / (1 + Math.abs(v)) * 127) + 128, b => { const t = (b - 128) / 127; return Math.abs(t) >= 1 ? Math.sign(t) * 126 : t / (1 - Math.abs(t)); }])
  .concat([[v => v <= 0 ? 0 : Math.max(1, Math.min(255, Math.round(1 + 254 * Math.log(v / .1) / Math.log(1700)))), b => b ? .1 * 1700 ** ((b - 1) / 254) : 0],
    [v => Math.max(0, Math.min(255, Math.round(v / 8 * 255))), b => b / 255 * 8]]);
const key = cfg => JSON.stringify([cfg.lat, cfg.lon, cfg.az0, cfg.az1, cfg.el0, cfg.el1, cfg.W, cfg.H, cfg.cutThrough, cfg.peaks]);
function pack(t, cfg) {
  const { W, H } = cfg, n = W * H, planes = new Uint8Array(n * 4), pick = new Uint16Array(t.pick.length);
  for (let i = 0; i < pick.length; i += 2) { pick[i] = Math.round(t.pick[i] / 4); pick[i + 1] = Math.round(t.pick[i + 1]); }
  for (let c = 0; c < 4; c++) for (let i = n - 1; i >= 0; i--) {
    const q = k => CODE[c][0](unhalf(t.g[k * 4 + c]));
    planes[c * n + i] = q(i) - (i >= W ? q(i - W) : 0);
  }
  const { g, sky, skyD, skyH, pick: _, shade, ...rest } = t;
  const steps = shade.map((v, i) => v - (i % (t.sw * t.sh) >= t.sw ? shade[i - t.sw] : 0));
  let head = new TextEncoder().encode(JSON.stringify({ key: key(cfg), ...rest }));
  const padded = new Uint8Array(Math.ceil(head.length / 4) * 4).fill(32); padded.set(head);
  const parts = [new Uint32Array([padded.length]), padded, t.sky, t.skyD, t.skyH, pick, planes, steps].map(a => new Uint8Array(a.buffer, a.byteOffset, a.byteLength));
  const out = new Uint8Array(parts.reduce((s, a) => s + a.length, 0)); let o = 0;
  for (const a of parts) { out.set(a, o); o += a.length; }
  return out;
}
function unpack(buf, cfg) {
  const { W, H } = cfg, n = W * H, hl = new Uint32Array(buf, 0, 1)[0], t = JSON.parse(new TextDecoder().decode(new Uint8Array(buf, 4, hl)));
  if (t.key !== key(cfg)) throw new Error('saved terrain is for other settings');
  let o = 4 + hl; const floats = () => { const a = new Float32Array(buf, o, W).slice(); o += W * 4; return a; };
  t.sky = floats(); t.skyD = floats(); t.skyH = floats();
  const raw = new Uint16Array(buf, o, t.pw * t.ph * 2); o += raw.byteLength;
  t.pick = Float32Array.from(raw, (v, i) => i & 1 ? v : v * 4);
  const p = new Uint8Array(buf, o, n * 4); t.g = new Uint16Array(n * 4);
  for (let c = 0; c < 4; c++) {
    const lut = Uint16Array.from({ length: 256 }, (_, b) => half(CODE[c][1](b))), base = c * n;
    for (let i = 0; i < n; i++) { if (i >= W) p[base + i] += p[base + i - W]; t.g[i * 4 + c] = lut[p[base + i]]; }
  }
  o += n * 4; t.shade = new Uint8Array(buf, o, t.sw * t.sh * 8).slice();
  for (let i = 0; i < t.shade.length; i++) if (i % (t.sw * t.sh) >= t.sw) t.shade[i] += t.shade[i - t.sw];
  return t;
}

onmessage = async ({ data: cfg }) => {
  postMessage({ type: 'started' });
  const send = t => postMessage(t, [t.g.buffer, t.sky.buffer, t.skyD.buffer, t.skyH.buffer, t.pick.buffer, t.shade.buffer]);
  try {
    const res = await fetch(new URL(`terrain-${cfg.W}.bin`, self.location.href));
    if (!res.ok) throw new Error('saved terrain ' + res.status);
    return send(unpack(await new Response(res.body.pipeThrough(new DecompressionStream('gzip'))).arrayBuffer(), cfg));
  } catch (e) { console.warn('Calculating the terrain instead:', String(e)); }
  try { send(await compute(cfg, m => postMessage(m))); } catch (e) { postMessage({ type: 'error', message: String(e) }); }
};
