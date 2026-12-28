"""Give the buildings better heights. Only the heights in web/data/scene.json change; the water does not use them.

    pip install geopandas pyarrow rasterio
    python tools/build_heights.py

Run it after build_terrain.py, which writes a typical height for most buildings. For each building this uses, in order:
    1. the mapped height, or floors x 3.2 m, from Overture Maps
    2. Google Open Buildings 2.5D Temporal (2023, CC BY 4.0), corrected with the straight line below
    3. the typical height that is already there, where 2.5D does not see a building
The line was fitted to 1,893 buildings with known heights or floors in OpenStreetMap, within a 7 km square around the site.
Average error there: 3.9 m, against 6.2 m for typical heights. Another city needs another MANIFEST and its own fit.
Pass --cache DIR to keep the downloads; the first Overture query takes a few minutes.
"""
import argparse, json, os, pathlib, tempfile, urllib.request
import geopandas as gpd, numpy as np, shapely
import pyarrow.compute as pc, pyarrow.dataset as ds, pyarrow.fs as pafs, pyarrow.parquet as pq
import rasterio
from rasterio.features import rasterize
from rasterio.transform import from_origin
from rasterio.windows import from_bounds

os.environ.setdefault("GDAL_DISABLE_READDIR_ON_OPEN", "EMPTY_DIR")
OVERTURE = "overturemaps-us-west-2/release/2026-12-16.0/theme=buildings/type=building/"
BUCKET = "https://storage.googleapis.com/open-buildings-temporal-data/"
MANIFEST = BUCKET + "v1/manifests/3b_EPSG_32643_2023_06_30.json"      # south India, UTM zone 43
CRS, FLOOR, CELL = 32643, 3.2, 2.0                 # CELL: 2.5D is read at 2 m, as in the fit
SLOPE, OFFSET = 0.748, 2.819                       # height = SLOPE x (90th percentile in the outline) + OFFSET
SEEN = 0.3                                         # below this average "building presence", 2.5D is not used

ap = argparse.ArgumentParser()
ap.add_argument("--cache", default=None)
A = ap.parse_args()
data = pathlib.Path(__file__).resolve().parents[1] / "web/data"
cache = pathlib.Path(A.cache or tempfile.mkdtemp()); cache.mkdir(parents=True, exist_ok=True)
m = json.loads((data / "terrain.json").read_text()); scene = json.loads((data / "scene.json").read_text())
X0, Y1, SIZE = m["x0"], m["y1"], m["n"] * m["dx"]
bounds = X0 - 60, Y1 - SIZE - 60, X0 + SIZE + 60, Y1 + 60

# ---------- mapped buildings ----------
f = cache / "overture.parquet"
if not f.exists():
    x0, y0, x1, y1 = gpd.GeoSeries([shapely.box(*bounds)], crs=CRS).to_crs(4326).total_bounds
    b = lambda k: pc.field("bbox", k)
    d = ds.dataset(OVERTURE, filesystem=pafs.S3FileSystem(anonymous=True, region="us-west-2"), format="parquet")
    pq.write_table(d.to_table(columns=["geometry", "height", "num_floors"],
                              filter=(b("xmin") < x1) & (b("xmax") > x0) & (b("ymin") < y1) & (b("ymax") > y0)), f)
t = pq.read_table(f, columns=["geometry", "height", "num_floors"]).to_pandas()
real = gpd.GeoDataFrame(t[["height", "num_floors"]], geometry=gpd.GeoSeries.from_wkb(t.geometry), crs=4326).to_crs(CRS)
real = real[real.geom_type.isin(["Polygon", "MultiPolygon"]) & (real.area > 20)].reset_index(drop=True)
real["known"] = real.height.fillna(real.num_floors * FLOOR)

# ---------- 2.5D heights ----------
f = cache / "manifest.json"
if not f.exists(): f.write_bytes(urllib.request.urlopen(MANIFEST, timeout=120).read())
man = json.loads(f.read_text())
n = round((bounds[2] - bounds[0]) / CELL)
height, seen = np.zeros((n, n)), np.zeros((n, n))
for s in (s for t in man["tilesets"] for s in t["sources"]):
    a, d = s["affineTransform"], s["dimensions"]; x, y = a["translateX"], a["translateY"]
    w = max(x, bounds[0]), max(y - d["height"] * .5, bounds[1]), min(x + d["width"] * .5, bounds[2]), min(y, bounds[3])
    if w[0] >= w[2] or w[1] >= w[3]: continue
    r, r1, c, c1 = (round(v / CELL) for v in (bounds[3] - w[3], bounds[3] - w[1], w[0] - bounds[0], w[2] - bounds[0])); h, k = r1 - r, c1 - c
    with rasterio.open("/vsicurl/" + (man["uriPrefix"] + s["uris"][0]).replace("gs://open-buildings-temporal-data/", BUCKET)) as src:
        q = src.read([2, 3], window=from_bounds(*w, src.transform), out_shape=(2, h, k))
    ok = q[0] >= 0                                 # tiles overlap and are -99 outside their own area
    height[r:r + h, c:c + k][ok] = q[0][ok]; seen[r:r + h, c:c + k][ok] = q[1][ok]
label = rasterize([(g, i + 1) for i, g in enumerate(real.geometry)], (n, n), transform=from_origin(bounds[0], bounds[3], CELL, CELL), dtype="int32")
cells = gpd.pd.DataFrame(dict(b=label.ravel() - 1, h=height.ravel(), s=seen.ravel())).query("b >= 0").groupby("b")
real["model"] = (SLOPE * cells.h.quantile(.9) + OFFSET).where(cells.s.mean() >= SEEN).clip(lower=3)

# ---------- write: match each drawn outline to the building it came from ----------
poly = lambda b: shapely.Polygon(np.column_stack([X0 + np.array(b[1::2]) / 10, Y1 - np.array(b[2::2]) / 10])).buffer(0)
B = scene["buildings"]; ids = [i for i, b in enumerate(B) if len(b) >= 7]
shape = np.array([poly(B[i]) for i in ids]); tree = shapely.STRtree(real.geometry.values)
used = dict(mapped=0, model=0, typical=0)
for i, g in zip(ids, shape):
    near = tree.query(g, predicate="intersects")
    src = real.iloc[near[np.argmax(shapely.area(shapely.intersection(real.geometry.values[near], g)))]] if len(near) else None
    kind = "typical" if src is None else "mapped" if src.known > 0 else "model" if src.model > 0 else "typical"
    if kind != "typical": B[i][0] = round(float(src.known if kind == "mapped" else src.model), 1)
    used[kind] += 1
(data / "scene.json").write_text(json.dumps(scene, separators=(",", ":")))
print("outlines:", used, "| heights 5/50/95/max:", np.percentile([B[i][0] for i in ids], [5, 50, 95, 100]).round(1))
