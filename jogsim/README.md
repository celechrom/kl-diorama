# JogSim: Daerah Istimewa Yogyakarta diorama

A 3D diorama of the whole province, cut along the province border, from the Merapi crater to the Indian Ocean.
It is a separate app in this repo. The Pages workflow builds it into `dist/jogsim`, so it lives at `/kl-diorama/jogsim/`.

## Data (baked)

`.github/workflows/jogsim-data.yml` runs `pipeline/fetch.sh` and `pipeline/build.py` and force-pushes the result to the
orphan branch `jogsim-data` (folder `data/`, plus `fetch.log` and `build.log`). Then it starts the Pages deploy.
It runs on changes to `jogsim/pipeline/**`, every Sunday, and by hand (Actions → JogSim data bake → Run workflow).
If a bake fails, the logs go to the branch `jogsim-log`.

| Layer | Source |
|---|---|
| Buildings, roads, rail, rivers, land use, places, province border | OpenStreetMap (ODbL), Geofabrik Java extract |
| Terrain, 25 m tiles / 100 m overview | Copernicus GLO-30 DEM (ESA, AWS open data) |
| Merapi summit, 10 m | D-Claw Merapi `DEMPredict.tt3` (8 m, github.com/khavidsaputra02) |

Building heights: OSM `building:levels` / `height` where tagged, else estimated from footprint area and local building density.
Trees: placed from land use, slope, height and settlement density (not individual OSM trees).

Frame: 1 unit = 1 m, +x east, +z south, origin at the Merapi summit (`pipeline/frame.py`). Tiles are 4 km.

## Data (live, in the browser)

| Panel row | Source | Route |
|---|---|---|
| Weather (20 points), rain, cloud, wind | Open-Meteo | direct (CORS) |
| South sea waves | Open-Meteo Marine | direct |
| Merapi level, VONA ash height | MAGMA Indonesia (PVMBG) | relay `/api/magma` |
| Earthquakes | BMKG + USGS | relay `/api/bmkg`, USGS direct |
| Aircraft | adsb.lol (ODbL) | relay `/api/adsb` |
| Airport METAR (WAHH, WAHI) | BMKG Aviation | relay `/api/bmkgav` |

The relay is the Dioramai Vercel project (`relay/`). When a source fails, the panel shows it as failed; the scene uses no invented values
for it. Only the Merapi plume needs a level to draw: without MAGMA it uses level III (Siaga), the level in force in late 2026.

## Local

```
cd jogsim && npm ci
git fetch origin jogsim-data && git --work-tree=public checkout FETCH_HEAD -- data && git reset
npm run dev        # http://127.0.0.1:8099, /api/* goes to the Vercel relay
```
