// Compare static/home/sky.js with NASA/JPL Horizons.  node scripts/check-sky.mjs   (needs the network)
import * as sky from '../static/home/sky.js';
const place = { lat: 29.4722, lon: 79.6479 };
const get = async (body, stop, step) => {
  const q = { format: 'text', COMMAND: `'${body}'`, CENTER: "'coord@399'", COORD_TYPE: "'GEODETIC'", SITE_COORD: "'79.6479,29.4722,2.349'", EPHEM_TYPE: "'OBSERVER'", APPARENT: "'AIRLESS'", ANG_FORMAT: "'DEG'", CSV_FORMAT: "'YES'", CAL_FORMAT: "'JD'", QUANTITIES: "'1,4,10'", START_TIME: "'2026-12-28'", STOP_TIME: `'${stop}'`, STEP_SIZE: `'${step}'` };
  const t = await (await fetch('https://ssd.jpl.nasa.gov/api/horizons.api?' + new URLSearchParams(q))).text();
  return t.split('$$SOE')[1].split('$$EOE')[0].trim().split('\n').map(l => { const v = l.split(','); return { ms: (v[0] - 2440587.5) * 864e5, ra: +v[3], dec: +v[4], az: +v[5], alt: +v[6], lit: v[7] / 100 }; });
};
const R = Math.PI / 180, apart = (a, b) => Math.acos(Math.min(1, Math.sin(a.alt * R) * Math.sin(b.alt * R) + Math.cos(a.alt * R) * Math.cos(b.alt * R) * Math.cos((a.az - b.az) * R))) / R;
const worst = (rows, f) => Math.max(...rows.map(f)).toFixed(3);
const [suns, moons] = await Promise.all([get(10, '2027-12-20', '103h'), get(301, '2027-02-10', '13h')]);
console.log(`sun: ${suns.length} positions over a year, worst error ${worst(suns, r => apart(r, sky.sun(r.ms, place)))} degrees`);
console.log(`moon: ${moons.length} positions, worst error ${worst(moons, r => apart(r, sky.moon(r.ms, place)))} degrees, lit part ${worst(moons, r => Math.abs(r.lit - sky.moon(r.ms, place).lit))}`);
console.log(`star method, fed the sun's catalogue-style position: worst error ${worst(suns, r => apart(r, sky.star(r.ra, r.dec, r.ms, place)))} degrees`);
