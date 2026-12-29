import test from 'node:test'; import assert from 'node:assert/strict'; import S from '../web/sim.js';
const { Sim, ROAD, YARD, BUILDING, DRAIN, NATURAL, GARDEN } = S;
const plane = (w, h, sx, o = {}) => { const z = new Float32Array(w * h); for (let i = 0; i < w * h; i++) z[i] = 10 - sx * 3 * (i % w); return new Sim({ w, h, dx: 3, z, surf: new Uint8Array(w * h).fill(ROAD), open: 'ends', ...o }); };
const dryUp = s => { s.store.fill(0); return s; };
const near = (a, b, tol, m) => assert.ok(Math.abs(a - b) <= tol * Math.abs(b), `${m}: got ${a}, expected ${b}`);

test('volume is conserved with rain, soaking, inlets, buildings and an open edge', () => {
  const w = 40, h = 40, z = Float32Array.from({ length: 1600 }, (_, i) => 5 - .02 * (i % w) + .15 * Math.sin(i * 7.1) * Math.cos(i * 1.3)), surf = new Uint8Array(1600).fill(YARD);
  for (let y = 10; y < 16; y++) for (let x = 10; x < 18; x++) surf[y * w + x] = BUILDING;
  for (let y = 0; y < h; y++) { surf[y * w + 30] = DRAIN; z[y * w + 30] -= 1.5; surf[y * w + 24] = ROAD; }
  const s = new Sim({ w, h, dx: 3, z, surf }); s.inlets = [{ cell: 20 * w + 24, out: 20 * w + 30, clog: 0, pipe: .06, q: 0 }];
  s.add({ type: 'object', x: 66, y: 66 }); s.rain = 80; s.run(900); s.add({ type: 'object', x: 75, y: 75 }); s.rain = 0; s.run(900);
  assert.ok(s.vol.piped > 0 && s.vol.soaked > 0 && s.vol.edge > 0);
  near(s.vol.rain, 80 / 1000 * .25 * 1600 * 9, .001, 'rain on roofs is kept');
  assert.ok(Math.abs(s.balance()) < 1e-3 * s.vol.rain, `imbalance ${s.balance()} of ${s.vol.rain} m3`);
});
test('still water over an uneven bed stays still', () => {
  const w = 20, z = Float32Array.from({ length: 400 }, (_, i) => .4 * Math.sin(i * 3.7)), s = dryUp(new Sim({ w, h: 20, dx: 3, z, surf: new Uint8Array(400), open: false }));
  for (let i = 0; i < 400; i++) s.d[i] = 1 - s.z[i]; s.run(300);
  assert.ok(Math.max(...s.qx.map(Math.abs), ...s.qy.map(Math.abs)) < 1e-4);
});
for (const [slope, q] of [[.005, .02], [.02, .01], [.002, .05]]) test(`steady flow on a ${slope * 100}% road matches Manning`, () => {
  const s = dryUp(plane(120, 3, slope)); for (let y = 0; y < 3; y++) s.cx[y * 120] = 9;   // closed upstream end
  for (let t = 0; t < 1500;) { const dt = Math.min(.3, s.timestep()); for (let y = 0; y < 3; y++) s.d[y * 120 + 1] += q * dt / 3; t += s.step(dt); }
  const i = 120 + 60, H = s.d[i], v = s.cellVelocity(i)[0], expect = H ** (2 / 3) * Math.sqrt(slope) / .016;
  near(v, expect, .05, 'speed'); near(v * H, q, .05, 'discharge');
});
test('a 10 cm speed breaker holds water back until it is 10 cm deep', () => {
  const s = dryUp(plane(30, 5, 0, { open: false })); assert.ok(s.add({ type: 'bump', x: 45, y: 7.5, ang: Math.PI / 2, len: 40 }) >= 5);
  const fill = H => { for (let i = 0; i < 150; i++) if (i % 30 < 15) s.d[i] = H; };
  const over = () => { let v = 0; for (let i = 0; i < 150; i++) if (i % 30 >= 15) v += s.d[i]; return v; };
  fill(.09); s.run(300); assert.equal(over(), 0); fill(.16); s.run(120); assert.ok(over() > .1);
});
test('the drop waits behind the breaker, then goes over it', () => {
  const s = dryUp(plane(60, 5, .01)); s.add({ type: 'bump', x: 90, y: 7.5, ang: Math.PI / 2, len: 40 }); s.placeDrop(60, 7.5); let before = 0, after = 0;
  for (let t = 0; t < 1500 && s.drop.state !== 'done';) { for (let y = 0; y < 5; y++) s.d[y * 60 + 2] += .006 * .3 / 3; t += s.step(.3); const x = s.drop.x; if (x > 84 && x < 90) before += .3; if (x > 90 && x < 96) after += .3; }
  assert.ok(after > 0, 'crossed'); assert.ok(before > after * 1.5, `before ${before}s, after ${after}s`);
});
test('water splits around a solid object, piles up in front and is slow behind', () => {
  const w = 60, s = dryUp(plane(w, 21, .01)); for (const y of [28, 31, 34]) s.add({ type: 'object', x: 91, y });
  for (let t = 0; t < 900;) { for (let y = 0; y < 21; y++) s.d[y * w + 1] += .01 * .3 / 3; t += s.step(.3); }
  
  const at = (x, y) => y * w + x, v = i => s.cellVelocity(i)[0];
  assert.ok(s.d[at(29, 10)] > 1.3 * s.d[at(29, 1)], 'deeper in front'); assert.ok(v(at(31, 10)) < .5 * v(at(31, 1)), 'slow behind');
  assert.ok(s.qy[at(29, 11)] > 0 && s.qy[at(29, 8)] < 0, 'splits both ways');
});
test('a drop never enters a building or an object', () => {
  const w = 60, s = dryUp(plane(w, 21, .02)); for (const y of [28, 31, 34]) s.add({ type: 'object', x: 91, y }); s.rain = 100; s.run(300); s.placeDrop(30, 31.4);
  let ok = true, steps = 0; while (s.drop.state !== 'done' && steps++ < 8000) { s.step(); if (s.solid[s.cell(s.drop.x, s.drop.y)]) ok = false; }
  assert.ok(ok); assert.equal(s.drop.end, 'edge');
});
test('litter on the inlet leaves more water on the street', () => {
  const run = litter => { const w = 40, s = plane(w, 9, .005), z = s.z; for (let y = 0; y < 9; y++) { s.setSurface(y * w + 38, DRAIN); z[y * w + 38] -= 1.5; } s.inlets = [{ cell: 4 * w + 20, out: 4 * w + 38, clog: 0, pipe: .06, q: 0 }]; if (litter) s.add({ type: 'litter', x: 61, y: 13 }); s.rain = 80; s.run(900); return s.vol.piped; };
  assert.ok(run(true) < .2 * run(false));
});
test('a natural drain is slower than a storm water drain and soaks up more', () => {
  const run = type => { const s = plane(60, 5, .01); for (let i = 0; i < s.N; i++) s.setSurface(i, type); s.rain = 60; s.run(1200); assert.ok(Math.abs(s.balance()) < 1e-6 * s.vol.rain, 'volume balance'); return { v: s.cellVelocity(2 * 60 + 45)[0], soaked: s.vol.soaked }; };
  const natural = run(NATURAL), storm = run(DRAIN); assert.ok(natural.v > 0 && natural.v < .8 * storm.v, `speed ${natural.v} and ${storm.v}`); assert.ok(natural.soaked > 2 * storm.soaked, `soaked ${natural.soaked} and ${storm.soaked}`);
});
test('the drop knows which kind of drain it is in, and gardens stay out of both', () => {
  for (const [type, why] of [[NATURAL, 'natural'], [DRAIN, 'drain']]) { const s = plane(60, 5, .01); for (let i = 0; i < s.N; i++) s.setSurface(i, type); s.rain = 100; s.run(300); s.placeDrop(60, 7.5); s.run(5); assert.equal(s.drop.why, why); assert.equal(s.add({ type: 'garden', x: 90, y: 7.5 }), false); }
});
/* Two basins with a bank between them and a tunnel below it. */
const basins = (o = {}) => { const w = 40, h = 5, z = new Float32Array(200), drain = new Uint8Array(200).fill(DRAIN); for (let i = 0; i < 200; i++) z[i] = i % w < 15 ? 1 : i % w < 25 ? 9 : 0;
  const t = { id: 0, into: [2 * w + 14], out: [2 * w + 25], leaves: false, bedOut: 0, width: 3.6, height: 1.8, length: 33, q: 0, route: [43.5, 7.5, 76.5, 7.5], ...o }; return dryUp(new Sim({ w, h, dx: 3, z, surf: drain, tunnels: [t], open: false })); };
test('a covered drain conserves water, stays within its capacity and stops when the levels meet', () => {
  const s = basins(); for (let i = 0; i < 200; i++) if (i % 40 < 15) s.d[i] = 2; const total = () => s.d.reduce((a, b) => a + b, 0) * 9, start = total(); let top = 0;
  while (s.t < 3000) { s.step(); top = Math.max(top, s.tunnels[0].q); } near(total(), start, 1e-9, 'water'); assert.ok(top > .5 && top <= 3.6 * 1.8 * Math.sqrt(2 * 9.81 * 3 / 1.5), `flow ${top}`);
  const f = basins(); for (let i = 0; i < 200; i++) f.d[i] = i % 40 < 15 ? 1 : i % 40 < 25 ? 0 : 2; f.run(60); assert.equal(f.tunnels[0].q, 0); near(f.d[2 * 40 + 14], 1, 1e-6, 'level');
});
test('water from a covered drain fills the lowest part of the mouth first', () => {
  const s = basins({ out: [2 * 40 + 25, 2 * 40 + 26, 2 * 40 + 27] }), [a, b, c] = s.tunnels[0].out; s.z[a] = 0; s.z[b] = .5; s.z[c] = 2;
  s.pour([a, b, c], .4); near(s.d[a], .4, 1e-9, 'lowest cell'); assert.equal(s.d[b], 0); s.pour([a, b, c], .5); near(s.d[a], .7, 1e-9, 'level'); near(s.d[b], .2, 1e-6, 'level'); assert.equal(s.d[c], 0);
});
test('water leaves the area when the far mouth is outside the window', () => {
  const s = basins({ out: [], leaves: true }); for (let i = 0; i < 200; i++) if (i % 40 < 15) s.d[i] = 1; s.run(300); assert.ok(s.vol.edge > 10); near(s.vol.edge + s.d.reduce((a, b) => a + b, 0) * 9, 75 * 9, 1e-9, 'water');
});
test('a drop goes through a covered drain and comes out at the far mouth', () => {
  const s = basins(); for (let i = 0; i < 200; i++) if (i % 40 < 15) s.d[i] = 1; s.run(20); s.placeDrop(40, 7.5); let inside = false; while (s.t < 400 && !(inside && s.drop.state === 'flow')) { s.step(); if (s.drop.tunnel) { inside = true; assert.equal(s.drop.state, 'pipe'); } }
  assert.ok(inside); assert.ok(s.drop.x > 75, `x ${s.drop.x}`); assert.equal(s.drop.tunnel, false);
});
test('a rain garden catches the drop and the water', () => {
  const s = dryUp(plane(60, 5, .01)); for (const y of [4, 11]) s.add({ type: 'garden', x: 100, y }); s.rain = 30; s.run(300); s.placeDrop(40, 7.5); s.run(1500);
  assert.equal(s.drop.end, 'soak'); assert.ok(s.vol.soaked > 0);
});
