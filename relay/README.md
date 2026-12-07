# Flight relay (Vercel)

GitHub Pages cannot proxy, and the open ADS-B APIs send no CORS header. This folder is a separate Vercel project with no build and no function: Vercel edge rewrites forward `/api/adsb/*` to api.adsb.lol, and add `Access-Control-Allow-Origin: *`.

Set up: Vercel → Add New Project → import `celechrom/kl-diorama` → Root Directory `relay` → Deploy. Live: https://dioramai-relay.vercel.app (project `dioramai-relay`). airplanes.live was removed: it answers Vercel with an HTML page, not JSON. Put the resulting URL in `city.config.json` → `live.flights.staticUrls`.
