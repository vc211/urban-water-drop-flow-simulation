// Every level must fail with no action or careless action, and be winnable with sensible action.
import test from 'node:test'; import assert from 'node:assert/strict'; import fs from 'node:fs'; import S from '../web/sim.js'; import D from '../web/levels.js';
const m = JSON.parse(fs.readFileSync(new URL('../web/data/terrain.json', import.meta.url))), n = m.n, buf = s => Uint8Array.from(Buffer.from(s, 'base64')).buffer;
const rle = ([v, c], T) => { v = new T(buf(v)); c = new Uint32Array(buf(c)); const o = new T(n * n); let k = 0; v.forEach((x, i) => { o.fill(x, k, k + c[i]); k += c[i]; }); return o; };
const z = Float32Array.from(new Uint16Array(buf(m.z)), v => v / 200), surf = rle(m.surf, Uint8Array), bld = rle(m.bld, Uint16Array), M = { n, dx: 3, z, surf, bld, tunnels: m.tunnels }, all = S.placeInlets({ ...M, w: n, h: n });
function run(G, act) {
  const w = G.win[2], s = new S.Sim(S.cutWindow(M, all.map(k => ({ ...k, clog: G.clog })), G.win));
  act?.(s, w); s.rain = G.rain; s.run(D.END); assert.ok(Math.abs(s.balance()) < 1e-6 * s.vol.rain, 'volume balance');
  const r = s.summary(); r.homes = s.homes(); r.caught = r.soaked; for (let i = 0; i < s.N; i++) if (s.surf[i] >= S.GARDEN && s.surf[i] <= S.PAVE) r.caught += s.d[i] * 9; return r;
}
const nearest = (X, Y, c) => (s, w) => s.inlets.map(k => [Math.hypot(k.cell % w - X, (k.cell / w | 0) - Y), k]).sort((a, b) => a[0] - b[0]).slice(0, c).forEach(a => { a[1].clog = 0; });
const put = l => s => l.forEach(([type, x, y, ang, len]) => s.add({ type, x: x * 3 + 1.5, y: y * 3 + 1.5, ang, len })), pick = l => (s, w) => l.forEach(q => nearest(...q, 1)(s, w));
const PLAY = {
  litter: { good: pick([[69, 105], [60, 120], [64, 120], [46, 102], [89, 90], [99, 88]]), careless: pick([[10, 5], [150, 30], [100, 20], [150, 140], [30, 130], [120, 60]]) },
  catch: { good: put([['garden', 133, 60], ['garden', 86, 100], ['garden', 78, 130], ['pit', 66, 80], ['pit', 76, 92], ['pave', 84, 115], ['pave', 80, 122]]), careless: put([['garden', 10, 20], ['garden', 40, 60], ['garden', 60, 20], ['pit', 30, 110], ['pit', 160, 130], ['pave', 20, 60], ['pave', 60, 30]]) },
  neighbour: { good: nearest(31, 35, 8), careless: put([['wall', 27.5, 38, Math.PI / 2, 18], ['wall', 34.5, 38, Math.PI / 2, 18], ['wall', 31, 35.5, 0, 24], ['wall', 31, 40.5, 0, 24]]) },
};
for (const id in PLAY) test(`level ${id} is fair`, () => { const G = D.LEVELS.find(l => l.id === id), b = run(G), go = f => G.score(f ? run(G, f) : b, b, G); assert.equal(go().win, false, 'no action must not win'); const g = go(PLAY[id].good), c = go(PLAY[id].careless); assert.ok(g.win, g.line); assert.ok(!c.win, c.line); console.log(id, '| good:', g.line, '| careless:', c.line); });

test('natural drains are on the map, but not inside a level', () => {
  const count = ([x, y, w, h]) => { let c = 0; for (let b = y; b < y + h; b++) for (let a = x; a < x + w; a++) if (surf[b * n + a] === S.NATURAL) c++; return c; };
  assert.ok(count([0, 0, n, n]) > 500); assert.ok(surf.includes(S.DRAIN)); for (const l of D.LEVELS) if (l.win) assert.equal(count(l.win), 0, l.id);
});
test('covered drains run downhill under normal ground, also below the airport runway', () => {
  const covered = m.tunnels.filter(t => !t.road); assert.equal(covered.length, 7); assert.ok(!S.isDrain(surf[(959 / 3 | 0) * n + (1142 / 3 | 0)]));
  for (const t of covered) { assert.ok(t.beds[0] > t.beds[1], t.name); assert.ok(t.out.length && t.out.every(i => S.isDrain(surf[i])) && t.into.every(i => S.isDrain(surf[i])), 'mouths are open'); assert.ok(t.cells.filter(i => S.isDrain(surf[i])).length <= 8, 'the rest is covered'); }
});
test('the runway is on the map and the C103 covered drain crosses below it', () => {
  const [, wide, ...r] = m.airfield.find(a => a[0] === 'runway'), t = m.tunnels.find(t => t.name === 'C103' && t.beds[0] < 4.5), side = i => Math.sign((r[2] - r[0]) * (t.line.at(i + 1) - r[1]) - (r[3] - r[1]) * (t.line.at(i) - r[0]));
  assert.equal(wide, 61); assert.notEqual(side(0), side(-2)); assert.equal(m.airfield.filter(a => a[0] === 'taxiway').length, 8);
});
test('a road that crosses an open drain is level, with the drain passing below', () => {
  const scene = JSON.parse(fs.readFileSync(new URL('../web/data/scene.json', import.meta.url))), size = n * 3, bad = [];
  for (const [, , ...r] of scene.roads) {                    // walk along each road; a gap has road surface on both sides of a drain
    const run = []; for (let i = 0; i < r.length - 2; i += 2) { const L = Math.hypot(r[i + 2] - r[i], r[i + 3] - r[i + 1]); for (let s = 0; s < L; s++) { const x = r[i] + (r[i + 2] - r[i]) * s / L, y = r[i + 1] + (r[i + 3] - r[i + 1]) * s / L; if (x >= 0 && y >= 0 && x < size && y < size) run.push([S.isDrain(surf[(y / 3 | 0) * n + (x / 3 | 0)]) ? 'D' : 'r', x, y]); } }
    const line = run.map(a => a[0]).join(''); for (const g of line.matchAll(/(?<=r)D{2,}(?=r)/g)) bad.push(run[g.index].slice(1).map(Math.round));
  }
  assert.deepEqual(bad, []);
  const road = m.tunnels.filter(t => t.road); assert.ok(road.length >= 5); for (const t of road) { assert.ok(t.beds[0] >= t.beds[1], `${t.line}`); assert.ok(t.into.length && t.out.length && [...t.into, ...t.out].every(i => S.isDrain(surf[i]))); }
});
test('no building stands on the runway or within 15 m of it', () => {
  const [, wide, ...line] = m.airfield.find(a => a[0] === 'runway'), r = [...line.slice(0, 2), ...line.slice(-2)], L = Math.hypot(r[2] - r[0], r[3] - r[1]); let on = 0, cells = 0;
  for (let i = 0; i < n * n; i++) { const x = (i % n + .5) * 3 - r[0], y = ((i / n | 0) + .5) * 3 - r[1], along = (x * (r[2] - r[0]) + y * (r[3] - r[1])) / L, off = Math.abs(x * (r[3] - r[1]) - y * (r[2] - r[0])) / L; if (along > 0 && along < L && off < wide / 2 + 15) { cells++; if (surf[i] === S.BUILDING) on++; } }
  assert.ok(cells > 4000); assert.equal(on, 0);
});
test('drops never pass through a drawn building, on the surface or in a pipe', () => {
  const polys = JSON.parse(fs.readFileSync(new URL('../web/data/scene.json', import.meta.url))).buildings.map(b => { const p = []; for (let i = 1; i < b.length; i += 2) p.push([b[i] / 10, b[i + 1] / 10]); return p; }), tiles = new Map();
  polys.forEach(p => { const X = p.map(q => q[0]), Y = p.map(q => q[1]); for (let a = Math.floor(Math.min(...X) / 30); a <= Math.max(...X) / 30; a++) for (let b = Math.floor(Math.min(...Y) / 30); b <= Math.max(...Y) / 30; b++) { const k = a + ',' + b; tiles.has(k) ? tiles.get(k).push(p) : tiles.set(k, [p]); } });
  const inside = (x, y) => (tiles.get(`${x / 30 | 0},${y / 30 | 0}`) || []).some(p => { let c = false; for (let i = 0, j = p.length - 1; i < p.length; j = i++) if ((p[i][1] > y) !== (p[j][1] > y) && x < (p[j][0] - p[i][0]) * (y - p[i][1]) / (p[j][1] - p[i][1]) + p[i][0]) c = !c; return c; });
  const [x, y] = [300, 30], s = new S.Sim(S.cutWindow(M, all, [x, y, 170, 170])); s.rain = 70; s.run(400);
  const drops = []; let seed = 5; const rnd = () => (seed = seed * 16807 % 2147483647) / 2147483647; for (let i = 0; i < 150; i++) { s.placeDrop((10 + rnd() * 150) * 3, (10 + rnd() * 130) * 3); drops.push(s.drop); }
  const seen = { flow: 0, pipe: 0 }; let bad = 0; while (s.t < 1000) { const dt = s.step(); for (const p of drops) if (p.state !== 'done') { s.drop = p; s.moveDrop(dt); if (p.state !== 'done') { seen[p.state]++; if (inside(p.x + x * 3, p.y + y * 3)) bad++; } } s.drop = null; }
  assert.ok(seen.flow > 5000 && seen.pipe > 300); assert.equal(bad, 0);
});
