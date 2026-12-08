# Flight relay (Vercel)

GitHub Pages cannot proxy, and the open ADS-B APIs send no CORS header. This folder is a separate Vercel project with no build and no function: Vercel edge rewrites forward `/api/adsb/*` to api.adsb.lol, and add `Access-Control-Allow-Origin: *`.

Set up: Vercel → Add New Project → import `celechrom/kl-diorama` → Root Directory `relay` → Deploy. Live: https://dioramai-relay.vercel.app (project `dioramai-relay`). airplanes.live was removed: it answers Vercel with an HTML page, not JSON. Put the resulting URL in `city.config.json` → `live.flights.staticUrls`.

## JogSim routes

JogSim (`/jogsim/` on the Pages site) uses the same relay for sources that send no CORS header:

| Route | Destination | Use |
|---|---|---|
| `/api/magma/*` | magma.esdm.go.id | Merapi activity level page, VONA list (`/v1/vona?code=MER`) |
| `/api/bmkg/*` | data.bmkg.go.id | BMKG earthquake lists (`/DataMKG/TEWS/gempaterkini.json`, `gempadirasakan.json`) |
| `/api/bmkgav/*` | web-aviation.bmkg.go.id | METAR for WAHH and WAHI (`/va-map.php?data=1`) |

MAGMA and BMKG Aviation answers are cached 5 minutes at the edge, so many viewers make few requests.
