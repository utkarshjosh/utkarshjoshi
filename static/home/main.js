const $ = s => document.querySelector(s), RAD = Math.PI / 180;
const clamp = (v, a, b) => Math.min(b, Math.max(a, v)), lerp = (a, b, t) => a + (b - a) * t;
const smooth = (a, b, v) => { const t = clamp((v - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
const flags = new URLSearchParams(location.search); // ?still, ?nogl and ?noair preview the fallbacks
const calm = flags.has('still') ? { matches: true } : matchMedia('(prefers-reduced-motion: reduce)');
const small = innerWidth < 700;

/* Heights and coordinates: Wikipedia, checked against the elevation data in the worker. */
const CFG = {
  lat: 29.4722, lon: 79.6479, az0: -3, az1: 49, el0: -9, el1: 5,
  W: small ? 1920 : 3648, H: small ? 780 : 1290, cutThrough: 'Nanda Devi',
  peaks: [
    { name: 'Nanda Ghunti', height: 6309, lat: 30.34833, lon: 79.71833, stem: 22 },
    { name: 'Trisul', height: 7120, lat: 30.31278, lon: 79.77722, stem: 26 },
    { name: 'Maiktoli', height: 6803, lat: 30.27333, lon: 79.87167, stem: 26, minor: true },
    { name: 'Nanda Devi', height: 7817, lat: 30.37583, lon: 79.97083, stem: 60 },
    { name: 'Nanda Kot', height: 6861, lat: 30.28167, lon: 80.06833, stem: 24 },
    { name: 'Panchachuli', height: 6904, lat: 30.21417, lon: 80.42750, stem: 26 },
  ],
};
const STRETCH = 1.5;
const view = $('.view'), glc = $('#gl'), ink = $('#ink'), readout = $('#readout');
let T = null, minutes = 0, cut = 0, pan = 0, panTo = 0, visible = true, queued = false, chosen = null;

/* ---- The sky over Mukteshwar: a clock time today, or the moment the page is read ---- */
const sky = await import(new URL('sky.js' + new URL(import.meta.url).search, import.meta.url));
const IST = 330 * 6e4, DAY = 864e5;
const clockNow = () => flags.has('at') ? Date.parse(flags.get('at') + '+05:30') : Date.now(); // ?at=2027-01-22T21:30 previews another moment
const today = () => Math.floor((clockNow() + IST) / DAY) * DAY - IST;
const moment = () => today() + minutes * 6e4;
let above = null;
function lookUp() {
  const ms = moment(), s = sky.sun(ms, CFG), m = sky.moon(ms, CFG);
  above = { ms, sun: s, moon: m, stars: s.alt < -5 ? stars.map(([ra, dec, mag, bv, name]) => { const p = sky.star(ra, dec, ms, CFG); return { az: p.az > 180 ? p.az - 360 : p.az, el: sky.lifted(p.alt), mag, bv, name }; }).filter(p => p.el > -.5 && p.el < 40 && p.az > CFG.az0 && p.az < CFG.az1) : [] };
}
const toward = ({ az, alt }) => [Math.cos(alt * RAD) * Math.sin(az * RAD), Math.cos(alt * RAD) * Math.cos(az * RAD), Math.sin(alt * RAD)];
let stars = [];

/* ---- Snow by time of year, in km at the middle of each month from January ----
   Lower: snow lies on about half the days (ERA5-Land snow depth for these slopes, 2016 to 2025, scripts/snow-line.mjs).
   Upper: the lasting snow line in the next valley west, Satopanth, read off Fig. 3 of doi.org/10.5194/tc-19-5283-2025. */
const SNOW = [[2.9, 2.75, 2.9, 3.3, 3.7, 4.4, 5, 5.1, 4.9, 4.6, 3.9, 3.4], [5.05, 4.95, 4.75, 4.7, 4.9, 5.2, 5.42, 5.45, 5.3, 5.13, 5.08, 5.06]];
function snowLines(ms) {
  const d = new Date(ms + IST), m = d.getUTCMonth() + (d.getUTCDate() - 1) / 30.5 - .5 + 12, i = Math.floor(m);
  return SNOW.map(line => lerp(line[i % 12], line[(i + 1) % 12], m - i));
}

/* ---- Shader: relights the terrain, so any hour of the day is one draw call ---- */
const VS = `#version 300 es
in vec2 p;void main(){gl_Position=vec4(p,0,1);}`;
const FS = `#version 300 es
precision highp float;precision highp sampler2D;
uniform sampler2D uG,uS,uH0,uH1;uniform float uEye;uniform vec2 uSnow;uniform vec2 uRes;uniform vec4 uMap;uniform vec4 uExt;uniform vec3 uSun;uniform vec3 uMoon;uniform float uAlt,uSunAz,uCut,uDpr,uMoonlight;out vec4 o;
float h2(vec2 p){p=fract(p*vec2(123.34,456.21));p+=dot(p,p+45.32);return fract(p.x*p.y);}
float ns(vec2 p){vec2 i=floor(p),f=fract(p);f=f*f*(3.-2.*f);return mix(mix(h2(i),h2(i+vec2(1,0)),f.x),mix(h2(i+vec2(0,1)),h2(i+1.),f.x),f.y);}
vec3 skyCol(float az,float el){
  float day=smoothstep(-1.,16.,uAlt),tw=smoothstep(-15.,-1.,uAlt)*(1.-smoothstep(3.,17.,uAlt));
  float side=exp(-pow(abs(mod(az-uSunAz+3.14159,6.28318)-3.14159)/1.5,2.));
  float t=clamp(el/15.,0.,1.);
  vec3 top=mix(vec3(.011,.012,.016),vec3(.060,.128,.215),day),low=mix(vec3(.034,.036,.044),vec3(.40,.50,.585),day);
  vec3 c=mix(low,top,pow(t,.62));
  c+=tw*mix(vec3(.17,.115,.115),vec3(.56,.27,.13),side*.9)*exp(-t*4.2)*.62;
  c+=tw*vec3(.018,.015,.022)*(1.-t);
  return c;}
// 1 where the light at this bearing and height clears the ground around it
float lit(vec2 uv,vec3 l){
  float k=clamp((degrees(atan(l.x,l.y))+(l.x<0.?360.:0.)-60.)/34.2857,0.,7.),el=degrees(asin(clamp(l.z,-1.,1.)));
  vec4 a=texture(uH0,uv)*1.0119,b=texture(uH1,uv)*1.0119;a*=a*64.;b*=b*64.;float h[8]=float[8](a.r,a.g,a.b,a.a,b.r,b.g,b.b,b.a);
  int i=int(min(k,6.));float r=mix(h[i],h[i+1],k-float(i));
  return smoothstep(-1.1,1.7,el-r+.3);}
// How much haze lies between the eye and a point, for air that thins with height
float haze(float d,float h,float scale){float a=uEye/scale,b=h/scale,q=b-a;return d*(abs(q)<.001?exp(-a):(exp(-a)-exp(-b))/q);}
void main(){
  vec2 px=vec2(gl_FragCoord.x,gl_FragCoord.y);
  float az=uMap.x+px.x/uMap.y,el=(px.y-uMap.z)/uMap.w;
  vec2 uv=vec2((az-uExt.x)/(uExt.y-uExt.x),(el-uExt.z)/(uExt.w-uExt.z));
  float ridge=texture(uS,vec2(uv.x,.5)).r;
  vec3 sky=skyCol(az*.0174533,max(el,0.)*uMap.w/uMap.y);
  float night=1.-smoothstep(-13.,-5.,uAlt);
  sky+=uMoonlight*vec3(.012,.016,.024);
  vec4 g=texture(uG,uv);
  vec3 n=vec3(g.xy,sqrt(max(0.02,1.-dot(g.xy,g.xy))));float d=g.z,h=g.w;
  vec2 w=d*vec2(sin(az*.0174533),cos(az*.0174533));float grit=ns(w*3.1+h*2.)*.5+ns(w*11.+h*23.)*.5;
  // Patchy from the lower line, complete at the upper one. Gentle and north-facing ground keeps snow longest, cliffs stay bare.
  float hold=clamp((n.z-.35)/.55,0.,1.),part=(h+.75*n.y+(grit-.5)*.25-uSnow.x)/(uSnow.y-uSnow.x),need=.98-.62*hold+(grit-.5)*.35;
  float snow=smoothstep(need-.13,need+.13,part)*smoothstep(.45,.58,n.z+(grit-.5)*.16+smoothstep(5.2,7.,h)*.16);
  snow*=mix(.35,1.,smoothstep(2.9,3.6,h)); // under trees, most of it is hidden
  vec3 forest=mix(vec3(.026,.044,.036),vec3(.050,.066,.048),grit),rock=mix(vec3(.085,.088,.098),vec3(.17,.16,.155),grit);
  vec3 alb=mix(mix(forest,rock,smoothstep(3.1,3.9,h+(grit-.5)*.4)),vec3(.88,.92,.97),snow);
  vec2 leaf=vec2(az*.0174533,el*.0174533)*d;float canopy=mix(.5,ns(leaf*65.)*.55+ns(leaf*150.)*.45,smoothstep(26.,7.,d)*(1.-smoothstep(2.6,3.2,h)));
  alb*=.45+1.1*canopy;
  float dip=sqrt(max(h,0.)*2000./6371000.)*57.3,seen=smoothstep(-.9,.9,uAlt+dip);
  vec3 warm=mix(vec3(1.,.40,.17),vec3(1.,.95,.87),smoothstep(-2.,20.,uAlt+dip*.3));
  vec3 L=normalize(vec3(uSun.xy,max(uSun.z,.02)));
  float lam=max(dot(n,L),0.)*lit(uv,uSun+vec3(0,0,dip*.0174533));
  lam=mix(lam*.62+.12*seen,lam,smoothstep(2.7,3.8,h)); // tree cover scatters light, so hillsides shade softly
  float day=smoothstep(-1.,14.,uAlt);
  vec3 amb=mix(vec3(.030,.034,.046),vec3(.135,.185,.27),day)*(.45+.55*n.z);
  vec3 c=alb*(warm*lam*seen*mix(2.5,1.4,day)+amb);
  c+=alb*(night*vec3(.030,.036,.050)+uMoonlight*max(dot(n,uMoon),0.)*lit(uv,uMoon)*vec3(.17,.20,.26));
  vec3 air=skyCol(az*.0174533,.2);
  // Valley haze sits low and grey, clear air is thin and blue
  float low=haze(d,h,1.05)*.085,clear=haze(d,h,7.5);
  vec3 keep=exp(-low-clear*vec3(.0022,.0037,.0062));
  c=c*keep+air*mix(vec3(.50,.58,.72),vec3(.60,.72,.86),day)*(1.-keep);
  float edge=smoothstep(.75,-.75,(el-ridge)*uMap.w);
  vec3 col=mix(sky,c,edge);
  // Reduce the scene to its ridgelines before cutting through it
  float dx=1.4*uDpr/uMap.w/(uExt.w-uExt.z);
  float jump=log(max(texture(uG,uv+vec2(0,dx)).z,.05))-log(max(texture(uG,uv-vec2(0,dx)).z,.05));
  float trace=max(smoothstep(.05,.20,jump)*step(el,ridge-.02),exp(-pow((el-ridge)*uMap.w/(1.1*uDpr),2.)));
  vec3 draw=vec3(.0706,.0745,.0784)+trace*mix(vec3(.17,.17,.17),vec3(.88,.88,.86),smoothstep(20.,95.,d))*(1.-smoothstep(.55,.9,uCut));
  col=1.-exp(-col*1.55);col=pow(col,vec3(1./1.75));
  col=mix(col,draw,smoothstep(.12,.42,uCut));
  o=vec4(col+(h2(px+uAlt)-.5)/170.,1.);}`;
let gl, U;
function initGL() {
  gl = glc.getContext('webgl2', { antialias: false, alpha: false, powerPreference: 'high-performance' });
  if (!gl) return false;
  const pr = gl.createProgram();
  for (const [t, s] of [[gl.VERTEX_SHADER, VS], [gl.FRAGMENT_SHADER, FS]]) {
    const sh = gl.createShader(t); gl.shaderSource(sh, s); gl.compileShader(sh);
    if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) { console.error(gl.getShaderInfoLog(sh)); return false; }
    gl.attachShader(pr, sh);
  }
  gl.linkProgram(pr); gl.useProgram(pr);
  gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
  const a = gl.getAttribLocation(pr, 'p'); gl.enableVertexAttribArray(a); gl.vertexAttribPointer(a, 2, gl.FLOAT, false, 0, 0);
  U = Object.fromEntries(['uG', 'uS', 'uRes', 'uMap', 'uExt', 'uSun', 'uAlt', 'uSunAz', 'uCut', 'uDpr', 'uMoon', 'uMoonlight', 'uH0', 'uH1', 'uEye', 'uSnow'].map(k => [k, gl.getUniformLocation(pr, k)]));
  return true;
}
function texture(unit, w, h, internal, format, type, data) {
  gl.activeTexture(gl.TEXTURE0 + unit); gl.bindTexture(gl.TEXTURE_2D, gl.createTexture());
  gl.texImage2D(gl.TEXTURE_2D, 0, internal, w, h, 0, format, type, data);
  const f = type === gl.FLOAT ? gl.NEAREST : gl.LINEAR;
  for (const [k, v] of [[gl.TEXTURE_MIN_FILTER, f], [gl.TEXTURE_MAG_FILTER, f], [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE]]) gl.texParameteri(gl.TEXTURE_2D, k, v);
}

/* ---- Framing: wide screens see the whole range, phones see Trisul to Nanda Kot ---- */
const stretch = narrow => narrow ? 1.8 : STRETCH;
function frame() {
  const w = view.clientWidth, h = view.clientHeight, narrow = w < 700;
  const span = narrow ? 22.5 : 45, centre = narrow ? 16.2 : 22.7, pxAz = w / span;
  const pxEl = pxAz * stretch(narrow);
  let horizon = h * (narrow ? .40 : .30);
  if (T) { // keep the tallest label (its line plus text is about 95 px) below the intro links
    const intro = $('.intro'), top = Math.max(...T.peaks.map(p => p.el)) * pxEl;
    horizon = clamp(h - intro.offsetTop - intro.offsetHeight - 95 - top, h * .16, horizon);
  }
  return { w, h, narrow, pxAz, pxEl, horizon, az: centre - span / 2 + pan };
}
const X = (f, az) => (az - f.az) * f.pxAz, Y = (f, el) => f.h - f.horizon - el * f.pxEl;

function draw() {
  queued = false;
  if (!visible) return;
  pan += (panTo - pan) * .07;
  const f = frame(), dpr = Math.min(devicePixelRatio || 1, 2);
  for (const c of [glc, ink]) if (c.width !== Math.round(f.w * dpr) || c.height !== Math.round(f.h * dpr)) { c.width = Math.round(f.w * dpr); c.height = Math.round(f.h * dpr); }
  if (!above || above.ms !== moment()) lookUp();
  const s = above.sun, m = above.moon;
  if (T && gl) {
    gl.viewport(0, 0, glc.width, glc.height);
    gl.uniform1i(U.uG, 0); gl.uniform1i(U.uS, 1); gl.uniform1i(U.uH0, 2); gl.uniform1i(U.uH1, 3); gl.uniform1f(U.uEye, T.eye.stand / 1000); gl.uniform2f(U.uSnow, ...snowLines(above.ms)); gl.uniform2f(U.uRes, glc.width, glc.height);
    gl.uniform4f(U.uMap, f.az, f.pxAz * dpr, f.horizon * dpr, f.pxEl * dpr); gl.uniform4f(U.uExt, CFG.az0, CFG.az1, CFG.el0, CFG.el1);
    gl.uniform3f(U.uSun, ...toward(s)); gl.uniform3f(U.uMoon, ...toward(m)); gl.uniform1f(U.uMoonlight, (1 - smooth(-12, -4, s.alt)) * smooth(-1, 12, m.alt) * m.lit ** 1.6); gl.uniform1f(U.uAlt, s.alt); gl.uniform1f(U.uSunAz, s.az * RAD); gl.uniform1f(U.uCut, cut); gl.uniform1f(U.uDpr, dpr);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  }
  drawInk(f, dpr); placePeaks(f);
  if (Math.abs(panTo - pan) > .004) request();
}
function request() { if (!queued) { queued = true; requestAnimationFrame(draw); } }

/* Real stars down to the faintest a good eye can see, thinned by the air near the horizon. */
const skylineAt = az => T.sky[clamp(Math.round((az - CFG.az0) / (CFG.az1 - CFG.az0) * CFG.W), 0, CFG.W - 1)];
function drawStars(c, f) {
  const a = (1 - smooth(-14, -6, above.sun.alt)) * (1 - smooth(.1, .3, cut));
  if (a <= 0) return;
  const dim = 1 - .5 * above.moon.lit * smooth(-1, 15, above.moon.alt);
  for (const s of above.stars) {
    if (s.el < skylineAt(s.az) + .06) continue;
    const seen = s.mag + 1.3 / (s.el + 1.2), size = clamp(2.3 - .26 * seen, .7, 3);
    c.globalAlpha = a * dim * clamp(1.3 - .13 * seen, .3, 1);
    c.fillStyle = s.bv > 1.2 ? '#FFD9B0' : s.bv > .6 ? '#FFF1DC' : '#DDE8FF';
    c.beginPath(); c.arc(X(f, s.az), Y(f, s.el), size, 0, 7); c.fill();
  }
  c.globalAlpha = 1;
}

/* ---- The skyline becomes a cross-section ---- */
function profileXY(f, i) {
  const pr = T.prof, last = pr[pr.length - 1][0], base = f.h * .84, tall = f.h * (f.narrow ? .32 : .46);
  return [f.w * pr[i][0] / last, base - (pr[i][1] - 500) / 7500 * tall];
}
function drawInk(f, dpr) {
  const c = ink.getContext('2d'); c.setTransform(dpr, 0, 0, dpr, 0, 0); c.clearRect(0, 0, f.w, f.h);
  if (!T) return;
  if (gl) drawStars(c, f);
  const flat = !gl, k = smooth(.42, .82, cut), show = flat ? 1 : smooth(.3, .45, cut);
  if (!show) { marks(f, 0); return; }
  const N = T.prof.length; c.beginPath();
  for (let i = 0; i < N; i++) {
    const az = f.az + i / (N - 1) * f.w / f.pxAz, el = skylineAt(az);
    const [px, py] = profileXY(f, i), x = lerp(i / (N - 1) * f.w, px, k), y = lerp(Y(f, el), py, k);
    i ? c.lineTo(x, y) : c.moveTo(x, y);
  }
  c.globalAlpha = show; c.lineWidth = 1.75; c.lineJoin = 'round'; c.strokeStyle = '#F1F3F2'; c.stroke();
  c.lineTo(f.w, f.h); c.lineTo(0, f.h); c.closePath();
  c.globalAlpha = flat && !k ? 1 : smooth(.45, .95, k); c.fillStyle = k ? '#F5F6F4' : '#232527'; c.fill(); c.globalAlpha = 1;
  marks(f, smooth(.82, .96, cut));
}
const markBox = $('.cut-marks'); let markEls = [];
function marks(f, a) {
  markEls.forEach(({ el, i, dy, shift }) => {
    const [x, y] = profileXY(f, i); el.style.opacity = a;
    el.style.left = (i ? Math.min(x, f.w - el.offsetWidth / 2 - 14) : Math.max(x, parseFloat(getComputedStyle($('.intro')).left))) + 'px'; el.style.top = y - dy + 'px'; el.style.transform = `translate(${shift}%,-100%)`;
  });
}

/* ---- Peaks ---- */
const metres = v => Math.round(v).toLocaleString('en-IN') + ' m', km = v => (v / 1000).toFixed(v < 1e4 ? 1 : 0) + ' km';
const compass = b => (((b % 360) + 360) % 360).toFixed(1) + '°';
const rest = () => `${small ? 'Tap' : 'Point at'} any ${gl && above.sun.alt < -9 ? 'hillside or star' : 'hillside'} to identify it.`;
let peakEls = [];
function addPeaks() {
  const box = $('.peaks');
  peakEls = T.peaks.filter(p => p.visible).map(p => {
    const b = document.createElement('button'); b.type = 'button'; b.textContent = p.name; b.style.setProperty('--stem', p.stem + 'px'); b.setAttribute('aria-pressed', 'false');
    const tell = () => { readout.textContent = `${p.name}, ${metres(p.height)}. ${km(p.dist)} away, bearing ${compass(p.brg)}.${airAt(p.name)}`; };
    b.onpointerenter = tell; b.onfocus = tell;
    b.onclick = () => { chosen = p; peakEls.forEach(q => q.b.setAttribute('aria-pressed', q.p === p)); tell(); };
    box.append(b); return { p, b };
  });
}
function placePeaks(f) {
  const a = 1 - smooth(.02, .14, cut);
  peakEls.forEach(({ p, b }) => {
    const x = X(f, p.brg), off = x < 34 || x > f.w - 44 || (f.narrow && p.minor);
    b.style.left = x + 'px'; b.style.top = Y(f, p.el) + 'px'; b.style.opacity = a; b.style.visibility = a < .05 || off ? 'hidden' : 'visible';
  });
}
function identify(e) {
  if (!T || cut > .1) return;
  const f = frame(), r = view.getBoundingClientRect(), x = e.clientX - r.left, y = e.clientY - r.top;
  const az = f.az + x / f.pxAz, el = (f.h - f.horizon - y) / f.pxEl;
  if (e.pointerType === 'mouse' && !calm.matches) { panTo = (x / f.w - .5) * 3; request(); }
  if (e.target.closest('button,a,input,.deck>*')) return;
  const c = clamp(Math.floor((az - CFG.az0) / (CFG.az1 - CFG.az0) * T.pw), 0, T.pw - 1), q = Math.floor((el - CFG.el0) / (CFG.el1 - CFG.el0) * T.ph);
  const k = (q * T.pw + c) * 2, d = q >= 0 && q < T.ph ? T.pick[k] : 0;
  if (!d && gl) {
    const s = above.sun.alt < -9 && above.stars.filter(s => s.name && s.el > skylineAt(s.az)).map(s => [Math.hypot(X(f, s.az) - x, Y(f, s.el) - y), s]).sort((a, b) => a[0] - b[0])[0];
    if (s && s[0] < 22) { const [n, c] = s[1].name.split('|'); readout.textContent = `${n.length < 3 ? GREEK[n] ?? n : n}, a star in ${WHERE[c] ?? c}, magnitude ${s[1].mag.toFixed(1)}.`; return; }
  }
  readout.textContent = d ? `That slope is ${km(d)} away and ${metres(T.pick[k + 1])} high, bearing ${compass(az)}.` : rest();
}
view.addEventListener('pointermove', identify); view.addEventListener('pointerdown', identify);
view.addEventListener('pointerleave', () => { panTo = 0; readout.textContent = T ? rest() : readout.textContent; request(); });

/* ---- Clock ---- */
const slider = $('#time'), clock = $('#clock');
function setTime(m, fromSlider) {
  minutes = m; const t = String(Math.floor(m / 60)).padStart(2, '0') + ':' + String(Math.floor(m % 60)).padStart(2, '0');
  clock.textContent = t; slider.setAttribute('aria-valuetext', t); if (!fromSlider) slider.value = m;
  lookUp(); tellSky(); request();
}
/* The page opens at the real time there and keeps up with it until the slider is moved. */
let live = true;
const setLive = on => { live = on; $('#now').hidden = on; $('#when').textContent = on ? 'Time there now' : 'Time there'; };
const catchUp = () => { if (live) { const d = Math.floor((clockNow() - today()) / 6e4); if (d !== minutes || !above) setTime(d); } };
slider.oninput = () => { setLive(false); setTime(+slider.value, true); };
setInterval(catchUp, 5000);

/* ---- What is up there, in words ---- */
const GREEK = { α: 'Alpha', β: 'Beta', γ: 'Gamma', δ: 'Delta', ε: 'Epsilon', ζ: 'Zeta', η: 'Eta', θ: 'Theta', ι: 'Iota', κ: 'Kappa', λ: 'Lambda', μ: 'Mu', ν: 'Nu', ξ: 'Xi', ο: 'Omicron', π: 'Pi', ρ: 'Rho', σ: 'Sigma', τ: 'Tau', υ: 'Upsilon', φ: 'Phi', χ: 'Chi', ψ: 'Psi', ω: 'Omega' };
const WHERE = { And: 'Andromeda', Aur: 'Auriga', Boo: 'Boötes', Cam: 'Camelopardalis', Cas: 'Cassiopeia', Cep: 'Cepheus', CVn: 'Canes Venatici', Com: 'Coma Berenices', CrB: 'Corona Borealis', Cyg: 'Cygnus', Dra: 'Draco', Gem: 'Gemini', Her: 'Hercules', Lac: 'Lacerta', Leo: 'Leo', LMi: 'Leo Minor', Lyn: 'Lynx', Lyr: 'Lyra', Peg: 'Pegasus', Per: 'Perseus', Tau: 'Taurus', Tri: 'Triangulum', UMa: 'Ursa Major', UMi: 'Ursa Minor', Vul: 'Vulpecula' };
const side = az => ['north', 'north-east', 'east', 'south-east', 'south', 'south-west', 'west', 'north-west'][Math.round(az / 45) % 8];
const hhmm = ms => new Date(ms + IST + 3e4).toISOString().slice(11, 16);
function tellSky() {
  const { sun: s, moon: m } = above, t = sky.sunTimes(today(), CFG), up = above.ms > t.rise && above.ms < t.set;
  const phase = m.lit < .02 ? 'new' : m.lit > .98 ? 'full' : `${Math.round(m.lit * 100)}% lit`;
  $('#sun').textContent = (up ? `Sun ${Math.max(0, Math.round(s.alt))}° up in the ${side(s.az)}.` : `Sun ${Math.max(1, Math.round(-s.alt))}° below the horizon.`) + ` Sunrise ${hhmm(t.rise)}, sunset ${hhmm(t.set)}. ` + (m.alt > 0 ? `Moon ${Math.round(m.alt)}° up in the ${side(m.az)}, ${phase}.` : up ? '' : 'Moon not up.');
  if (/ to identify it\.$|, a star in /.test(readout.textContent)) readout.textContent = rest();
  tellAir();
}

/* ---- Weather: hourly model values for the peaks and the viewpoint. The page is complete without it. ---- */
let air = null;
const POINTS = [{ name: 'here', lat: CFG.lat, lon: CFG.lon, height: 2349 }, ...CFG.peaks];
function hourAt(name) {
  const h = air?.[POINTS.findIndex(p => p.name === name)]?.hourly, i = h ? h.time.indexOf(Math.floor((above.ms + IST) / 36e5) * 3600 - IST / 1e3) : -1;
  return i < 0 || h.temperature_2m[i] == null ? null : { temp: Math.round(h.temperature_2m[i]), cloud: Math.round(h.cloud_cover[i]), wind: Math.round(h.wind_speed_10m[i]) };
}
const degrees = t => (t < 0 ? '−' : '') + Math.abs(t) + ' °C';
const airAt = name => { const a = hourAt(name); return a ? ` About ${degrees(a.temp)} up there, wind ${a.wind} km/h.` : ''; };
function tellAir() {
  const top = hourAt('Nanda Devi'), here = hourAt('here'); $('#air').hidden = !top || !here;
  if (!top || !here) return;
  $('#air span').textContent = `Nanda Devi ${degrees(top.temp)}, wind ${top.wind} km/h, ${top.cloud}% cloud. Mukteshwar ${degrees(here.temp)}, ${here.cloud}% cloud.` + (Math.max(top.cloud, here.cloud) >= 70 ? ' Cloud may hide the peaks, so this is drawn clear.' : '');
}
async function fetchAir() {
  const q = k => POINTS.map(p => p[k]).join(',');
  try {
    const r = await fetch(`${flags.has('noair') ? 'https://localhost:1' : 'https://api.open-meteo.com'}/v1/forecast?latitude=${q('lat')}&longitude=${q('lon')}&elevation=${q('height')}&hourly=temperature_2m,cloud_cover,wind_speed_10m&timezone=Asia%2FKolkata&timeformat=unixtime&forecast_days=1`, { signal: AbortSignal.timeout(8000) });
    if (!r.ok) return;
    air = await r.json(); tellAir();
  } catch { /* no weather today */ }
}
$('#now').onclick = () => { setLive(true); catchUp(); slider.focus(); };

/* ---- Scroll ---- */
function scrollStory() {
  const intro = $('.intro'), copy = $('.cut-copy'), deck = $('.deck');
  gsap.registerPlugin(ScrollTrigger);
  document.documentElement.classList.add('pinned');
  ScrollTrigger.create({
    trigger: '.stage', start: 'top top', end: 'bottom bottom', scrub: true,
    onUpdate: s => {
      cut = smooth(.12, .86, s.progress) * .999;
      const a = 1 - smooth(.1, .24, s.progress), b = smooth(.6, .76, s.progress);
      for (const el of [intro, deck]) { el.style.opacity = a; el.style.visibility = a < .02 ? 'hidden' : 'visible'; }
      copy.style.opacity = b; copy.style.visibility = b < .02 ? 'hidden' : 'visible';
      request();
    },
  });
}
/* Same story without motion: the cross-section becomes an ordinary figure below the view. */
function stillStory() {
  const pr = T.prof, last = pr[pr.length - 1][0], far = T.peaks.find(p => p.name === T.target), low = pr.reduce((m, v) => v[1] < m[1] ? v : m);
  const x = d => d / last * 1000, y = h => 330 - h / 7800 * 290;
  const s = document.createElement('section'); s.className = 'band cut-static'; s.append(...$('.cut-copy').children);
  s.insertAdjacentHTML('beforeend', `<svg viewBox="0 0 1000 340" role="img" aria-label="Cross-section from Mukteshwar at ${metres(T.eye.h)}, down to ${metres(low[1])}, up to ${far.name} at ${metres(far.height)}, ${km(far.dist)} away"><path d="M0 340L${pr.map(([d, h]) => x(d).toFixed(1) + ' ' + y(h).toFixed(1)).join('L')}L1000 340Z" fill="#CFCDC5"/><path d="M${pr.map(([d, h]) => x(d).toFixed(1) + ' ' + y(h).toFixed(1)).join('L')}" fill="none" stroke="#17191A" stroke-width="1.5" vector-effect="non-scaling-stroke"/></svg><p>${metres(T.eye.h)} at Mukteshwar, ${metres(low[1])} in the lowest valley, ${metres(far.height)} at the top of ${far.name}, ${km(far.dist)} away.</p>`);
  $('.stage').after(s);
}
addEventListener('resize', request);
new IntersectionObserver(([e]) => { visible = e.isIntersecting; if (visible) request(); }).observe(view);
const bar = $('.bar'), solid = () => {
  bar.classList.toggle('solid', scrollY > $('.stage').offsetHeight - innerHeight * .6);
  bar.classList.toggle('on-dark', [...document.querySelectorAll('.dark')].some(e => { const b = e.getBoundingClientRect(); return b.top < 66 && b.bottom > 32; }));
};
addEventListener('scroll', solid, { passive: true }); solid();

/* ---- Demo loads only when asked ---- */
$('#load-demo').onclick = () => {
  const i = document.createElement('iframe'); i.src = 'https://utkarshjoshi.com/walls-demo/'; i.title = 'Clickable mock-up of the wallpaper app';
  $('#demo').replaceChildren(i); i.focus();
};

/* ---- Start ---- */
const glOK = !flags.has('nogl') && initGL(); if (!glOK) gl = null;
catchUp();
fetch(new URL('stars.json' + new URL(import.meta.url).search, import.meta.url)).then(r => r.json()).then(s => { stars = s; lookUp(); request(); }).catch(() => {});
$('#stretch').textContent = stretch(small).toFixed(1);
function received({ data }) {
  clearTimeout(waiting);
  if (data.type === 'started') return;
  if (data.type === 'progress') { readout.textContent = `Loading the mountains, ${Math.round(data.done / data.total * 100)}%`; return; }
  if (data.type === 'error') { console.warn(data.message); noView(); return; }
  T = data;
  if (gl) {
    texture(0, CFG.W, CFG.H, gl.RGBA16F, gl.RGBA, gl.HALF_FLOAT, data.g);
    texture(1, CFG.W, 1, gl.R32F, gl.RED, gl.FLOAT, data.sky);
    const n = data.sw * data.sh; // eight shadow directions, four to a texture
    for (const k of [0, 1]) { const px = new Uint8Array(n * 4); for (let i = 0; i < n; i++) for (let c = 0; c < 4; c++) px[i * 4 + c] = data.shade[(k * 4 + c) * n + i]; texture(2 + k, data.sw, data.sh, gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE, px); }
  }
  data.g = data.shade = null; window.__terrain = data; data.ms = Math.round(performance.now() - t0);
  addPeaks();
  const pr = data.prof, far = data.peaks.find(p => p.name === data.target);
  const summit = pr.reduce((m, v, i) => v[0] > far.dist - 4000 && v[1] > pr[m][1] ? i : m, 0);
  const low = pr.reduce((m, v, i) => v[1] < pr[m][1] ? i : m, 0);
  markEls = [[0, 'Mukteshwar', `${metres(data.eye.h)}, the viewpoint`, 14, 0], [low, 'Lowest valley', metres(pr[low][1]), -62, -50], [summit, far.name, `${metres(far.height)}, ${km(far.dist)} away`, 14, -72]].map(([i, n, t, dy, shift]) => {
    const el = document.createElement('span'); el.innerHTML = `<b>${n}</b>${t}`; markBox.append(el); return { el, i, dy, shift };
  });
  readout.textContent = rest(); glc.classList.add('ready');
  if (!calm.matches) { scrollStory(); solid(); } else stillStory();
  request(); fetchAir(); setInterval(fetchAir, 36e5);
}
const t0 = performance.now();
let waiting;
function noView() { readout.textContent = 'The elevation data did not load, so there is no view today. Everything below still works.'; }
/* The worker file itself can fail to arrive, which reports nothing useful, so try again before giving up. */
function start(tries) {
  const worker = new Worker(new URL('terrain-worker.js' + new URL(import.meta.url).search, import.meta.url));
  const again = () => { clearTimeout(waiting); worker.terminate(); if (T) return; tries > 1 ? start(tries - 1) : noView(); };
  worker.onmessage = received; worker.onerror = again;
  waiting = setTimeout(again, 20000);
  worker.postMessage(CFG);
}
start(3);
