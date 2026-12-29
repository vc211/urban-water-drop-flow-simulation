/* Scene, camera, input and game flow. The water itself is computed in sim.js, inside workers. */
{
'use strict';
const $ = i => document.getElementById(i), { LEVELS, END, LAND } = DropLevels, VE = 2.5, DEEP = 5;
const esc = s => String(s).replace(/[&<>"']/g, c => '&#' + c.charCodeAt(0) + ';');
const calm = matchMedia('(prefers-reduced-motion: reduce)').matches;
const store = { get() { try { return JSON.parse(localStorage.getItem('drop-journey') || '{}'); } catch { return {}; } }, set(o) { try { localStorage.setItem('drop-journey', JSON.stringify({ ...this.get(), ...o })); } catch { } } };
const ICON = { clean: 'M5 21h14M8 21l1-9h6l1 9M12 12V3M9 3h6', litter: 'M6 8h12l-1 13H7zM9 8V5h6v3', garden: 'M12 21v-9M12 12c0-5 3-8 8-8 0 5-3 8-8 8M12 15c0-4-3-6-7-6 0 4 3 6 7 6', pit: 'M4 7c0-4 16-4 16 0s-16 4-16 0v10c0 4 16 4 16 0V7', pave: 'M3 3h8v8H3zM13 13h8v8h-8zM13 3h8v8h-8zM3 13h8v8H3z', wall: 'M3 6h18v12H3zM3 12h18M9 6v6M15 12v6', bump: 'M2 17c4 0 5-7 10-7s6 7 10 7z', object: 'M3 19l4-8 5-3 6 4 3 7z', drop: 'M12 3c4 6 6 8 6 11a6 6 0 0 1-12 0c0-3 2-5 6-11z' };
const TOOL = { drop: ['Drop', 'Tap where the drop should land.'], clean: ['Clear inlet', 'Tap a pink, litter-choked inlet to clear it.'], litter: ['Litter', 'Tap an inlet to choke it with litter.'], bump: ['Speed breaker', 'Tap a street. It is laid across, 10 cm high.'],
  object: ['Rubble', 'Tap to drop a rubble pile. Water has to go around it.'], wall: ['Wall', 'Tap beside a building. The wall lines up with that side.'], garden: ['Rain garden', 'Tap open ground or a street edge. Soaks slowly, holds a lot.'], pit: ['Recharge pit', 'Tap to dig a pit that sends water underground.'], pave: ['Soaking paving', 'Tap a street to lay paving that lets water through.'] };
ICON.inlet = 'M4 5h16v14H4zM8 5v14M12 5v14M16 5v14'; ICON.home = 'M3 12l9-8 9 8M6 10v10h12V10M10 20v-6h4v6'; ICON.lake = 'M3 9c3-3 6 3 9 0s6 3 9 0M3 15c3-3 6 3 9 0s6 3 9 0'; ICON.storm = 'M3 5h4v13h10V5h4M9 11h6'; ICON.natural = 'M9 3c-5 5 5 7 0 18M16 3c-5 5 5 7 0 18'; ICON.covered = 'M3 7h18M3 15h4M10 15h4M17 15h4'; ICON.survey = 'M8 3c0 6 6 6 6 12v6M4 3c0 6 6 6 6 12v6'; ICON.line = 'M7 3l2 4M11 10l2 4M15 17l2 4';
const NATURAL_COLOUR = '#1f7a4d', STORM_COLOUR = '#464e4a', COVERED_COLOUR = '#e6efe9';       // also the colours of the drains on the ground
/* What each icon on the map means. Same icons as the toolbar: [name, meaning, badge colour, icon colour]. */
const KEY = {
  drop: ['Your drop', 'Where it lands, then where it is now', '#25b9f0', '#06263a'],
  natural: ['Natural drain', 'A stream with an earth bed. Slower, and some water soaks in', NATURAL_COLOUR, '#ffffff'],
  storm: ['Storm water drain', 'A built channel. Carries water away fast', STORM_COLOUR, '#ffffff'],
  covered: ['Covered drain', 'Runs underground along the dashed line, between the dots', COVERED_COLOUR, '#26302c'],
  home: ['Marked home', 'The home to keep dry', '#ff4f8b', '#2b0013'],
  litter: ['Blocked inlet', 'Choked with litter, so water stays on the street', '#ff4f8b', '#2b0013'],
  inlet: ['Open inlet', 'Takes street water down to a drain', '#0b5c86', '#ffffff'],
  clean: ['Cleared inlet', 'You cleared this one, so it takes water again', '#c9f26b', '#1d3300'],
  bump: ['Speed breaker', 'Holds water back until it is 10 cm deep', '#ffd23f', '#33270a'],
  object: ['Rubble', 'Solid. Water has to go around it', '#d9c3b4', '#33211a'],
  wall: ['Wall', 'Blocks water up to 60 cm and turns it aside', '#ffffff', '#33211a'],
  garden: ['Rain garden', 'Holds water and soaks it in slowly', '#7fdc86', '#0b3312'],
  pit: ['Recharge pit', 'Sends water underground quickly', '#b9a5ff', '#1e1147'],
  pave: ['Soaking paving', 'Lets some water through the street', '#f2b880', '#3a1d05'],
  lake: ['Old lake', 'Challaghatta Tank, from official records', '#8fdcf2', '#06263a'],
  survey: ['Official drain, surveyed', 'A guide only. It may differ from the ground', '#ffd23f', '#33270a'],
  line: ['Official drain, not surveyed', 'The strip beside a mapped line. A guide only', '#5a4300', '#ffd23f'],
};
const svg = t => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round" stroke-linecap="round" aria-hidden="true"><path d="${ICON[t]}"/></svg>`;
const GUESS = { drain: 'Into a drain', leave: 'Out of the area', pond: 'Stuck in a puddle', soak: 'Into the soil', home: 'At a doorstep' };
const WHY = { land: 'Splash. The drop joins the water already running here.', inlet: 'Down the inlet. It is now in the pipe to the nearest drain.', tunnel: 'In a covered drain, under the ground.', bridge: 'Under a road. The drain passes below it.', mouth: 'Out of the covered drain and back in the open.', outfall: 'Out of the pipe and into the open drain.', drain: 'In a storm water drain, heading for Bellandur Lake.', natural: 'In a natural drain. The rough earth bed slows it, and some water soaks in.', garden: 'In a rain garden. Plants slow it and the soil drinks.', pave: 'On soaking paving. Some water slips through the gaps.', pit: 'In a recharge pit, on its way to groundwater.',
  held: 'Held behind the crest. It waits for the water to rise.', over: 'The water is higher than the crest. Over it goes.', wall: 'A solid object blocks the way, so the water slides along it.', film: 'A thin film. Friction with the ground holds it back.', pool: 'Water is pooling here. The drop has to wait its turn.', fast: 'Speeding up: steeper ground or deeper water.', slow: 'Slowing down: flatter ground or rougher surface.', run: 'Running steadily downhill.' };
const ENDS = { lake: ['The drop reached the lake', 'leave'], edge: ['The drop flowed on towards Bellandur Lake', 'leave'], soak: ['The drop soaked into the ground', 'soak'], pond: ['The drop is stuck in a puddle', 'pond'], home: ['The drop is standing at someone’s doorstep', 'home'], time: ['After 45 minutes the drop was still on its way', 'leave'] };
const SURF = ['open ground', 'street', 'grass', 'storm water drain', 'lake', 'roof', 'rain garden', 'recharge pit', 'soaking paving', 'natural drain'];
const DRAIN = 3, NATURAL = 9, isDrain = s => s === DRAIN || s === NATURAL;

let map, scenery, L, phase = 'menu', items = [], tool = 'drop', guess = null, base = null, mine = null, basePeak = null, dropAt = null, inlets = [], story = [], path = [], win = null, playing = false, showPeak = false, speedX = 20, following = true, entered = new Set(), home = null;
const half = () => map.n * map.dx / 2;

/* ---------- terrain helpers ---------- */
const zAt = (x, y) => { const n = map.n, fx = Math.min(n - 1.001, Math.max(0, x / map.dx - .5)), fy = Math.min(n - 1.001, Math.max(0, y / map.dx - .5)), a = fx | 0, b = fy | 0, u = fx - a, v = fy - b, z = map.z, i = b * n + a; return (z[i] * (1 - u) + z[i + 1] * u) * (1 - v) + (z[i + n] * (1 - u) + z[i + n + 1] * u) * v; };
const cellAt = (x, y) => Math.min(map.n - 1, Math.max(0, y / map.dx | 0)) * map.n + Math.min(map.n - 1, Math.max(0, x / map.dx | 0));
const pos = (x, y, up = 0) => new THREE.Vector3(x - half(), zAt(x, y) * VE + up, y - half());
const bytes = s => Uint8Array.from(atob(s), c => c.charCodeAt(0)).buffer;
const rle = ([v, c], T, N) => { v = new T(bytes(v)); c = new Uint32Array(bytes(c)); const o = new T(N); let k = 0; for (let i = 0; i < v.length; i++) { o.fill(v[i], k, k + c[i]); k += c[i]; } return o; };
let seed = 11; const rnd = () => (seed = seed * 16807 % 2147483647) / 2147483647;

/* ---------- renderer ---------- */
const renderer = new THREE.WebGLRenderer({ canvas: $('c'), antialias: true, powerPreference: 'high-performance' }), scene = new THREE.Scene(), camera = new THREE.PerspectiveCamera(45, 1, 2, 6000);
renderer.outputEncoding = THREE.sRGBEncoding; scene.background = new THREE.Color('#8fc3b6'); scene.fog = new THREE.Fog('#8fc3b6', 900, 2600);
scene.add(new THREE.HemisphereLight('#e9fff6', '#a5715a', .85)); const sun = new THREE.DirectionalLight('#fff0d8', .75); sun.position.set(-600, 900, -400); scene.add(sun);
const cam = { x: 0, y: 0, d: 900, a: .5, e: .75, tx: 0, ty: 0, td: 900, ta: .5, te: .75 };
const size = () => { const w = innerWidth, h = innerHeight; renderer.setPixelRatio(Math.min(devicePixelRatio, w < 700 ? 1.5 : 2)); renderer.setSize(w, h, false); camera.aspect = w / h; camera.updateProjectionMatrix(); };
addEventListener('resize', size); size();
const lam = o => new THREE.MeshLambertMaterial(o), mesh = (g, m) => { const o = new THREE.Mesh(g, m); scene.add(o); return o; };

let ground, near, water, rain, tracers, dropObj, ring, trail, decor = new THREE.Group(), marks = new THREE.Group(), texture, sheet, localTexture; scene.add(decor);
const topScene = new THREE.Scene(); topScene.add(new THREE.HemisphereLight('#ffffff', '#8fb9c4', 1), marks); renderer.autoClear = false;      // drawn over the buildings, so lanes never hide the drop
function paint() {
  const S = Math.min(2664, renderer.capabilities.maxTextureSize), c = document.createElement('canvas'); c.width = c.height = S; const g = c.getContext('2d'), n = map.n, k = S / n, m = k / map.dx;
  const t = document.createElement('canvas'); t.width = t.height = n; const tg = t.getContext('2d'), im = tg.createImageData(n, n), col = [[196, 122, 84], [120, 112, 112], [104, 158, 78], [92, 86, 78], [60, 130, 140], [178, 128, 100]];
  for (let i = 0; i < n * n; i++) { const s = map.surf[i], j = (rnd() - .5) * 14 + 9 * Math.sin(i % n / 17) * Math.cos(i / n / 23), q = col[s === 1 ? 0 : s === NATURAL ? DRAIN : s]; im.data.set([q[0] + j, q[1] + j, q[2] + j, 255], i * 4); }
  tg.putImageData(im, 0, 0); g.drawImage(t, 0, 0, S, S); g.lineJoin = g.lineCap = 'round';
  paintAirfield(g, m);
  const lines = (w, style, f = () => true, dash = []) => { g.strokeStyle = style; g.setLineDash(dash); for (const r of scenery.roads) { if (!f(r)) continue; g.lineWidth = w(r[0]) * m; g.beginPath(); for (let i = 2; i < r.length; i += 2) g.lineTo(r[i] * m, r[i + 1] * m); g.stroke(); } };
  lines(w => w + 2.4, '#cbb49a'); lines(w => w, '#5d5a60'); g.lineCap = 'butt'; lines(() => .35, '#e9e2cf', r => r[0] >= 9, [4 * m, 5 * m]);
  // drains are drawn last, so that roads do not hide them
  const e = document.createElement('canvas'); e.width = e.height = n; const eg = e.getContext('2d'), ei = eg.createImageData(n, n), rgb = h => [1, 3, 5].map(i => parseInt(h.slice(i, i + 2), 16)), paints = { [DRAIN]: [...rgb(STORM_COLOUR), 255], [NATURAL]: [...rgb(NATURAL_COLOUR), 255] }; for (let i = 0; i < n * n; i++) if (isDrain(map.surf[i])) ei.data.set(paints[map.surf[i]], i * 4); eg.putImageData(ei, 0, 0); g.imageSmoothingEnabled = false; g.drawImage(e, 0, 0, S, S);
  // covered drains: a dashed line on the ground above them, and a dot at each open mouth
  for (const t of map.tunnels) if (!t.road) {
    const p = t.line, own = [p[0], p[1]]; let far = 0;         // stop where it joins another covered drain, which draws the rest
    for (let i = 2; i < p.length && far < t.own - 1; i += 2) { far += Math.hypot(p[i] - p[i - 2], p[i + 1] - p[i - 1]); own.push(p[i], p[i + 1]); }
    for (const [style, wide] of [[COVERED_COLOUR, 3.4], [STORM_COLOUR, 1.8]]) {
      g.strokeStyle = g.fillStyle = style; g.lineWidth = wide * m; g.setLineDash([7 * m, 5 * m]); g.beginPath(); for (let i = 0; i < own.length; i += 2) g.lineTo(own[i] * m, own[i + 1] * m); g.stroke();
      const dot = (x, y) => { g.beginPath(); g.arc(x * m, y * m, wide * m, 0, 7); g.fill(); }; if (t.into.length) dot(own[0], own[1]); if (t.own === t.length) dot(...own.slice(-2));
    }
  }
  g.setLineDash([]); sheet = c; texture = asTexture(c);
}
/* Runway, taxiways and aprons. For show only: the water treats them as the ground they lie on. */
function paintAirfield(g, m, plain) {
  const trace = a => { g.beginPath(); for (let i = 2; i < a.length; i += 2) g.lineTo(a[i] * m, a[i + 1] * m); }, stroke = (a, w, style, dash = []) => { g.strokeStyle = style; g.lineWidth = w * m; g.setLineDash(dash.map(v => v * m)); trace(a); g.stroke(); };
  g.save(); g.lineCap = 'butt'; g.lineJoin = 'round';
  for (const a of map.airfield) if (a[0] === 'apron') { trace(a); g.fillStyle = plain || '#a39f98'; g.fill(); } else stroke(a, a[1], plain || (a[0] === 'runway' ? '#4b4a50' : '#7d7a7c'));
  if (!plain) for (const a of map.airfield) if (a[0] === 'taxiway') stroke(a, .8, '#f0c93a'); else if (a[0] === 'runway') { stroke(a, a[1] - 3, '#f4f1e6'); stroke(a, a[1] - 5, '#4b4a50'); stroke(a, 1.4, '#f4f1e6', [30, 20]); }
  g.restore();
}
function airfieldCells() {                      // 1 where a grid cell is paved, so that no tree stands on it
  const n = map.n, c = document.createElement('canvas'); c.width = c.height = n; const g = c.getContext('2d'); paintAirfield(g, 1 / map.dx, '#fff'); return g.getImageData(0, 0, n, n).data.filter((_, i) => i % 4 === 3);
}
const asTexture = c => { const t = new THREE.CanvasTexture(c); t.encoding = THREE.sRGBEncoding; t.anisotropy = 8; t.flipY = false; return t; };

/* ---------- local records: the old lake, wards and official drains. Information only; the water does not use them ---------- */
let local = null, official = null, localOn = !!store.get().local;
function paintLocal() {                         // the same ground picture, with the records drawn on top
  const c = document.createElement('canvas'); c.width = c.height = sheet.width; const g = c.getContext('2d'), m = sheet.width / (map.n * map.dx); g.drawImage(sheet, 0, 0); g.lineJoin = 'round';
  const draw = (rings, fill, edge, width, dash = []) => { g.beginPath(); for (const r of rings) { for (let i = 0; i < r.length; i += 2) g[i ? 'lineTo' : 'moveTo'](r[i] * m, r[i + 1] * m); g.closePath(); } g.fillStyle = fill; g.fill('evenodd'); g.strokeStyle = edge; g.lineWidth = width * m; g.setLineDash(dash.map(v => v * m)); g.stroke(); };
  draw(local.lake.rings, '#8fdcf255', '#d5f6ff', 3, [14, 9]);
  if (official) { draw(official.unsurveyed, '#ffd23f30', '#ffd23f', 1.2, [6, 5]); draw(official.surveyed, '#ffd23fb0', '#fff1b8', 1.6); }
  return asTexture(c);
}
const groundPicture = () => localOn && local ? localTexture ||= paintLocal() : texture;
function setLocal() { $('lc').hidden = !local; $('lc').setAttribute('aria-pressed', localOn); for (const o of [ground, near]) if (o) o.material.map = groundPicture(); }
const within = (rings, x, y) => { let on = false; for (const r of rings) for (let i = 0, j = r.length - 2; i < r.length; j = i, i += 2) if ((r[i + 1] > y) !== (r[j + 1] > y) && x < (r[j] - r[i]) * (y - r[i + 1]) / (r[j + 1] - r[i + 1]) + r[i]) on = !on; return on; };
const wardAt = (x, y) => local?.wards.find(w => within(w.rings, x, y));
function aboutLocal() {
  const w = local.groundwater, link = (url, text) => `<a href="${esc(url)}" target="_blank" rel="noopener">${esc(text)}</a>`, credit = o => `${esc(o.what)}: ${link(o.url, o.source)} (${esc(o.licence)}).`;
  $('aLocal').innerHTML = `<p><b>Local records.</b> The game can show the outline of ${esc(local.lake.name)}, a ${local.lake.area_ha} hectare lake in official records. Much of it is a golf course today. ${official ? 'It can also show the official drain map. That map is a guide only: some of its drains cross the airport runway, and many differ from the drains in this game. Do not use it to decide anything about a plot.' : ''} The water simulation does not use these records.</p>
  <p><b>Groundwater.</b> ${esc(w.unit)} was rated “${esc(w.status)}” in ${w.assessment}: ${Math.round(w.stage_pct)}% of the yearly available groundwater was drawn (${w.extraction.toLocaleString('en-IN')} drawn against ${w.available.toLocaleString('en-IN')} available, in the units of the assessment). Newer assessments exist.</p>
  <p class="small">${local.credits.map(credit).join(' ')}${official ? ` ${credit({ ...official, what: 'Official drains' })}` : ''}</p>`; $('aLocal').hidden = false;
}
async function loadLocal() {                    // optional: the game works without either file
  const get = async f => { try { const r = await fetch(f); return r.ok ? await r.json() : null; } catch { return null; } };
  const [a, b] = await Promise.all([get('data/local.json'), get('data/drains_kgis.json')]); if (!a) return;
  local = a; official = b; setLocal(); aboutLocal(); if (L) drawKey(!$('cam').hidden && $('over').hidden);
}
function grid(x0, y0, w, h, step, sink) {        // vertices at cell centres
  const W = Math.floor((w - 1) / step) + 1, H = Math.floor((h - 1) / step) + 1, p = new Float32Array(W * H * 3), uv = new Float32Array(W * H * 2), ix = new Uint32Array((W - 1) * (H - 1) * 6); let k = 0;
  for (let b = 0; b < H; b++) for (let a = 0; a < W; a++) { const X = x0 + a * step, Y = y0 + b * step, i = b * W + a; p[i * 3] = (X + .5) * map.dx - half(); p[i * 3 + 1] = map.z[Y * map.n + X] * VE - (sink && sink(X, Y) ? 14 : 0); p[i * 3 + 2] = (Y + .5) * map.dx - half(); uv[i * 2] = (X + .5) / map.n; uv[i * 2 + 1] = (Y + .5) / map.n;
    if (a < W - 1 && b < H - 1) { ix.set([i, i + W, i + 1, i + 1, i + W, i + W + 1], k); k += 6; } }
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(p, 3)); g.setAttribute('uv', new THREE.BufferAttribute(uv, 2)); g.setIndex(new THREE.BufferAttribute(ix, 1)); g.computeVertexNormals(); return g;
}
function buildings() {
  const P = [], C = [], A = [], tint = ['#f2c9a1', '#f6e3b4', '#e9a48e', '#a9d3c4', '#f4b9c4', '#efe9dc', '#c7d98f', '#d9b8dd'].map(c => new THREE.Color(c).convertSRGBToLinear()), v2 = (x, y) => new THREE.Vector2(x, y);
  scenery.buildings.forEach((b, id) => {
    const pts = []; for (let i = 1; i < b.length; i += 2) pts.push(v2(b[i] / 10, b[i + 1] / 10)); if (pts.length < 3) return; if (THREE.ShapeUtils.area(pts) < 0) pts.reverse();
    let lo = 1e9; for (const p of pts) lo = Math.min(lo, zAt(p.x, p.y)); const y0 = lo * VE - 2, y1 = lo * VE + b[0] * 1.15, me = home === id + 1, mid = pts.reduce((s, p) => [s[0] + p.x / pts.length, s[1] + p.y / pts.length], [0, 0]), c = me ? new THREE.Color('#ff4f8b').convertSRGBToLinear() : tint[(id * 7 + (id >> 3)) % tint.length], H = half();
    const put = (x, y, z, s) => { P.push(x - H, y, z - H); A.push(mid[0] - H, y0, mid[1] - H); C.push(c.r * s, c.g * s, c.b * s); };
    for (let i = 0; i < pts.length; i++) { const a = pts[i], q = pts[(i + 1) % pts.length], s = .55 + .3 * Math.abs((q.y - a.y) / (a.distanceTo(q) || 1)); for (const [p, y] of [[a, y0], [a, y1], [q, y0], [q, y0], [a, y1], [q, y1]]) put(p.x, y, p.y, y === y0 ? s * .72 : s); }
    for (const f of THREE.ShapeUtils.triangulateShape(pts, [])) for (const j of [f[0], f[2], f[1]]) put(pts[j].x, y1, pts[j].y, 1);
  });
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(P, 3)); g.setAttribute('color', new THREE.Float32BufferAttribute(C, 3)); g.setAttribute('foot', new THREE.Float32BufferAttribute(A, 3)); return g;
}
/* Buildings close to the drop sink to a low footprint, so the street it is really on stays in view. */
const cut = { value: new THREE.Vector3(0, 0, 0) }, walls = new THREE.MeshBasicMaterial({ vertexColors: true, side: THREE.DoubleSide });
walls.onBeforeCompile = s => { s.uniforms.cut = cut; s.vertexShader = 'attribute vec3 foot;uniform vec3 cut;\n' + s.vertexShader.replace('#include <begin_vertex>', `#include <begin_vertex>
  float low = cut.z * (1. - smoothstep(55., 120., distance(foot.xz, cut.xy))); transformed.y = mix(transformed.y, min(transformed.y, foot.y + 3.6), low);`); };
let bmesh; function drawBuildings() { if (bmesh) { scene.remove(bmesh); bmesh.geometry.dispose(); } bmesh = mesh(buildings(), walls); }
function trees() {
  const at = [], paved = airfieldCells(); for (let k = 0; k < 60000 && at.length < 1700; k++) { const i = rnd() * map.n * map.n | 0, s = map.surf[i]; if (!paved[i] && ((s === 2 && rnd() < .3) || (s === 0 && rnd() < .12))) at.push(i); }
  const crown = new THREE.InstancedMesh(new THREE.IcosahedronGeometry(1, 1), lam({ color: '#fff', flatShading: true }), at.length), trunk = new THREE.InstancedMesh(new THREE.CylinderGeometry(.25, .35, 1, 5), lam({ color: '#6b4a36' }), at.length), M = new THREE.Matrix4(), c = new THREE.Color();
  at.forEach((i, k) => { const x = (i % map.n + .5) * map.dx, y = ((i / map.n | 0) + .5) * map.dx, r = 2 + rnd() * 2.6, p = pos(x, y); M.makeScale(r, r * .85, r).setPosition(p.x, p.y + r * 1.5, p.z); crown.setMatrixAt(k, M); M.makeScale(1, r * 1.3, 1).setPosition(p.x, p.y + r * .6, p.z); trunk.setMatrixAt(k, M); crown.setColorAt(k, c.set(rnd() < .1 ? '#c58ad8' : rnd() < .5 ? '#3f8a4c' : '#5fa04a')); });
  scene.add(crown, trunk);
}
/* Water: one vertex per simulation cell, lifted by the computed depth. */
function setWindow(w) {
  win = w; for (const o of [near, water]) if (o) { scene.remove(o); o.geometry.dispose(); }
  if (water) water.material.uniforms.d.value.dispose();
  const [x, y, W, H] = w, inside = (a, b) => a > x + 1 && b > y + 1 && a < x + W - 3 && b < y + H - 3;
  if (ground) { scene.remove(ground); ground.geometry.dispose(); } ground = mesh(grid(0, 0, map.n, map.n, 2, inside), lam({ map: groundPicture() })); near = mesh(grid(x, y, W, H, 1), lam({ map: groundPicture() }));
  const g = near.geometry.clone(), uv = g.attributes.uv.array; for (let i = 0; i < W * H; i++) { uv[i * 2] = (i % W + .5) / W; uv[i * 2 + 1] = ((i / W | 0) + .5) / H; }
  const t = new THREE.DataTexture(new Float32Array(W * H), W, H, THREE.RedFormat, THREE.FloatType); t.needsUpdate = true;
  water = mesh(g, new THREE.ShaderMaterial({ transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2, uniforms: { d: { value: t }, time: { value: 0 }, px: { value: new THREE.Vector2(1 / W, 1 / H) } },
    vertexShader: `uniform sampler2D d;uniform vec2 px;varying float h;varying vec2 q;varying vec3 n;void main(){h=texture2D(d,uv).r;q=position.xz;vec3 p=position;p.y+=h*${DEEP.toFixed(1)}+.12;float a=texture2D(d,uv+vec2(px.x,0.)).r,b=texture2D(d,uv+vec2(0.,px.y)).r;n=normalize(vec3((h-a)*4.,1.,(h-b)*4.)+normal*.6);gl_Position=projectionMatrix*modelViewMatrix*vec4(p,1.);}`,
    fragmentShader: `uniform float time;varying float h;varying vec2 q;varying vec3 n;void main(){if(h<.006)discard;float w=sin(q.x*.9+time*2.1)*sin(q.y*1.1-time*1.7)+sin((q.x+q.y)*.47+time*1.3);vec3 c=mix(vec3(.36,.86,.93),vec3(.02,.33,.62),smoothstep(.02,.4,h));c+=.05*w+.18*pow(max(dot(normalize(n),normalize(vec3(-.5,.8,-.3))),0.),12.);gl_FragColor=vec4(c,mix(.18,.9,smoothstep(.006,.12,h)));}` })); water.renderOrder = 1;
}
const setDepth = d => { const t = water.material.uniforms.d.value; t.image.data.set(d); t.needsUpdate = true; };

/* Short streaks carried by the computed velocity show which way the water runs. */
const NT = 1400, tr = { x: new Float32Array(NT), y: new Float32Array(NT), life: new Float32Array(NT) }; let flow = null;
function props() {
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(NT * 6), 3)); tracers = new THREE.LineSegments(g, new THREE.LineBasicMaterial({ color: '#fff', transparent: true, opacity: .75 })); tracers.frustumCulled = false; tracers.renderOrder = 2; scene.add(tracers);
  const r = new Float32Array(900 * 6); for (let i = 0; i < 900; i++) { const x = (rnd() - .5) * 420, y = rnd() * 260, z = (rnd() - .5) * 420; r.set([x, y, z, x + .8, y + 7, z], i * 6); } const rg = new THREE.BufferGeometry(); rg.setAttribute('position', new THREE.BufferAttribute(r, 3)); rain = new THREE.LineSegments(rg, new THREE.LineBasicMaterial({ color: '#eafff9', transparent: true, opacity: .35 })); rain.visible = false; scene.add(rain);
  dropObj = new THREE.Group(); const prof = []; for (let i = 0; i <= 24; i++) { const t = i / 24 * Math.PI, r2 = Math.sin(t) * (t > Math.PI / 2 ? Math.sin(t) ** .35 * (1 - .28 * (t / Math.PI - .5)) : 1); prof.push(new THREE.Vector2(Math.max(0, r2 * 2.6), -Math.cos(t) * 2.6 * (t > Math.PI / 2 ? 1.65 : 1))); }
  const skin = new THREE.MeshPhongMaterial({ color: '#25b9f0', emissive: '#0a5f92', shininess: 140, specular: '#ffffff' }), body = new THREE.Mesh(new THREE.LatheGeometry(prof, 28), skin); dropObj.add(body);
  const face = new THREE.Group(), white = new THREE.MeshBasicMaterial({ color: '#fff' }), dark = new THREE.MeshBasicMaterial({ color: '#0c2b3a' }), ball = (r2, m, x, y, z) => { const o = new THREE.Mesh(new THREE.SphereGeometry(r2, 14, 10), m); o.position.set(x, y, z); face.add(o); };
  for (const s of [-1, 1]) { ball(.62, white, s * .85, .35, 2.15); ball(.32, dark, s * .85, .35, 2.65); } const mouth = new THREE.Mesh(new THREE.TorusGeometry(.5, .11, 6, 14, Math.PI), dark); mouth.rotation.z = Math.PI; mouth.position.set(0, -.55, 2.45); face.add(mouth); dropObj.add(face); dropObj.face = face;
  const lamp = new THREE.DirectionalLight('#fff', .8); lamp.position.set(-1, 2, 1); topScene.add(lamp); dropObj.visible = false; topScene.add(dropObj);
  ring = mesh(new THREE.RingGeometry(4.2, 5.4, 40).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ color: '#ff4f8b', depthTest: false, transparent: true, opacity: .9 })); ring.renderOrder = 6; ring.visible = false;
  const tg = new THREE.BufferGeometry(); tg.setAttribute('position', new THREE.BufferAttribute(new Float32Array(6000 * 3), 3)); trail = new THREE.Line(tg, new THREE.LineBasicMaterial({ color: '#ff4f8b' })); trail.frustumCulled = false; trail.renderOrder = 4; scene.add(trail);
}
function moveTracers(dt) {
  const p = tracers.geometry.attributes.position.array, on = !!flow && phase === 'run'; tracers.visible = on; if (!on) return; const [x0, y0, W, H] = win, m = map.dx, R = Math.min(320, cam.d * .8);
  for (let i = 0; i < NT; i++) {
    if ((tr.life[i] -= dt) < 0) { let k = 0; do { tr.x[i] = cam.x + (Math.random() - .5) * 2 * R; tr.y[i] = cam.y + (Math.random() - .5) * 2 * R; const a = (tr.x[i] / m | 0) - x0, b = (tr.y[i] / m | 0) - y0; if (a >= 0 && b >= 0 && a < W && b < H && flow.d[b * W + a] > .02) break; } while (++k < 6); tr.life[i] = .6 + Math.random() * 1.6; }
    const a = (tr.x[i] / m | 0) - x0, b = (tr.y[i] / m | 0) - y0, j = b * W + a, ok = a >= 0 && b >= 0 && a < W && b < H && flow.d[j] > .012, u = ok ? flow.u[j] / 40 : 0, v = ok ? flow.v[j] / 40 : 0; if (!ok) tr.life[i] = Math.min(tr.life[i], .05);
    if (playing) { tr.x[i] += u * dt * 9; tr.y[i] += v * dt * 9; } const h = ok ? zAt(tr.x[i], tr.y[i]) * VE + flow.d[j] * DEEP + .4 : -99, X = tr.x[i] - half(), Z = tr.y[i] - half(); p.set([X, h, Z, X - u * 4.5, h, Z - v * 4.5], i * 6);
  }
  tracers.geometry.attributes.position.needsUpdate = true;
}

/* ---------- icon badges: they face the camera and keep the same size on screen ---------- */
const badges = new THREE.Group(), badgeLooks = {}; topScene.add(badges);
function badgeLook(type) {
  if (badgeLooks[type]) return badgeLooks[type];
  const c = document.createElement('canvas'), g = c.getContext('2d'), [, , back, ink] = KEY[type]; c.width = c.height = 128;
  g.beginPath(); g.arc(64, 64, 58, 0, 2 * Math.PI); g.fillStyle = back; g.fill(); g.lineWidth = 7; g.strokeStyle = '#0c3b3a'; g.stroke();
  g.translate(25, 25); g.scale(3.25, 3.25); g.lineWidth = 2.2; g.lineJoin = g.lineCap = 'round'; g.strokeStyle = ink; g.stroke(new Path2D(ICON[type]));
  const map = new THREE.CanvasTexture(c); map.encoding = THREE.sRGBEncoding;
  return badgeLooks[type] = new THREE.SpriteMaterial({ map, sizeAttenuation: false, depthWrite: false, fog: false });
}
function badge(type, x, y, up, px) {             // px: size on screen
  const s = new THREE.Sprite(badgeLook(type)); s.position.copy(pos(x, y, up)); s.userData.px = px; s.renderOrder = 5; fitBadge(s); return s;
}
function fitBadge(s) { s.scale.setScalar(s.userData.px / innerHeight * 2 * Math.tan(camera.fov * Math.PI / 360)); }
addEventListener('resize', () => { for (const g of [badges, marks]) for (const s of g.children) if (s.isSprite) fitBadge(s); });

/* ---------- things placed on the map ---------- */
function drawItem(o) {
  const g = new THREE.Group(), add = (geo, color, x = 0, y = 0, z = 0) => { const q = new THREE.Mesh(geo, lam({ color, flatShading: true })); q.position.set(x, y, z); g.add(q); return q; }, lie = r => { g.rotation.y = -r; };
  if (o.type === 'bump') { const n = Math.max(3, Math.round(o.len / 1.4)); for (let i = 0; i < n; i++) { const q = add(new THREE.CylinderGeometry(1.7, 1.7, o.len / n, 14), i % 2 ? '#26262b' : '#ffd23f', (i + .5) * o.len / n - o.len / 2, -.7); q.rotation.z = Math.PI / 2; } lie(o.ang); }
  if (o.type === 'wall') { add(new THREE.BoxGeometry(o.len, 3.4, .9), '#e8e3da', 0, 1.2); add(new THREE.BoxGeometry(o.len + .5, .5, 1.4), '#ff4f8b', 0, 3); lie(o.ang); }
  if (o.type === 'object') for (let i = 0; i < 7; i++) add(new THREE.DodecahedronGeometry(1 + (i * 37 % 10) / 14), ['#8d7f78', '#b5654a', '#a59a92'][i % 3], Math.cos(i * 2.4) * 1.3, .7 + (i % 3) * .55, Math.sin(i * 2.4) * 1.3);
  if (o.type === 'garden') { add(new THREE.CylinderGeometry(5, 5.2, .7, 9), '#6b4a36', 0, .1); for (let i = 0; i < 16; i++) { const r = 4 * Math.sqrt((i + .5) / 16), a = i * 2.4; add(new THREE.ConeGeometry(.7, 2.2 + i % 3 * .6, 5), i % 4 ? '#4fa457' : '#ff7eb0', Math.cos(a) * r, 1.3, Math.sin(a) * r); } }
  if (o.type === 'pit') { add(new THREE.TorusGeometry(2, .5, 8, 22), '#e8e3da', 0, .7).rotation.x = Math.PI / 2; add(new THREE.CylinderGeometry(1.8, 1.8, .3, 20), '#123b47', 0, .4); }
  if (o.type === 'pave') for (let a = -2; a <= 2; a++) for (let b = -2; b <= 2; b++) add(new THREE.BoxGeometry(2.6, .35, 2.6), (a + b) % 2 ? '#cfd8b4' : '#b9c795', a * 3, .1, b * 3);
  g.position.copy(pos(o.x, o.y, .2)); if (o.type === 'pave') { const e = 5, sx = Math.atan((zAt(o.x + e, o.y) - zAt(o.x - e, o.y)) * VE / (2 * e)), sy = Math.atan((zAt(o.x, o.y + e) - zAt(o.x, o.y - e)) * VE / (2 * e)); g.rotation.set(-sy, 0, sx); } decor.add(g); badges.add(badge(o.type, o.x, o.y, 11, 36)); return g;
}
function drawMarks() {
  marks.clear(); (phase === 'plan' ? topScene : scene).add(marks);        // on top only while planning
  if (!L || !win) return; const [x, y, w, h] = win, list = inlets.filter(k => k.x > x * 3 + 3 && k.y > y * 3 + 3 && k.x < (x + w - 1) * 3 && k.y < (y + h - 1) * 3);
  const make = (l, geo, color, up) => { const m = new THREE.InstancedMesh(geo, lam({ color, flatShading: true }), l.length), M = new THREE.Matrix4(); l.forEach((k, i) => { const p = pos(k.x, k.y, up); m.setMatrixAt(i, M.makeTranslation(p.x, p.y, p.z)); }); marks.add(m); };
  const bad = list.filter(k => k.clog > .5), ok = list.filter(k => k.clog <= .5); make(ok, new THREE.BoxGeometry(3.6, .5, 3.6), '#134e4a', .2); make(ok, new THREE.BoxGeometry(2.6, .7, .7), '#4fd8ee', .3);
  make(bad, new THREE.BoxGeometry(4.4, .6, 4.4), '#3a2b33', .3); make(bad, new THREE.TetrahedronGeometry(2.9), '#ff4f8b', 1.7); make(bad, new THREE.OctahedronGeometry(1.3), '#ffe9f1', 2.8);
  const cleared = new Set(items.filter(o => o.type === 'clean').map(o => o.id));
  for (const k of list) { const type = k.clog > .5 ? 'litter' : cleared.has(k.id) ? 'clean' : 'inlet'; const s = badge(type, k.x, k.y, 8, type === 'clean' ? 34 : 26); s.userData.at = [k.x, k.y]; marks.add(s); }
}
function redraw() { decor.clear(); badges.clear(); if (home) { const b = scenery.buildings[home - 1]; badges.add(badge('home', b[1] / 10, b[2] / 10, b[0] * 1.15 + 9, 42)); } for (const o of items) if (o.type !== 'clean' && o.type !== 'litter') drawItem(o); for (const k of inlets) k.clog = L.clog; for (const o of items) if (o.type === 'clean' || o.type === 'litter') { const k = inlets.find(k => k.id === o.id); if (k) k.clog = o.type === 'clean' ? 0 : .95; } drawMarks(); }

const seg = (px, py, ax, ay, bx, by) => { const dx = bx - ax, dy = by - ay, t = Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / (dx * dx + dy * dy || 1))), x = ax + t * dx, y = ay + t * dy; return { d: Math.hypot(px - x, py - y), x, y, ang: Math.atan2(dy, dx), len: Math.hypot(dx, dy), mx: (ax + bx) / 2, my: (ay + by) / 2 }; };
function snap(type, x, y) {                    // turn a tap into a sensible placement, or say why not
  if (['garden', 'pit', 'pave', 'object'].includes(type) && map.surf[cellAt(x, y)] === 5) {      // a tap on a roof means the open ground beside it
    let best = 13; const x0 = x, y0 = y; for (let b = -4; b <= 4; b++) for (let a = -4; a <= 4; a++) { const X = x0 + a * 3, Y = y0 + b * 3, D = Math.hypot(a, b) * 3; if (D < best && map.surf[cellAt(X, Y)] < 3) { best = D; x = X; y = Y; } }
  }
  const s = map.surf[cellAt(x, y)];
  if (type === 'clean' || type === 'litter') { let b = null, m = 18; for (const k of inlets) { const D = Math.hypot(k.x - x, k.y - y); if (D < m && (type === 'clean' ? k.clog > .5 : k.clog <= .5)) { m = D; b = k; } } return b ? { type, x: b.x, y: b.y, id: b.id } : type === 'clean' ? 'No blocked inlet there. Look for the pink litter.' : 'No open inlet there.'; }
  if (type === 'bump') { let b = null, w = 0; for (const r of scenery.roads) for (let i = 2; i < r.length - 2; i += 2) { const q = seg(x, y, r[i], r[i + 1], r[i + 2], r[i + 3]); if (q.d < 14 && (!b || q.d < b.d)) { b = q; w = r[0]; } } return b ? { type, x: b.x, y: b.y, ang: b.ang + Math.PI / 2, len: w + 3 } : 'A speed breaker needs a street. Tap closer to one.'; }
  if (type === 'wall') { let b = null; for (const p of scenery.buildings) { if (Math.abs(p[1] / 10 - x) > 80 || Math.abs(p[2] / 10 - y) > 80) continue; const n = p.length; for (let i = 1; i < n; i += 2) { const j = i + 2 < n ? i + 2 : 1, q = seg(x, y, p[i] / 10, p[i + 1] / 10, p[j] / 10, p[j + 1] / 10); if (q.len > 3 && q.d < 14 && (!b || q.d < b.d)) b = q; } }
    if (!b) return 'Tap next to a building to line the wall up with it.'; const nx = -Math.sin(b.ang), ny = Math.cos(b.ang), side = (x - b.mx) * nx + (y - b.my) * ny >= 0 ? 1 : -1; return { type, x: b.mx + nx * 3 * side, y: b.my + ny * 3 * side, ang: b.ang, len: b.len + 9 }; }
  if (s === 5) return 'That is a roof. Pick open ground or a street.'; if (s === 4) return 'That is water already.'; if (isDrain(s) && type !== 'object') return `That is a ${SURF[s]}. Keep it clear.`;
  return { type, x, y };
}
const inWin = (x, y) => win && x > win[0] * 3 + 6 && y > win[1] * 3 + 6 && x < (win[0] + win[2]) * 3 - 6 && y < (win[1] + win[3]) * 3 - 6;
const left = t => L.tools[t] - items.filter(o => o.type === t).length;
function tap(x, y) {
  if (phase !== 'plan' && !(phase === 'run' && L.id === 'free' && !$('plan').hidden)) return;
  if (tool === 'drop') { if (phase === 'run') return say('This drop is already on its way.'); if (L.id !== 'free' && !inWin(x, y)) return say('Outside this level. Stay inside the bright area.'); dropAt = [x, y]; if (L.id === 'free') freeWindow(); showDrop(); return say('The drop lands here. Where do you think it will end up?'); }
  if (L.id !== 'free' && !inWin(x, y)) return say('Outside this level.');
  if (left(tool) <= 0) return say('None left. Use Undo to take one back.');
  const o = snap(tool, x, y); if (typeof o === 'string') return say(o); items.push(o);
  if (o.type === 'clean' || o.type === 'litter') { inlets.find(k => k.id === o.id).clog = o.type === 'clean' ? 0 : .95; drawMarks(); } else drawItem(o);
  if (phase === 'run') me.postMessage({ type: 'add', item: o }); say(tool === 'clean' ? 'Inlet cleared.' : tool === 'litter' ? 'Inlet choked with litter.' : `${TOOL[tool][0]} placed.`); drawTools();
}
const say = t => { $('say').textContent = t; };
function showDrop() { const p = pos(...dropAt, 5.5); dropObj.position.copy(p); dropObj.visible = true; ring.position.copy(pos(...dropAt, .5)); ring.visible = true; }
function freeWindow() { const W = 220, c = v => Math.max(0, Math.min(map.n - W, Math.round(v / map.dx - W / 2))); const w = [c(dropAt[0]), c(dropAt[1]), W, W]; if (!win || w.some((v, i) => v !== win[i])) { setWindow(w); drawMarks(); } }

/* ---------- workers ---------- */
const me = new Worker('sim.js'), other = new Worker('sim.js');     // the player's storm, and the same storm with no action
let wantResults = false;
me.onmessage = ({ data: m }) => {
  if (m.type === 'inlets') { inlets = m.cells.map((c, id) => ({ id, x: (c % map.n + .5) * map.dx, y: ((c / map.n | 0) + .5) * map.dx, clog: 0 })); ready(); }
  if (phase !== 'run' && phase !== 'look') return;
  if (m.type === 'window') { setWindow(m.win); redraw(); }
  if (m.type === 'frame' && m.w === win[2] && m.h === win[3]) { flow = m; setDepth(m.d); frame(m); }
  if (m.type === 'result') { mine = m.result; if (phase === 'run' && wantResults) finish(); }
  if (m.type === 'done') { playing = false; wantResults = true; finish(); }
};
other.onmessage = ({ data: m }) => { if (m.type === 'result') { base = m.result; basePeak = m.peak; $('gather').disabled = false; $('gather').textContent = 'Show last storm'; if (wantResults) finish(); } };
for (const w of [me, other]) w.onerror = () => { $('load').hidden = false; $('load').textContent = 'The water simulation could not start in this browser. Try a recent Chrome, Safari or Firefox.'; };

/* ---------- flow of the game ---------- */
const show = (...on) => { for (const i of ['menu', 'brief', 'plan', 'hud', 'why', 'ctl', 'cam', 'over', 'results', 'about']) $(i).hidden = !on.includes(i); drawKey(on.includes('cam') && !on.includes('over')); };
/* ---------- map key: only the icons that can appear in this level ---------- */
let keyOn = store.get().key ?? innerWidth > 700;
function drawKey(allowed) {
  $('key').hidden = !(keyOn && allowed && L); $('ky').setAttribute('aria-pressed', keyOn); if ($('key').hidden) return;
  const blocked = L.clog > .5, seen = { drop: true, home: !!L.home, litter: blocked || L.tools.litter, inlet: !blocked, natural: true, storm: true, covered: map.tunnels.some(t => !t.road), lake: localOn && local, survey: localOn && official, line: localOn && official };
  $('keyRows').innerHTML = Object.entries(KEY).filter(([t]) => t in seen ? seen[t] : L.tools[t]).map(([t, [name, text, back, ink]]) => `<li><i style="background:${back};color:${ink}">${svg(t)}</i><span><b>${name}</b>${text}</span></li>`).join('');
}
$('ky').onclick = () => { keyOn = !keyOn; store.set({ key: keyOn }); drawKey(true); };
$('lc').innerHTML = svg('lake'); $('lc').onclick = () => { localOn = !localOn; store.set({ local: localOn }); setLocal(); if (localOn && innerWidth > 700) { keyOn = true; store.set({ key: true }); } drawKey(true); };
function menu() {
  phase = 'menu'; L = null; playing = false; me.postMessage({ type: 'pause' }); other.postMessage({ type: 'pause' }); decor.clear(); badges.clear(); marks.clear(); dropObj.visible = ring.visible = rain.visible = trail.visible = false; if (home) { home = null; drawBuildings(); } setDepth(new Float32Array(win[2] * win[3]));
  const s = store.get(), won = s.won || {}; $('cards').innerHTML = LEVELS.map(l => `<button data-l="${l.id}"><b>${l.title}</b><span>${l.theme}</span>${won[l.id] ? '<i>Done</i>' : ''}</button>`).join(''); show('menu'); Object.assign(cam, { tx: 1420, ty: 1330, td: 1150, te: .6 });
}
$('cards').onclick = e => { const b = e.target.closest('[data-l]'); if (b) open(b.dataset.l); };
function open(id, keep) {
  L = LEVELS.find(l => l.id === id); phase = 'plan'; items = keep || []; guess = null; base = basePeak = null; mine = null; wantResults = false; flow = null; dropAt = L.drop.slice(); tool = Object.keys(L.tools)[0]; showPeak = false; playing = false; me.postMessage({ type: 'pause' });
  const h = L.home || null; if (h !== home) { home = h; drawBuildings(); }
  if (L.win) setWindow(L.win); else { win = null; freeWindow(); } redraw(); showDrop(); rain.visible = trail.visible = false;
  $('bTitle').textContent = L.title; $('bText').textContent = L.brief; $('bSrc').hidden = !L.source; if (L.source) $('bSrc').innerHTML = `Source: <a href="${esc(L.source.url)}" target="_blank" rel="noopener">${esc(L.source.text)}</a>`; $('bGoal').textContent = L.goal; $('bHint').textContent = L.hint; $('gather').hidden = id === 'free'; $('gather').disabled = true; $('gather').textContent = 'Replaying last storm…'; $('gather').setAttribute('aria-pressed', false);
  if (id !== 'free') other.postMessage({ type: 'start', win: L.win, rain: L.rain, clog: L.clog, items: [], drop: L.drop, land: LAND, end: END, quiet: true });
  $('guess').innerHTML = '<span>Where will it end up?</span>' + Object.entries(GUESS).filter(([k]) => k !== 'drain').map(([k, t]) => `<button data-g="${k}" aria-pressed="false">${t}</button>`).join('') + '<button class="go" id="start">Start the storm</button>'; $('guess').hidden = false;
  drawTools(); say(TOOL[tool][1]); show('brief', 'plan', 'cam'); const c = [(win[0] + win[2] / 2) * 3, (win[1] + win[3] / 2) * 3]; if (h) { const b = scenery.buildings[h - 1]; c[0] = b[1] / 10; c[1] = b[2] / 10; } Object.assign(cam, { tx: c[0], ty: c[1] + 20, td: h ? 330 : 470, te: .95, ta: .25, a: .25 });
}
function drawTools() {
  $('tools').innerHTML = [...(phase === 'run' ? [] : ['drop']), ...Object.keys(L.tools)].map(t => `<button data-t="${t}" aria-pressed="${t === tool}">${svg(t)}${TOOL[t][0]}${t !== 'drop' && L.tools[t] < 99 ? `<span class="num">${left(t)}</span>` : ''}</button>`).join('') + (phase === 'run' ? '' : `<button data-t="undo" ${items.length ? '' : 'disabled'}>Undo</button>`);
}
$('tools').onclick = e => { const b = e.target.closest('[data-t]'); if (!b) return; if (b.dataset.t === 'undo') { items.pop(); redraw(); say('Took the last one back.'); } else { tool = b.dataset.t; say(TOOL[tool][1]); } drawTools(); };
$('guess').onclick = e => { const b = e.target.closest('button'); if (!b) return; if (b.id === 'start') return start(); guess = b.dataset.g; for (const o of $('guess').querySelectorAll('[data-g]')) o.setAttribute('aria-pressed', o === b); };
$('gather').onclick = () => { showPeak = !showPeak; $('gather').setAttribute('aria-pressed', showPeak); setDepth(showPeak ? basePeak.map(v => v > .1 ? v : 0) : new Float32Array(win[2] * win[3])); say(showPeak ? 'Blue shows water deeper than 10 cm in the storm with no action.' : TOOL[tool][1]); };
$('back').onclick = menu;
function start() {
  $('ctl').style.bottom = '';
  phase = 'run'; drawMarks(); story = []; path = []; steps = []; at = null; entered.clear(); lastWhy = lastRoad = ''; mine = null; wantResults = false; showPeak = false; following = true; $('follow').setAttribute('aria-pressed', true); $('pause').textContent = 'Pause'; ring.visible = false; dropObj.visible = false; playing = true; rain.visible = !calm; trail.visible = true; trail.geometry.setDrawRange(0, 0);
  me.postMessage({ type: 'speed', speed: speedX }); me.postMessage({ type: 'start', win: win.slice(), rain: L.rain, clog: L.clog, items, drop: dropAt, land: L.id === 'free' ? 360 : LAND, end: END, free: L.id === 'free' });
  show('hud', 'why', 'ctl', 'cam'); $('addBtn').hidden = L.id !== 'free'; $('addBtn').setAttribute('aria-pressed', false); $('why').textContent = 'The storm builds. Streets start to run.'; Object.assign(cam, { tx: dropAt[0], ty: dropAt[1], td: 170, te: 1.02 });
}
/* The drop on screen walks through every position the simulation gave, so it never cuts a corner across a building. */
let steps = [], at = null, fall = 0;
function mark() { const q = path[path.length - 1]; if (q && Math.hypot(q[0] - at[0], q[1] - at[1]) < .8) return; path.push([at[0], at[1]]); if (path.length > 6000) return; const v = pos(at[0], at[1], 1 + at[2] * DEEP), a = trail.geometry.attributes.position; a.setXYZ(path.length - 1, v.x, v.y, v.z); a.needsUpdate = true; trail.geometry.setDrawRange(0, path.length); }
function walk(dt) {
  if (!at) return; let left = 0, q = at; for (const s of steps) { left += Math.hypot(s[0] - q[0], s[1] - q[1]); q = s; }
  let go = left * (1 - Math.exp(-dt * 8)) + .02;
  while (steps.length) { const s = steps[0], D = Math.hypot(s[0] - at[0], s[1] - at[1]); if (D <= go) { at = s; steps.shift(); go -= D; mark(); } else { at = [at[0] + (s[0] - at[0]) * go / D, at[1] + (s[1] - at[1]) * go / D, s[2]]; break; } }
  fall *= Math.exp(-dt * 6); dropObj.position.copy(pos(at[0], at[1], 2.6 * dropObj.scale.y + at[2] * DEEP + fall));
}
let lastWhy = '', lastRoad = '', whyAt = 0, turn = { s: '', d: 0, t: 0 };
const mins = t => `${t / 60 | 0}:${String(Math.floor(t % 60)).padStart(2, '0')}`;
function note(t, s) { if (story.length < 60) story.push([t, s]); }
function frame(m) {
  $('hTime').textContent = mins(m.t); const p = m.drop; if (!p) { $('hSurf').textContent = 'the way down'; for (const i of ['hDepth', 'hSlope', 'hDist']) $(i).textContent = '–'; return; }
  const street = map.names[map.road[cellAt(p.x, p.y)]]; dropObj.visible = true; for (let i = 0; i < p.trail.length; i += 2) steps.push([p.trail[i], p.trail[i + 1], p.depth]); if (!steps.length) steps.push([p.x, p.y, p.depth]); dropObj.pipe = p.state === 'pipe'; dropObj.v = [p.u, p.v]; if (!path.length) { at = steps[0].slice(); fall = calm ? 0 : 70; lastRoad = street; turn = { s: street, d: 0, t: 0 }; const ward = wardAt(steps[0][0], steps[0][1]); note(p.age, `Landed on ${street || SURF[p.surf]}${ward ? `, in ${ward.name} ward` : ''}.`); }
  if (!path.length) mark();
  $('hSpeed').textContent = p.speed.toFixed(1); $('hDepth').textContent = p.depth < .01 ? `${(p.depth * 1000).toFixed(0)} mm` : `${(p.depth * 100).toFixed(0)} cm`; $('hSlope').textContent = `${(p.slope * 100).toFixed(1)}%`; $('hDist').textContent = `${p.dist.toFixed(0)} m`; $('hSurf').textContent = p.tunnel ? (p.road ? 'the drain under a road' : 'a covered drain') : p.state === 'pipe' ? 'a pipe' : street && p.surf === 1 ? street : SURF[p.surf];
  if (street && p.surf === 1 && p.state === 'flow') { if (street !== turn.s) turn = { s: street, d: p.dist, t: p.age }; if (street !== lastRoad && p.dist - turn.d > 18) { lastRoad = street; if (turn.d > 5) note(turn.t, `Turned into ${street}.`); } }
  const now = performance.now(); if (p.why !== lastWhy && (now - whyAt > 1400 || ['inlet', 'tunnel', 'mouth', 'held', 'over', 'garden', 'pit'].includes(p.why))) { lastWhy = p.why; whyAt = now; $('why').textContent = WHY[p.why] || ''; if (['inlet', 'tunnel', 'mouth', 'outfall', 'held', 'over', 'garden', 'pave', 'pit', 'pool'].includes(p.why)) { const s = WHY[p.why]; if (!story.slice(-3).some(a => a[1] === s)) note(p.age, s); } }
  if (p.tunnel) { if (!p.road) entered.add('covered drain'); } else if (p.state === 'flow' && isDrain(p.surf)) entered.add(SURF[p.surf]); else if (p.why === 'inlet') entered.add('street inlet');
  if (p.state === 'done' && !mine && L.id !== 'free') { $('why').textContent = `${ENDS[p.end][0]}. The rest of the storm is running.`; } dropObj.end = p;
}
function finish() {
  if (phase !== 'run' || (L.id !== 'free' && (!mine || !base))) { if (phase === 'run') $('why').textContent = 'Comparing with the same storm and no action…'; return; }
  phase = 'look'; playing = false; rain.visible = false; const p = dropObj.end, [title, kind] = ENDS[p.end] || ENDS.time; note(p.age, `${title}.`);
  const facts = `It travelled ${p.dist.toFixed(0)} m in ${Math.max(1, Math.round(p.age / 60))} minutes, with a top speed of ${p.top.toFixed(1)} m/s.` + (guess ? guess === kind ? ' You predicted it.' : ` You predicted “${GUESS[guess].toLowerCase()}”.` : ''), free = L.id === 'free', r = free ? null : L.score(mine, base, L), f = v => v >= 100 ? Math.round(v).toLocaleString('en-IN') : String(Math.round(v * 10) / 10);
  $('oTitle').textContent = free ? title : r.win ? 'Goal reached' : 'Not this time'; $('oLine').textContent = free ? facts : `${r.line} ${title}. ${facts}`; $('cmpH').textContent = free ? 'In numbers' : 'Same storm, two outcomes';
  $('cmp').innerHTML = free ? `<p>${entered.size ? `It went through a ${[...entered].join(', then a ')}.` : 'It never found a drain and stayed on the surface.'}</p><p>Try the same spot again with a speed breaker, some rubble or a rain garden in its path.</p>` : r.rows.map(([n, a, b, u]) => { const m = Math.max(a, b, 1e-6); return `<div class="cmp">${esc(n)}<div><span>No action</span><u style="width:${100 * a / m}%"></u><em>${f(a)} ${u}</em></div><div class="me"><span>You</span><u style="width:${100 * b / m}%"></u><em>${f(b)} ${u}</em></div></div>`; }).join('');
  $('story').innerHTML = story.map(([t, s]) => `<li>${mins(t)} ${esc(s)}</li>`).join(''); $('pl').hidden = free;
  if (!free) { const s = store.get(); if (r.win) store.set({ won: { ...s.won, [L.id]: 1 } }); drawPledges(); }
  const i = LEVELS.indexOf(L); $('next').textContent = i < LEVELS.length - 1 ? `Next: ${LEVELS[i + 1].title}` : 'Back to start'; show('over', 'results', 'cam'); $('next').focus({ preventScroll: true });
}
function drawPledges() { const c = (store.get().pledges || {})[L.id]; $('pledges').innerHTML = L.pledges.map((t, i) => `<button data-p="${i}" aria-pressed="${c === i}">${t}</button>`).join(''); }
$('pledges').onclick = e => { const b = e.target.closest('[data-p]'); if (!b) return; store.set({ pledges: { ...store.get().pledges, [L.id]: +b.dataset.p } }); drawPledges(); $('plNote').textContent = 'Good choice. It is kept on this device only.'; };
$('again').onclick = () => { const k = items.slice(), d = dropAt; open(L.id, k); dropAt = d; if (L.id === 'free') freeWindow(); redraw(); showDrop(); };
$('next').onclick = () => { const i = LEVELS.indexOf(L); i < LEVELS.length - 1 ? open(LEVELS[i + 1].id) : menu(); };
$('look').onclick = () => { show('ctl', 'cam'); $('addBtn').hidden = true; following = false; $('follow').setAttribute('aria-pressed', false); $('pause').hidden = $('spd').hidden = true; $('quit').textContent = 'Results'; };
$('quit').onclick = () => { if (phase === 'look') { $('pause').hidden = $('spd').hidden = false; $('quit').textContent = 'Stop'; return show('over', 'results', 'cam'); } const k = items, d = dropAt; open(L.id, k); dropAt = d; showDrop(); };
$('pause').onclick = () => { playing = !playing; me.postMessage({ type: playing ? 'resume' : 'pause' }); $('pause').textContent = playing ? 'Pause' : 'Play'; };
$('spd').onclick = () => { speedX = { 5: 20, 20: 60, 60: 5 }[speedX]; $('spd').textContent = `Speed ${speedX}×`; me.postMessage({ type: 'speed', speed: speedX }); };
$('follow').onclick = () => { following = !following; $('follow').setAttribute('aria-pressed', following); };
$('addBtn').onclick = () => { const on = $('plan').hidden; $('plan').hidden = !on; $('ctl').style.bottom = ''; $('addBtn').setAttribute('aria-pressed', on); $('guess').hidden = true; $('why').hidden = on; if (on) { if (tool === 'drop') tool = 'bump'; drawTools(); say(TOOL[tool][1]); $('ctl').style.bottom = $('plan').offsetHeight + 24 + 'px'; } };
$('aboutBtn').onclick = () => { show('menu', 'over', 'about'); $('aClose').focus(); }; $('aClose').onclick = () => show('menu');

/* ---------- camera and touch ---------- */
const ray = new THREE.Raycaster();
function pick(cx, cy) { ray.setFromCamera(new THREE.Vector2(cx / innerWidth * 2 - 1, 1 - cy / innerHeight * 2), camera); const o = ray.ray.origin, d = ray.ray.direction, H = half(); for (let t = 10, s = 4; t < 4000; t += s) { const x = o.x + d.x * t + H, y = o.z + d.z * t + H; if (x < 0 || y < 0 || x > 2 * H || y > 2 * H) continue; if (o.y + d.y * t <= zAt(x, y) * VE) { let a = t - s, b = t; for (let i = 0; i < 12; i++) { const m = (a + b) / 2; o.y + d.y * m <= zAt(o.x + d.x * m + H, o.z + d.z * m + H) * VE ? b = m : a = m; } return [o.x + d.x * b + H, o.z + d.z * b + H]; } } return null; }
/* With an inlet tool, a tap on an inlet's badge means that inlet, not the ground seen behind the badge. */
function pickInlet(cx, cy) {
  if (phase === 'menu' || (tool !== 'clean' && tool !== 'litter')) return null;
  ray.setFromCamera(new THREE.Vector2(cx / innerWidth * 2 - 1, 1 - cy / innerHeight * 2), camera);
  const hit = ray.intersectObjects(marks.children.filter(o => o.isSprite))[0]; return hit ? hit.object.userData.at : null;
}
const pt = new Map(); let moved = 0, two = null; const cv = $('c');
cv.onpointerdown = e => { cv.setPointerCapture(e.pointerId); pt.set(e.pointerId, [e.clientX, e.clientY]); if (pt.size === 1) moved = 0; two = null; };
cv.onpointermove = e => {
  const a = pt.get(e.pointerId); if (!a) return; const dx = e.clientX - a[0], dy = e.clientY - a[1]; pt.set(e.pointerId, [e.clientX, e.clientY]); moved += Math.abs(dx) + Math.abs(dy); if (moved < 7) return;
  if (pt.size === 2) { const [p, q] = [...pt.values()], n = { d: Math.hypot(p[0] - q[0], p[1] - q[1]), a: Math.atan2(q[1] - p[1], q[0] - p[0]) }; if (two) { zoom(two.d / n.d); let r = n.a - two.a; if (r > Math.PI) r -= 2 * Math.PI; if (r < -Math.PI) r += 2 * Math.PI; cam.ta += r; } two = n; return; }
  if (e.buttons === 2 || e.shiftKey || (phase === 'run' && following)) { cam.ta -= dx * .006; cam.te = Math.max(.3, Math.min(1.45, cam.te + dy * .005)); }
  else { const k = cam.d * .0011, c = Math.cos(cam.a), s = Math.sin(cam.a); cam.tx -= (dx * c + dy * s) * k; cam.ty -= (dy * c - dx * s) * k; cam.x = cam.tx = Math.max(0, Math.min(2 * half(), cam.tx)); cam.y = cam.ty = Math.max(0, Math.min(2 * half(), cam.ty)); }
};
const up = e => { if (pt.delete(e.pointerId) && e.type === 'pointerup' && !pt.size && moved < 7 && e.button === 0) { const p = pickInlet(e.clientX, e.clientY) || pick(e.clientX, e.clientY); if (p) tap(...p); } two = null; }; cv.onpointerup = up; cv.onpointercancel = up; cv.oncontextmenu = e => e.preventDefault();
const zoom = f => { cam.td = Math.max(60, Math.min(1500, cam.td * f)); }; cv.addEventListener('wheel', e => { e.preventDefault(); zoom(Math.exp(e.deltaY * .001)); }, { passive: false });
$('zi').onclick = () => zoom(.75); $('zo').onclick = () => zoom(1.33); $('rl').onclick = () => { cam.ta += .5; }; $('rr').onclick = () => { cam.ta -= .5; };
cv.onkeydown = e => { const k = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[e.key]; if (k) { const s = cam.d * .06; cam.tx += (k[0] * Math.cos(cam.a) + k[1] * Math.sin(cam.a)) * s; cam.ty += (k[1] * Math.cos(cam.a) - k[0] * Math.sin(cam.a)) * s; e.preventDefault(); } if (e.key === ' ' && phase === 'run') { $('pause').click(); e.preventDefault(); } if (e.key === '+' || e.key === '=') zoom(.8); if (e.key === '-') zoom(1.25); };

let t0 = performance.now(), frames = 0; const tmp = new THREE.Vector3();
function loop(now) {
  requestAnimationFrame(loop); const dt = Math.min(.1, (now - t0) / 1000); t0 = now; frames++; const e = 1 - Math.exp(-dt * 5);
  const cutOn = at && (phase === 'run' || phase === 'look') ? 1 : 0; if (cutOn) cut.value.set(at[0] - half(), at[1] - half(), cut.value.z); cut.value.z += (cutOn - cut.value.z) * e;
  if (dropObj.visible && phase === 'run' && at) { const s = (dropObj.pipe ? .45 : .7) * Math.max(1, cam.d / 210); walk(dt); dropObj.scale.setScalar(dropObj.scale.x + (s - dropObj.scale.x) * e); if (following) { cam.tx = dropObj.position.x + half(); cam.ty = dropObj.position.z + half(); } }
  if (phase === 'plan') dropObj.scale.setScalar(Math.max(1, cam.d / 170)); if (phase === 'menu' && !calm) cam.ta += dt * .03;
  cam.x += (cam.tx - cam.x) * e; cam.y += (cam.ty - cam.y) * e; cam.d += (cam.td - cam.d) * e; cam.a += (cam.ta - cam.a) * e; cam.e += (cam.te - cam.e) * e;
  tmp.copy(pos(Math.max(0, Math.min(2 * half(), cam.x)), Math.max(0, Math.min(2 * half(), cam.y)))); const c = Math.cos(cam.e) * cam.d; camera.position.set(tmp.x + Math.sin(cam.a) * c, tmp.y + Math.sin(cam.e) * cam.d, tmp.z + Math.cos(cam.a) * c); camera.lookAt(tmp);
  if (!calm && dropObj.visible) { const w = 1 + .05 * Math.sin(now / 160); dropObj.children[0].scale.set(1 / w, w, 1 / w); } dropObj.face.rotation.set(-cam.e * .55, cam.a, 0, 'YXZ'); ring.scale.setScalar(calm ? 1 : 1 + .15 * Math.sin(now / 300));
  water.material.uniforms.time.value = calm ? 0 : now / 1000; if (rain.visible) { rain.position.set(tmp.x, tmp.y + 20 - (now * .16) % 40, tmp.z); } moveTracers(dt); placeLabels(); renderer.clear(); renderer.render(scene, camera); renderer.clearDepth(); renderer.render(topScene, camera);
}
/* ---------- names on the map ---------- */
let tags = [], names = store.get().names !== false;
function makeLabels() { $('names').innerHTML = scenery.labels.map(l => `<span class="${esc(l[0])}">${esc(l[1])}</span>`).join(''); tags = scenery.labels.map((l, i) => { const el = $('names').children[i]; return { el, p: pos(l[2], l[3], l[0] === 'road' || l[0] === 'street' ? 4 : l[0] === 'water' ? 3 : 26), rank: l[4], w: el.offsetWidth, h: el.offsetHeight }; }).sort((a, b) => a.rank - b.rank); setNames(); }
function setNames() { $('names').hidden = !names; $('nm').setAttribute('aria-pressed', names); }
$('nm').onclick = () => { names = !names; store.set({ names }); setNames(); };
document.fonts?.ready.then(() => { for (const t of tags) { t.w = t.el.offsetWidth; t.h = t.el.offsetHeight; } });
const lv = new THREE.Vector3();
function placeLabels() {                       // most important first; a name that would overlap another is left out
  if (!names) return; const W = innerWidth, H = innerHeight, used = [...document.querySelectorAll('.panel:not([hidden]),#cam:not([hidden])')].map(o => { const r = o.getBoundingClientRect(); return [r.left, r.top, r.right, r.bottom]; });
  if (phase === 'menu') used.push([0, $('cards').parentElement.getBoundingClientRect().top - 10, W, H]); if (dropObj.visible) { lv.copy(dropObj.position).project(camera); const x = (lv.x + 1) / 2 * W, y = (1 - lv.y) / 2 * H; used.push([x - 26, y - 34, x + 26, y + 26]); }
  for (const t of tags) {
    if (!t.w) { t.w = t.el.offsetWidth; t.h = t.el.offsetHeight; } lv.copy(t.p).project(camera); const x = (lv.x + 1) / 2 * W, y = (1 - lv.y) / 2 * H, a = [x - t.w / 2 - 5, y - t.h - 4, x + t.w / 2 + 5, y + 4];
    const on = lv.z < 1 && (t.rank < 4 || (cam.d < 330 && phase !== 'menu')) && a[0] > 0 && a[2] < W && a[1] > 0 && a[3] < H && t.p.distanceTo(camera.position) < Math.max(700, cam.d * 1.9) && !used.some(b => a[0] < b[2] && a[2] > b[0] && a[1] < b[3] && a[3] > b[1]);
    if (on) { used.push(a); t.el.style.transform = `translate(${(x - t.w / 2).toFixed(1)}px,${(y - t.h).toFixed(1)}px)`; } t.el.style.opacity = on ? 1 : 0;
  }
}
function ready() {
  props(); trees(); drawBuildings(); makeLabels(); setWindow(LEVELS[0].win); Object.assign(cam, { x: 1420, y: 1330, d: 1300, a: 3.5, ta: 3.5 }); $('load').hidden = true; menu();
  const st = map.stats; $('aStats').textContent = `In this 2 km square, ${Math.round(st.p5_used * 100)}% of squares had a clear view of the ground. Where the band still saw a roof or tree, the height is filled from nearby P5 values and GEM-15’s bare-earth layer.`;
  const boot = d => { if (d && d.level && LEVELS.some(l => l.id === d.level)) { open(d.level, d.items || []); if (d.drop) { dropAt = d.drop; if (d.level === 'free') freeWindow(); showDrop(); } } requestAnimationFrame(loop); }, hot = window.claude?.hot; hot?.snapshot?.(() => ({ level: L && L.id, items, drop: dropAt })); hot?.ready ? hot.ready(boot) : boot(hot?.data);
}
(async () => {
  try {
    const get = async f => { const r = await fetch(f); if (!r.ok) throw new Error(f + ' ' + r.status); return r.json(); }, [m, s] = await Promise.all([get('data/terrain.json'), get('data/scene.json')]), N = m.n * m.n;
    map = { n: m.n, dx: m.dx, names: m.names, stats: m.stats, tunnels: m.tunnels || [], airfield: m.airfield || [], z: Float32Array.from(new Uint16Array(bytes(m.z)), v => v / 200), surf: rle(m.surf, Uint8Array, N), road: rle(m.road, Uint8Array, N), bld: rle(m.bld, Uint16Array, N) }; scenery = s; paint(); loadLocal();
    const send = { n: map.n, dx: map.dx, z: map.z, surf: map.surf, bld: map.bld, tunnels: map.tunnels }; other.postMessage({ type: 'map', map: send }); me.postMessage({ type: 'map', map: send });
  } catch (e) { $('load').textContent = 'The map could not be loaded. Check your connection and reload.'; console.error(e); }
})();
window.__game = { cam, get shown() { return at && at.slice(); }, get path() { return path; }, get state() { return { phase, items, base, mine, story, dropAt, win, frames, end: dropObj.end }; }, pick, screen(x, y) { const v = pos(x, y).project(camera); return [(v.x + 1) / 2 * innerWidth, (1 - v.y) / 2 * innerHeight]; } };
}
