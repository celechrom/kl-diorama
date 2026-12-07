# Dioramai

A real-time 3D architectural diorama of central Kuala Lumpur in the web browser.
It uses real open data: OpenStreetMap for buildings, roads, rail, water and trees,
and the Copernicus DEM for ground elevation.

**Live:** https://celechrom.github.io/kl-diorama/ (GitHub Pages, built from `main` by `.github/workflows/pages.yml`).

Dioramai is built on an MIT-licensed diorama engine by 0xNihilist that was first made
for Jakarta. Dioramai keeps the engine and replaces the Jakarta data, landmarks,
settings, assets and interface with Kuala Lumpur ones.

## Status

Version 0.1.0. Engine preparation is complete. The KL map data is not in the
repository yet. You must fetch it before you can see Kuala Lumpur (see below).

| Part | Status |
| --- | --- |
| City config (`city.config.json`) | Done |
| OSM fetch and compile script (`scripts/fetch-city-osm.py`) | Done, not yet run on live data |
| Elevation fetch script (`scripts/fetch-city-dem.mjs`) | Done, not yet run on live data |
| Jakarta landmark modules | Removed from the boot sequence |
| Indonesian shop brands, Jakarta district rules, TransJakarta stops | Turned off (`features` in `city.config.json`) |
| Jakarta x/z position rules | Audited. Rules that touched the KL area are off for KL (`jakartaGrammars: false`). See `docs/jakarta-rules-audit.md` |
| Clock | MYT (UTC+8) |
| Sun position | Real solar position for KL (latitude, longitude, date) |
| Area labels | From OSM `place` nodes (no hand-placed coordinates) |
| Page text | English (main controls). Some messages are still in Indonesian |
| Petronas Twin Towers landmark module | Done (`src/world/landmarks-kl/petronas-towers.js`). Rendered and visually inspected from oblique, close and night views; not yet compared side by side with photos |
| Merdeka 118 and Stadium Merdeka module | Done (`src/world/landmarks-kl/merdeka-118.js`). Rendered and visually inspected from oblique, perspective and night views; not yet compared side by side with photos |
| KL Tower module | Done (`src/world/landmarks-kl/kl-tower.js`): shaft, pod (276 m deck, 282 m restaurant, 300 m Sky Deck, 335 m roof), antenna to 421 m, night lights. Rendered and inspected; not compared side by side with photos |
| Bukit Nanas | OSM forest seeded on a 10 m grid (closed canopy). Ground stays flat (diorama mode), so the hill is not raised |
| Dataran Merdeka heritage module | Done (`src/world/landmarks-kl/heritage-merdeka.js`): Sultan Abdul Samad Building (brick with white banding, two-storey arcades, copper onion domes, clock tower to 41 m, clock faces), National Textile Museum towers, Masjid Jamek (three white onion domes, main 21.3 m; banded minarets with chhatris, 27 m), 95 m flagpole with the Malaysian flag, night floodlight. Rendered and inspected; not compared side by side with photos |
| Flags | All OSM flagpoles fly the Jalur Gemilang (`flag: "MY"` in `city.config.json`); the upstream Jakarta flagpole is off |
| Skyline view | Done. Button **Skyline** or key **K** (`?skyline=1`) |
| Live flights | Done. adsb.lol (ODbL) through the same-site proxy `/api/adsb` (Vite dev/preview proxy and Vercel rewrite). Radar panel at true scale; 3D aircraft within 14 km at true position and heading, height not to scale |
| Live buses | Done. Rapid KL and MRT feeder buses from data.gov.my GTFS Realtime (CC BY 4.0), snapped to OSM roads, updated every 30 s. Key **L** turns the live layer on or off (`?live=0`) |
| Live road congestion | Not available as open data. Simulated cars stay |
| KL rail | Done. Lines and stations from OSM route relations and stop areas: LRT Ampang/Sri Petaling (AMY, 6 cars), LRT Kelana Jaya (Innovia, 4 cars), KL Monorail (Scomi SUTRA, 4 cars, on a 0.85 m beam with T-piers), KTM Komuter (Class 92, 6 cars). Ramps where a line changes level; LRT tunnels run 12 m under the ground (hidden). Liveries are PROPOSED (no logos) |
| Upstream Jakarta assets | Replaced. Jakarta brand and government logos removed; vehicle, bus, helicopter and rail textures redrawn for KL by `scripts/make-kl-assets.py` (no logos, Malaysian plates); Indonesian sound recordings removed; new favicon |
| Gradual loading | The first view is a far view of the whole centre. Street furniture, transit decor, trains, people, landmark detail and the 12.5 MB ground-detail map load on the first zoom-in (`detail.zoom` in `city.config.json`; `?full=1` loads all at start). Flyover and girder meshes use Float32 buffers (about 300 MB less heap at start in the headless test) |
| Sound | Malaysian field recordings (Radio Aporee, open licences) for rain, thunder, day and night beds, dusk birds and the station bed; azan from the OSM mosques at JAKIM-method prayer times for today (`src/audio/prayer-times.js`). Street traffic and rail sounds are still generic proxies. See `public/audio/CREDITS.md` |
| Fast loading | Poster image at once (`public/poster.jpg`, `npm run make:poster`); sound starts on the first click, thunder is made on the first storm; live data waits 4 s; parallel shader compile; delta-filtered packs (start data 4.9 → 2.3 MB, materials 1.4 → 0.6 MB, ground detail 12.5 → 6.3 MB); lossless WebP atlases (0.66 → 0.24 MB); site-trim loads on zoom-in; fast footbridge builder; geometry cache in IndexedDB and a service worker for repeat visits. Start download 11.8 → 6.3 MB (headless test) |
| Inspection mode | `?clean=1` or `window.__klClean()` hides clouds and turns off tilt-shift blur |

## Area

City centre core, about 4.2 km × 3.9 km:

- West: 101.6840° E, East: 101.7220° E
- South: 3.1330° N, North: 3.1680° N
- Origin (x = 0, z = 0): 101.7030° E, 3.1505° N

This area includes KLCC, Bukit Bintang, Bukit Nanas and KL Tower,
Merdeka 118, Petaling Street, Dataran Merdeka, Masjid Jamek, Masjid Negara
and the edge of KL Sentral. To change the area, edit `bbox` and `origin` in
`city.config.json`, then fetch the data again.

## Coordinates

- 1 unit = 1 metre.
- `x = (lon − LON0) × KX` (+X = east)
- `z = −(lat − LAT0) × KZ` (+Z = south)
- `KX` and `KZ` are metres per degree on the WGS84 ellipsoid at the origin
  latitude (KX ≈ 111152.3, KZ ≈ 110577.6 at 3.1505° N).

## Get the data

You need Python 3 and Node.js 22 or newer. The scripts connect to:

- `overpass-api.de`, `lz4.overpass-api.de`, `overpass.kumi.systems` (OpenStreetMap)
- `api.open-meteo.com` (Copernicus DEM GLO-90 elevation)

```bash
npm install
npm run fetch:data      # elevation, then OSM (takes 2 to 5 minutes)
npm run dev             # http://127.0.0.1:8098/
```

The OSM script keeps raw tiles in `.cache/osm-tiles/`. If a tile fails, run the
script again. It continues from the cache.

If you export OSM data yourself (for example, from overpass-turbo.eu as JSON),
compile it with:

```bash
python3 scripts/fetch-city-osm.py --raw path/to/export.json
```

## Run

```bash
npm run dev       # development server
npm run build     # compiles the world bakes, then builds to dist/
npm run preview
```

Useful URL options: `?ll=101.7116,3.1579` (start at a longitude, latitude),
`?cam=x,z,zoom,yaw`.

## Data and licenses

- Map data © OpenStreetMap contributors, ODbL 1.0.
- Elevation: Copernicus DEM GLO-90 through the Open-Meteo Elevation API.
- Live flights: adsb.lol (ODbL 1.0). Live buses: data.gov.my GTFS Realtime (CC BY 4.0).
- Ground textures: ambientCG (CC0). Audio: see `public/audio/CREDITS.md`.
- Code: MIT. See `LICENSE`. Original engine code © 0xNihilist (MIT).

## Known work to do

1. Fetch the live KL data and check landmark positions against OSM.
2. Done: audit of the Jakarta coordinate rules (`docs/jakarta-rules-audit.md`).
3. Done: KL rail (see the status table). MRT Kajang and Putrajaya lines are
   underground in the city centre and are not shown.
4. Bespoke KL landmark modules in `src/world/landmarks-kl/`.
5. KL sounds: a street bed from inside the diorama area (Petaling Street recording could not be downloaded), LRT/Monorail/KTM pass-bys, station announcements.
   Needs network access to Wikimedia Commons / archive.org.
6. Translate the remaining Indonesian UI messages.
