/* Where the sun, moon and stars are, seen from one place. Times are milliseconds since 1970, angles are degrees.
   Low-precision formulas from the Astronomical Almanac: the sun is good to about 0.01 degrees, the moon to about 0.3.
   scripts/check-sky.mjs compares them with NASA's Horizons positions. */
const R = Math.PI / 180, S = d => Math.sin(d * R), C = d => Math.cos(d * R);
const mod = (a, n) => ((a % n) + n) % n;
const days = ms => ms / 864e5 - 10957.5; // since noon on 1 January 2000

function horizontal(ra, dec, ms, { lat, lon }) {
  const H = 280.46061837 + 360.98564736629 * days(ms) + lon - ra;
  const alt = Math.asin(S(lat) * S(dec) + C(lat) * C(dec) * C(H)) / R;
  const az = mod(Math.atan2(-S(H) * C(dec), S(dec) * C(lat) - C(dec) * S(lat) * C(H)) / R, 360);
  return { alt, az };
}
function fromEcliptic(l, b, ms, place) {
  const e = 23.439 - 3.6e-7 * days(ms);
  return horizontal(Math.atan2(S(l) * C(e) - Math.tan(b * R) * S(e), C(l)) / R, Math.asin(S(b) * C(e) + C(b) * S(e) * S(l)) / R, ms, place);
}
const sunLongitude = ms => { const d = days(ms), g = 357.529 + .98560028 * d; return 280.459 + .98564736 * d + 1.915 * S(g) + .02 * S(2 * g); };
export const sun = (ms, place) => fromEcliptic(sunLongitude(ms), 0, ms, place);

export function moon(ms, place) {
  const T = days(ms) / 36525;
  const l = 218.32 + 481267.881 * T + 6.29 * S(135 + 477198.87 * T) - 1.27 * S(259.3 - 413335.36 * T) + .66 * S(235.7 + 890534.22 * T) + .21 * S(269.9 + 954397.74 * T) - .19 * S(357.5 + 35999.05 * T) - .11 * S(186.5 + 966404.03 * T);
  const b = 5.13 * S(93.3 + 483202.02 * T) + .28 * S(228.2 + 960400.89 * T) - .28 * S(318.3 + 6003.15 * T) - .17 * S(217.6 - 407332.21 * T);
  const near = .9508 + .0518 * C(135 + 477198.87 * T) + .0095 * C(259.3 - 413335.36 * T) + .0078 * C(235.7 + 890534.22 * T);
  const p = fromEcliptic(l, b, ms, place), ahead = mod(l - sunLongitude(ms), 360);
  p.alt -= near * C(p.alt); // the moon is close enough that standing on the ground, not at the Earth's centre, matters
  return { ...p, lit: (1 - C(b) * C(ahead)) / 2, growing: ahead < 180 };
}

/* Catalogue positions are for the year 2000 and the Earth's axis has swung since. */
export function star(ra, dec, ms, place) {
  const T = days(ms) / 36525, z = .640616 * T, t = .556753 * T;
  const A = C(dec) * S(ra + z), B = C(t) * C(dec) * C(ra + z) - S(t) * S(dec), D = S(t) * C(dec) * C(ra + z) + C(t) * S(dec);
  return horizontal(Math.atan2(A, B) / R + z, Math.asin(D) / R, ms, place);
}
/* Air bends light upwards near the horizon; a little less here because the viewpoint is high. */
export const lifted = alt => alt < -1 ? alt : alt + .76 * 1.02 / Math.tan((alt + 10.3 / (alt + 5.11)) * R) / 60;

/* Sunrise and sunset by the usual definition: the top edge of the sun on a flat horizon. */
export function sunTimes(dayStart, place) {
  const up = ms => sun(ms, place).alt > -.833;
  const cross = (a, b) => { const from = up(a); while (b - a > 1e3) { const m = (a + b) / 2; up(m) === from ? a = m : b = m; } return b; };
  const noon = dayStart + 432e5;
  return { rise: cross(dayStart, noon), set: cross(noon, dayStart + 864e5) };
}
