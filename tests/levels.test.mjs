// Every level must fail with no action or careless action, and be winnable with sensible action.
import test from 'node:test'; import assert from 'node:assert/strict'; import fs from 'node:fs'; import S from '../web/sim.js'; import D from '../web/levels.js';
const m = JSON.parse(fs.readFileSync(new URL('../web/data/terrain.json', import.meta.url))), n = m.n, buf = s => Uint8Array.from(Buffer.from(s, 'base64')).buffer;
const rle = ([v, c], T) => { v = new T(buf(v)); c = new Uint32Array(buf(c)); const o = new T(n * n); let k = 0; v.forEach((x, i) => { o.fill(x, k, k + c[i]); k += c[i]; }); return o; };
const z = Float32Array.from(new Uint16Array(buf(m.z)), v => v / 200), surf = rle(m.surf, Uint8Array), bld = rle(m.bld, Uint16Array), all = S.placeInlets({ w: n, h: n, dx: 3, z, surf });
function run(G, act) {
  const [x, y, w, h] = G.win, cut = a => { const o = new a.constructor(w * h); for (let r = 0; r < h; r++) o.set(a.subarray((y + r) * n + x, (y + r) * n + x + w), r * w); return o; }, at = i => { const X = i % n - x, Y = (i / n | 0) - y; return X > 0 && Y > 0 && X < w - 1 && Y < h - 1 ? Y * w + X : -1; };
  const s = new S.Sim({ w, h, dx: 3, z: cut(z), surf: cut(surf), bld: cut(bld), inlets: all.map(k => ({ ...k, clog: G.clog, cell: at(k.cell), out: at(k.out) })).filter(k => k.cell >= 0 && k.out >= 0) });
  act?.(s, w); s.rain = G.rain; s.run(D.END); assert.ok(Math.abs(s.balance()) < 1e-6 * s.vol.rain, 'volume balance');
  const r = s.summary(); r.homes = s.homes(); r.caught = r.soaked; for (let i = 0; i < s.N; i++) if (s.surf[i] >= S.GARDEN) r.caught += s.d[i] * 9; return r;
}
const nearest = (X, Y, c) => (s, w) => s.inlets.map(k => [Math.hypot(k.cell % w - X, (k.cell / w | 0) - Y), k]).sort((a, b) => a[0] - b[0]).slice(0, c).forEach(a => { a[1].clog = 0; });
const put = l => s => l.forEach(([type, x, y, ang, len]) => s.add({ type, x: x * 3 + 1.5, y: y * 3 + 1.5, ang, len })), pick = l => (s, w) => l.forEach(q => nearest(...q, 1)(s, w));
const PLAY = {
  litter: { good: pick([[75, 12], [46, 59], [60, 79], [70, 105], [65, 119], [95, 120]]), careless: pick([[10, 5], [150, 30], [100, 20], [150, 140], [30, 130], [120, 60]]) },
  catch: { good: put([['garden', 133, 60], ['garden', 86, 100], ['garden', 78, 130], ['pit', 66, 80], ['pit', 76, 92], ['pave', 84, 115], ['pave', 80, 122]]), careless: put([['garden', 10, 20], ['garden', 40, 60], ['garden', 60, 20], ['pit', 30, 110], ['pit', 160, 130], ['pave', 20, 60], ['pave', 60, 30]]) },
  neighbour: { good: nearest(42, 38, 8), careless: put([['wall', 33.5, 42.5, Math.PI / 2, 21], ['wall', 39.5, 42.5, Math.PI / 2, 21], ['wall', 36.5, 39.5, 0, 21], ['wall', 36.5, 45.5, 0, 21]]) },
};
for (const id in PLAY) test(`level ${id} is fair`, () => { const G = D.LEVELS.find(l => l.id === id), b = run(G), go = f => G.score(f ? run(G, f) : b, b, G); assert.equal(go().win, false, 'no action must not win'); const g = go(PLAY[id].good), c = go(PLAY[id].careless); assert.ok(g.win, g.line); assert.ok(!c.win, c.line); console.log(id, '| good:', g.line, '| careless:', c.line); });
