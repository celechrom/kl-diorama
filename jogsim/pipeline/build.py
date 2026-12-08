"""JogSim province bake: OSM (osmium geojsonseq) + Copernicus GLO-30 + Merapi 8 m DEM -> base files + 4 km tiles.

Output (OUT/):
  meta.json                 frame, tile list, labels, sources, stats
  base/height100.bin.gz     coarse heights, u16 decimetres, (NZc+1) x (NXc+1)
  base/mask100.bin.gz       u8 per 100 m cell: 0 outside, 1 land, 2 sea
  base/ground.jpg           whole-province ground colour
  base/lines.bin.gz         major roads + railway (float32 world coords)
  base/summit.bin.gz        Merapi summit patch heights, 10 m, u16 decimetres
  base/summit_n.png         summit object-space normal map
  base/summit_c.png         summit cavity map
  tiles/I_J.bin.gz          fine heights, buildings, trees, local roads
  tiles/I_J.jpg             tile ground colour (512 px, 7.8 m/px)
Every procedural choice uses hashes of world coordinates or OSM ids, so a rebuild gives the same result.
"""
import json, math, struct, gzip, os, sys, glob, time, hashlib
import numpy as np
from PIL import Image, ImageDraw
from scipy.ndimage import map_coordinates, gaussian_filter, distance_transform_edt, binary_dilation
from shapely.geometry import shape, box, Polygon, LineString, MultiLineString, Point
import shapely
from frame import *

RAW = os.environ.get('RAW', 'raw'); OUT = os.environ.get('OUT', 'out')
os.makedirs(f'{OUT}/base', exist_ok=True); os.makedirs(f'{OUT}/tiles', exist_ok=True)
T0 = time.time()
def log(*a): print(f'[{time.time() - T0:7.1f}s]', *a, flush=True)
def h32(*v):
    return int.from_bytes(hashlib.blake2s(repr(v).encode(), digest_size=4).digest(), 'little') / 4294967296.0
def hgrid(ix, iz, salt):
    """vectorised integer hash -> [0,1)"""
    h = (ix.astype(np.int64) * 73856093) ^ (iz.astype(np.int64) * 19349663) ^ (salt * 83492791)
    h = (h ^ (h >> 13)) * 1274126177
    return ((h ^ (h >> 16)) & 0xffffff).astype(np.float64) / 16777216.0
def gzw(path, data): open(path, 'wb').write(gzip.compress(bytes(data), 7))

NXF, NZF = (X1 - X0) // FINE, (Z1 - Z0) // FINE          # fine cells
NXC, NZC = (X1 - X0) // COARSE, (Z1 - Z0) // COARSE      # coarse cells

# ============================================================ 1. OSM features
RCLS = {'motorway': 0, 'trunk': 0, 'motorway_link': 1, 'trunk_link': 1, 'primary': 1, 'primary_link': 2, 'secondary': 2,
        'secondary_link': 3, 'tertiary': 3, 'tertiary_link': 3, 'unclassified': 4, 'residential': 4, 'living_street': 5,
        'pedestrian': 5, 'service': 6, 'track': 7}
KIND = {'house': 0, 'residential': 0, 'yes': 0, 'detached': 0, 'semidetached_house': 0, 'terrace': 0, 'hut': 5, 'shed': 5,
        'roof': 5, 'commercial': 1, 'retail': 1, 'office': 1, 'hotel': 1, 'apartments': 1, 'dormitory': 1, 'school': 2,
        'university': 2, 'college': 2, 'hospital': 2, 'public': 2, 'government': 2, 'civic': 2, 'mosque': 3, 'church': 3,
        'temple': 3, 'religious': 3, 'industrial': 4, 'warehouse': 4, 'factory': 4, 'garage': 5, 'service': 5,
        'pavilion': 6, 'pendopo': 6, 'kraton': 6, 'hangar': 4}
LU_COL = {
    'meadow': (120, 150, 70), 'grass': (112, 150, 72), 'greenery': (96, 140, 66), 'village_green': (110, 150, 70),
    'orchard': (66, 108, 46), 'plantation': (60, 100, 44), 'forest': (38, 76, 34), 'wood': (40, 78, 36), 'scrub': (88, 112, 60),
    'grassland': (128, 140, 78), 'heath': (120, 120, 80), 'bare_rock': (118, 112, 104), 'scree': (128, 122, 112),
    'sand': (196, 184, 150), 'beach': (204, 192, 158), 'quarry': (150, 140, 118), 'residential': (150, 136, 118),
    'commercial': (150, 140, 130), 'retail': (150, 140, 130), 'industrial': (140, 136, 128), 'brownfield': (140, 126, 100),
    'construction': (150, 132, 104), 'cemetery': (92, 118, 70), 'grave_yard': (92, 118, 70), 'park': (76, 128, 58),
    'garden': (80, 130, 60), 'pitch': (82, 140, 64), 'stadium': (120, 140, 90), 'golf_course': (100, 150, 70),
    'sports_centre': (130, 136, 110), 'aquaculture': (70, 104, 100), 'reservoir': (60, 96, 104), 'basin': (60, 96, 104),
    'wetland': (80, 110, 80), 'school': (156, 144, 124), 'university': (126, 140, 104), 'hospital': (160, 150, 136),
    'parking': (128, 126, 122), 'military': (120, 124, 96), 'railway': (110, 104, 96), 'farmyard': (140, 128, 100),
    'recreation_ground': (100, 140, 70), 'aerodrome': (126, 140, 96), 'apron': (120, 120, 118), 'runway': (70, 72, 74),
    'taxiway': (96, 98, 100), 'religious': (150, 140, 120), 'farmland': None,
}
def xz_coords(coords):
    a = np.asarray(coords, dtype=np.float64)
    return np.c_[(a[:, 0] - LON_S) * KX, -(a[:, 1] - LAT_S) * KZ]

def tile_of(x, z):
    return int((x - X0) // T), int((z - Z0) // T)

blds = []          # (x, z, w, d, ang, h, kind, flat, rv, area)
bigs = []          # (ring xz array, h, kind, flat, id)
lines_major = []   # (cls, bridge, xz)
lines_minor = []   # (cls, bridge, xz)  cls 3..7
rails = []
waters_l = []      # (kind, name, xz)
waters_p = []      # xz ring list
landuse = []       # (colour, area, [rings])
places = []
named = {}         # lower name -> list of (x, z, area)
province = None

def poly_rings(g):
    t = g['type']; c = g['coordinates']
    if t == 'Polygon': return [c]
    if t == 'MultiPolygon': return c
    return []

src = f'{RAW}/diy.geojsonseq'
n_lines = 0
log('reading', src)
with open(src, 'r', encoding='utf-8') as f:
    for line in f:
        line = line.lstrip('\x1e').strip()
        if not line: continue
        n_lines += 1
        ft = json.loads(line)
        p = ft.get('properties') or {}; g = ft.get('geometry')
        if not g: continue
        gt = g['type']
        nm = p.get('name')
        if p.get('boundary') == 'administrative' and str(p.get('admin_level')) == '4' and gt in ('Polygon', 'MultiPolygon'):
            if 'yogyakarta' in (nm or '').lower():
                province = shape(g)
            continue
        b = p.get('building')
        if b and b != 'no' and gt in ('Polygon', 'MultiPolygon'):
            rings = poly_rings(g)
            outer = max(rings, key=lambda r: len(r[0]))[0]
            if len(outer) < 4: continue
            xz = xz_coords(outer)
            try:
                pg = Polygon(xz)
                if not pg.is_valid: pg = pg.buffer(0)
                if pg.is_empty or pg.geom_type != 'Polygon': continue
            except Exception:
                continue
            area = pg.area
            if area < 6: continue
            c = pg.centroid
            if not (X0 < c.x < X1 and Z0 < c.y < Z1): continue
            kind = KIND.get(b, 0)
            if p.get('amenity') == 'place_of_worship': kind = 3
            lv = None
            try: lv = float(str(p.get('building:levels', '')).split(';')[0])
            except ValueError: pass
            ht = None
            try: ht = float(str(p.get('height', '')).replace('m', '').strip())
            except ValueError: pass
            oid = p.get('@id', 0)
            rv = h32(oid, 1)
            if area > 900 or (len(xz) > 9 and area > 350):
                sp = pg.simplify(0.6)
                pts = np.asarray(sp.exterior.coords)[:-1]
                if len(pts) >= 3:
                    bigs.append((pts.astype(np.float32), lv, ht, kind, area, oid, rv))
                    continue
            mr = pg.minimum_rotated_rectangle
            q = np.asarray(mr.exterior.coords)[:4]
            e1 = q[1] - q[0]; e2 = q[2] - q[1]
            w = float(np.hypot(*e1)); d = float(np.hypot(*e2))
            ang = math.atan2(e1[1], e1[0]) % math.pi
            s = math.sqrt(min(1.0, area / max(w * d, 1)))
            blds.append((c.x, c.y, w * s, d * s, ang, lv if lv else 0, ht if ht else 0, kind, rv, area))
            if nm: named.setdefault(nm.lower(), []).append((c.x, c.y, area))
            continue
        hw = p.get('highway')
        if hw in RCLS and gt == 'LineString':
            xz = xz_coords(g['coordinates']); c = RCLS[hw]; br = 1 if p.get('bridge') in ('yes', 'viaduct') else 0
            (lines_major if c <= 2 else lines_minor).append((c, br, xz))
            continue
        rw = p.get('railway')
        if rw == 'rail' and gt == 'LineString' and p.get('service') not in ('yard', 'siding', 'spur'):
            rails.append(xz_coords(g['coordinates'])); continue
        ww = p.get('waterway')
        if ww in ('river', 'stream', 'canal', 'drain') and gt == 'LineString':
            waters_l.append((ww, (nm or '').lower(), xz_coords(g['coordinates']))); continue
        if gt in ('Polygon', 'MultiPolygon') and (p.get('natural') == 'water' or ww == 'riverbank' or 'water' in p):
            for r in poly_rings(g): waters_p.append(xz_coords(r[0]))
            continue
        if gt in ('Polygon', 'MultiPolygon'):
            key = next((p[k] for k in ('landuse', 'natural', 'leisure', 'aeroway', 'amenity') if k in p and p[k] in LU_COL), None)
            if key is not None and LU_COL[key] is not None:
                rings = [xz_coords(r[0]) for r in poly_rings(g)]
                a = sum(Polygon(r).area for r in rings if len(r) >= 3)
                landuse.append((LU_COL[key], a, rings, key))
                if nm: named.setdefault(nm.lower(), []).append((*np.mean(rings[0], 0), a))
                continue
        if gt == 'Point':
            x, z = xz_coords([g['coordinates']])[0]
            if p.get('place') in ('city', 'town', 'village', 'suburb') and nm:
                places.append({'n': nm, 'x': round(x), 'z': round(z), 'p': p['place']})
            if nm: named.setdefault(nm.lower(), []).append((x, z, 0))
            continue
        if nm and gt in ('Polygon', 'MultiPolygon'):
            rings = poly_rings(g)
            xz = xz_coords(rings[0][0]); named.setdefault(nm.lower(), []).append((*xz.mean(0), 0))
log(f'features {n_lines}: buildings {len(blds)} + big {len(bigs)}, roads {len(lines_major)}+{len(lines_minor)}, rail {len(rails)}, '
    f'water {len(waters_l)}/{len(waters_p)}, landuse {len(landuse)}, places {len(places)}, province {province is not None}')

# ============================================================ 2. heights
xs_f = X0 + np.arange(NXF + 1) * FINE; zs_f = Z0 + np.arange(NZF + 1) * FINE
lon_f = LON_S + xs_f / KX; lat_f = LAT_S - zs_f / KZ
HF = np.full((NZF + 1, NXF + 1), np.nan, np.float32)
tifs = sorted(glob.glob(f'{RAW}/Copernicus_DSM_*.tif'))
if tifs:
    import rasterio
    for fn in tifs:
        with rasterio.open(fn) as ds:
            A = ds.read(1).astype(np.float32); tr = ds.transform
            col = (lon_f - tr.c) / tr.a - 0.5; row = (lat_f - tr.f) / tr.e - 0.5
            ci = np.where((col >= 0) & (col <= A.shape[1] - 1))[0]; ri = np.where((row >= 0) & (row <= A.shape[0] - 1))[0]
            if len(ci) == 0 or len(ri) == 0: continue
            R, C = np.meshgrid(row[ri], col[ci], indexing='ij')
            HF[np.ix_(ri, ci)] = map_coordinates(A, [R, C], order=1)
            log('dem', os.path.basename(fn), A.shape)
    DEM_SRC = 'Copernicus GLO-30 (ESA, AWS open data)'
else:
    # local test only: an npz with H(lat, lon) samples
    tst = np.load(f'{RAW}/test_dem.npz')
    from scipy.interpolate import RegularGridInterpolator
    it = RegularGridInterpolator((tst['lat'][::-1], tst['lon']), tst['h'][::-1], bounds_error=False, fill_value=np.nan)
    LA, LO = np.meshgrid(lat_f, lon_f, indexing='ij')
    HF = it(np.c_[LA.ravel(), LO.ravel()]).reshape(LA.shape).astype(np.float32)
    DEM_SRC = 'TEST'
HF = np.where(np.isfinite(HF), HF, 0).astype(np.float32)
HF[HF < -50] = 0

# Merapi summit patch from the 8 m D-Claw DEM (blended into the fine grid as well)
PX0, PX1, PZ0, PZ1, PS = -3600, 3600, -3600, 3600, 10
summit = None
dcl = f'{RAW}/dclaw/DEMPredict.tt3'
if os.path.exists(dcl):
    from pyproj import Transformer
    fh = open(dcl); hdr = {}
    for _ in range(6):
        a = fh.readline().split(); hdr[a[1]] = float(a[0])
    nc, nr = int(hdr['ncols']), int(hdr['nrows']); ux0, uy0, cs = hdr['xllcorner'], hdr['yllcorner'], hdr['cellsize']
    Z = np.loadtxt(fh, dtype=np.float32).reshape(nr, nc)
    tr = Transformer.from_crs(4326, 32749, always_xy=True)
    def dclaw_at(XX, ZZ):
        LO, LA = xz2ll(XX, ZZ); E, N = tr.transform(LO, LA)
        col = (E - ux0) / cs - 0.5; row = (uy0 + nr * cs - N) / cs - 0.5
        ok = (col >= 0) & (col <= nc - 1) & (row >= 0) & (row <= nr - 1)
        v = map_coordinates(Z, [row, col], order=3, mode='nearest'); v[~ok] = np.nan; v[v < -100] = np.nan
        return v
    pxs = np.arange(PX0, PX1 + 1, PS); pzs = np.arange(PZ0, PZ1 + 1, PS)
    PXX, PZZ = np.meshgrid(pxs, pzs)
    hd = dclaw_at(PXX, PZZ)
    hc = map_coordinates(HF, [(PZZ - Z0) / FINE, (PXX - X0) / FINE], order=1)
    edge = np.minimum.reduce([PXX - PX0, PX1 - PXX, PZZ - PZ0, PZ1 - PZZ]).astype(np.float32)
    w = np.clip((edge - 60) / 500, 0, 1) * np.isfinite(hd)
    summit = (w * np.nan_to_num(hd) + (1 - w) * hc).astype(np.float32)
    # fine grid inside the patch follows the patch
    fi0, fi1 = (PX0 - X0) // FINE, (PX1 - X0) // FINE; fj0, fj1 = (PZ0 - Z0) // FINE, (PZ1 - Z0) // FINE
    FX, FZ = np.meshgrid(xs_f[fi0:fi1 + 1], zs_f[fj0:fj1 + 1])
    hp = map_coordinates(summit, [(FZ - PZ0) / PS, (FX - PX0) / PS], order=1)
    HF[fj0:fj1 + 1, fi0:fi1 + 1] = hp
    gzw(f'{OUT}/base/summit.bin.gz', np.clip(np.round(summit * 10), 0, 65535).astype('<u2').tobytes())
    gy, gx = np.gradient(gaussian_filter(summit, 0.5), PS, PS); ln = np.sqrt(gx * gx + gy * gy + 1)
    Image.fromarray(((np.stack([-gx / ln, 1 / ln, -gy / ln], -1) * 0.5 + 0.5) * 255).astype(np.uint8)).save(f'{OUT}/base/summit_n.png', optimize=True)
    lap = gaussian_filter(summit, 1.0) - gaussian_filter(summit, 6.0)
    Image.fromarray(np.clip(np.clip(0.75 + lap * 0.06, 0.35, 1.15) / 1.15 * 255, 0, 255).astype(np.uint8)).save(f'{OUT}/base/summit_c.png', optimize=True)
    log('summit patch', summit.shape, float(np.nanmax(summit)))
HC = HF[::COARSE // FINE, ::COARSE // FINE]
assert HC.shape == (NZC + 1, NXC + 1), HC.shape
gzw(f'{OUT}/base/height100.bin.gz', np.clip(np.round(HC * 10), 0, 65535).astype('<u2').tobytes())
log('heights', HF.shape, float(HF.max()))

# ============================================================ 3. mask (100 m cells)
def raster_poly(geom, nx, nz, step):
    im = Image.new('L', (nx, nz), 0); dr = ImageDraw.Draw(im)
    polys = [geom] if geom.geom_type == 'Polygon' else list(geom.geoms)
    for pg in polys:
        dr.polygon([((x - X0) / step, (z - Z0) / step) for x, z in pg.exterior.coords], fill=1)
        for it in pg.interiors: dr.polygon([((x - X0) / step, (z - Z0) / step) for x, z in it.coords], fill=0)
    return np.asarray(im) > 0
if province is None and os.path.exists(f'{RAW}/diy-boundary.json'):
    from shapely.ops import polygonize, unary_union
    try:
        rel = json.load(open(f'{RAW}/diy-boundary.json'))['elements'][0]
        segs = [LineString([(q['lon'], q['lat']) for q in m['geometry']]) for m in rel['members'] if m.get('type') == 'way' and m.get('role') in ('outer', '') and 'geometry' in m]
        polys = list(polygonize(unary_union(segs)))
        if polys: province = unary_union(polys); log('province from Overpass boundary', province.area)
    except Exception as e:
        log('boundary fallback failed', e)
if province is not None:
    prov = shapely.transform(province, lambda c: np.c_[(c[:, 0] - LON_S) * KX, -(c[:, 1] - LAT_S) * KZ])
    region = raster_poly(prov, NXC, NZC, COARSE)
    PROV_SRC = 'OSM boundary (admin_level 4)'
else:
    region = np.ones((NZC, NXC), bool); PROV_SRC = 'box (no boundary in extract)'
cz, cx = np.mgrid[0:NZC, 0:NXC]
ccx = X0 + (cx + 0.5) * COARSE; ccz = Z0 + (cz + 0.5) * COARSE
region |= np.hypot(ccx, ccz) < 4500
hcell = gaussian_filter(HF, 1.0)[2::4, 2::4][:NZC, :NXC]
land = hcell > 0.3
sea_band = (~land) & (distance_transform_edt(~land) * COARSE < 1600)
mask = np.zeros((NZC, NXC), np.uint8)
mask[region & land] = 1
# sea band only south of the land (the Indian Ocean side) and within the province box
mask[(binary_dilation(region, iterations=16)) & sea_band & (ccz > 40000)] = 2
gzw(f'{OUT}/base/mask100.bin.gz', mask.tobytes())
CPT = T // COARSE
tiles = []
for j in range(NTZ):
    for i in range(NTX):
        m = mask[j * CPT:(j + 1) * CPT, i * CPT:(i + 1) * CPT]
        if m.any(): tiles.append((i, j, int((m == 1).sum()), int((m == 2).sum())))
log('mask: land cells', int((mask == 1).sum()), 'sea cells', int((mask == 2).sum()), 'tiles', len(tiles))
TILESET = {(i, j) for i, j, *_ in tiles}
def in_mask(x, z):
    i = int((x - X0) // COARSE); j = int((z - Z0) // COARSE)
    return 0 <= i < NXC and 0 <= j < NZC and mask[j, i] == 1

# ============================================================ 4. buildings: heights + tile buckets
B = np.array([b[:9] for b in blds], dtype=np.float64) if blds else np.zeros((0, 9))
area_s = np.array([b[9] for b in blds]) if blds else np.zeros(0)
# local building density (per 500 m) makes towns taller
dens = np.zeros((NZF // 20 + 1, NXF // 20 + 1))
if len(B):
    np.add.at(dens, (((B[:, 1] - Z0) // 500).astype(int), ((B[:, 0] - X0) // 500).astype(int)), area_s)
densb = gaussian_filter(dens, 1.0) / 250000.0      # built-up share
def levels_for(area, lv, ht, kind, rv, dshare):
    if ht: return max(2.6, min(ht, 90)), ht > 15
    if not lv:
        urban = dshare > 0.28
        if area < 120: lv = 1
        elif area < 300: lv = 1 + (rv < (0.45 if urban else 0.12))
        elif area < 1200: lv = 1 + int(rv * (3 if urban else 2))
        else: lv = 2 + int(rv * (4 if urban else 2))
        if kind in (5, 6): lv = 1
    h = lv * (3.6 if kind else 3.3) + (0.6 if kind == 0 else 0.4)
    flat = lv >= 4 or (kind in (1, 2, 4) and area > 400)
    return max(2.6, min(h, 90)), flat
per_tile_small = {}; per_tile_big = {}
for k in range(len(B)):
    x, z, w, d, ang, lv, ht, kind, rv = B[k]
    if not in_mask(x, z): continue
    ds = densb[int((z - Z0) // 500), int((x - X0) // 500)]
    h, flat = levels_for(area_s[k], lv, ht, int(kind), rv, ds)
    per_tile_small.setdefault(tile_of(x, z), []).append((x, z, w, d, ang, h, int(kind), flat, rv))
for pts, lv, ht, kind, area, oid, rv in bigs:
    cxz = pts.mean(0)
    if not in_mask(*cxz): continue
    ds = densb[int((cxz[1] - Z0) // 500), int((cxz[0] - X0) // 500)]
    h, flat = levels_for(area, lv, ht, kind, rv, ds)
    per_tile_big.setdefault(tile_of(*cxz), []).append((pts, h, kind, flat))
log('buildings in slab', sum(map(len, per_tile_small.values())), '+ big', sum(map(len, per_tile_big.values())))

# ============================================================ 5. spatial buckets for painting / clipping
def bucket(items, getxz, pad=0):
    out = {}
    for it in items:
        a = getxz(it)
        if len(a) == 0: continue
        i0, j0 = tile_of(a[:, 0].min() - pad, a[:, 1].min() - pad); i1, j1 = tile_of(a[:, 0].max() + pad, a[:, 1].max() + pad)
        for j in range(max(j0, 0), min(j1, NTZ - 1) + 1):
            for i in range(max(i0, 0), min(i1, NTX - 1) + 1):
                if (i, j) in TILESET: out.setdefault((i, j), []).append(it)
    return out
b_minor = bucket(lines_minor, lambda r: r[2], 150)
b_major = bucket(lines_major, lambda r: r[2], 150)
b_wl = bucket(waters_l, lambda r: r[2], 150)
b_wp = bucket(waters_p, lambda r: r, 150)
b_lu = bucket(landuse, lambda r: np.vstack(r[2]), 150)
b_rail = bucket(rails, lambda r: r, 150)

# ============================================================ 6. painting
PAL = np.array([[0.40, 0.44, 0.36], [0.47, 0.66, 0.24], [0.33, 0.52, 0.20], [0.70, 0.66, 0.30], [0.52, 0.44, 0.30]])
def mix(a, b, t):
    t = np.clip(t, 0, 1)[..., None]; return a * (1 - t) + np.asarray(b, dtype=np.float64) * t
def fbm(WX, WZ, scale, salt):
    """value noise on a world grid (tile-continuous)"""
    out = 0; amp = 1; tot = 0
    for o in range(3):
        s = scale / (2 ** o); gx = WX / s; gz = WZ / s; ix = np.floor(gx); iz = np.floor(gz); fx = gx - ix; fz = gz - iz
        fx = fx * fx * (3 - 2 * fx); fz = fz * fz * (3 - 2 * fz)
        a = hgrid(ix, iz, salt + o); b = hgrid(ix + 1, iz, salt + o); c = hgrid(ix, iz + 1, salt + o); d = hgrid(ix + 1, iz + 1, salt + o)
        out = out + amp * ((a * (1 - fx) + b * fx) * (1 - fz) + (c * (1 - fx) + d * fx) * fz); tot += amp; amp *= 0.5
    return out / tot * 2 - 1
def paddy(WX, WZ, cell=46.0):
    gx = WX / cell; gz = WZ / (cell * 1.6); ix = np.floor(gx).astype(np.int64); iz = np.floor(gz).astype(np.int64)
    best = np.full(WX.shape, 1e9); lab = np.zeros(WX.shape, np.int64)
    for dz in (-1, 0, 1):
        for dx in (-1, 0, 1):
            jx = ix + dx; jz = iz + dz
            px = jx + hgrid(jx, jz, 11); pz = jz + hgrid(jx, jz, 12)
            dd = (gx - px) ** 2 + (gz - pz) ** 2
            sel = dd < best; best[sel] = dd[sel]; lab[sel] = (jx * 100003 + jz)[sel]
    v = hgrid(lab, lab // 7, 13)
    stage = np.select([v < 0.12, v < 0.50, v < 0.80, v < 0.93], [0, 1, 2, 3], 4)
    col = PAL[stage] * (0.94 + 0.12 * hgrid(lab, lab, 14))[..., None]
    bund = (lab != np.roll(lab, 1, 0)) | (lab != np.roll(lab, 1, 1))
    return np.where(bund[..., None], col * 0.82 + 0.1, col)

def paint(bx0, bz0, size, px, items, H_at, pad=0):
    """Paint a square ground image. items: dict of feature lists already filtered to the area.
    pad: extra pixels painted on each side and cut off, so filters and gradients do not show tile seams."""
    s = px / size; bx0 -= pad / s; bz0 -= pad / s; core = px; px = px + 2 * pad
    jj, ii = np.mgrid[0:px, 0:px]
    WX = bx0 + (ii + 0.5) / s; WZ = bz0 + (jj + 0.5) / s
    Hh = H_at(WX, WZ)
    gz_, gx_ = np.gradient(Hh, 1 / s, 1 / s); slope = np.hypot(gx_, gz_)
    n1 = fbm(WX, WZ, 60, 1); n2 = fbm(WX, WZ, 400, 2); n3 = fbm(WX, WZ, 1800, 3)
    col = paddy(WX, WZ) if px / size > 0.05 else np.broadcast_to(np.array([0.45, 0.60, 0.26]) * (1 + 0.08 * n1[..., None]), WX.shape + (3,)).copy()
    # dry fields (tegalan) on the Gunungkidul plateau and on slopes
    teg = np.clip((Hh - 140) / 60, 0, 1) * np.clip((WX - 12000) / 4000, 0, 1) + np.clip((slope - 0.06) / 0.08, 0, 1) * 0.6
    tegc = np.stack([0.52 + 0.06 * n1, 0.52 + 0.05 * n1, 0.30 + 0.03 * n1], -1)
    col = mix(col, tegc, teg * (0.6 + 0.3 * n2))
    # hill forest (Menoreh, Gunung Sewu karst hills, Merapi), by slope and height
    forest = np.array([0.18, 0.32, 0.14])
    col = mix(col, forest + 0.03 * n2[..., None], np.clip((slope - 0.12) / 0.10, 0, 1) * (0.7 + 0.3 * n3) + np.clip((Hh - 650) / 250, 0, 1) + 0.4 * n3 * (Hh > 500))
    col = mix(col, [0.36, 0.38, 0.22], (Hh - 1700) / 250 + 0.4 * n2)
    col = mix(col, [0.45, 0.43, 0.40], (Hh - 2050) / 200 + 0.5 * n2)
    col = mix(col, [0.33, 0.31, 0.30], (Hh - 2500) / 200 + 0.3 * n1)
    scar = np.exp(-(((WX - 2600) / 900) ** 2 + ((WZ - 3600) / 3000) ** 2)) + 0.8 * np.exp(-(((WX + 1800) / 700) ** 2 + ((WZ - 2400) / 2400) ** 2))
    col = mix(col, [0.50, 0.48, 0.44], scar * 1.1 + 0.3 * n1 - 0.25)
    # beach strip and sea
    beach = (Hh < 6) & (Hh > 0.25)
    col = mix(col, [0.62, 0.58, 0.48], beach * 0.9)
    def P(x, z): return ((x - bx0) * s, (z - bz0) * s)
    # land use
    lu = Image.new('RGB', (px, px)); lm = Image.new('L', (px, px), 0); dl = ImageDraw.Draw(lu); dm = ImageDraw.Draw(lm)
    for c, a, rings, key in sorted(items['lu'], key=lambda r: -r[1]):
        for r in rings:
            if len(r) >= 3:
                pts = [P(x, z) for x, z in r]; dl.polygon(pts, fill=c); dm.polygon(pts, fill=255)
    lua = np.asarray(lu).astype(np.float64) / 255; lum = np.asarray(lm).astype(np.float64) / 255
    if px / size > 0.05: lum = gaussian_filter(lum, 0.7)
    col = col * (1 - lum[..., None]) + lua * (1 + 0.06 * n1[..., None]) * lum[..., None]
    # settlements from footprints
    bm = Image.new('L', (px, px), 0); db = ImageDraw.Draw(bm)
    for (x, z, w, d, ang, *_r) in items['small']:
        X, Y = P(x, z); r = max(0.8, (w + d) * 0.25 * s); db.ellipse([X - r, Y - r, X + r, Y + r], fill=255)
    for pts, *_r in items['big']:
        db.polygon([P(x, z) for x, z in pts], fill=255)
    bmask = np.asarray(bm).astype(np.float64) / 255
    dens_ = gaussian_filter(bmask, max(1.0, 22 * s))
    kam = np.clip((dens_ - 0.06) / 0.18, 0, 1)
    kcol = np.stack([0.43 + 0.05 * n1, 0.44 + 0.06 * n1, 0.30 + 0.03 * n1], -1)
    kcol = mix(kcol, [0.50, 0.46, 0.40], np.clip((dens_ - 0.35) / 0.3, 0, 1))
    col = mix(col, kcol, kam * (1 - 0.7 * lum))
    col *= (1 - 0.18 * gaussian_filter(bmask, max(0.6, 1.2 * s * 8)))[..., None]
    # water
    wm = Image.new('L', (px, px), 0); dw = ImageDraw.Draw(wm); sm = Image.new('L', (px, px), 0); ds_ = ImageDraw.Draw(sm)
    for kind, nm, xz in items['wl']:
        wpx = {'river': 22, 'stream': 7, 'canal': 6, 'drain': 3}[kind] * s
        pts = [P(x, z) for x, z in xz]
        dw.line(pts, fill=255, width=max(1, int(round(wpx))))
        if kind == 'river': ds_.line(pts, fill=255, width=max(1, int(round(wpx * 2.6))))
    for r in items['wp']:
        if len(r) >= 3: dw.polygon([P(x, z) for x, z in r], fill=255)
    sandm = gaussian_filter(np.asarray(sm).astype(np.float64) / 255, 1.2) * np.clip((Hh - 60) / 300, 0.25, 1)
    col = mix(col, [0.52, 0.49, 0.43], sandm * 0.85)
    wmask = gaussian_filter(np.asarray(wm).astype(np.float64) / 255, 0.6)
    col = mix(col, [0.24, 0.36, 0.38], wmask)
    # minor roads painted
    rd = Image.new('L', (px, px), 0); dr = ImageDraw.Draw(rd)
    for c, br, xz in items['minor']:
        if c >= 4: dr.line([P(x, z) for x, z in xz], fill=150 if c == 7 else 255, width=max(1, int(round((4 if c < 6 else 3) * s))))
    for c, br, xz in items['major']:
        dr.line([P(x, z) for x, z in xz], fill=255, width=max(1, int(round(10 * s))))
    rdm = gaussian_filter(np.asarray(rd).astype(np.float64) / 255, 0.5)
    col = mix(col, [0.52, 0.50, 0.46], rdm * 0.75)
    # relief shading (cavities darker, ridges lighter)
    lap = gaussian_filter(Hh, 1.0) - gaussian_filter(Hh, 5.0)
    col = col * np.clip(1 + lap * 0.035, 0.6, 1.25)[..., None]
    col = np.clip(col * (1 + 0.035 * n1[..., None]), 0, 1)
    sea = Hh <= 0.25
    col = np.where(sea[..., None], np.array([0.16, 0.30, 0.36]) * (1 + 0.05 * n2[..., None]), col)
    c_ = slice(pad, pad + core)
    L = dict(Hh=Hh, kam=kam, lum=lum, lua=lua, wmask=wmask, rdm=rdm, bmask=bmask, WX=WX, WZ=WZ, slope=slope)
    return (col[c_, c_] * 255).astype(np.uint8), {k: v[c_, c_] for k, v in L.items()}

def H_at(WX, WZ):
    return map_coordinates(HF, [(WZ - Z0) / FINE, (WX - X0) / FINE], order=1, mode='nearest')

# ---- whole-province ground (low resolution)
GW = 2000; GH = int(GW * (Z1 - Z0) / (X1 - X0))
everything = dict(lu=[l for l in landuse if l[1] > 40000], small=[], big=[], wl=[w for w in waters_l if w[0] == 'river'],
                  wp=[r for r in waters_p if len(r) > 20], minor=[], major=lines_major)
# settlement texture for the overview: one dot per 100 m cell with buildings
occ = np.zeros((NZC, NXC))
for k, v in per_tile_small.items():
    for b in v: occ[int((b[1] - Z0) // COARSE), int((b[0] - X0) // COARSE)] += b[2] * b[3]
# paint the overview in 4000 m strips to keep memory low
rows = []
for j in range(NTZ):
    row = []
    for i in range(NTX):
        img, _ = paint(X0 + i * T, Z0 + j * T, T, 80, pad=4, items=dict(everything, lu=[l for l in b_lu.get((i, j), []) if l[1] > 20000], wl=[w for w in b_wl.get((i, j), []) if w[0] == 'river'], major=b_major.get((i, j), [])), H_at=H_at)
        o = occ[j * CPT:(j + 1) * CPT, i * CPT:(i + 1) * CPT]
        oi = np.asarray(Image.fromarray(np.clip(o / 2500 * 255, 0, 255).astype(np.uint8)).resize((80, 80), Image.BILINEAR)).astype(np.float64) / 255
        img = (img * (1 - 0.6 * oi[..., None]) + np.array([128, 117, 100]) * 0.6 * oi[..., None]).astype(np.uint8)
        row.append(img)
    rows.append(np.concatenate(row, 1))
G = np.concatenate(rows, 0)
mk = np.asarray(Image.fromarray(mask * 120).resize((G.shape[1], G.shape[0]), Image.NEAREST)) > 0
G = np.where(mk[..., None], G, np.array([40, 52, 58], np.uint8))
Image.fromarray(G).save(f'{OUT}/base/ground.jpg', quality=88)
log('ground overview', G.shape)

# ============================================================ 7. tiles
def pack_tile(i, j):
    bx0, bz0 = X0 + i * T, Z0 + j * T
    small = per_tile_small.get((i, j), []); big = per_tile_big.get((i, j), [])
    # also paint neighbours' footprints that cross the edge
    near_small = [b for di in (-1, 0, 1) for dj in (-1, 0, 1) for b in per_tile_small.get((i + di, j + dj), [])
                  if bx0 - 150 < b[0] < bx0 + T + 150 and bz0 - 150 < b[1] < bz0 + T + 150]
    near_big = [b for di in (-1, 0, 1) for dj in (-1, 0, 1) for b in per_tile_big.get((i + di, j + dj), [])
                if bx0 - 300 < b[0][:, 0].mean() < bx0 + T + 300 and bz0 - 300 < b[0][:, 1].mean() < bz0 + T + 300]
    items = dict(lu=b_lu.get((i, j), []), small=near_small, big=near_big, wl=b_wl.get((i, j), []), wp=b_wp.get((i, j), []),
                 minor=b_minor.get((i, j), []), major=b_major.get((i, j), []))
    img, L = paint(bx0, bz0, T, 512, items, H_at, pad=16)
    Image.fromarray(img).save(f'{OUT}/tiles/{i}_{j}.jpg', quality=84)
    # heights 161 x 161
    fj0 = j * (T // FINE); fi0 = i * (T // FINE)
    hh = HF[fj0:fj0 + T // FINE + 1, fi0:fi0 + T // FINE + 1]
    sec_h = np.clip(np.round(hh * 10), 0, 65535).astype('<u2').tobytes()
    sb = bytearray()
    for (x, z, w, d, ang, h, kind, flat, rv) in small:
        sb += struct.pack('<HHBBBBBB', int((x - bx0) * 16) & 0xffff, int((z - bz0) * 16) & 0xffff, min(255, int(w * 4)),
                          min(255, int(d * 4)), int(ang / math.pi * 255) & 255, min(255, int(h * 4)),
                          (kind & 15) | (16 if flat else 0), int(rv * 255))
    bb = bytearray(struct.pack('<I', len(big)))
    for pts, h, kind, flat in big:
        bb += struct.pack('<HHBB', len(pts), int(h * 10), kind, 1 if flat else 0)
        for x, z in pts: bb += struct.pack('<ff', x, z)
    # trees from probability maps (7.8 m pixels)
    Hh, kam, lum, lua, wmask, rdm, bmask = L['Hh'], L['kam'], L['lum'], L['lua'], L['wmask'], L['rdm'], L['bmask']
    occb = gaussian_filter(bmask, 0.8) > 0.05
    WX, WZ, slope = L['WX'], L['WZ'], L['slope']
    fr = (lua * 255).astype(np.int32)
    forestish = ((np.abs(fr[..., 0] - 40) < 6) & (np.abs(fr[..., 1] - 78) < 6)) | ((np.abs(fr[..., 0] - 38) < 6) & (np.abs(fr[..., 1] - 76) < 6)) \
        | ((np.abs(fr[..., 0] - 66) < 4) & (np.abs(fr[..., 1] - 108) < 4)) | ((np.abs(fr[..., 0] - 60) < 4) & (np.abs(fr[..., 1] - 100) < 4))
    n3 = fbm(WX, WZ, 1800, 3)
    band = np.clip(np.minimum((Hh - 650) / 250, (2050 - Hh) / 250), 0, 1) * np.clip(0.75 + 0.5 * n3, 0, 1)
    hill = np.clip((slope - 0.12) / 0.12, 0, 1) * np.clip(0.6 + 0.5 * n3, 0, 1) * (Hh > 30)
    prob = np.maximum.reduce([forestish * lum * 0.55, band * 0.7, hill * 0.5,
                              kam * (1 - occb) * 0.30, gaussian_filter(wmask, 2.0) * 1.3])
    prob *= (1 - wmask) * (1 - occb) * (1 - np.clip(rdm * 2, 0, 1)) * (Hh > 2)
    r = hgrid(np.floor(WX).astype(np.int64), np.floor(WZ).astype(np.int64), 21)
    pick = r < prob * 0.45
    ys, xs_ = np.nonzero(pick)
    if len(xs_) > 32000:
        keep = np.argsort(r[ys, xs_] / np.maximum(prob[ys, xs_], 1e-3))[:32000]; ys, xs_ = ys[keep], xs_[keep]
    jx = hgrid(xs_ + i * 512, ys + j * 512, 22); jz = hgrid(xs_ + i * 512, ys + j * 512, 23)
    tx = (xs_ + jx) * (T / 512); tz = (ys + jz) * (T / 512)
    el = Hh[ys, xs_]
    sp = np.where(el > 1200, 1, np.where(kam[ys, xs_] > 0.4, np.where(hgrid(xs_, ys, 24) < 0.3, 2, 0), np.where(WX[ys, xs_] > 14000, np.where(hgrid(xs_, ys, 26) < 0.35, 3, 0), 0)))
    size = np.clip(0.75 + 0.35 * (hgrid(xs_, ys, 25) * 2 - 1) * 1.7, 0.4, 1.6) * np.where(el > 1700, 0.7, 1)
    tb = np.zeros(len(xs_), dtype=[('x', '<u2'), ('z', '<u2'), ('s', 'u1'), ('k', 'u1')])
    tb['x'] = np.clip(tx * 16, 0, 65535); tb['z'] = np.clip(tz * 16, 0, 65535); tb['s'] = np.round(size * 100); tb['k'] = sp
    # local roads: clipped to the tile
    rb = bytearray(); nr = 0; tb_box = box(bx0, bz0, bx0 + T, bz0 + T)
    for c, br, xz in b_major.get((i, j), []) + b_minor.get((i, j), []) + [(9, 0, r_) for r_ in b_rail.get((i, j), [])]:
        if c in (6, 7): continue
        g = LineString(xz).intersection(tb_box)
        parts = [g] if g.geom_type == 'LineString' else [q for q in getattr(g, 'geoms', []) if q.geom_type == 'LineString']
        for q in parts:
            a = np.asarray(q.coords)
            if len(a) < 2: continue
            rb += struct.pack('<BBH', c, br, len(a))
            for x, z in a: rb += struct.pack('<HH', int(np.clip((x - bx0) * 16, 0, 65535)), int(np.clip((z - bz0) * 16, 0, 65535)))
            nr += 1
    rb = struct.pack('<I', nr) + rb
    secs = [sec_h, bytes(sb), bytes(bb), tb.tobytes(), bytes(rb)]
    head = b'JTL1' + struct.pack('<I', len(secs)); off = 8 + 8 * len(secs); tab = b''
    for s_ in secs: tab += struct.pack('<II', off, len(s_)); off += len(s_)
    gzw(f'{OUT}/tiles/{i}_{j}.bin.gz', head + tab + b''.join(secs))
    return len(small), len(big), len(xs_), nr

stats = dict(buildings=0, big=0, trees=0, roads=0)
tile_meta = []
for n, (i, j, nl, ns) in enumerate(tiles):
    a, b, c, d = pack_tile(i, j)
    stats['buildings'] += a; stats['big'] += b; stats['trees'] += c; stats['roads'] += d
    tile_meta.append([i, j, a + b, c, nl, ns])
    if n % 20 == 0: log(f'tile {n}/{len(tiles)}', stats)

# ============================================================ 8. global lines (major roads, rail)
lb = bytearray(); nl_ = 0
def in_region(xz):
    i = ((xz[:, 0] - X0) // COARSE).astype(int); j = ((xz[:, 1] - Z0) // COARSE).astype(int)
    ok = (i >= 0) & (i < NXC) & (j >= 0) & (j < NZC)
    return ok.any() and (mask[j[ok], i[ok]] > 0).any()
for c, br, xz in lines_major:
    if not in_region(xz): continue
    lb += struct.pack('<BBH', c, br, len(xz)) + xz.astype('<f4').tobytes(); nl_ += 1
for xz in rails:
    if not in_region(xz): continue
    lb += struct.pack('<BBH', 9, 0, len(xz)) + xz.astype('<f4').tobytes(); nl_ += 1
gzw(f'{OUT}/base/lines.bin.gz', struct.pack('<I', nl_) + lb)
log('global lines', nl_)

# ============================================================ 9. labels and landmarks
LANDMARKS = [  # name, subtitle, lat, lon, osm search names (first match within 3 km wins), rank (0 major, 1 minor)
    ('Puncak Merapi', '2.930 m · kawah aktif', -7.5407, 110.4457, [], 0),
    ('Kaliadem', 'bekas awan panas 2010', -7.5850, 110.4580, ['kaliadem'], 1),
    ('Kaliurang', '±900 m', -7.5967, 110.4268, ['kaliurang'], 1),
    ('Museum Gunungapi Merapi', '', -7.6159, 110.4241, ['museum gunungapi merapi'], 1),
    ('Candi Prambanan', 'abad ke-9', -7.7520, 110.4915, ['candi prambanan', 'prambanan temple compounds'], 0),
    ('Ratu Boko', '', -7.7705, 110.4894, ['situs ratu boko', 'kraton ratu boko', 'candi ratu boko'], 1),
    ('Candi Kalasan', '', -7.7672, 110.4724, ['candi kalasan'], 1),
    ('Candi Sambisari', '', -7.7622, 110.4472, ['candi sambisari'], 1),
    ('Bandara Adisutjipto', 'JOG / WAHH', -7.7882, 110.4318, ['bandar udara internasional adisutjipto', 'adisutjipto international airport', 'bandara adisutjipto'], 1),
    ('UGM', 'Universitas Gadjah Mada', -7.7713, 110.3775, ['universitas gadjah mada'], 1),
    ('Tugu Yogyakarta', 'sumbu filosofi', -7.7829, 110.3671, ['tugu yogyakarta', 'tugu jogja', 'tugu pal putih'], 0),
    ('Malioboro', '', -7.7925, 110.3658, ['jalan malioboro', 'malioboro'], 1),
    ('Kraton Yogyakarta', 'Ngayogyakarta Hadiningrat', -7.8053, 110.3644, ['keraton ngayogyakarta hadiningrat', 'kraton yogyakarta', 'keraton yogyakarta'], 0),
    ('Taman Sari', '', -7.8100, 110.3594, ['taman sari', 'tamansari'], 1),
    ('Kotagede', '', -7.8296, 110.3998, ['kotagede'], 1),
    ('Makam Imogiri', 'makam raja-raja', -7.9218, 110.3946, ['makam imogiri', 'makam raja-raja mataram imogiri', 'pajimatan imogiri'], 1),
    ('Hutan Pinus Mangunan', '', -7.9271, 110.4316, ['hutan pinus mangunan'], 1),
    ('Gumuk Pasir Parangkusumo', '', -8.0145, 110.3203, ['gumuk pasir parangkusumo', 'gumuk pasir'], 1),
    ('Pantai Parangtritis', 'Samudra Hindia', -8.0250, 110.3300, ['pantai parangtritis', 'parangtritis beach'], 0),
    ('Gunung Api Purba Nglanggeran', '', -7.8418, 110.5422, ['gunung api purba nglanggeran', 'gunung nglanggeran'], 1),
    ('Wonosari', 'Gunungkidul', -7.9653, 110.6009, ['wonosari'], 1),
    ('Goa Pindul', '', -7.9302, 110.6497, ['goa pindul', 'gua pindul'], 1),
    ('Pantai Indrayanti', '', -8.1503, 110.6122, ['pantai indrayanti', 'pantai pulang sawal'], 1),
    ('Pantai Baron', '', -8.1294, 110.5490, ['pantai baron'], 1),
    ('Wates', 'Kulon Progo', -7.8572, 110.1580, ['wates'], 1),
    ('Bandara YIA', 'YIA / WAHI', -7.9006, 110.0547, ['yogyakarta international airport', 'bandar udara internasional yogyakarta'], 0),
    ('Waduk Sermo', '', -7.8231, 110.1197, ['waduk sermo'], 1),
    ('Kalibiru', '', -7.8064, 110.1300, ['kalibiru', 'wisata alam kalibiru'], 1),
    ('Puncak Suroloyo', 'Menoreh', -7.6705, 110.1176, ['puncak suroloyo', 'suroloyo'], 1),
    ('Pantai Glagah', '', -7.9145, 110.0753, ['pantai glagah'], 1),
    ('Sleman', '', -7.7163, 110.3556, ['sleman'], 1),
    ('Bantul', '', -7.8881, 110.3289, ['bantul'], 1),
]
labels = []
for nm, sub, la, lo, keys, rank in LANDMARKS:
    x, z = ll2xz(lo, la); src_ = 'list'
    for k in keys:
        c = [q for q in named.get(k, []) if math.hypot(q[0] - x, q[1] - z) < 3000]
        if c:
            q = max(c, key=lambda q: q[2]); x, z = float(q[0]), float(q[1]); src_ = 'osm'; break
    if X0 < x < X1 and Z0 < z < Z1:
        labels.append({'n': nm, 's': sub, 'x': round(x), 'z': round(z), 'r': rank, 'src': src_})
places = [p_ for p_ in places if in_mask(p_['x'], p_['z'])]

def osm_date():
    try:
        for ln in open(f'{RAW}/osm-info.txt'):
            if 'Timestamp' in ln or 'timestamp' in ln: return ln.split(':', 1)[1].strip()
    except OSError: pass
    return None
meta = dict(version=1, built=time.strftime('%Y-%m-%dT%H:%M:%SZ', time.gmtime()),
            frame=dict(LAT_S=LAT_S, LON_S=LON_S, KX=KX, KZ=KZ, T=T, X0=X0, Z0=Z0, NTX=NTX, NTZ=NTZ, FINE=FINE, COARSE=COARSE,
                       summit=[PX0, PX1, PZ0, PZ1, PS] if summit is not None else None),
            tiles=tile_meta, labels=labels, places=places, stats=stats,
            sources=dict(osm='OpenStreetMap contributors (ODbL), Geofabrik Java extract', osm_date=osm_date(), dem=DEM_SRC,
                         summit='D-Claw Merapi DEMPredict 8 m (github.com/khavidsaputra02)', province=PROV_SRC))
json.dump(meta, open(f'{OUT}/meta.json', 'w'), ensure_ascii=False, separators=(',', ':'))
tot = sum(os.path.getsize(os.path.join(d, f)) for d, _, fs in os.walk(OUT) for f in fs)
log('done', stats, f'{tot / 1e6:.1f} MB')
