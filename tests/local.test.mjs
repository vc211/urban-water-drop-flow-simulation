// The local records are information only, so these tests check their shape, their place on the map and their credits.
import test from 'node:test'; import assert from 'node:assert/strict'; import fs from 'node:fs'; import D from '../web/levels.js';
const read = f => JSON.parse(fs.readFileSync(new URL('../web/data/' + f, import.meta.url))), local = read('local.json');
const m = read('terrain.json'), size = m.n * m.dx;
const has = (rings, x, y) => { let on = false; for (const r of rings) for (let i = 0, j = r.length - 2; i < r.length; j = i, i += 2) if ((r[i + 1] > y) !== (r[j + 1] > y) && x < (r[j] - r[i]) * (y - r[i + 1]) / (r[j + 1] - r[i + 1]) + r[i]) on = !on; return on; };
const check = (rings, name) => { assert.ok(rings.length, name + ' has shapes'); for (const r of rings) { assert.ok(r.length >= 6 && r.length % 2 === 0, name + ' ring is a polygon'); assert.ok(r.every(v => Number.isFinite(v) && v >= 0 && v <= size), name + ' is inside the square'); } };

test('the old lake and the wards are inside the map', () => { check(local.lake.rings, 'lake'); for (const w of local.wards) { assert.ok(w.name && w.corporation); check(w.rings, w.name); } });
test('every level drops its rain in exactly one ward', () => { for (const l of D.LEVELS) assert.equal(local.wards.filter(w => has(w.rings, ...l.drop)).length, 1, l.id); });
test('open data carries a source, a link and an open licence', () => { assert.equal(local.credits.length, 3); for (const c of local.credits) { assert.ok(c.source); assert.match(c.url, /^https:\/\//); assert.match(c.licence, /^CC(0|-BY)/); } });
test('the groundwater figure in the level text matches the data and names its source', () => {
  const g = local.groundwater, l = D.LEVELS.find(l => l.id === 'catch'); assert.ok(Math.abs(100 * g.extraction / g.available - g.stage_pct) < .1);
  assert.ok(l.brief.includes(`${Math.round(g.stage_pct)}%`) && l.brief.includes(g.unit)); assert.equal(l.source.url, g.url); assert.ok(l.source.text.includes(String(g.assessment)));
});
// This file may be removed for commercial use, so the test must pass without it.
test('official drains, if present, are inside the map and marked non-commercial', { skip: !fs.existsSync(new URL('../web/data/drains_kgis.json', import.meta.url)) }, () => { const d = read('drains_kgis.json'); check(d.surveyed, 'surveyed'); check(d.unsurveyed, 'unsurveyed'); assert.match(d.licence, /non-commercial/); assert.ok(d.source && d.url); });
