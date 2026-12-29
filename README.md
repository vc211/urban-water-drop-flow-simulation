# Journey of a drop

A 3D browser game. Follow one drop of rain through a real 2 km square of Bengaluru (Challaghatta valley, above Bellandur Lake), change what is in its way, and compare your storm with the same storm and no action.

## Run it
**Play online:** https://vc211.github.io/urban-water-drop-flow-simulation/

To run it locally, you need Git, Python 3 and a modern browser. There is nothing to install or build.

1. Clone the repository:

       git clone https://github.com/vc211/urban-water-drop-flow-simulation.git
       cd urban-water-drop-flow-simulation

2. Start a local server:

       python3 -m http.server 8000 --directory web

3. Open http://localhost:8000 in your browser.

Press `Ctrl+C` in the terminal to stop. Opening `index.html` directly as a file will not work.

## Files
- `web/sim.js`: physics only, also the worker. `web/levels.js`: levels and scoring. `web/game.js`: 3D scene and game flow.
- `tools/build_terrain.py`: makes `web/data/` from GEM-15 and Overture Maps.
- `tools/build_heights.py`: improves the building heights in `web/data/scene.json`. Run it after `build_terrain.py`.
- `tools/build_local.py`: makes `web/data/local.json` and `web/data/drains_kgis.json` from bharatlas.
- `tests/`: `node --test tests/*.test.mjs`

## Terrain
- Source: GEM-15 v1.1 (Google), band `dsm_percentile_5`, 15 m, EGM2008 heights.
- P5 belongs to the *surface* model. Where it is more than 2 m above GEM-15's bare-earth DTM it is still seeing roofs or trees. Those cells are filled from the DTM plus the offset of nearby good P5 cells. Here 68% of cells pass; in central Koramangala only 12% do, which is why this site was chosen.
- Good cells are lightly smoothed (one-cell Gaussian; 0.2 m RMS change) to suppress noise, then resampled to 3 m.
- Kerbs (15 cm), drain depth (1.8 m, always running downhill) and street inlets are typical values, not surveyed. False pits deeper than 8 cm are filled.

## Natural drains and storm water drains
The type comes from the Overture Maps `class` tag. The rule is in `tools/build_terrain.py`.

| | Natural drain | Storm water drain |
|---|---|---|
| Overture class | `stream`, `river` | `drain`, `canal`, `ditch` |
| Colour on the ground | green | grey |
| Manning roughness | 0.045 | 0.025 |
| Soaking | 10 mm per hour | 2 mm per hour |
| Water the ground can take | 150 mm | 20 mm |

- The physics values are typical, not measured on site. Both types use the same depth.
- Where both tags overlap, storm water wins. Channels with no tag (short inferred links, narrow ponds) take the type of the nearest tagged one.
- The main valley channel (C100) is tagged as a drain, although it may follow an old stream.
- Natural drains here are in the west, around the golf course. None is inside a level, so they matter only in Free play.

## Runway and taxiways
The lines and aprons come from Overture Maps (OpenStreetMap). Taxiway widths are mapped. The runway width, 61 m (200 ft), is from [OurAirports](https://ourairports.com/airports/VOBG/). They are only drawn: the water treats them as open ground, which soaks up more rain than real tarmac. Painted markings are simplified. Building outlines that lie mostly on a runway or taxiway are left out as false detections (three here). So are outlines within 20 m of a runway edge (two here); whether those two are real is not known.

## Roads over open drains
Where a road crosses an open drain, the road is level and the drain passes below it. The crossings come from the mapped lines; the decks are not surveyed.
- The deck height is carried across from the road on both sides.
- The passage below is as wide as the drain, so the road does not hold the water back.
- Lanes that stop at a drain without crossing it have no deck.

## Covered drains
Seven stretches of drain are tagged `tunnel` in OpenStreetMap, including C103 under the HAL Airport runway. They were mapped by volunteers, not surveyed.
- The ground above keeps its normal height and surface. The dashed line on the map shows the route, and the dots show the open mouths.
- Water goes from the upstream mouth to the downstream mouth. The flow is limited by the entrance, by friction in the box (Manning 0.015) and by the water level at the far end.
- Every box is 3.6 m wide and 1.8 m high. This is assumed: the map gives no size.
- Street inlets above a covered drain empty into it. If its far mouth is outside the simulated area, that water counts as having left.
- Not modelled: travel time and storage inside the tunnel. Buildings above tunnels stay cut away where the game first drew an open drain.

Place names on the map come from Overture (divisions, land use, water and main roads).

## Building heights
Mapped heights or floor counts where they exist (about 1% of buildings), then Google Open Buildings 2.5D Temporal (2023) with a local correction, then a typical height by footprint. Average error is about 4 m, tested on 1,893 buildings around the site. For show only: the water treats every building as solid.

## Local records
From [bharatlas](https://bharatlas.com), for information only. The water simulation does not use them. The wave button beside the map shows the old lake and the drains.
- Old lake: outline of Challaghatta Tank (59 ha), much of it a golf course today.
- Wards: named in the story of the drop.
- Groundwater: Bengaluru East drew 161% of its yearly available groundwater ([Central Ground Water Board, 2020 assessment](https://bharatlas.com/view/cgwb_gw_extraction)). Newer assessments exist.
- Official drains: a guide only. Many differ from the drains in this game, and some cross the airport runway.

## Physics
- 2D shallow water, local-inertial form (Bates, Horritt & Fewtrell 2010), Manning friction, rain, soaking by surface type.
- Speed breakers and walls are crest heights on cell edges (broad-crested weir law), so a 10 cm bump works on a 3 m grid.
- The drop is a parcel carried by the flow. It ends when it reaches the lake or the edge, sits still for 4 minutes, or is more likely than not to have soaked in.
- The drop never enters a building: building cells are solid, it keeps 1.15 m from walls, drawn outlines are trimmed to match the grid, and pipes are routed under streets and open ground. A test checks this against the drawn outlines.
- Not modelled: eddies and momentum advection, splashes, evaporation, real pipe networks, water entering from outside the area.

This is for awareness. It is not a flood forecast.

## Another place
    pip install rasterio pyarrow shapely pyproj scipy
    python tools/build_terrain.py --lon 77.61 --lat 12.94 --name "My place"
Free play works anywhere GEM-15 has data (not China, Russia, Mongolia, Greenland or Antarctica) if the 2 km square sits inside one 1-degree cell and has a mapped drain. The three levels are tuned to this site: update `win`, `drop` and `home` in `levels.js`.

## Credits
GEM-15, Google (CC BY 4.0). Overture Maps Foundation, © OpenStreetMap contributors (ODbL), with building outlines from Google Open Buildings and Microsoft. Building heights: Open Buildings 2.5D Temporal, Google (CC BY 4.0). three.js (MIT). Runway width: OurAirports (public domain).

Local records via bharatlas: Central Water Commission, India-WRIS (CC0); OpenCity / Oorvani Foundation (CC0); Central Ground Water Board, via CoRE Stack (CC BY 4.0); K-GIS and KSRSAC, Government of Karnataka, KLCDA/EMPRI, OpenCity and India-WRIS (K-GIS terms, non-commercial).

## Licence
The code is under the [MIT License](LICENSE). It does not cover the map data in `web/data/`, which is derived from the sources above and keeps their terms (CC BY 4.0, CC0 and ODbL).

**`web/data/drains_kgis.json` is for non-commercial use only** (K-GIS terms). Delete it for commercial use; the game still works.

`web/three.min.js` is three.js, under its own MIT licence.
