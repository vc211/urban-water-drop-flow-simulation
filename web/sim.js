/* Physics only: no graphics, no page. Runs as a Web Worker, and in Node for tests.
 *
 * Water: 2D shallow water, local-inertial form (Bates, Horritt & Fewtrell 2010) with
 *   Manning friction, on a staggered grid. Depth h sits in cells, unit discharge q on faces.
 * Drop:  a tracer parcel carried by the local water velocity.
 * Obstacles thinner than a cell are crest heights stored on faces, so a 10 cm speed
 *   breaker is exact on a 3 m grid. */
(function (root) {
'use strict';
const G = 9.81, DRY = 1e-4;
const YARD = 0, ROAD = 1, GREEN = 2, DRAIN = 3, WATER = 4, BUILDING = 5, GARDEN = 6, PIT = 7, PAVE = 8, NATURAL = 9;
// DRAIN is a storm water drain, NATURAL a stream. The values are typical, not measured on site.
//             yard  road   green drain  water bld garden pit  paving natural
const MANNING = [.030, .016, .050, .025, .030, .03, .060, .030, .020, .045];
const SOAK    = [5,    1,    20,   2,    0,    0,   150,  1200, 80,   10];  // infiltration, mm per hour
const STORE   = [.04,  .005, .15,  .02,  0,    0,   .60,  3.0,  .10,  .15]; // metres of water the ground can take
const isDrain = s => s === DRAIN || s === NATURAL;
const CLEAR = 1.15;                                                        // the drop keeps this far from building walls, m
const CONCRETE = .015;                                                     // Manning roughness inside a covered drain
const PLINTH = 0.15;                                                       // doorstep height of a home, m

class Sim {
  constructor({ w, h, dx, z, surf, bld, inlets = [], tunnels = [], open = true, x0 = 0, y0 = 0 }) {   // x0, y0: map position of this window, m
    const N = w * h;
    Object.assign(this, { w, h, dx, N, open, inlets, tunnels, x0, y0 });
    this.z = Float32Array.from(z); this.surf = Uint8Array.from(surf || new Uint8Array(N));
    this.bld = bld || new Uint16Array(N);
    this.d = new Float64Array(N); this.peak = new Float32Array(N);
    this.qx = new Float64Array(N); this.qy = new Float64Array(N);          // face to the right of / below each cell
    this.cx = new Float32Array(N); this.cy = new Float32Array(N);          // crest height above the higher bed
    this.solid = new Uint8Array(N); this.store = new Float32Array(N); this.n2 = new Float32Array(N); this.soakRate = new Float32Array(N);
    this.out = new Float64Array(N);
    this.t = 0; this.rain = 0; this.vol = { rain: 0, soaked: 0, edge: 0, lake: 0, piped: 0, initial: 0, dropped: 0 };
    for (let i = 0; i < N; i++) this.setSurface(i, this.surf[i]);
    this.lakeDepth = 0.6;
    for (let i = 0; i < N; i++) if (this.surf[i] === WATER) { this.d[i] = this.lakeDepth; this.vol.initial += this.lakeDepth * dx * dx; }
    this.roofs();
    this.drop = null;
  }
  setSurface(i, s) {
    this.surf[i] = s; this.solid[i] = s === BUILDING ? 1 : 0;
    this.n2[i] = MANNING[s] ** 2; this.soakRate[i] = SOAK[s] / 3.6e6; this.store[i] = STORE[s];
  }
  /* Rain on a roof reaches the nearest open ground. */
  roofs() {
    const { w, h, N, solid } = this, from = new Int32Array(N).fill(-1), q = new Int32Array(N); let a = 0, b = 0;
    this.catch = new Float32Array(N);
    for (let i = 0; i < N; i++) if (!solid[i]) { from[i] = i; q[b++] = i; }
    while (a < b) {
      const i = q[a++], x = i % w;
      for (const j of [x ? i - 1 : -1, x < w - 1 ? i + 1 : -1, i - w, i + w])
        if (j >= 0 && j < N && from[j] < 0) { from[j] = from[i]; q[b++] = j; }
    }
    for (let i = 0; i < N; i++) if (from[i] >= 0) this.catch[from[i]]++;
  }
  volume() { let s = 0; for (let i = 0; i < this.N; i++) s += this.d[i]; return s * this.dx * this.dx; }
  /* Water that should be here minus water that is here. */
  balance() { const v = this.vol; return v.initial + v.rain - v.soaked - v.edge - v.lake - v.dropped - this.volume(); }

  timestep() {
    let m = 0.02; const d = this.d;
    for (let i = 0; i < this.N; i++) if (d[i] > m) m = d[i];
    return Math.min(1, 0.6 * this.dx / Math.sqrt(G * m));
  }
  step(dt = this.timestep()) {
    const { w, h, N, dx, d, z, qx, qy, cx, cy, solid, n2, surf, store, soakRate, out, vol, peak } = this, A = dx * dx;
    // rain in, soaking out
    const r = this.rain / 3.6e6 * dt; let rained = 0, soaked = 0;
    for (let i = 0; i < N; i++) {
      if (solid[i]) continue;
      if (r) { const a = r * this.catch[i]; d[i] += a; rained += a; }
      if (d[i] > 0 && store[i] > 0) {
        const s = Math.min(d[i], soakRate[i] * dt, store[i]); d[i] -= s; store[i] -= s; soaked += s;
      }
    }
    vol.rain += rained * A; vol.soaked += soaked * A;
    // street inlets: weir flow, then orifice flow, limited by the pipe; litter closes the grate
    for (const k of this.inlets) {
      const H = d[k.cell];
      const Q = H < DRY ? 0 : (1 - k.clog) * Math.min(1.66 * 1.8 * H ** 1.5, .67 * .18 * Math.sqrt(2 * G * H), k.pipe);
      const V = Math.min(Q * dt, H * A * .5); d[k.cell] -= V / A; k.q = V / dt; vol.piped += V;
      if (k.out < 0) vol.edge += V; else d[k.out] += V / A;       // out < 0: a covered drain takes it out of this window
    }
    for (const t of this.tunnels) this.flowTunnel(t, dt);
    // momentum on faces
    const face = (i, j, q, c) => {
      const hi = d[i], hj = d[j];
      if ((hi < DRY && hj < DRY) || solid[i] || solid[j]) return 0;
      const zi = z[i], zj = z[j], ei = hi + zi, ej = hj + zj, top = (zi > zj ? zi : zj) + c, e = ei > ej ? ei : ej, hf = e - top;
      if (hf <= DRY) return 0;
      const n = .5 * (n2[i] + n2[j]);
      q = (q + G * hf * dt * (ei - ej) / dx) / (1 + G * dt * n * Math.abs(q) / (hf * hf * Math.cbrt(hf)));
      // over a crest: broad-crested weir law. Off a kerb or drain edge: critical flow. On a plain
      // slope friction sets the speed (thin films on steep roads are supercritical); 3x critical is only a guard.
      const s = Math.sqrt(hf), fall = zi - zj > .12 || zj - zi > .12, lim = hf * s * (c > 0 ? 1.705 : fall ? 3.132 : 9.4);
      return q > lim ? lim : q < -lim ? -lim : q;
    };
    for (let y = 0; y < h; y++) for (let x = 0, i = y * w; x < w; x++, i++) {
      qx[i] = x < w - 1 ? face(i, i + 1, qx[i], cx[i]) : 0;
      qy[i] = y < h - 1 ? face(i, i + w, qy[i], cy[i]) : 0;
    }
    // no cell may give away more water than it holds
    const k = dt / dx;
    for (let y = 0; y < h; y++) for (let x = 0, i = y * w; x < w; x++, i++) {
      let o = 0; if (qx[i] > 0) o += qx[i]; if (qy[i] > 0) o += qy[i];
      if (x && qx[i - 1] < 0) o -= qx[i - 1]; if (y && qy[i - w] < 0) o -= qy[i - w];
      out[i] = o * k > d[i] ? d[i] / (o * k) : 1;
    }
    for (let y = 0; y < h; y++) for (let x = 0, i = y * w; x < w; x++, i++) {
      if (qx[i]) { const f = (qx[i] *= out[qx[i] > 0 ? i : i + 1]) * k; d[i] -= f; d[i + 1] += f; }
      if (qy[i]) { const f = (qy[i] *= out[qy[i] > 0 ? i : i + w]) * k; d[i] -= f; d[i + w] += f; }
    }
    // map edge: water runs off at normal flow on a 0.5% slope
    if (this.open) {
      const edge = i => { const H = d[i]; if (H < DRY || solid[i]) return;
        const o = Math.min(H, Math.min(Math.cbrt(H * H) * .0707 / Math.sqrt(n2[i]), Math.sqrt(G * H)) * H * k); d[i] -= o; vol.edge += o * A; };
      if (this.open !== 'ends') for (let x = 0; x < w; x++) { edge(x); edge(N - w + x); }
      for (let y = 0; y < h; y++) if (this.open === 'ends' || (y && y < h - 1)) { edge(y * w); edge(y * w + w - 1); }
    }
    for (let i = 0; i < N; i++) {
      if (d[i] < 0) d[i] = 0;
      if (surf[i] === WATER && d[i] > this.lakeDepth) { vol.lake += (d[i] - this.lakeDepth) * A; d[i] = this.lakeDepth; }
      if (d[i] > peak[i]) peak[i] = d[i];
    }
    this.t += dt;
    if (this.drop && this.drop.state !== 'done') this.moveDrop(dt);
    return dt;
  }
  /* Used for covered drains, and for the short passage below a road that crosses an open drain (t.road).
   * A covered drain carries water from its upstream mouth to its downstream mouth. The flow is the least of what the
   * entrance lets in (weir, then orifice), what the box can carry (entrance loss and Manning friction) and the water there.
   * Water inside the tunnel and its travel time are not modelled. */
  flowTunnel(t, dt) {
    const { d, z, solid, dx, vol } = this, A = dx * dx, open = c => !solid[c]; t.q = 0;
    const into = t.into.filter(open), out = t.out.filter(open); if (!into.length || (!out.length && !t.leaves)) return;
    const bed = lowest(into, z), floor = z[bed], level = floor + d[bed]; let sum = 0; for (const c of into) sum += d[c];      // the channel, not a thin film on its bank
    let end = t.leaves ? t.bedOut : Infinity; for (const c of out) end = Math.min(end, z[c] + d[c]);
    const H = level - floor, head = level - end; if (!(H > DRY && head > 0)) return;
    const f = Math.min(H, t.height), a = t.width * f, R = a / (t.width + 2 * f);
    let Q = Math.min(1.7 * t.width * H ** 1.5, .6 * a * Math.sqrt(2 * G * H), a * Math.sqrt(2 * G * head / (1.5 + 2 * G * CONCRETE ** 2 * t.length / R ** (4 / 3))));
    for (const k of this.inlets) if (k.tunnel === t.id) Q -= k.q;           // street inlets use part of the same box
    const even = out.length ? head * A / 2 * Math.min(into.filter(c => d[c] > DRY && z[c] + d[c] > end).length, out.filter(c => z[c] + d[c] < level).length) : Infinity;      // never past the point where both sides are level
    const V = Math.min(Math.max(0, Q) * dt, sum * A * .5, even); if (!V) return;
    for (const c of into) d[c] -= V / A * d[c] / sum; this.pour(out, V / A);
    if (!out.length) vol.edge += V; t.q = V / dt;
  }
  /* Add water to a few cells, given as metres of depth over one cell. The lowest water surface fills first, as in a basin. */
  pour(cells, depth) {
    const { d, z } = this, s = cells.slice().sort((a, b) => z[a] + d[a] - z[b] - d[b]), top = s.map(c => z[c] + d[c]);
    for (let n = 1; n <= s.length && depth > 0; n++) {                       // the n lowest cells rise together to the next one
      const rise = Math.min(depth / n, n < s.length ? top[n] - top[n - 1] : Infinity); for (let i = 0; i < n; i++) d[s[i]] += rise; depth -= rise * n;
    }
  }
  run(seconds) { const end = this.t + seconds; while (this.t < end - 1e-9) this.step(Math.min(this.timestep(), end - this.t)); }

  cell(x, y) { return Math.min(this.h - 1, Math.max(0, y / this.dx | 0)) * this.w + Math.min(this.w - 1, Math.max(0, x / this.dx | 0)); }
  cellVelocity(i) {
    const { w, qx, qy, d } = this, H = Math.max(d[i], .002);
    if (d[i] < DRY) return [0, 0];
    return [((i % w ? qx[i - 1] : 0) + qx[i]) / 2 / H, ((i >= w ? qy[i - w] : 0) + qy[i]) / 2 / H];
  }
  velocity(x, y) {                                   // bilinear, ignoring buildings and dry ground
    const { w, h, dx, d, solid } = this, fx = x / dx - .5, fy = y / dx - .5, x0 = Math.floor(fx), y0 = Math.floor(fy);
    let u = 0, v = 0, s = 0;
    for (let a = 0; a < 2; a++) for (let b = 0; b < 2; b++) {
      const X = x0 + a, Y = y0 + b; if (X < 0 || Y < 0 || X >= w || Y >= h) continue;
      const i = Y * w + X; if (solid[i] || d[i] < DRY) continue;
      const g = (a ? fx - x0 : 1 - fx + x0) * (b ? fy - y0 : 1 - fy + y0), c = this.cellVelocity(i); u += g * c[0]; v += g * c[1]; s += g;
    }
    return s > 1e-6 ? [u / s, v / s] : [0, 0];
  }
  placeDrop(x, y) {
    let i = this.cell(x, y);
    if (this.solid[i]) {                             // lands on a roof: starts at the nearest open ground
      let best = 1e9; const cx0 = i % this.w, cy0 = i / this.w | 0;
      for (let b = -15; b <= 15; b++) for (let a = -15; a <= 15; a++) {
        const X = cx0 + a, Y = cy0 + b; if (X < 0 || Y < 0 || X >= this.w || Y >= this.h) continue;
        if (!this.solid[Y * this.w + X] && a * a + b * b < best) { best = a * a + b * b; x = (X + .5) * this.dx; y = (Y + .5) * this.dx; }
      }
      i = this.cell(x, y);
    }
    this.drop = { x, y, u: 0, v: 0, speed: 0, depth: this.d[i], slope: 0, dist: 0, age: 0, soak: 0, still: 0, state: 'flow', why: 'land', end: null, surf: this.surf[i], top: 0 };
    this.clear(this.drop, i); return this.drop;
  }
  /* May the parcel cross from cell i to its neighbour j? Not into walls, and over a crest only with the water. */
  passes(i, j) {
    if (i === j) return true; if (this.solid[j]) return false;
    const { w, cx, cy, qx, qy } = this;
    if (j === i + 1) return !cx[i] || qx[i] > 0; if (j === i - 1) return !cx[j] || qx[j] < 0;
    if (j === i + w) return !cy[i] || qy[i] > 0; if (j === i - w) return !cy[j] || qy[j] < 0;
    return true;
  }
  /* Hold the drop off the walls and corners of the buildings around cell i. */
  clear(p, i) {
    const { w, dx, bld, surf } = this, X = i % w, Y = i / w | 0, wall = (a, b) => X + a >= 0 && Y + b >= 0 && X + a < w && Y + b < this.h && surf[i + a + b * w] === BUILDING;
    let x = p.x - X * dx, y = p.y - Y * dx; const L = wall(-1, 0), R = wall(1, 0), U = wall(0, -1), D = wall(0, 1);
    if (L) x = Math.max(x, CLEAR); if (R) x = Math.min(x, dx - CLEAR); if (U) y = Math.max(y, CLEAR); if (D) y = Math.min(y, dx - CLEAR);
    for (const a of [-1, 1]) for (const b of [-1, 1]) if (wall(a, b) && !(a < 0 ? L : R) && !(b < 0 ? U : D)) {
      const cx = a < 0 ? 0 : dx, cy = b < 0 ? 0 : dx, d = Math.hypot(x - cx, y - cy); if (d < CLEAR) { const s = d > 1e-6 ? CLEAR / d : 0; x = s ? cx + (x - cx) * s : cx - a * CLEAR; y = s ? cy + (y - cy) * s : cy - b * CLEAR; }
    }
    p.x = X * dx + x; p.y = Y * dx + y;
  }
  finish(end) { this.drop.state = 'done'; this.drop.end = end; this.drop.speed = 0; }
  moveDrop(dt) {
    const p = this.drop, { dx, w, h } = this; p.age += dt;
    if (p.state === 'pipe') {
      let go = 1.5 * dt; p.speed = 1.5; const r = p.route;          // follow the pipe, which runs under streets and open ground
      while (go > 0 && p.leg < r.length) { const X = r[p.leg] - this.x0, Y = r[p.leg + 1] - this.y0, D = Math.hypot(X - p.x, Y - p.y); if (D <= go) { p.x = X; p.y = Y; p.leg += 2; go -= D; p.dist += D; } else { p.x += (X - p.x) * go / D; p.y += (Y - p.y) * go / D; p.dist += go; go = 0; } }
      if (!p.tunnel && p.leg > p.join) { p.tunnel = true; p.why = 'tunnel'; }
      if (p.x < 0 || p.y < 0 || p.x >= w * dx || p.y >= h * dx) return this.finish('edge');
      if (p.leg >= r.length) { p.state = 'flow'; p.why = p.road ? 'drain' : p.tunnel ? 'mouth' : 'outfall'; p.route = null; p.tunnel = false; } return;
    }
    let i = this.cell(p.x, p.y); const was = p.speed, s = this.surf[i], H = this.d[i];
    const X = i % w, Y = i / w | 0;
    if (s === WATER) return this.finish('lake');
    if (X === 0 || X === w - 1 || (this.open !== 'ends' && (Y === 0 || Y === h - 1))) return this.finish('edge');
    if (this.inletAt === undefined || this.inletAt.n !== this.inlets.length) { this.inletAt = new Map(this.inlets.map(k => [k.cell, k])); this.inletAt.n = this.inlets.length; }
    const k = this.inletAt.get(i);
    if (k && k.q > 0) {                              // the grate wins if it takes at least half the water passing here
      const by = Math.hypot(...this.cellVelocity(i)) * H * dx;
      if (k.q >= by * .5) {
        Object.assign(p, { state: 'pipe', why: 'inlet', leg: 0, tunnel: false, road: false, join: k.join ?? Infinity, route: k.route || [(k.out % w + .5) * dx + this.x0, ((k.out / w | 0) + .5) * dx + this.y0] }); return;
      }
    }
    const t = this.tunnels.find(t => t.q > 0 && t.into.includes(i));
    if (t) { Object.assign(p, { state: 'pipe', why: t.road ? 'bridge' : 'tunnel', leg: 0, tunnel: true, road: !!t.road, join: 0, route: t.route }); return; }
    const n = Math.max(1, Math.ceil(Math.hypot(p.u, p.v) * dt / (dx * .3))); let u = 0, v = 0, hit = '';
    for (let a = 0; a < n; a++) {
      [u, v] = this.velocity(p.x, p.y); const [u2, v2] = this.velocity(p.x + u * dt / n / 2, p.y + v * dt / n / 2);
      const go = (nx, ny) => { const j = this.cell(nx, ny); if (this.passes(i, j)) { p.dist += Math.hypot(nx - p.x, ny - p.y); p.x = nx; p.y = ny; i = j; return true; } hit = this.solid[j] ? 'wall' : 'crest'; return false; };
      go(p.x + u2 * dt / n, p.y); go(p.x, p.y + v2 * dt / n); this.clear(p, i);
    }
    p.u = u; p.v = v; p.speed = Math.hypot(u, v); p.top = Math.max(p.top, p.speed); p.depth = this.d[i]; p.surf = this.surf[i];
    // probability that this parcel has soaked in by now; it ends at even odds
    if (this.store[i] > 0 && this.d[i] > DRY) p.soak += this.soakRate[i] * dt / Math.max(this.d[i], .001);
    if (p.soak > .693) return this.finish('soak');
    p.still = p.speed < .01 ? p.still + dt : Math.max(0, p.still - 2 * dt);
    if (p.still > 240) return this.finish(this.surf[i] === GARDEN || this.surf[i] === PIT ? 'soak' : this.nearHome(i) && this.d[i] > PLINTH ? 'home' : 'pond');
    const crest = this.crestNear(i), zi = this.z[i], a = 2 * w, sx = X > 1 && X < w - 2 ? (this.z[i + 2] - this.z[i - 2]) / (4 * dx) : 0, sy = Y > 1 && Y < h - 2 ? (this.z[i + a] - this.z[i - a]) / (4 * dx) : 0;
    p.slope = Math.hypot(sx, sy);
    p.why = p.surf === DRAIN ? 'drain' : p.surf === NATURAL ? 'natural' : p.surf === GARDEN ? 'garden' : p.surf === PAVE ? 'pave' : p.surf === PIT ? 'pit'
      : crest ? (p.speed < .12 ? 'held' : 'over') : hit === 'wall' || this.solidNear(i) ? 'wall'
      : p.depth < .003 ? 'film' : p.speed < .04 || (p.speed < .12 && p.depth > .08) ? 'pool' : p.speed > was * 1.02 ? 'fast' : p.speed < was * .98 ? 'slow' : 'run';
  }
  nearHome(i) { const { w, bld } = this; return bld[i - 1] || bld[i + 1] || bld[i - w] || bld[i + w]; }
  solidNear(i) { const o = this.objects; return !!o && [i - 1, i + 1, i - this.w, i + this.w].some(j => o.has(j)); }
  crestNear(i) { const { w, cx, cy } = this; return cx[i] || cx[i - 1] || cy[i] || cy[i - w] || 0; }

  /* ---- obstacles: positions in metres, angle in radians along the obstacle ---- */
  crestLine(x, y, ang, len, height) {
    const { w, h, dx, z } = this, c = Math.cos(ang), s = Math.sin(ang), side = (X, Y) => (X * dx + dx / 2 - x) * -s + (Y * dx + dx / 2 - y) * c > 0,
      along = (X, Y) => Math.abs((X * dx - x) * c + (Y * dx - y) * s) <= len / 2, R = Math.ceil(len / dx / 2) + 2, X0 = x / dx | 0, Y0 = y / dx | 0; let made = 0;
    for (let Y = Math.max(0, Y0 - R); Y <= Math.min(h - 1, Y0 + R); Y++) for (let X = Math.max(0, X0 - R); X <= Math.min(w - 1, X0 + R); X++) {
      const i = Y * w + X;
      if (X < w - 1 && side(X, Y) !== side(X + 1, Y) && along(X + 1, Y + .5)) { this.cx[i] = Math.max(this.cx[i], height); made++; }
      if (Y < h - 1 && side(X, Y) !== side(X, Y + 1) && along(X + .5, Y + 1)) { this.cy[i] = Math.max(this.cy[i], height); made++; }
    }
    return made;
  }
  patch(x, y, r) { const { w, h, dx } = this, X0 = x / dx | 0, Y0 = y / dx | 0, a = [];
    for (let Y = Math.max(1, Y0 - r); Y <= Math.min(h - 2, Y0 + r); Y++) for (let X = Math.max(1, X0 - r); X <= Math.min(w - 2, X0 + r); X++) { const i = Y * w + X; if (!this.solid[i] && this.surf[i] !== WATER && !isDrain(this.surf[i])) a.push(i); } return a; }
  add(o) {
    const { x, y, ang = 0 } = o;
    if (o.type === 'bump') return this.crestLine(x, y, ang, o.len || 8, .10);
    if (o.type === 'wall') return this.crestLine(x, y, ang, o.len || 15, .60);
    if (o.type === 'jam') return this.crestLine(x, y, ang, o.len || 12, 1.5);
    if (o.type === 'litter') { const k = this.nearestInlet(x, y); if (k) k.clog = .95; return !!k; }
    if (o.type === 'clean') { const k = this.nearestInlet(x, y); if (k) k.clog = 0; return !!k; }
    if (o.type === 'object') {
      const i = this.cell(x, y); if (this.solid[i] || this.surf[i] === WATER) return false; (this.objects ||= new Set()).add(i);
      const to = [i - 1, i + 1, i - this.w, i + this.w].filter(j => j >= 0 && j < this.N && !this.solid[j]);
      if (to.length) for (const j of to) this.d[j] += this.d[i] / to.length; else this.vol.dropped += this.d[i] * this.dx * this.dx;
      this.d[i] = 0; this.solid[i] = 1; this.roofs(); return true;
    }
    const kind = { garden: [GARDEN, 1, .2], pave: [PAVE, 2, 0], pit: [PIT, 0, .3] }[o.type], cells = this.patch(x, y, kind[1]);
    for (const i of cells) { if (this.surf[i] === kind[0]) continue; this.setSurface(i, kind[0]); this.z[i] -= kind[2]; } return cells.length > 0;
  }
  nearestInlet(x, y, max = 15) { let b = null, m = max; for (const k of this.inlets) { const D = Math.hypot((k.cell % this.w + .5) * this.dx - x, ((k.cell / this.w | 0) + .5) * this.dx - y); if (D < m) { m = D; b = k; } } return b; }

  /* Deepest water that has touched each home so far. */
  homes() {
    const { w, h, bld, peak, solid } = this, m = new Map();
    for (let y = 1; y < h - 1; y++) for (let x = 1, i = y * w + 1; x < w - 1; x++, i++) if (bld[i]) {
      let p = m.get(bld[i]) || 0; for (const j of [i - 1, i + 1, i - w, i + w]) if (!solid[j] && !isDrain(this.surf[j]) && peak[j] > p) p = peak[j]; m.set(bld[i], p);
    }
    return m;
  }
  summary() { const v = this.vol, A = this.dx * this.dx; let street = 0, wet = 0;
    for (let i = 0; i < this.N; i++) if (this.surf[i] === ROAD) { street += this.d[i] * A; if (this.peak[i] > .15) wet += A; }
    const hm = this.homes(); let flooded = 0; for (const p of hm.values()) if (p > PLINTH) flooded++;
    return { flooded, street, wet, soaked: v.soaked, rain: v.rain, piped: v.piped, gone: v.edge + v.lake }; }
}

/* Street inlets are not mapped, so place them where water would collect: the lowest road cell
 * in each block of the grid that is within reach of a drain. */
function placeInlets({ w, h, dx, z, surf, tunnels = [] }, every = 45, reach = 260) {
  /* Pipes run from each inlet to the nearest drain by the cheapest way under streets, then open ground, never under a building. */
  const N = w * h, near = new Int32Array(N).fill(-1), next = new Int32Array(N).fill(-1), cost = new Float32Array(N).fill(1e9), B = Math.round(every / dx), list = [], bins = [[]], last = reach / dx * 10 | 0;
  for (let i = 0; i < N; i++) if (isDrain(surf[i])) { near[i] = i; cost[i] = 0; bins[0].push(i); }
  const under = new Map();                               // a covered drain can be reached from the ground above it, anywhere along its way
  tunnels.forEach((t, id) => t.cells.forEach((i, at) => { if (!under.has(i) && !isDrain(surf[i])) { under.set(i, { t, id, at }); near[i] = i; cost[i] = 0; bins[0].push(i); } }));
  for (let c = 0; c <= last; c++) for (const i of bins[c] || []) {
    if (cost[i] < c) continue; const x = i % w, y = i / w | 0, ok = (a, b) => x + a >= 0 && y + b >= 0 && x + a < w && y + b < h && surf[i + a + b * w] !== BUILDING;
    for (let b = -1; b <= 1; b++) for (let a = -1; a <= 1; a++) { if (!(a || b) || !ok(a, b) || (a && b && !(ok(a, 0) && ok(0, b)))) continue;
      const j = i + a + b * w, n = c + Math.round((a && b ? 14 : 10) * (surf[j] === ROAD ? 1 : 1.6)); if (n < cost[j]) { cost[j] = n; near[j] = near[i]; next[j] = i; (bins[n] ||= []).push(j); } }
  }
  for (let Y = 1; Y < h - 1; Y += B) for (let X = 1; X < w - 1; X += B) {
    let b = -1; for (let y = Y; y < Math.min(h - 1, Y + B); y++) for (let x = X; x < Math.min(w - 1, X + B); x++) { const i = y * w + x; if (surf[i] === ROAD && (b < 0 || z[i] < z[b])) b = i; }
    if (b < 0 || near[b] < 0) continue; let o = near[b];
    const u = under.get(o), centre = i => [(i % w + .5) * dx, ((i / w | 0) + .5) * dx];
    if (u) {                                             // the water goes on through the covered drain to its open mouth
      const { t, id, at } = u, bed = t.beds[0] + (t.beds[1] - t.beds[0]) * at / Math.max(1, t.cells.length - 1); if (!t.out.length || bed > z[b] - .3) continue;
      const route = [], out = lowest(t.out, z); for (let i = b; i >= 0; i = next[i]) route.push(...centre(i)); const join = route.length;
      for (const i of [...t.cells.slice(at + 1), out]) route.push(...centre(i)); list.push({ cell: b, out, clog: 0, pipe: .06, q: 0, route, join, tunnel: id }); continue;
    }
    const D = Math.hypot(b % w - o % w, (b / w | 0) - (o / w | 0)) * dx;
    if (D > 6 && z[o] < z[b] - .3) { const route = []; for (let i = b; i >= 0; i = next[i]) route.push((i % w + .5) * dx, ((i / w | 0) + .5) * dx); list.push({ cell: b, out: o, clog: 0, pipe: .06, q: 0, route }); }
  }
  return list;
}
const lowest = (cells, z) => cells.reduce((a, b) => z[b] < z[a] ? b : a);
/* The part of the map inside a window [column, row, width, height], ready for new Sim(). An inlet or covered drain whose
 * mouth is outside the window still works: its water leaves the area. */
function cutWindow(M, inlets, [x, y, w, h]) {
  const { n, dx } = M, cut = a => { const o = new a.constructor(w * h); for (let r = 0; r < h; r++) o.set(a.subarray((y + r) * n + x, (y + r) * n + x + w), r * w); return o; };
  const at = i => { const X = i % n - x, Y = (i / n | 0) - y; return X > 0 && Y > 0 && X < w - 1 && Y < h - 1 ? Y * w + X : -1; }, all = a => a.map(at).filter(i => i >= 0);
  const tunnels = (M.tunnels || []).map((t, id) => { const e = t.out.length ? lowest(t.out, M.z) : -1, out = all(t.out);
    return { id, road: !!t.road, into: all(t.into), out, leaves: !out.length, bedOut: t.beds[1], width: t.width, height: t.height, length: t.length, q: 0, route: e < 0 ? t.line : [...t.line, (e % n + .5) * dx, ((e / n | 0) + .5) * dx] }; }).filter(t => t.into.length);
  return { w, h, dx, z: cut(M.z), surf: cut(M.surf), bld: cut(M.bld), x0: x * dx, y0: y * dx, tunnels,
    inlets: inlets.map(k => ({ ...k, cell: at(k.cell), out: at(k.out), q: 0 })).filter(k => k.cell >= 0 && (k.out >= 0 || k.tunnel !== undefined)) };
}
const api = { Sim, placeInlets, cutWindow, YARD, ROAD, GREEN, DRAIN, WATER, BUILDING, GARDEN, PIT, PAVE, NATURAL, PLINTH, isDrain };
root.DropSim = api; if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof globalThis !== 'undefined' ? globalThis : self);

/* ---------- worker: owns the terrain, runs one storm, posts frames. All positions in messages are map metres. ---------- */
if (typeof WorkerGlobalScope !== 'undefined' && self instanceof WorkerGlobalScope) (() => {
  const { Sim, placeInlets, cutWindow, GARDEN, PAVE } = self.DropSim; let trail = [], M, all, s, W, cfg, timer = 0, speed = 20, paused = true, debt = 0, last = 0, lastSum = 0, finished = false, items = [];
  function build(win) {
    const o = new Sim(cutWindow(M, all, win)); o.rain = cfg.rain; W = win; return o;
  }
  const apply = o => { const r = s.add({ ...o, x: o.x - W[0] * M.dx, y: o.y - W[1] * M.dx }); if (o.type === 'clean' || o.type === 'litter') for (const k of s.inlets) all[k.id].clog = k.clog; return r; };
  const land = () => { s.placeDrop(cfg.drop[0] - W[0] * M.dx, cfg.drop[1] - W[1] * M.dx); };
  /* Free play: when the drop nears the edge of the simulated area, move the area and carry the water with it. */
  function follow() {
    const p = s.drop, [x, y, w, h] = W, cx = p.x / M.dx | 0, cy = p.y / M.dx | 0; if (cx > 12 && cy > 12 && cx < w - 13 && cy < h - 13) return;
    const clamp = (a, n) => Math.max(0, Math.min(M.n - n, a)), nx = clamp(x + cx - (w >> 1), w), ny = clamp(y + cy - (h >> 1), h); if (Math.abs(nx - x) < 8 && Math.abs(ny - y) < 8) return;
    const o = s, old = W; s = build([nx, ny, w, h]); const dx = nx - x, dy = ny - y; s.vol = o.vol; s.t = o.t; s.objects = new Set();
    for (let Y = 0; Y < h; Y++) for (let X = 0; X < w; X++) { const a = X + dx, b = Y + dy; if (a < 0 || b < 0 || a >= w || b >= h) continue;
      const i = Y * w + X, j = b * w + a; for (const f of ['d', 'peak', 'qx', 'qy', 'cx', 'cy', 'z', 'solid', 'store', 'surf', 'n2', 'soakRate']) s[f][i] = o[f][j]; if (o.objects && o.objects.has(j)) s.objects.add(i); }
    for (const t of items) { const X = t.x / M.dx - old[0], Y = t.y / M.dx - old[1]; if (X < 0 || Y < 0 || X >= w || Y >= h) apply(t); }
    s.roofs(); s.drop = p; p.x -= dx * M.dx; p.y -= dy * M.dx; postMessage({ type: 'window', win: W });
  }
  function result() {
    const r = s.summary(); let held = 0; for (let i = 0; i < s.N; i++) if (s.surf[i] >= GARDEN && s.surf[i] <= PAVE) held += s.d[i] * M.dx * M.dx; r.caught = r.soaked + held; r.homes = s.homes(); return r;
  }
  function frame() {
    const { w, h, N } = s, d = Float32Array.from(s.d), u = new Int8Array(N), v = new Int8Array(N);
    for (let i = 0; i < N; i++) if (d[i] > .004) { const c = s.cellVelocity(i); u[i] = Math.max(-127, Math.min(127, c[0] * 40)); v[i] = Math.max(-127, Math.min(127, c[1] * 40)); }
    const p = s.drop && { ...s.drop, route: null, trail, x: s.drop.x + W[0] * M.dx, y: s.drop.y + W[1] * M.dx };
    trail = []; postMessage({ type: 'frame', t: s.t, d, u, v, w, h, drop: p }, [d.buffer, u.buffer, v.buffer]);
  }
  function tick() {
    const now = performance.now(), quick = cfg.quiet || s.t < cfg.land || (s.drop && s.drop.state === 'done'), goal = quick ? 1e9 : Math.min(debt + (now - last) / 1000 * speed, speed * .25); last = now; debt = goal;
    while (!paused && debt > 0 && performance.now() - now < (quick ? 45 : 30)) {
      const stop = s.t < cfg.land ? cfg.land : s.t < cfg.end ? cfg.end : 1e9, dt = s.step(Math.min(s.timestep(), stop - s.t)); debt -= dt; if (s.drop) trail.push(s.drop.x + W[0] * M.dx, s.drop.y + W[1] * M.dx);
      if (!s.drop && !cfg.quiet && s.t >= cfg.land - 1e-6) { land(); debt = 0; break; }
      if (cfg.free && s.drop && s.drop.state !== 'done') follow();
      if (!finished && s.t >= cfg.end - 1e-6) { finished = true; postMessage({ type: 'result', result: result(), peak: Float32Array.from(s.peak) }); if (cfg.quiet) { paused = true; return; } }
      const over = s.drop && (s.drop.state === 'done' || s.drop.age > 2700); if (over && (finished || cfg.free)) { if (s.drop.state !== 'done') s.finish('time'); paused = true; frame(); postMessage({ type: 'done' }); return; }
    }
    if (!cfg.quiet) frame();
    if (!paused) timer = setTimeout(tick, cfg.quiet ? 0 : 12);
  }
  const go = () => { clearTimeout(timer); last = performance.now(); debt = 0; paused = false; tick(); };
  onmessage = ({ data: m }) => {
    if (m.type === 'map') { M = m.map; all = placeInlets({ w: M.n, h: M.n, dx: M.dx, z: M.z, surf: M.surf, tunnels: M.tunnels }); all.forEach((k, i) => k.id = i); postMessage({ type: 'inlets', cells: all.map(k => k.cell) }); }
    if (m.type === 'start') { clearTimeout(timer); cfg = m; items = m.items.slice(); finished = false; trail = []; for (const k of all) k.clog = m.clog; s = build(m.win); items.forEach(apply); go(); }
    if (m.type === 'add') { items.push(m.item); if (s) apply(m.item); }
    if (m.type === 'speed') speed = m.speed;
    if (m.type === 'pause') { paused = true; clearTimeout(timer); }
    if (m.type === 'resume' && s) go();
    if (m.type === 'rain' && s) s.rain = cfg.rain = m.rain;
  };
})();
