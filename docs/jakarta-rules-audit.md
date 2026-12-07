# Jakarta rules audit (KL Diorama)

Date: 2026-12-07

## Purpose

The JakSim engine has many rules that use fixed Jakarta positions (x/z in metres
from the Jakarta origin). KL Diorama uses the same x/z frame with a KL origin
(101.7030 E, 3.1505 N). Thus a Jakarta rule with a box inside the KL slab
(x −2112…2112, z −1936…1936) can change KL by mistake.

This audit finds these rules and turns them off for KL with the flag
`CITY.features.jakartaGrammars` (`false` in `city.config.json`).

## Method

1. `audit.py` found 389 lines with coordinate comparisons and about 1,900 lines
   with Jakarta place names.
2. A second scan found all literal x/z pairs and `Math.hypot(x ± a, z ± b)`
   centres inside the KL slab, in the modules that `src/main.js` loads.
3. All OSM IDs in the code (`w…`, `r…`, `n…`) were compared with the KL data
   (23,523 IDs). Result: 0 matches. Rules that use Jakarta OSM IDs do not
   touch KL.
4. Rules that use `toXZ(lon, lat)` with Jakarta coordinates (106.8 E, −6.2 N)
   resolve to points about 1,200 km from KL. They do not touch KL.
5. Name rules (regular expressions) were tested against the 1,606 KL names.
   Most are generic type rules (hotel, masjid, school). They stay on.

## Rules turned off for KL

| File | Rule | Effect in KL before the fix |
|---|---|---|
| `src/world/vegetation/trees-wind-bakes.js` | `isMonasZone` (430 m box at x −39, z −908) | Trees in Chow Kit got the "Monas park" species mix and were never thinned. |
| same | Danareksa plaza and CSW boxes | Trees removed from 2 small boxes near Jalan Tuanku Abdul Rahman. |
| same | Lapangan Banteng, Katedral, Silaturahim, Pos Bloc boxes | Trees removed near Kampung Baru. |
| same | Istana / Mahkamah Agung tree clearance and royal palms | Trees removed and 12 palms added in Chow Kit / Kampung Periah. |
| same | Sultan Hotel palms | Fixed palms added (outside slab, turned off for clarity). |
| same | Jakarta-Merak, Cideng, Tarakan, Tomang, Harmoni, Grogol planting corridors | Mostly outside slab. Tarakan and Harmoni palms were at fixed points. |
| same | SCBD, Thamrin, Grogol campus, Medan Merdeka civic drop boxes | Trees removed near Jalan Sultan Ismail and Bukit Bintang. |
| same | `inTaZone` and Medan Merdeka Stage-1 boxes | Trees removed near KLCC west and Chow Kit. |
| `src/world/ground.js` | Istana and Mahkamah Agung lawns (`ISTANA_BOUND`, `MA_BOUND`) | 2 synthetic lawn polygons on top of Chow Kit blocks. |
| same | Istana and MA plaza list | Paved plaza marks in the ground texture. |
| same | DEM flatten boxes (Monas, Istana, Lapangan Banteng) | Terrain flattened in 3 KL boxes. |
| `src/world/streetscape/street-furniture.js` | Istana / MA sterile zones | No cars, stalls or props in 2 KL blocks. |
| same | Harmoni box, modern civic corridor, Grand Indonesia box, Kebon Kacang box | Wrong street props near Kampung Baru and Bukit Bintang. |
| same | Grand Indonesia parking bays | Parked cars and motorcycles at fixed points near Bukit Bintang. |
| `src/world/streetscape/transit-decor.js` | MRT Bundaran HI / Thamrin entrance pavilions | 6 MRT Jakarta entrances at fixed points. |
| same | Istana / MA sterile zones for videotrons | No videotrons in 2 KL blocks. |
| same | Curated Jakarta videotron list | Inactive (lon/lat far away), turned off for clarity. |
| same | Synthetic Stasiun Juanda | Elevated station record added in Kampung Baru (not seen in renders, because it needs Jakarta rail). |
| same | Tanah Abang transit hub (station hall, skybridge, depot, 3D signs) | Built from a fixed frame at x −1854, z 70 (not seen in renders). |
| `src/sim/trains-peds-life.js` | Jakarta station table (Juanda, Gambir, Tanah Abang, …) | Train stops and labels with Jakarta names at KL points. |
| same | Tanah Abang hall box, station commuter sim | Pedestrian rules at a fixed KL point. |
| `src/sim/traffic.js` | Congestion hot spots and choke points with raw x/z | More traffic at 3 fixed KL points. |
| `src/world/roads.js` | "DKI" footbridge style boxes, Harmoni busway paint box | Jakarta footbridge style in central KL. |
| `src/world/buildings/osm-buildings.js` | Sabang / Wahid Hasyim brand grammar | Indonesian shop brands (Alfamart, Indomaret) on KL buildings near Bukit Bintang. |
| `tests/terrain-hydro.test.mjs` | Jakarta DEM tests | Now skipped for KL. A new KL DEM test checks Bukit Nanas, Dataran Merdeka and the Klang-Gombak confluence. |

Already gated before this audit: `jakarta-districts.js`, Kyai Tapa and
Sudirman-Gatsu grammars, TransJakarta haltes, brand signs, synthetic jets,
Paspampres flag.

## Rules kept on

- Rules with boxes fully outside the KL slab (for example the MRT portal at
  z 4870…5476). They cannot match.
- Rules keyed by Jakarta OSM IDs or by Jakarta lon/lat. They cannot match.
- Generic rules: slab edges, area and height thresholds, building type rules,
  audio distance rules.
- Curation tables in `src/world/landmarks/*.js`. Only their ID data is
  imported. Their build functions do not run.

## Open items

- The train sim still uses the Jakarta corridor names (Bogor, Cikarang,
  Rangkas) to pair rail portals. KL rail (LRT, Monorail, MRT, KTM) needs its own
  route and station table.
- The generic OSM station rule skips names with "MRT" and "LRT". KL stations
  such as "MRT Merdeka" need a KL rule.
- Some loader and UI text is still Indonesian.

## Check

- `npx vite build`: pass.
- `npm test`: 43 pass, 2 skipped (Jakarta DEM), 0 fail.
- Renders before and after at Chow Kit, Kampung Baru, the west edge and
  Bukit Bintang: no errors, no missing geometry. Chow Kit shows more trees
  where the Istana clearance was.
