"""Add local records from bharatlas.com to the game: the old lake, wards, groundwater and official drains.

    pip install geopandas pyarrow
    python tools/build_local.py

Run it after build_terrain.py. It reads the map square from web/data/terrain.json and writes two files:
    web/data/local.json         open data (CC0 and CC BY 4.0)
    web/data/drains_kgis.json   official drains, NON-COMMERCIAL USE ONLY (K-GIS terms)
These are information only. The water simulation does not use them. Pass --cache DIR to keep downloads.
The old lake and the drains are for Bengaluru, so another place needs other layers.
"""
import argparse, json, pathlib, tempfile, urllib.request
import geopandas as gpd, numpy as np, shapely
from pyproj import Transformer

API = "https://bharatlas.com/api/v1"
FILES = "https://data.bharatlas.com"
WARDS = FILES + "/admin/wards-bengaluru-gba/wards_bengaluru_gba.61db3a4a.parquet"
DRAINS = FILES + "/water/bengaluru-lake-drain-buffers/Bengaluru_Lake_Drain_Buffers.00c3ab06.parquet"
OLD_LAKE = 310661                                  # Challaghatta Tank in India-WRIS
CRS = 32643

ap = argparse.ArgumentParser()
ap.add_argument("--cache", default=None)
A = ap.parse_args()
data = pathlib.Path(__file__).resolve().parents[1] / "web/data"
cache = pathlib.Path(A.cache or tempfile.mkdtemp()); cache.mkdir(parents=True, exist_ok=True)

def fetch(url, name):
    f = cache / name
    if not f.exists():
        ask = urllib.request.Request(url, headers={"User-Agent": "build-local/1.0"})
        with urllib.request.urlopen(ask, timeout=120) as r: f.write_bytes(r.read())
    return f

# ---------- the map square ----------
m = json.loads((data / "terrain.json").read_text())
X0, Y1, SIZE = m["x0"], m["y1"], m["n"] * m["dx"]
box = shapely.box(X0, Y1 - SIZE, X0 + SIZE, Y1)

def in_square(g):
    g = g.to_crs(CRS); g = g[g.intersects(box)].copy()
    g["geometry"] = g.geometry.make_valid().intersection(box).simplify(1)
    return g[g.area > 20]

def rings(g):                                      # each ring is a flat list x, y, x, y ... in metres from the top left
    out = []
    for p in shapely.get_parts(g):
        if p.geom_type != "Polygon": continue
        for r in [p.exterior, *p.interiors]:
            a = np.array(r.coords)[:-1]
            out.append(np.round(np.column_stack([a[:, 0] - X0, Y1 - a[:, 1]]), 1).ravel().tolist())
    return out

def write(name, d):
    (data / name).write_text(json.dumps(d, ensure_ascii=False, separators=(",", ":")) + "\n", encoding="utf-8")
    print(name, (data / name).stat().st_size // 1024, "KB")

# ---------- open data ----------
lake = gpd.read_file(fetch(f"{API}/layers/wris_waterbodies/export?where=objectid={OLD_LAKE}&format=geojson", "old_lake.geojson"))
lake_ha = float(lake.to_crs(CRS).area.sum() / 1e4)
wards = in_square(gpd.read_parquet(fetch(WARDS, "wards.parquet")))

lon, lat = Transformer.from_crs(CRS, 4326, always_xy=True).transform(X0 + SIZE / 2, Y1 - SIZE / 2)
gw = json.loads(fetch(f"{API}/ground?lat={lat:.5f}&lng={lon:.5f}", "ground.json").read_text())
gw = gw["sections"]["groundwater"]["cgwb_gw_extraction"]["features"][0]

write("local.json", dict(
    lake=dict(name="Challaghatta Tank", area_ha=round(lake_ha), rings=rings(in_square(lake).union_all())),
    wards=[dict(name=w.ward_name, corporation=w.Corporation, rings=rings(w.geometry)) for w in wards.itertuples()],
    groundwater=dict(unit=gw["block"], stage_pct=round(gw["sgw_dev_pe"], 1), status=gw["class"], extraction=round(gw["agwd_tot"], 1),
                     available=round(gw["na_gwa"], 1), assessment=2020, url="https://bharatlas.com/view/cgwb_gw_extraction"),
    credits=[dict(what="Old lake outline", source="Central Water Commission (India-WRIS), via bharatlas", licence="CC0-1.0", url="https://bharatlas.com/view/wris_waterbodies"),
             dict(what="Wards", source="OpenCity / Oorvani Foundation, via bharatlas", licence="CC0-1.0", url="https://bharatlas.com/view/wards_bengaluru_gba"),
             dict(what="Groundwater", source="Central Ground Water Board, 2020 assessment, via CoRE Stack and bharatlas", licence="CC-BY-4.0", url="https://bharatlas.com/view/cgwb_gw_extraction")]))

# ---------- official drains: kept in their own file because of their terms ----------
d = in_square(gpd.read_parquet(fetch(DRAINS, "drains.parquet")))
kind = lambda k: rings(d[d.kind == k].union_all())
write("drains_kgis.json", dict(
    licence="K-GIS terms: non-commercial use only", url="https://bharatlas.com/view/bengaluru_lake_drain_buffers",
    source="K-GIS and KSRSAC, Government of Karnataka; KLCDA/EMPRI and OpenCity; India-WRIS. Compiled by bharatlas.",
    note="A guide only. Drains without a survey plot are drawn as the strip beside the mapped line. Not for decisions about any plot.",
    surveyed=kind("Drain"), unsurveyed=kind("Possible drain buffer")))
print("wards:", ", ".join(wards.ward_name), "| old lake", round(lake_ha, 1), "ha | groundwater", gw["block"], round(gw["sgw_dev_pe"], 1), "%")
