"""Build the game terrain from GEM-15 (5th-percentile band) and Overture Maps.

    pip install rasterio pyarrow shapely pyproj scipy
    python tools/build_terrain.py                 # Bengaluru, above Bellandur Lake
    python tools/build_terrain.py --lon 77.61 --lat 12.94 --name "My place"

Writes web/data/terrain.json and web/data/scene.json. Pass --cache DIR to keep downloads.
"""
import argparse, base64, heapq, json, os, pathlib
from concurrent.futures import ThreadPoolExecutor
import numpy as np, rasterio, shapely, shapely.ops
import pyarrow.compute as pc, pyarrow.dataset as ds, pyarrow.fs as pafs, pyarrow.parquet as pq
from pyproj import Transformer
from rasterio.features import rasterize, shapes
from rasterio.transform import from_origin
from rasterio.windows import from_bounds
from scipy import ndimage as nd

os.environ.setdefault("GDAL_DISABLE_READDIR_ON_OPEN", "EMPTY_DIR")
os.environ.setdefault("AWS_EC2_METADATA_DISABLED", "true")
GEM = "https://storage.googleapis.com/climate-and-sustainability/gem-15_v1.1.0"
OVERTURE = "overturemaps-us-west-2/release/2026-12-16.0"
DX = 3.0            # simulation grid, m
P5_LIMIT = 2.0      # P5 further than this from the bare-earth DTM is roof or canopy, not street
KERB, DRAIN_DEPTH, POND = 0.15, 1.8, 0.08
TUNNEL_W, TUNNEL_H = 3.6, 1.8                # inside size of every covered drain, m: assumed, the map does not give one
WIDTH = dict(motorway=16, trunk=16, primary=14, secondary=11, tertiary=9, residential=6,
             unclassified=6, living_street=5, service=4.5, unknown=4.5, pedestrian=4)
AIR_WIDTH = dict(runway=61, taxiway=18)     # m, where the map gives no width. HAL runway: 200 ft (OurAirports); change it for another place
RUNWAY_CLEAR = 20   # m, no building this close to the edge of a runway
# surface classes shared with web/sim.js
YARD, ROAD, GREEN, DRAIN, WATER, BUILDING = range(6)
NATURAL = 9         # 6 to 8 are the garden, pit and paving that players add
# Overture water classes: which channels are natural, and which are storm water drains
STREAMS, STORM_DRAINS = {"stream", "river"}, {"drain", "canal", "ditch"}

ap = argparse.ArgumentParser()
ap.add_argument("--lon", type=float, default=77.65458)
ap.add_argument("--lat", type=float, default=12.94841)
ap.add_argument("--size", type=float, default=1998)
ap.add_argument("--name", default="Challaghatta valley, Bengaluru")
ap.add_argument("--cache", default=None)
ap.add_argument("--out", default=str(pathlib.Path(__file__).resolve().parents[1] / "web/data"))
A = ap.parse_args()

# ---------- fetch ----------
def fmt(n): return f"m{-n}" if n < 0 else str(n)
def gfmt(n): return f"m{-n}" if n < 0 else f"p{n}"
lo, la = int(np.floor(A.lon)), int(np.floor(A.lat))
cell = f"{gfmt(la // 10 * 10)}_{gfmt(lo // 10 * 10)}/w{fmt(lo)}s{fmt(la)}"

def gem(kind, band):
    with rasterio.open(f"/vsicurl/{GEM}/{cell}/{kind}/zall/mosaic.tif") as d:
        x, y = Transformer.from_crs(4326, d.crs, always_xy=True).transform(A.lon, A.lat)
        x0, y1 = np.floor((x - A.size / 2) / 15) * 15, np.ceil((y + A.size / 2) / 15) * 15
        m = 150             # margin so that smoothing has neighbours
        w = from_bounds(x0 - m, y1 - A.size - m, x0 + A.size + m, y1 + m, d.transform).round_offsets().round_lengths()
        return d.read(band, window=w).astype(float), d.window_transform(w), d.crs, x0, y1

(p5, gt, crs, X0, Y1), (dtm, *_ ) = gem("dsm", 2), gem("dtm", 1)
N = int(A.size // DX)
to_ll = Transformer.from_crs(crs, 4326, always_xy=True)
to_xy = Transformer.from_crs(4326, crs, always_xy=True)
xs, ys = to_ll.transform([X0, X0 + A.size, X0, X0 + A.size], [Y1, Y1, Y1 - A.size, Y1 - A.size])
bbox = min(xs), min(ys), max(xs), max(ys)

def overture(path):
    f = pathlib.Path(A.cache) / (path.split("=")[-1] + f"_{A.lon}_{A.lat}_v2.parquet") if A.cache else None
    if f and f.exists(): t = pq.read_table(f)
    else:
        s3 = pafs.S3FileSystem(anonymous=True, region="us-west-2", proxy_options=os.environ.get("HTTPS_PROXY"))
        d = ds.dataset(f"{OVERTURE}/{path}/", filesystem=s3, format="parquet")
        b = lambda k: pc.field("bbox", k)
        q = (b("xmin") < bbox[2]) & (b("xmax") > bbox[0]) & (b("ymin") < bbox[3]) & (b("ymax") > bbox[1])
        want = ["geometry", "subtype", "class", "names", "height", "num_floors", "road_flags"] + ["source_tags"] * path.endswith(("type=water", "type=infrastructure"))
        t = d.to_table(columns=[c for c in want if c in d.schema.names], filter=q)
        if f: f.parent.mkdir(parents=True, exist_ok=True); pq.write_table(t, f)
    rows = t.to_pylist()
    g = shapely.from_wkb([r.pop("geometry") for r in rows])
    g = shapely.transform(g, lambda a: np.column_stack(to_xy.transform(a[:, 0], a[:, 1])))
    return list(zip(rows, g))

with ThreadPoolExecutor(6) as ex:
    roads, blds, water, land, areas_named, infra = ex.map(overture, ["theme=transportation/type=segment", "theme=buildings/type=building",
                                                 "theme=base/type=water", "theme=base/type=land_use", "theme=divisions/type=division", "theme=base/type=infrastructure"])
print("overture:", len(roads), "segments", len(blds), "buildings", len(water), "water", len(land), "land use")

# ---------- ground surface from the 5th percentile ----------
res = p5 - dtm
ok = np.isfinite(res) & (np.abs(res) <= P5_LIMIT)
hole = ~np.isfinite(dtm)
if hole.any():
    i = nd.distance_transform_edt(hole, return_distances=False, return_indices=True); dtm = dtm[tuple(i)]
def smooth(sig):        # normalised Gaussian over the accepted P5 cells only
    w = nd.gaussian_filter(ok.astype(float), sig)
    return nd.gaussian_filter(np.where(ok, res, 0), sig) / np.maximum(w, 1e-9), w
near, wn = smooth(1.0); far, _ = smooth(6.0)
a = np.clip(wn / 0.3, 0, 1)
ground15 = dtm + a * near + (1 - a) * far
core = np.s_[10:-10, 10:-10]
stats = dict(p5_used=float(ok[core].mean()), p5_minus_dtm_median=float(np.nanmedian((p5 - dtm)[core])),
             rms_vs_p5=float(np.sqrt(np.mean((ground15 - p5)[core][ok[core]] ** 2))))
print("P5:", {k: round(v, 3) for k, v in stats.items()})

cx, cy = X0 + (np.arange(N) + .5) * DX, Y1 - (np.arange(N) + .5) * DX
rr = (gt.f - cy) / 15 - .5; cc = (cx - gt.c) / 15 - .5
z = nd.map_coordinates(ground15, np.meshgrid(rr, cc, indexing="ij"), order=3, mode="nearest")

# ---------- rasterise the city ----------
T = from_origin(X0, Y1, DX, DX)
box = shapely.box(X0, Y1 - A.size, X0 + A.size, Y1)
def burn(gs, touch=False, dtype="uint8"):
    gs = [g if isinstance(g, tuple) else (g, 1) for g in gs]
    return rasterize(gs, (N, N), transform=T, all_touched=touch, dtype=dtype) if gs else np.zeros((N, N), dtype)

carriage = [(r, g, WIDTH[r["class"]]) for r, g in roads
            if r["subtype"] == "road" and r["class"] in WIDTH and g.intersects(box)
            and not any(f and "is_tunnel" in (f.get("values") or []) for f in (r.get("road_flags") or []))]
road = burn([g.buffer(w / 2) for _, g, w in carriage]) > 0        # cell centres only, so streets do not eat into buildings
main_names = sorted({(r["names"] or {}).get("primary") for r, _, _ in carriage} - {None})
names = [""] + main_names[:254]
name = burn([(g.buffer(w / 2 + 1), names.index(r["names"]["primary"])) for r, g, w in sorted(carriage, key=lambda t: t[2])
             if r["names"] and r["names"].get("primary") in names], True, "uint8")
pools = {"swimming_pool", "wastewater", "sea", "ocean"}
lines = [g for r, g in water if "Line" in g.geom_type and g.intersects(box)]
still = {"lake", "pond", "water", "basin", "reservoir"}
areas = [(r, g) for r, g in water if "Polygon" in g.geom_type and g.intersects(box) and r["class"] not in pools and g.area > 600]
narrow = lambda r, g: r["class"] not in still or 2 * g.area / g.length < 14      # long thin polygons are channels, not lakes
lake = burn([g for r, g in areas if not narrow(r, g)]) > 0
lines += [g for r, g in areas if narrow(r, g)]
GREENS = {"park", "garden", "grass", "playground", "pitch", "recreation_ground", "forest", "meadow", "cemetery", "golf_course", "nature_reserve"}
green = burn([g for r, g in land if (r["class"] in GREENS or r["subtype"] in {"park", "recreation"}) and "Polygon" in g.geom_type
              and g.area < 4e5]) > 0
drain_raw = burn([g.buffer(1.8) for g in lines], True) > 0
B = [(r, g) for r, g in blds if "Polygon" in g.geom_type and g.area > 20 and box.contains(g.centroid)]
def width(r):
    try: return float((dict(r["source_tags"] or []).get("width") or "").replace("m", ""))
    except ValueError: return AIR_WIDTH[r["class"]]
# Leave out outlines mostly on a runway or taxiway (false detections) or within RUNWAY_CLEAR of a runway. Each keeps its number, because levels refer to buildings by number.
def strip(*kinds): return shapely.union_all([g.buffer(width(r) / 2, cap_style="flat") for r, g in infra if r["subtype"] == "airport" and r["class"] in kinds and "Line" in g.geom_type])
strips, runway = strip("runway", "taxiway"), strip("runway")
false = {i for i, (r, g) in enumerate(B) if g.intersection(strips).area > .5 * g.area or g.distance(runway) < RUNWAY_CLEAR}
print("buildings left out on the airfield:", sorted(false))
bid = burn([(g, i + 1) for i, (r, g) in enumerate(B) if i not in false], False, "uint16")
bid[road | drain_raw | lake] = 0

# ---------- drain bed: connect the network and make it run downhill ----------
D8 = [(-1, 0), (1, 0), (0, -1), (0, 1)]
skel = drain_raw | lake
lab, nl = nd.label(skel); size = nd.sum(skel, lab, range(1, nl + 1))
edge = np.zeros((N, N), bool); edge[[0, -1]] = edge[:, [0, -1]] = True
cand = np.where(skel & edge & drain_raw)
seeds = sorted(zip(z[cand], *cand))
outlet = seeds[0][1:]                                      # lowest point where a drain leaves the map
for s in seeds: 
    if s[0] < seeds[0][0] + 1.0 and size[lab[s[1], s[2]] - 1] > size[lab[outlet] - 1]: outlet = s[1:]
dist = np.full((N, N), np.inf); par = np.full((N, N, 2), -1, int); dist[outlet] = 0; h = [(0., *outlet)]
order = []
while h:                                                   # cheapest route: along drains, else streets, else yards
    d, i, j = heapq.heappop(h)
    if d > dist[i, j]: continue
    order.append((i, j))
    for a_, b_ in D8:
        u, v = i + a_, j + b_
        if 0 <= u < N and 0 <= v < N:
            step = 1 if skel[u, v] else 12 if road[u, v] else 400 if bid[u, v] else 30
            if d + step < dist[u, v]: dist[u, v] = d + step; par[u, v] = i, j; heapq.heappush(h, (d + step, u, v))
drain = drain_raw.copy(); added = 0
for k in range(1, nl + 1):
    if size[k - 1] * DX * DX < 900: drain[(lab == k) & drain_raw] = False; continue
    ii, jj = np.where(lab == k); m = np.argmin(dist[ii, jj]); i, j = ii[m], jj[m]
    while i >= 0:
        if not skel[i, j]: drain[i, j] = True; added += 1
        i, j = par[i, j]
drain &= ~lake; bid[drain] = 0
bed = nd.gaussian_filter(z, 3) - DRAIN_DEPTH
wet = drain | lake
for i, j in reversed(order):                               # upstream to downstream: only ever carve down
    if wet[i, j]:
        a_, b_ = par[i, j]
        if a_ >= 0: bed[a_, b_] = min(bed[a_, b_], bed[i, j] - 0.0008 * DX)
print("drain cells", int(drain.sum()), "linked by inference", added, "carved beyond design depth (m, p95)",
      round(float(np.percentile((z - bed)[drain] - DRAIN_DEPTH, 95)), 2))

# ---------- covered drains: normal ground on top, water carried below from mouth to mouth ----------
def is_tunnel(r): return dict(r["source_tags"] or []).get("tunnel", "no") != "no"
def longest(g): return max(shapely.get_parts(g), key=lambda q: q.length)
hidden = [(r, longest(g.intersection(box))) for r, g in water if g in lines and is_tunnel(r) and r["class"] in STREAMS | STORM_DRAINS]
in_open = burn([g.buffer(1.8) for r, g in water if g in lines and not is_tunnel(r)], True) > 0          # an open drain that crosses stays open
covered = drain & (burn([g.buffer(1.8) for _, g in hidden], True) > 0) & ~in_open
full, drain = drain, drain & ~covered

# ---------- roads over open drains: a level deck, with the drain passing below at its full width ----------
def grow(mask, k): return nd.binary_dilation(mask, np.ones((3, 3)), iterations=k)
wide = burn([g.buffer(w / 2 + 1.5) for _, g, w in carriage]) > 0           # carriageway and shoulder
lab, k = nd.label(wide & drain, np.ones((3, 3))); decks, before = [], drain.copy()
for c in range(1, k + 1):
    over = lab == c; ring = grow(over, 1) & ~over
    banks = nd.label(ring & road & ~before, np.ones((3, 3)))[1]             # road on both sides, or only on one
    pieces = nd.label(grow(over, 6) & before & ~over)[0]; sides = [p for p in np.unique(pieces[ring & before]) if p]
    if banks > 1 and len(sides) > 1:
        ends = grow(over, 5) & road & ~before; ei, ej = np.where(ends)      # deck height: carried across from the road on both sides
        for i, j in zip(*np.where(over)): q = 1 / np.hypot(ei - i, ej - j) ** 2; z[i, j] = (q * z[ei, ej]).sum() / q.sum()
        decks.append((over, ring, pieces, sides)); drain &= ~over
    elif len(sides) == 1: drain &= ~(over & road)                          # a road beside the drain keeps its edge
crossings = []
for over, ring, pieces, sides in decks:
    mouth = {p: [(int(a), int(b)) for a, b in zip(*np.where(ring & drain & (pieces == p)))] for p in sides}
    mouth = {p: m for p, m in mouth.items() if m}
    if len(mouth) < 2: continue
    down = min(mouth, key=lambda p: min(dist[c] for c in mouth[p]))          # the side nearest the outlet, along the drains
    for p in mouth:
        if p == down: continue
        u, d = min(((a, b) for a in mouth[p] for b in mouth[down]), key=lambda s: np.hypot(s[0][0] - s[1][0], s[0][1] - s[1][1]))
        close = lambda cells, c: [q for q in cells if np.hypot(q[0] - c[0], q[1] - c[1]) * DX <= 15]
        into, out = close(mouth[p], u), close(mouth[down], d); u, d = (min(m, key=lambda c: bed[c]) for m in (into, out))
        crossings.append(dict(into=into, out=out, beds=[bed[u], bed[d]], width=DX * min(len(into), len(out)), height=max(DRAIN_DEPTH, float(np.median(z[over]) - bed[u]) - .3),
                              path=shapely.LineString([(cx[j], cy[i]) for i, j in (u, d)])))
wet = drain | lake
print("roads over open drains:", len(decks), "decks,", len(crossings), "passages below")

def cell_of(p): return min(N - 1, max(0, int((Y1 - p[1]) // DX))), min(N - 1, max(0, int((p[0] - X0) // DX)))
def around(p, mask, reach=6):                              # cells of the mask within reach of a point
    i, j = np.where(mask); d = np.hypot(cx[j] - p[0], cy[i] - p[1]); return [(int(a), int(b)) for a, b in zip(i[d <= reach], j[d <= reach])]
def bed_at(p): return min((bed[c] for c in around(p, full)), default=float(bed[cell_of(p)]))
def downhill(g): return g if bed_at(g.coords[0]) >= bed_at(g.coords[-1]) else g.reverse()
hidden = [(r, downhill(g)) for r, g in hidden]
def follow(g, seen=()):                                    # a tunnel that ends inside another one carries on to that one's mouth
    end = shapely.Point(g.coords[-1])
    if around(g.coords[-1], drain): return list(g.coords)
    for _, o in hidden:
        if o is not g and o not in seen and o.distance(end) < 8 and o.length - o.project(end) > 8:
            return list(g.coords) + follow(shapely.ops.substring(o, o.project(end), o.length), (*seen, o))
    return list(g.coords)
tunnels = []
for r, g in hidden:
    path = shapely.LineString(follow(g)); start, end = path.coords[0], path.coords[-1]
    cells = list(dict.fromkeys(cell_of(path.interpolate(s).coords[0]) for s in np.arange(0, path.length + .5, 1)))
    tunnels.append(dict(name=(r["names"] or {}).get("primary") or "", own=round(g.length), path=path, cells=cells,
                        into=around(start, drain), out=around(end, drain), beds=[bed_at(start), bed_at(end)]))
print("covered drain cells", int(covered.sum()), "in", len(tunnels), "tunnels")

# ---------- natural drain or storm water drain ----------
def tagged(classes): return burn([g.buffer(1.8) for r, g in water if r["class"] in classes and g.intersects(box)], True) > 0
storm = tagged(STORM_DRAINS); stream = tagged(STREAMS) & ~storm             # where both are mapped, storm water wins
natural = np.zeros((N, N), bool)
if stream.any():                                           # a cell with no tag takes the type of the nearest tagged channel
    i = nd.distance_transform_edt(~(storm | stream), return_distances=False, return_indices=True); natural = drain & stream[tuple(i)]
print("natural drain cells", int(natural.sum()), "of", int(drain.sum()))

# ---------- combine; remove false pits ----------
zz = z.copy(); zz[road] -= KERB
lakes, k = nd.label(lake)
for q in range(1, k + 1): zz[lakes == q] = np.percentile(z[lakes == q], 20) - 0.6
zz[drain] = np.minimum(zz, bed)[drain]
free = bid == 0
lab, _ = nd.label(free)                                    # courtyards with no way out belong to the building around them
keep = np.unique(lab[free & (road | full | edge)]); shut = free & ~np.isin(lab, keep)
fill = np.full((N, N), np.inf); h = []
for i, j in zip(*np.where((edge | wet) & free & ~shut)): fill[i, j] = zz[i, j]; h.append((zz[i, j], i, j))
heapq.heapify(h)
while h:
    e, i, j = heapq.heappop(h)
    if e > fill[i, j]: continue
    for a_, b_ in D8:
        u, v = i + a_, j + b_
        if 0 <= u < N and 0 <= v < N and free[u, v] and not shut[u, v]:
            f = max(zz[u, v], e + 0.0005 * DX)
            if f < fill[u, v]: fill[u, v] = f; heapq.heappush(h, (f, u, v))
pit = np.where(free & ~shut & ~wet & np.isfinite(fill), fill - zz, 0)
print("pits deeper than", POND, "m on", round(100 * float((pit > POND).mean()), 1), "% of cells; filled to", POND)
zz = np.where(pit > POND, fill - POND, zz)

surf = np.full((N, N), YARD, "uint8")
surf[green] = GREEN; surf[road] = ROAD; surf[lake] = WATER; surf[drain] = DRAIN; surf[natural] = NATURAL; surf[(bid > 0) | shut] = BUILDING

# ---------- write ----------
base = float(np.floor(zz.min()))
b64 = lambda a: base64.b64encode(a.tobytes()).decode()
def rle(a):
    a = a.ravel(); i = np.flatnonzero(np.r_[True, a[1:] != a[:-1]]); n = np.diff(np.r_[i, a.size])
    return [b64(a[i]), b64(n.astype("<u4"))]
out = pathlib.Path(A.out); out.mkdir(parents=True, exist_ok=True)
lon, lat = to_ll.transform(X0 + A.size / 2, Y1 - A.size / 2)
# runways, taxiways and aprons are only drawn: the water treats them as the ground they lie on
airfield = []                                              # [kind, width, x, y, x, y ...]
for kind in ("apron", "taxiway", "runway"):                # in drawing order
    for r, g in infra:
        if r["subtype"] != "airport" or r["class"] != kind or not g.intersects(box.buffer(50)): continue
        for q in shapely.get_parts(g.intersection(box.buffer(50))):
            if q.geom_type not in ("LineString", "Polygon"): continue
            a = np.array(q.exterior.coords if q.geom_type == "Polygon" else q.coords)
            airfield.append([kind, 0 if q.geom_type == "Polygon" else width(r)] + np.round(np.column_stack([a[:, 0] - X0, Y1 - a[:, 1]]), 1).ravel().tolist())
            print(kind, r["names"] and r["names"].get("primary"), "width", airfield[-1][1], dict(r["source_tags"] or []))
flat = lambda cs: [i * N + j for i, j in cs]
tunnels = [dict(name=t["name"], width=TUNNEL_W, height=TUNNEL_H, own=t["own"], length=round(t["path"].length), beds=[round(float(b) - base, 2) for b in t["beds"]],
                line=np.round([[x - X0, Y1 - y] for x, y in t["path"].coords], 1).ravel().tolist(),
                cells=flat(t["cells"]), into=flat(t["into"]), out=flat(t["out"])) for t in tunnels]
tunnels += [dict(name="", road=True, width=t["width"], height=round(t["height"], 1), own=round(t["path"].length), length=round(t["path"].length), beds=[round(float(b) - base, 2) for b in t["beds"]],
                 line=np.round([[x - X0, Y1 - y] for x, y in t["path"].coords], 1).ravel().tolist(), cells=[], into=flat(t["into"]), out=flat(t["out"])) for t in crossings]
json.dump(dict(name=A.name, n=N, dx=DX, base=base, centre=[round(lon, 5), round(lat, 5)], cell=cell, x0=X0, y1=Y1, stats=stats, names=names, tunnels=tunnels, airfield=airfield,
               z=b64(np.round((zz - base) * 200).astype("<u2")), surf=rle(surf), road=rle(name), bld=rle(bid.astype("<u2"))),
          open(out / "terrain.json", "w"))
def ring(g):
    g = g.simplify(.08); g = max(g.geoms, key=lambda q: q.area) if g.geom_type == "MultiPolygon" else g
    a = np.array(g.exterior.coords)[:-1]
    return np.round(np.column_stack([a[:, 0] - X0, Y1 - a[:, 1]]) * 10).astype(int).ravel().tolist()
def tall(r, g):         # mapped height or floors where known, otherwise a typical value for the footprint
    return r.get("height") or 3.2 * (r.get("num_floors") or (2 if g.area < 60 else 3 if g.area < 500 else 4))
line = lambda g: np.round(np.column_stack([np.array(g.coords)[:, 0] - X0, Y1 - np.array(g.coords)[:, 1]]), 1).ravel().tolist()
# Drawn buildings must agree with the grid: trim them to stay 1 m or more clear of the space where a drop can be.
# (sim.js keeps the drop CLEAR = 1.15 m away from building cells.)
open_cells = shapely.union_all([shapely.geometry.shape(s) for s, v in shapes((surf != BUILDING).astype("uint8"), transform=T) if v == 1])
shapely.prepare(open_cells); lanes = open_cells.buffer(-1.0, quad_segs=2); parts = shapely.get_parts(lanes); tree = shapely.STRtree(parts)
def solid_parts(g):
    near = parts[tree.query(g, predicate="intersects")]
    near = [q.intersection(g.buffer(2).envelope) for q in near]
    out = []
    def split(q):                                          # no holes in the output format: cut a ring-shaped building in two
        for q in shapely.get_parts(q):
            if q.geom_type != "Polygon" or q.area < 10 or q.buffer(-1.1).is_empty: continue      # skip slivers
            if q.interiors:
                x = q.interiors[0].centroid.x; a, b, c, d = q.bounds
                split(q.intersection(shapely.box(a, b, x, d))); split(q.intersection(shapely.box(x, b, c, d)))
            else: out.append(q)
    split(g.difference(shapely.union_all(near)) if near else g)
    return sorted(out, key=lambda q: -q.area)
drawn, extra = [], []
for i, (r, g) in enumerate(B):
    ps, t = [] if i in false else solid_parts(g), round(tall(r, g), 1)
    drawn.append([t] + ring(ps[0]) if ps else [t]); extra += [[t] + ring(q) for q in ps[1:]]

# ---------- names for the map ----------
labels, seen = [], set()
def label(kind, text, p, rank):
    key = "sewage" if "Sewage" in text else text.lower().replace(" ", "")
    if text.isascii() and key not in seen and box.buffer(-25).contains(p): seen.add(key); labels.append([kind, text, round(p.x - X0), round(Y1 - p.y), rank])
nm = lambda r: (r["names"] or {}).get("primary")
for r, g in sorted(water, key=lambda t: -t[1].area):
    if nm(r) and "Polygon" in g.geom_type and r["class"] in still and 5e3 < g.area < 1e8 and g.intersects(box): label("water", nm(r), g.intersection(box).representative_point(), 0)
BIG = {"golf", "military", "developed", "education", "medical", "park", "recreation"}
for r, g in sorted(land, key=lambda t: -t[1].area):
    if nm(r) and r["subtype"] in BIG and 2.5e4 < g.area < 1e7 and g.intersects(box) and g.intersection(box).area > 1.5e4: label("place", nm(r), g.intersection(box).representative_point(), 1)
for r, g in areas_named:
    if nm(r) and g.geom_type == "Point": label("area", nm(r), g, 1 if r["subtype"] == "locality" else 2)
length = {}
for r, g, w in carriage:
    if nm(r) and w >= 9: length.setdefault(nm(r), []).append(g.intersection(box))
for k, gs in sorted(length.items(), key=lambda t: -sum(g.length for g in t[1]))[:8]:
    if sum(g.length for g in gs) > 250: label("road", k, max(gs, key=lambda g: g.length).interpolate(.5, normalized=True), 3)
minor = {}
for r, g, w in carriage:
    if nm(r) and w < 9: minor.setdefault(nm(r), []).append(g.intersection(box))
for k, gs in minor.items():                                # small streets, shown only when zoomed in
    if sum(g.length for g in gs) > 80: label("street", k, max(gs, key=lambda g: g.length).interpolate(.5, normalized=True), 4)
print("labels:", ", ".join(f"{k[1]} ({k[0]})" for k in labels))
json.dump(dict(labels=labels, buildings=drawn + extra,
               roads=[[w, names.index((r["names"] or {}).get("primary") or "") if ((r["names"] or {}).get("primary") or "") in names else 0] + line(g)
                      for r, g, w in carriage if g.geom_type == "LineString"]),
          open(out / "scene.json", "w"), separators=(",", ":"))
print("grid", N, "relief", round(float(zz.max() - zz.min()), 1), "m; surface shares",
      {n: round(float((surf == i).mean()), 3) for i, n in [*enumerate("yard road green storm_drain water building".split()), (NATURAL, "natural_drain")]})
