#!/usr/bin/env python3
"""
Tiled Overpass OSM extractor and compiler for KL Diorama.

Reads city.config.json (origin, bbox, data paths), fetches OpenStreetMap
features from the Overpass API in tiles (with a raw tile cache so a broken run
can continue), and writes the compact engine schema to public/data/city.json.gz.

The schema is the same as the JakSim engine's city.json.gz format:
  [meta, ...records('b','p','r','l','w','a'), singletons(trees, roof, sig, xw,
   stop, flag, fount, bar, lu, art)]

Coordinates: 1 unit = 1 m. x = (lon - LON0) * KX (east), z = -(lat - LAT0) * KZ
(south). Stored values are quantized to QD metres (int).

Usage:
  python3 scripts/fetch-city-osm.py                 # fetch (uses cache) + compile
  python3 scripts/fetch-city-osm.py --raw file.json # compile from an Overpass JSON export
  python3 scripts/fetch-city-osm.py --offline       # compile from cached tiles only

Data: (c) OpenStreetMap contributors, ODbL 1.0.
"""

import argparse
import gzip
import json
import math
import os
import sys
import time
import urllib.parse
import urllib.request
from datetime import datetime, timezone

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), ".."))
CFG = json.load(open(os.path.join(ROOT, "city.config.json"), encoding="utf-8"))

LON0 = CFG["origin"]["lon"]
LAT0 = CFG["origin"]["lat"]
QD = CFG["quantum_m"]


def wgs84_m_per_deg(lat_deg):
    """Metres per degree of longitude and latitude on the WGS84 ellipsoid."""
    p = math.radians(lat_deg)
    m_lat = 111132.92 - 559.82 * math.cos(2 * p) + 1.175 * math.cos(4 * p) - 0.0023 * math.cos(6 * p)
    m_lon = 111412.84 * math.cos(p) - 93.5 * math.cos(3 * p) + 0.118 * math.cos(5 * p)
    return m_lon, m_lat


KX, KZ = wgs84_m_per_deg(LAT0)
BB = CFG["bbox"]


def to_xz(lon, lat):
    return ((lon - LON0) * KX, -(lat - LAT0) * KZ)


# Slab in metres (x: west->east, z: north->south)
SX0, SZ0 = to_xz(BB["west"], BB["north"])
SX1, SZ1 = to_xz(BB["east"], BB["south"])
SX0, SZ0, SX1, SZ1 = math.floor(SX0), math.floor(SZ0), math.ceil(SX1), math.ceil(SZ1)

PAD_DEG = 0.0009  # ~100 m fetch margin so clipped ways reach the slab edge
LON_MIN, LON_MAX = BB["west"] - PAD_DEG, BB["east"] + PAD_DEG
LAT_MIN, LAT_MAX = BB["south"] - PAD_DEG, BB["north"] + PAD_DEG

OUT_PATH = os.path.join(ROOT, CFG["data"]["osm"])
TILE_DIR = os.path.join(ROOT, CFG["data"]["rawCache"])
ENDPOINTS = CFG["overpass"]
MAX_H = 700.0  # Merdeka 118 is about 679 m with spire; keep real heights


def q_val(m):
    return int(round(m / QD))


def build_query(s, w, n, e):
    bb = f"({s:.6f},{w:.6f},{n:.6f},{e:.6f})"
    return f"""[out:json][timeout:120];
(
  way["building"]{bb};
  relation["building"]{bb};
  relation["type"="multipolygon"]["building"]{bb};
  way["building:part"]{bb};
  relation["building:part"]{bb};
  way["highway"]{bb};
  way["railway"~"^(rail|subway|light_rail|monorail|narrow_gauge)$"]{bb};
  way["waterway"~"^(river|canal|stream|drain)$"]{bb};
  way["natural"~"^(water|wood|scrub|grassland|tree_row)$"]{bb};
  relation["natural"="water"]{bb};
  way["leisure"~"^(park|garden|pitch|playground|recreation_ground|stadium|sports_centre|track)$"]{bb};
  relation["leisure"~"^(park|garden|stadium|sports_centre)$"]{bb};
  way["landuse"~"^(grass|forest|meadow|recreation_ground|residential|commercial|retail|industrial|institutional|education|cemetery|railway|construction|civic|religious)$"]{bb};
  way["amenity"~"^(parking|school|university|college|fountain|bus_station|marketplace)$"]{bb};
  way["public_transport"="platform"]{bb};
  way["barrier"~"^(fence|wall|hedge)$"]{bb};
  node["natural"="tree"]{bb};
  node["highway"~"^(traffic_signals|bus_stop)$"]{bb};
  node["public_transport"~"^(stop_position|platform)$"]{bb};
  node["amenity"="fountain"]{bb};
  node["historic"~"^(monument|memorial)$"]{bb};
  node["tourism"="artwork"]{bb};
  node["man_made"="flagpole"]{bb};
  node["place"~"^(suburb|quarter|neighbourhood)$"]{bb};
);
out body;
>;
out skel qt;"""


def fetch_tile(row, col, s, w, n, e, offline=False):
    os.makedirs(TILE_DIR, exist_ok=True)
    cache = os.path.join(TILE_DIR, f"tile{CFG['tiles']['rows']}x{CFG['tiles']['cols']}_{row}_{col}.json")
    if os.path.exists(cache) and os.path.getsize(cache) > 1000:
        data = json.load(open(cache, encoding="utf-8"))
        if len(data.get("elements", [])) > 10:
            print(f"  [cache] tile ({row},{col}): {len(data['elements'])} elements", flush=True)
            return data
    if offline:
        raise SystemExit(f"No cached tile ({row},{col}) and --offline was given")
    payload = urllib.parse.urlencode({"data": build_query(s, w, n, e)}).encode()
    last = None
    for attempt in range(8):
        url = ENDPOINTS[0] if attempt % 3 != 2 else ENDPOINTS[(attempt // 3 + 1) % len(ENDPOINTS)]
        try:
            print(f"  [fetch] tile ({row},{col}) try {attempt + 1} via {url.split('/')[2]}", flush=True)
            req = urllib.request.Request(url, data=payload, headers={
                "User-Agent": "KL-Diorama-Builder/1.0 (OpenStreetMap ODbL; github)",
                "Accept": "application/json",
            })
            with urllib.request.urlopen(req, timeout=150) as r:
                raw = r.read()
            data = json.loads(raw.decode("utf-8"))
            if "elements" not in data:
                raise RuntimeError("no 'elements' in response")
            json.dump(data, open(cache, "w", encoding="utf-8"))
            print(f"  [ok] tile ({row},{col}): {len(data['elements'])} elements, {len(raw) / 1024:.0f} KB", flush=True)
            time.sleep(2.0)
            return data
        except Exception as err:  # network, 429, 504
            last = err
            wait = min(40, 5 * (attempt + 1))
            print(f"  [retry] tile ({row},{col}): {err}; wait {wait}s", flush=True)
            time.sleep(wait)
    raise RuntimeError(f"tile ({row},{col}) failed: {last}")


RAIL_QUERIES = {
    # Route relations (members only): line code and colour for each rail way
    "rail_routes": '[out:json][timeout:90];relation["route"~"^(train|light_rail|monorail|subway)$"]({s},{w},{n},{e});out body;',
    # Station stop areas (name, ref codes, centre)
    "rail_stops": '[out:json][timeout:90];relation["public_transport"="stop_area"]({s2},{w2},{n2},{e2});out center tags;',
}


def fetch_rail(offline=False):
    """Fetch OSM rail route relations and station stop areas (cached in the tile cache)."""
    out = {}
    for key, q in RAIL_QUERIES.items():
        cache = os.path.join(TILE_DIR, key + ".json")
        if os.path.exists(cache) and os.path.getsize(cache) > 200:
            out[key] = json.load(open(cache, encoding="utf-8"))
            continue
        if offline:
            print(f"  [rail] no cache for {key}; rail lines and stations stay unnamed", flush=True)
            out[key] = {"elements": []}
            continue
        query = q.format(s=LAT_MIN, w=LON_MIN, n=LAT_MAX, e=LON_MAX,
                         s2=LAT_MIN - 0.008, w2=LON_MIN - 0.008, n2=LAT_MAX + 0.008, e2=LON_MAX + 0.008)
        payload = urllib.parse.urlencode({"data": query}).encode()
        for attempt in range(6):
            url = ENDPOINTS[attempt % len(ENDPOINTS)]
            try:
                req = urllib.request.Request(url, data=payload, headers={"User-Agent": "KL-Diorama-Builder/1.0 (OpenStreetMap ODbL; github)"})
                with urllib.request.urlopen(req, timeout=150) as r:
                    data = json.loads(r.read().decode("utf-8"))
                json.dump(data, open(cache, "w", encoding="utf-8"))
                out[key] = data
                break
            except Exception as err:
                print(f"  [rail retry] {key}: {err}", flush=True)
                time.sleep(5 * (attempt + 1))
        else:
            out[key] = {"elements": []}
    return out


def rail_line_code(tags):
    """Short line code for a route relation: AG, SP, KJ, MR, KC (KTM Komuter), ETS, ERL, KG, PY."""
    ref, net, name = (tags.get("ref") or ""), (tags.get("network") or ""), (tags.get("name") or "")
    if ref in ("AG", "SP", "KJ", "MR"):
        return ref
    if "Komuter" in net:
        return "KC"
    if "ETS" in net or name.startswith("ETS"):
        return "ETS"
    if "ERL" in net or "Express Rail" in (tags.get("operator") or ""):
        return "ERL"
    if ref == "9" or "Kajang" in name:
        return "KG"
    if ref == "12" or "Putrajaya" in name:
        return "PY"
    return ref or "?"


def apply_rail_data(L, rail):
    """Annotate rail way records with line codes ('ln') and colours ('lc'); list station stop areas."""
    way_lines = {}
    for el in rail.get("rail_routes", {}).get("elements", []):
        if el.get("type") != "relation":
            continue
        t = el.get("tags", {})
        code, col = rail_line_code(t), t.get("colour")
        for m in el.get("members", []):
            if m.get("type") == "way" and m.get("role", "") in ("", "forward", "backward"):
                d = way_lines.setdefault(m["ref"], {})
                d.setdefault(code, col)
    n = 0
    for rec in L.values():
        wid = int(rec["id"][1:].split("_")[0])
        d = way_lines.get(wid)
        if d:
            rec["ln"] = sorted(d)
            cols = [c for c in d.values() if c]
            if cols:
                rec["lc"] = cols[0]
            n += 1
    stations = []
    for el in rail.get("rail_stops", {}).get("elements", []):
        t, c = el.get("tags", {}), el.get("center")
        if not c or not t.get("name"):
            continue
        stations.append([round(c["lon"], 6), round(c["lat"], 6), t["name"], t.get("ref") or ""])
    print(f"Rail        : {n}/{len(L)} ways on a named route, {len(stations)} station stop areas", flush=True)
    return stations


def merge_elements(chunks):
    nodes, ways, rels = {}, {}, {}
    for data in chunks:
        for el in data.get("elements", []):
            t, i = el["type"], el["id"]
            bucket = nodes if t == "node" else ways if t == "way" else rels if t == "relation" else None
            if bucket is None:
                continue
            if i not in bucket or ("tags" in el and "tags" not in bucket[i]):
                bucket[i] = el
    print(f"Merged OSM graph: {len(nodes)} nodes, {len(ways)} ways, {len(rels)} relations", flush=True)
    return nodes, ways, rels


def fetch_all(offline=False):
    rows, cols = CFG["tiles"]["rows"], CFG["tiles"]["cols"]
    dlat, dlon = (LAT_MAX - LAT_MIN) / rows, (LON_MAX - LON_MIN) / cols
    chunks = []
    for r in range(rows):
        for c in range(cols):
            s, n = LAT_MIN + r * dlat, LAT_MIN + (r + 1) * dlat
            w, e = LON_MIN + c * dlon, LON_MIN + (c + 1) * dlon
            chunks.append(fetch_tile(r, c, s, w, n, e, offline))
    return merge_elements(chunks)


# ---------------- geometry ----------------

def clip_segment_box(x0, z0, x1, z1, xmin, zmin, xmax, zmax):
    dx, dz = x1 - x0, z1 - z0
    t0, t1 = 0.0, 1.0
    for p, q in ((-dx, x0 - xmin), (dx, xmax - x0), (-dz, z0 - zmin), (dz, zmax - z0)):
        if abs(p) < 1e-12:
            if q < 0:
                return None
        else:
            r = q / p
            if p < 0:
                if r > t1:
                    return None
                t0 = max(t0, r)
            else:
                if r < t0:
                    return None
                t1 = min(t1, r)
    return (x0 + t0 * dx, z0 + t0 * dz, x0 + t1 * dx, z0 + t1 * dz)


def clip_polyline(pts):
    out, cur = [], []
    for i in range(len(pts) - 1):
        seg = clip_segment_box(*pts[i], *pts[i + 1], SX0, SZ0, SX1, SZ1)
        if seg is None:
            if len(cur) >= 2:
                out.append(cur)
            cur = []
            continue
        a, b = (seg[0], seg[1]), (seg[2], seg[3])
        if cur and math.hypot(cur[-1][0] - a[0], cur[-1][1] - a[1]) < 0.05:
            cur.append(b)
        else:
            if len(cur) >= 2:
                out.append(cur)
            cur = [a, b]
    if len(cur) >= 2:
        out.append(cur)
    return out


def clip_polygon(ring):
    def edge(poly, inside, ix):
        if not poly:
            return []
        res, s = [], poly[-1]
        for e in poly:
            if inside(e):
                if not inside(s):
                    res.append(ix(s, e))
                res.append(e)
            elif inside(s):
                res.append(ix(s, e))
            s = e
        return res

    def ixx(a, b, xv):
        d = b[0] - a[0]
        t = (xv - a[0]) / d if abs(d) > 1e-12 else 0.0
        return (xv, a[1] + t * (b[1] - a[1]))

    def ixz(a, b, zv):
        d = b[1] - a[1]
        t = (zv - a[1]) / d if abs(d) > 1e-12 else 0.0
        return (a[0] + t * (b[0] - a[0]), zv)

    p = list(ring)
    p = edge(p, lambda q: q[0] >= SX0, lambda a, b: ixx(a, b, SX0))
    p = edge(p, lambda q: q[0] <= SX1, lambda a, b: ixx(a, b, SX1))
    p = edge(p, lambda q: q[1] >= SZ0, lambda a, b: ixz(a, b, SZ0))
    p = edge(p, lambda q: q[1] <= SZ1, lambda a, b: ixz(a, b, SZ1))
    return p


def ring_area(ring):
    a = 0.0
    for i in range(len(ring)):
        x1, z1 = ring[i]
        x2, z2 = ring[(i + 1) % len(ring)]
        a += x1 * z2 - x2 * z1
    return 0.5 * a


def centroid(ring):
    n = len(ring) or 1
    return (sum(p[0] for p in ring) / n, sum(p[1] for p in ring) / n)


def inside_slab(x, z):
    return SX0 <= x <= SX1 and SZ0 <= z <= SZ1


def quant_ring(ring):
    q = []
    for x, z in ring:
        if not (math.isfinite(x) and math.isfinite(z)):
            continue
        v = (q_val(x), q_val(z))
        if not q or q[-1] != v:
            q.append(v)
    if len(q) >= 2 and q[0] == q[-1]:
        q.pop()
    if len(q) < 3:
        return None
    a = 0.0
    for i in range(len(q)):
        a += q[i][0] * q[(i + 1) % len(q)][1] - q[(i + 1) % len(q)][0] * q[i][1]
    if abs(0.5 * a) * QD * QD < 3.5:
        return None
    return [c for p in q for c in p]


def quant_line(pts):
    q = []
    for x, z in pts:
        v = (q_val(x), q_val(z))
        if not q or q[-1] != v:
            q.append(v)
    return [c for p in q for c in p] if len(q) >= 2 else None


def way_pts(way, nodes):
    return [to_xz(nodes[n]["lon"], nodes[n]["lat"]) for n in way.get("nodes", []) if n in nodes]


def stitch_rings(way_list, nodes):
    chains = [list(w["nodes"]) for w in way_list if len(w.get("nodes", [])) >= 2]
    rings = []
    while chains:
        cur = chains.pop(0)
        changed = True
        while changed and cur[0] != cur[-1]:
            changed = False
            for i, ch in enumerate(chains):
                if ch[0] == cur[-1]:
                    cur += ch[1:]
                elif ch[-1] == cur[-1]:
                    cur += list(reversed(ch[:-1]))
                elif ch[-1] == cur[0]:
                    cur = ch[:-1] + cur
                elif ch[0] == cur[0]:
                    cur = list(reversed(ch[1:])) + cur
                else:
                    continue
                chains.pop(i)
                changed = True
                break
        if len(cur) >= 4 and cur[0] == cur[-1]:
            pts = [to_xz(nodes[n]["lon"], nodes[n]["lat"]) for n in cur[:-1] if n in nodes]
            if len(pts) >= 3:
                rings.append(pts)
    return rings


def pf(v):
    if v is None:
        return None
    s = str(v).strip().lower().replace(",", ".")
    for suf in ("meters", "meter", "metres", "metre", "m"):
        if s.endswith(suf):
            s = s[: -len(suf)].strip()
            break
    try:
        f = float(s)
        return f if math.isfinite(f) else None
    except ValueError:
        return None


def pi(v):
    f = pf(v)
    return int(round(f)) if f is not None else None


# ---------------- classification ----------------

ROAD_DEFAULTS = {
    "motorway": (11.0, 3, 1), "motorway_link": (7.0, 2, 1),
    "trunk": (10.5, 3, 0), "trunk_link": (6.5, 2, 1),
    "primary": (9.5, 3, 0), "primary_link": (6.0, 2, 1),
    "secondary": (7.5, 2, 0), "secondary_link": (5.5, 1, 1),
    "tertiary": (6.0, 2, 0), "tertiary_link": (5.0, 1, 0),
    "residential": (4.5, 2, 0), "unclassified": (4.5, 2, 0),
    "living_street": (3.2, 1, 0), "service": (3.5, 1, 0),
    "busway": (7.0, 2, 1), "pedestrian": (4.0, 0, 0),
    "cycleway": (2.2, 0, 0), "steps": (2.2, 0, 0),
    "footway": (2.0, 0, 0), "path": (1.6, 0, 0),
}

LANDUSE_MAP = {
    "residential": 1, "commercial": 2, "retail": 3,
    "recreation_ground": 4, "cemetery": 4, "park": 4,
    "institutional": 5, "education": 5, "civic": 5, "religious": 5,
    "industrial": 6, "forest": 7, "grass": 7, "meadow": 7,
    "railway": 8, "construction": 8,
}


def classify_building(tags, area, cx, cz):
    bt = tags.get("building", "yes")
    if bt == "yes":
        bt = tags.get("amenity") or tags.get("shop") or tags.get("tourism") or tags.get("office") or "yes"
    name = tags.get("name") or tags.get("name:en") or tags.get("name:ms") or ""
    nl = name.lower()
    lv = pi(tags.get("building:levels"))
    h_raw = pf(tags.get("height"))
    mh = pf(tags.get("min_height"))
    if mh is None:
        mlv = pi(tags.get("building:min_level"))
        if mlv:
            mh = mlv * 3.5

    fl = 3.5
    if bt in ("office", "commercial", "hotel", "mall", "retail", "hospital"):
        fl = 4.0 if (lv and lv >= 12) else 3.8
    elif bt in ("house", "residential", "detached", "terrace", "semidetached_house", "bungalow"):
        fl = 3.2
    elif bt in ("stadium", "warehouse", "industrial", "hangar", "transportation", "train_station"):
        fl = 4.5

    if h_raw is not None and h_raw >= 2.0:
        h, hs = min(MAX_H, h_raw), 2
        if lv and lv > 0:
            fl = max(2.6, min(6.5, round(h / lv, 2)))
    elif lv is not None and lv >= 1:
        h, hs = round(lv * fl, 1), 1
    else:
        hs = 0
        if bt in ("stadium", "sports_centre", "sports_hall"):
            h = 22.0 if area > 4000 else 12.0
        elif bt in ("mall", "retail", "commercial") and area > 2500:
            h = 20.0
        elif bt in ("office", "hotel", "apartments") and area > 800:
            h = 24.0
        elif bt in ("mosque", "church", "cathedral", "temple", "place_of_worship"):
            h = 11.0 if area > 400 else 8.0
        elif bt in ("school", "university", "college", "hospital", "government", "public"):
            h = 12.0 if area > 700 else 8.0
        elif bt in ("roof", "canopy", "shelter", "kiosk", "hut", "garage", "shed"):
            h = 4.0
        elif bt in ("train_station", "transportation"):
            h = 11.0
        elif area > 2200:
            h = 16.0
        elif area > 700:
            h = 11.5
        elif area > 260:
            h = 8.0
        else:
            h = 5.5 if area > 80 else 4.2

    # Style: 0 modern concrete, 1 heritage/institutional, 2 glass curtain wall,
    # 3 shophouse/commercial/apartment, 5 industrial/shed, 6 low-rise house
    if bt in ("industrial", "warehouse", "hangar", "roof", "power_substation", "transportation"):
        st, rf = 5, (2 if bt in ("industrial", "warehouse", "hangar") else 0)
    elif h >= 42.0:
        st, rf = 2, 0
    elif bt in ("office", "bank", "hotel", "mall") or "tower" in nl or "menara" in nl or "plaza" in nl:
        st, rf = (2 if h >= 28.0 else 0), 0
    elif bt in ("apartments", "commercial", "retail", "supermarket", "shop") or (h >= 12.0 and area > 180):
        st, rf = (3 if h < 28.0 else 0), 0
    elif bt in ("government", "public", "school", "university", "college", "hospital", "clinic",
                "mosque", "church", "temple"):
        st, rf = 1, (1 if (h <= 14.0 and bt not in ("hospital", "mosque")) else 0)
    elif h <= 10.5 and area < 480:
        st, rf = 6, 1
    else:
        st, rf = 1, (0 if h > 11.0 else 1)

    rec = {"k": "b", "h": round(h, 1), "st": st, "rf": rf, "fl": round(fl, 2), "hs": hs}
    if lv:
        rec["lv"] = lv
    if name:
        rec["n"] = name
    if bt and bt != "yes":
        rec["t"] = bt
    if mh and mh > 0.2:
        rec["mh"] = round(mh, 1)
    if tags.get("building:colour"):
        rec["c"] = tags["building:colour"]
    if tags.get("roof:colour"):
        rec["rc"] = tags["roof:colour"]
    if bt == "mosque" or tags.get("roof:shape") in ("dome", "onion") or "masjid" in nl:
        rec["dome"] = 1
    return rec


def part_record(tags, ring_q, rid):
    h_raw = pf(tags.get("height"))
    lv = pi(tags.get("building:levels"))
    mh = pf(tags.get("min_height"))
    if mh is None:
        mh = (pi(tags.get("building:min_level")) or 0) * 3.5
    h = h_raw if (h_raw and h_raw >= 2.0) else ((lv * 3.8 + (mh or 0)) if lv else 14.0)
    rec = {"k": "p", "r": ring_q, "h": round(min(MAX_H, h), 1), "mh": round(mh or 0, 1), "id": rid,
           "hs": 2 if h_raw else (1 if lv else 0), "fl": 3.8}
    if tags.get("name"):
        rec["n"] = tags["name"]
    if tags.get("building:colour"):
        rec["c"] = tags["building:colour"]
    if tags.get("roof:shape"):
        rec["rs"] = tags["roof:shape"]
    return rec


def area_type(tags):
    nat, lei, lu, am = tags.get("natural"), tags.get("leisure"), tags.get("landuse"), tags.get("amenity")
    if nat == "water" or tags.get("water"):
        return "wa"
    if lei == "park":
        return "pk"
    if lei == "garden":
        return "gd"
    if lei in ("pitch", "track"):
        return "pi"
    if lei == "playground":
        return "pl"
    if lei in ("recreation_ground", "sports_centre", "stadium"):
        return "rg"
    if nat in ("wood", "scrub") or lu == "forest":
        return "fo"
    if lu in ("grass", "meadow") or nat == "grassland":
        return "gr"
    if am == "parking":
        return "pa"
    if am in ("school", "university", "college"):
        return "sc"
    if tags.get("public_transport") == "platform":
        return "pf"
    if tags.get("area") == "yes" and tags.get("highway") == "pedestrian":
        return "pv"
    return None


def point_in_ring(x, z, ring):
    inside, j = False, len(ring) - 1
    for i in range(len(ring)):
        xi, zi = ring[i]
        xj, zj = ring[j]
        if (zi > z) != (zj > z) and x < (xj - xi) * (z - zi) / ((zj - zi) or 1e-9) + xi:
            inside = not inside
        j = i
    return inside



def apply_simple_3d_buildings(B, P):
    """OSM Simple 3D Buildings: when building:part features lie inside a building
    outline, the parts carry the 3D shape and the outline is not rendered.
    The engine extrudes only 'b' records (with min height 'mh'), so each part
    becomes a 'b' record and the outline is removed. The outline name goes to
    its tallest part so labels and picking keep the real building name."""
    def cen(ring):
        xs, zs = ring[0::2], ring[1::2]
        return sum(xs) / len(xs), sum(zs) / len(zs)

    def pts(ring):
        return list(zip(ring[0::2], ring[1::2]))

    cell = 400  # quantized units (200 m) spatial hash for outlines
    grid = {}
    for bid, b in B.items():
        xs, zs = b["r"][0][0::2], b["r"][0][1::2]
        for gx in range(min(xs) // cell, max(xs) // cell + 1):
            for gz in range(min(zs) // cell, max(zs) // cell + 1):
                grid.setdefault((gx, gz), []).append(bid)
    host_parts = {}
    for pid, p in P.items():
        cx, cz = cen(p["r"][0])
        best, best_area = None, None
        for bid in grid.get((int(cx // cell), int(cz // cell)), []):
            ring = pts(B[bid]["r"][0])
            if point_in_ring(cx, cz, ring):
                a = abs(ring_area(ring))
                if best is None or a < best_area:
                    best, best_area = bid, a
        if best:
            host_parts.setdefault(best, []).append(pid)
    removed = 0
    for bid, pids in host_parts.items():
        host = B.pop(bid)
        removed += 1
        tallest = max(pids, key=lambda i: P[i]["h"])
        for pid in pids:
            p = P[pid]
            rec = classify_building({"building": host.get("t", "yes"), "height": str(p["h"])},
                                    abs(ring_area(pts(p["r"][0]))), 0, 0)
            rec.update({"r": p["r"], "id": pid, "h": p["h"], "hs": p["hs"], "fl": host.get("fl", 3.8), "part": 1})
            if p.get("mh"):
                rec["mh"] = p["mh"]
            if p.get("c") or host.get("c"):
                rec["c"] = p.get("c") or host.get("c")
            if host.get("n"):
                rec["n"] = host["n"]
                rec["host"] = bid
            if host.get("rc"):
                rec["rc"] = host["rc"]
            B[pid] = rec
    # Parts with no host outline are still real 3D parts: render them as buildings too
    orphans = 0
    for pid, p in list(P.items()):
        if pid in B:
            continue
        rec = classify_building({"building": "yes", "height": str(p["h"])}, abs(ring_area(pts(p["r"][0]))), 0, 0)
        rec.update({"r": p["r"], "id": pid, "h": p["h"], "hs": p["hs"], "part": 1})
        if p.get("mh"):
            rec["mh"] = p["mh"]
        if p.get("n"):
            rec["n"] = p["n"]
        B[pid] = rec
        orphans += 1
    print(f"Simple 3D Buildings: {len(P)} parts -> 'b' records; {removed} outlines hidden; {orphans} parts without outline", flush=True)
    P.clear()

def compile_city(nodes, ways, rels):
    B, P, R, L, W, A = {}, {}, {}, {}, {}, {}
    trees, sig, xw, stop, flag = [], [], [], [], []
    fount_n, fount_p, bar, lu, art = [], [], [], [], []
    places = []
    rel_member_ways = set()

    # 1) relations
    for rid, rel in rels.items():
        tags = rel.get("tags", {})
        if tags.get("type") not in ("multipolygon", "building"):
            continue
        outer = [ways[m["ref"]] for m in rel.get("members", []) if m["type"] == "way" and m["ref"] in ways and m.get("role", "outer") != "inner"]
        inner = [ways[m["ref"]] for m in rel.get("members", []) if m["type"] == "way" and m["ref"] in ways and m.get("role") == "inner"]
        o_rings, i_rings = stitch_rings(outer, nodes), stitch_rings(inner, nodes)
        if not o_rings:
            continue
        is_bld = "building" in tags and tags.get("building") != "no"
        is_part = "building:part" in tags and tags.get("building:part") != "no"
        if is_bld or is_part:
            for m in rel.get("members", []):
                if m["type"] == "way" and m.get("role", "outer") != "inner":
                    if not (ways.get(m["ref"], {}).get("tags") or {}).get("building:part"):
                        rel_member_ways.add(m["ref"])
            main = max(o_rings, key=lambda r: abs(ring_area(r)))
            cx, cz = centroid(main)
            if not inside_slab(cx, cz):
                continue
            clipped = clip_polygon(main)
            q = quant_ring(clipped)
            if not q:
                continue
            rings = [q] + [qi for qi in (quant_ring(clip_polygon(r)) for r in i_rings) if qi]
            if is_bld:
                rec = classify_building(tags, abs(ring_area(clipped)), cx, cz)
                rec["r"], rec["id"] = rings, f"r{rid}"
                B[rec["id"]] = rec
            else:
                P[f"r{rid}"] = part_record(tags, rings, f"r{rid}")
            continue
        at = area_type(tags) if (tags.get("natural") == "water" or tags.get("water") or tags.get("leisure")) else None
        if at:
            for idx, o in enumerate(o_rings):
                q = quant_ring(clip_polygon(o))
                if not q:
                    continue
                rings = [q] + [qi for qi in (quant_ring(clip_polygon(r)) for r in i_rings) if qi]
                aid = f"r{rid}" if idx == 0 else f"r{rid}_{idx}"
                rec = {"k": "a", "t": at, "r": rings, "id": aid}
                if tags.get("name"):
                    rec["n"] = tags["name"]
                A[aid] = rec

    # 2) ways
    for wid, w in ways.items():
        tags = w.get("tags")
        if not tags:
            continue
        pts = way_pts(w, nodes)
        if len(pts) < 2:
            continue
        nds = w.get("nodes", [])
        closed = len(nds) >= 4 and nds[0] == nds[-1]

        if "building" in tags and tags.get("building") != "no" and closed and wid not in rel_member_ways:
            ring = pts[:-1]
            cx, cz = centroid(ring)
            if inside_slab(cx, cz):
                clipped = clip_polygon(ring)
                q = quant_ring(clipped)
                if q:
                    rec = classify_building(tags, abs(ring_area(clipped)), cx, cz)
                    rec["r"], rec["id"] = [q], f"w{wid}"
                    B[rec["id"]] = rec
            continue

        if "building:part" in tags and tags.get("building:part") != "no" and closed:
            ring = pts[:-1]
            cx, cz = centroid(ring)
            if inside_slab(cx, cz):
                q = quant_ring(clip_polygon(ring))
                if q:
                    P[f"w{wid}"] = part_record(tags, [q], f"w{wid}")
            continue

        hw = tags.get("highway")
        if hw:
            if tags.get("tunnel") in ("yes", "building_passage") and hw not in ("footway", "pedestrian"):
                continue
            if (pi(tags.get("layer")) or 0) < 0 and hw not in ("footway", "pedestrian"):
                continue
            if hw == "footway" and tags.get("footway") == "crossing":
                for seg in clip_polyline(pts):
                    ql = quant_line(seg)
                    if ql:
                        xw.append(ql)
                continue
            cls = hw
            if hw in ("bus_guideway", "busway"):
                cls = "busway"
            elif cls not in ROAD_DEFAULTS:
                if cls in ("track", "bridleway", "corridor"):
                    cls = "path"
                elif cls in ("construction", "proposed", "raceway", "elevator", "platform", "bus_stop", "abandoned"):
                    continue
                else:
                    cls = "service"
            dw, dln, do = ROAD_DEFAULTS[cls]
            ln = max(0, min(8, pi(tags.get("lanes")) or dln))
            wm = pf(tags.get("width"))
            if not wm:
                if cls in ("motorway", "trunk", "primary", "secondary"):
                    wm = max(dw * 0.72, min(20.0, ln * 3.35)) if ln > 0 else dw
                elif cls == "busway":
                    wm = 7.4 if ln >= 2 else 4.2
                else:
                    wm = dw
            ow = 1 if (tags.get("oneway") in ("yes", "1", "true", "-1") or do) else 0
            if tags.get("oneway") == "no":
                ow = 0
            use = list(reversed(pts)) if tags.get("oneway") == "-1" else pts
            bridge = tags.get("bridge") not in (None, "no", "false")
            ly = pi(tags.get("layer")) or 0
            ramp = 1 if ("_link" in cls or tags.get("junction") == "roundabout") else 0
            name = tags.get("name") or tags.get("ref") or ""
            for si, seg in enumerate(clip_polyline(use)):
                ql = quant_line(seg)
                if not ql:
                    continue
                rid = f"w{wid}" if si == 0 else f"w{wid}_{si}"
                rec = {"k": "r", "c": cls, "w": round(wm, 1), "ln": ln, "o": ow, "p": ql, "id": rid}
                if name:
                    rec["n"] = name
                if bridge or ly >= 1:
                    rec["y"] = 6.5 * max(1, ly) if (ly >= 1 or cls in ("motorway", "motorway_link", "trunk", "trunk_link", "primary", "busway")) else 1.0
                    if ly:
                        rec["ly"] = ly
                if ramp:
                    rec["rp"] = 1
                R[rid] = rec
            continue

        rw = tags.get("railway")
        if rw in ("rail", "subway", "light_rail", "monorail", "narrow_gauge"):
            ly = pi(tags.get("layer")) or 0
            # Underground sections are not drawn. MRT (subway) tunnels are skipped. LRT tunnels (Kelana Jaya city
            # tunnel) are kept 12 m below ground and KTM covered sections at ground level, flagged "tn", so the
            # train sim can run trains through them (the ground hides them).
            tunnel = (tags.get("tunnel") in ("yes", "true", "building_passage") or ly < 0) and rw != "monorail"  # KL Monorail: elevated everywhere
            if tunnel and rw == "subway":
                continue
            bridge = tags.get("bridge") not in (None, "no", "false")
            if tunnel:
                y = 0 if rw in ("rail", "narrow_gauge") else -12.0
            elif rw == "monorail":
                y = 10.5  # KL Monorail beam is elevated along its full city route
            elif bridge or ly >= 1:
                y = 11.5 if rw in ("subway", "light_rail") else 9.0
            else:
                y = 0
            rname = tags.get("name") or {"subway": "MRT", "light_rail": "LRT", "monorail": "KL Monorail"}.get(rw, "KTM")
            for si, seg in enumerate(clip_polyline(pts)):
                ql = quant_line(seg)
                if not ql:
                    continue
                lid = f"w{wid}" if si == 0 else f"w{wid}_{si}"
                rec = {"k": "l", "p": ql, "id": lid, "y": y, "n": rname, "t": rw}
                if tunnel:
                    rec["tn"] = 1
                L[lid] = rec
            continue

        ww = tags.get("waterway")
        if ww in ("river", "canal", "stream", "drain"):
            if tags.get("tunnel") in ("yes", "culvert"):
                continue
            wm = pf(tags.get("width")) or {"river": 18.0, "canal": 9.0, "stream": 4.5}.get(ww, 3.0)
            for si, seg in enumerate(clip_polyline(pts)):
                ql = quant_line(seg)
                if not ql:
                    continue
                wsid = f"w{wid}" if si == 0 else f"w{wid}_{si}"
                rec = {"k": "w", "w": round(wm, 1), "p": ql, "id": wsid, "t": ww}
                if tags.get("name"):
                    rec["n"] = tags["name"]
                W[wsid] = rec
            continue

        if tags.get("natural") == "tree_row":
            for seg in clip_polyline(pts):
                for i in range(len(seg) - 1):
                    (ax, az), (bx, bz) = seg[i], seg[i + 1]
                    steps = max(1, int(math.hypot(bx - ax, bz - az) / 9.0))
                    for k in range(steps):
                        u = k / steps
                        trees.extend([q_val(ax + (bx - ax) * u), q_val(az + (bz - az) * u), (wid + k) % 4, 1])
            continue

        if tags.get("barrier") in ("fence", "wall", "hedge"):
            for seg in clip_polyline(pts):
                ql = quant_line(seg)
                if ql:
                    bar.append({"k": tags["barrier"], "h": pf(tags.get("height")), "p": ql})
            continue

        if tags.get("amenity") == "fountain" and closed:
            ring = pts[:-1]
            if inside_slab(*centroid(ring)):
                q = quant_ring(clip_polygon(ring))
                if q:
                    fount_p.append({"r": q, "n": tags.get("name")})
            continue

        if closed:
            ring = pts[:-1]
            clipped = clip_polygon(ring)
            q = quant_ring(clipped)
            if not q:
                continue
            area = abs(ring_area(clipped))
            at = area_type(tags)
            if at:
                rec = {"k": "a", "t": at, "r": [q], "id": f"w{wid}"}
                if tags.get("name"):
                    rec["n"] = tags["name"]
                A[rec["id"]] = rec
                if at == "fo" and area > 600:  # seed trees inside mapped woodland (src=2)
                    # 10 m grid with deterministic jitter: closed tropical forest canopy
                    # (e.g. Bukit Nanas Forest Reserve). Engine clearance rules remove trees near buildings.
                    xs, zs = [p[0] for p in clipped], [p[1] for p in clipped]
                    zz = min(zs) + 5.0
                    while zz < max(zs) - 3.0:
                        xx = min(xs) + 5.0
                        while xx < max(xs) - 3.0:
                            h = (int(xx * 73.0) * 2654435761 ^ int(zz * 37.0) * 40503) & 0xFFFF
                            jx, jz = ((h & 0xFF) / 255.0 - 0.5) * 6.0, ((h >> 8) / 255.0 - 0.5) * 6.0
                            px, pz = xx + jx, zz + jz
                            if point_in_ring(px, pz, clipped):
                                trees.extend([q_val(px), q_val(pz), h % 4, 2])
                            xx += 10.0
                        zz += 10.0
            luv = tags.get("landuse")
            if luv in LANDUSE_MAP and area >= 400:
                lu.append({"t": LANDUSE_MAP[luv], "r": q, "n": tags.get("name")})

    # 3) nodes
    for nid, nd in nodes.items():
        tags = nd.get("tags")
        if not tags:
            continue
        x, z = to_xz(nd["lon"], nd["lat"])
        if not inside_slab(x, z):
            continue
        qx, qz = q_val(x), q_val(z)
        if tags.get("place") in ("suburb", "quarter", "neighbourhood") and tags.get("name"):
            # [lon, lat, name, place type, english name] for the HUD area labels
            places.append([round(nd["lon"], 6), round(nd["lat"], 6), tags["name"], tags["place"], tags.get("name:en") or ""])
            continue
        if tags.get("natural") == "tree":
            leaf = (tags.get("leaf_type") or "").lower()
            genus = (tags.get("genus") or tags.get("species") or "").lower()
            sp = 3 if ("palm" in leaf or "palm" in genus or "roystonea" in genus) else nid % 3
            trees.extend([qx, qz, sp, 0])
        elif tags.get("highway") == "traffic_signals":
            sig.extend([qx, qz])
        elif tags.get("highway") == "bus_stop" or tags.get("public_transport") in ("stop_position", "platform"):
            nm = tags.get("name") or ""
            if nm or tags.get("highway") == "bus_stop":
                stop.append([qx, qz, nm])
        elif tags.get("amenity") == "fountain":
            fount_n.append([qx, qz, tags.get("name") or ""])
        elif tags.get("historic") in ("monument", "memorial") or tags.get("tourism") == "artwork":
            if tags.get("name"):
                art.append([qx, qz, tags["name"], tags.get("historic") or "artwork"])
        elif tags.get("man_made") == "flagpole":
            flag.extend([qx, qz])

    apply_simple_3d_buildings(B, P)
    return dict(b=B, p=P, r=R, l=L, w=W, a=A, trees=trees, sig=sig, xw=xw, stop=stop, flag=flag,
                fount_n=fount_n, fount_p=fount_p, bar=bar, lu=lu, art=art, places=places)


def write_out(c):
    meta = {
        "k": "meta",
        "o": [LON0, LAT0, KX, KZ],
        "q": QD,
        "slab": [SX0, SZ0, SX1, SZ1],
        "ts": datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%S.000Z"),
        "mpl": 3.5,
        "city": CFG["name"],
        "src": f"OpenStreetMap contributors, ODbL. Overpass API extract ({CFG['name']}: {CFG['area']}).",
    }
    out = [meta]
    for k in ("b", "p", "r", "l", "w", "a"):
        out.extend(c[k][i] for i in sorted(c[k]))
    out += [
        {"k": "trees", "d": c["trees"]},
        {"k": "roof", "d": []},
        {"k": "sig", "d": c["sig"]},
        {"k": "xw", "d": c["xw"]},
        {"k": "stop", "d": c["stop"]},
        {"k": "flag", "d": c["flag"]},
        {"k": "fount", "n": c["fount_n"], "p": c["fount_p"]},
        {"k": "bar", "d": c["bar"]},
        {"k": "lu", "d": c["lu"]},
        {"k": "art", "d": c["art"]},
        {"k": "pl", "d": c["places"]},
        {"k": "rst", "d": c.get("rail_stations", [])},
    ]
    assert len(c["trees"]) % 4 == 0 and len(c["sig"]) % 2 == 0 and len(c["flag"]) % 2 == 0
    os.makedirs(os.path.dirname(OUT_PATH), exist_ok=True)
    tmp = OUT_PATH + ".tmp"
    with gzip.open(tmp, "wt", encoding="utf-8", compresslevel=9) as f:
        json.dump(out, f, separators=(",", ":"), ensure_ascii=False)
    os.replace(tmp, OUT_PATH)
    print("\n=== KL DIORAMA OSM SUMMARY ===")
    print(f"Origin      : lon {LON0}, lat {LAT0}  (KX={KX:.3f} m/deg, KZ={KZ:.3f} m/deg)")
    print(f"Slab        : {meta['slab']}  ({(SX1 - SX0) / 1000:.2f} x {(SZ1 - SZ0) / 1000:.2f} km)")
    print("Records     : " + ", ".join(f"{k}={len(c[k])}" for k in ("b", "p", "r", "l", "w", "a")))
    print(f"Singletons  : trees={len(c['trees']) // 4}, sig={len(c['sig']) // 2}, xw={len(c['xw'])}, stop={len(c['stop'])}, "
          f"fount={len(c['fount_n'])}+{len(c['fount_p'])}, bar={len(c['bar'])}, lu={len(c['lu'])}, art={len(c['art'])}, places={len(c['places'])}")
    print(f"Output      : {OUT_PATH} ({os.path.getsize(OUT_PATH) / 1048576:.2f} MB)")


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--raw", help="compile from an Overpass JSON export instead of fetching")
    ap.add_argument("--offline", action="store_true", help="use cached tiles only")
    a = ap.parse_args()
    print(f"{CFG['name']} bbox: lat {LAT_MIN:.5f}..{LAT_MAX:.5f}, lon {LON_MIN:.5f}..{LON_MAX:.5f}", flush=True)
    if a.raw:
        nodes, ways, rels = merge_elements([json.load(open(a.raw, encoding="utf-8"))])
    else:
        nodes, ways, rels = fetch_all(a.offline)
    c = compile_city(nodes, ways, rels)
    c["rail_stations"] = apply_rail_data(c["l"], fetch_rail(a.offline or bool(a.raw)))
    write_out(c)


if __name__ == "__main__":
    main()
