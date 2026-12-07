import * as THREE from 'three';
import { ringFromRec, createSoup } from './kl-geom.js';
import { KL_ENTRANCES } from './kl-entrances-data.js';

/**
 * Street-level entrances of the underground and covered stations (MRT, LRT Kelana Jaya, KTM).
 *
 * Source classification (AGENTS.md section 2):
 * - VERIFIED (OSM): entrance positions (railway=subway_entrance / train_station_entrance nodes,
 *   kl-entrances-data.js, from scripts/fetch-kl-entrances.py), entrance letters (ref), level tags.
 * - INFERRED: an entrance with no level tag, or level 0, that is not inside an OSM building outline
 *   is a free-standing street kiosk; entrances inside buildings (malls, podiums) are not drawn.
 * - PROPOSED: kiosk form, about 7.5 x 4.2 m, 3.3 m high: glass box on three sides with an open
 *   front, dark steel posts, a flat roof with a 0.6 m overhang, and a sign post at the front corner.
 *   The front faces the nearest street. No operator logos.
 */
export function initStationEntrances(ctx) {
  const { REC, Qd, LMK, patch, toXZ, ROADS } = ctx;
  if (!LMK || !toXZ || !KL_ENTRANCES?.length) return;

  /* building outlines in a 40 m grid (bounding boxes, then point-in-polygon) */
  const GC = 40, grid = new Map();
  for (const r of REC?.b || []) {
    if (!r.r) continue;
    let ring; try { ring = ringFromRec(r, Qd); } catch (_) { continue; }
    if (!ring || ring.length < 3) continue;
    let x0 = Infinity, z0 = Infinity, x1 = -Infinity, z1 = -Infinity;
    for (const [x, z] of ring) { x0 = Math.min(x0, x); x1 = Math.max(x1, x); z0 = Math.min(z0, z); z1 = Math.max(z1, z); }
    const e = { ring, x0, z0, x1, z1 };
    for (let gx = Math.floor(x0 / GC); gx <= Math.floor(x1 / GC); gx++) for (let gz = Math.floor(z0 / GC); gz <= Math.floor(z1 / GC); gz++) {
      const k = gx + ',' + gz; if (!grid.has(k)) grid.set(k, []); grid.get(k).push(e);
    }
  }
  const inPoly = (x, z, ring) => { let c = false; for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) { const [xi, zi] = ring[i], [xj, zj] = ring[j]; if (((zi > z) !== (zj > z)) && (x < (xj - xi) * (z - zi) / (zj - zi) + xi)) c = !c; } return c; };
  const inBuilding = (x, z) => (grid.get(Math.floor(x / GC) + ',' + Math.floor(z / GC)) || []).some(e => x >= e.x0 && x <= e.x1 && z >= e.z0 && z <= e.z1 && inPoly(x, z, e.ring));

  /* nearest street segment (driven or pedestrian street) for the facing direction */
  const STREET = /^(primary|secondary|tertiary|unclassified|residential|service|living_street|pedestrian|trunk)(_link)?$/;
  const segs = [];
  for (const rd of ROADS || []) { if (!rd?.pl?.p || !STREET.test(rd.r?.c || '') || rd.y0 > 1 || rd.yfn) continue; const p = rd.pl.p; for (let i = 0; i < p.length - 1; i++) segs.push([p[i][0], p[i][1], p[i + 1][0], p[i + 1][1]]); }
  const facing = (x, z) => {
    let best = null, bd = 45 * 45;
    for (const s of segs) {
      const vx = s[2] - s[0], vz = s[3] - s[1], L2 = vx * vx + vz * vz || 1, t = Math.max(0, Math.min(1, ((x - s[0]) * vx + (z - s[1]) * vz) / L2));
      const px = s[0] + vx * t, pz = s[1] + vz * t, d = (px - x) ** 2 + (pz - z) ** 2;
      if (d < bd) { bd = d; best = [px - x, pz - z, Math.atan2(vz, vx)]; }
    }
    return best;
  };

  const steelM = patch(new THREE.MeshStandardMaterial({ color: 0x2e3438, roughness: 0.45, metalness: 0.65 }), 'klEntSteel');
  const roofM = patch(new THREE.MeshStandardMaterial({ color: 0xd9dcdc, roughness: 0.6, metalness: 0.1 }), 'klEntRoof');
  const glassM = patch(new THREE.MeshStandardMaterial({ color: 0x5c7f86, roughness: 0.08, metalness: 0.4, transparent: true, opacity: 0.55 }), 'klEntGlass', sh => {
    sh.fragmentShader = sh.fragmentShader.replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
      totalEmissiveRadiance += uNight * vec3(1.0, 0.95, 0.82) * 0.55;`);
  });
  const signM = patch(new THREE.MeshStandardMaterial({ color: 0xf2f4f3, roughness: 0.4, metalness: 0.05 }), 'klEntSign', sh => {
    sh.fragmentShader = sh.fragmentShader.replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
      totalEmissiveRadiance += uNight * vec3(0.9, 1.0, 1.0) * 0.8;`);
  });
  const mats = { steel: steelM, roof: roofM, glass: glassM, sign: signM };
  const S = createSoup();

  /* oriented rectangle ring: centre (cx, cz), half sizes (hw along u, hd along v), angle a of u */
  const rect = (cx, cz, hw, hd, a) => { const ux = Math.cos(a), uz = Math.sin(a), vx = -uz, vz = ux; return [[cx - ux * hw - vx * hd, cz - uz * hw - vz * hd], [cx + ux * hw - vx * hd, cz + uz * hw - vz * hd], [cx + ux * hw + vx * hd, cz + uz * hw + vz * hd], [cx - ux * hw + vx * hd, cz - uz * hw + vz * hd]]; };
  const box = (key, cx, cz, hw, hd, a, y0, y1) => { const r = rect(cx, cz, hw, hd, a); S.loft(key, r, y0, r, y1, [cx, cz]); S.cap(key, r, [cx, cz], y1, true); };
  const quad = (key, p, q, y0, y1, cx, cz) => { /* vertical glass pane from p to q, facing away from (cx, cz) */
    S.tri(key, [p[0], y0, p[1]], [q[0], y0, q[1]], [q[0], y1, q[1]], cx, cz); S.tri(key, [p[0], y0, p[1]], [q[0], y1, q[1]], [p[0], y1, p[1]], cx, cz);
    S.tri(key, [p[0], y0, p[1]], [q[0], y1, q[1]], [q[0], y0, q[1]], 2 * p[0] - cx, 2 * p[1] - cz); /* back face, so the glass shows from inside */
    S.tri(key, [p[0], y0, p[1]], [p[0], y1, p[1]], [q[0], y1, q[1]], 2 * p[0] - cx, 2 * p[1] - cz);
  };

  const placed = [];
  let n = 0;
  for (const e of KL_ENTRANCES) {
    if (e.level && e.level !== '0') continue;
    const [x, z] = toXZ(e.lon, e.lat);
    if (placed.some(([px, pz]) => Math.hypot(px - x, pz - z) < 9)) continue;
    if (inBuilding(x, z)) continue;
    const f = facing(x, z);
    const a = f ? f[2] : 0;
    /* the front (open side, +v toward the street) faces the street; the box sits 2 m back from the door node */
    let vx = -Math.sin(a), vz = Math.cos(a);
    if (f && vx * f[0] + vz * f[1] < 0) { vx = -vx; vz = -vz; }
    const ang = Math.atan2(-vx, vz); /* u axis so that +v points to the street */
    const cx = x - vx * 2.0, cz = z - vz * 2.0, HW = 3.75, HD = 2.1, H = 3.3;
    if (inBuilding(cx, cz)) continue;
    placed.push([x, z]);
    box('steel', cx, cz, HW + 0.1, HD + 0.1, ang, -0.15, 0.22); /* plinth */
    const r = rect(cx, cz, HW, HD, ang); /* r[0..1] back edge, r[2..3] front edge (+v) */
    for (const c of r) box('steel', c[0], c[1], 0.13, 0.13, ang, 0.22, H);
    quad('glass', r[0], r[1], 0.22, H - 0.05, cx, cz); /* back */
    quad('glass', r[1], r[2], 0.22, H - 0.05, cx, cz); /* side */
    quad('glass', r[3], r[0], 0.22, H - 0.05, cx, cz); /* side */
    box('roof', cx + vx * 0.3, cz + vz * 0.3, HW + 0.6, HD + 0.6, ang, H, H + 0.35);
    /* sign post at the front-right corner */
    const sx = r[2][0] + vx * 0.9, sz = r[2][1] + vz * 0.9;
    box('steel', sx, sz, 0.09, 0.09, ang, 0, 2.2);
    box('sign', sx, sz, 0.34, 0.07, ang, 2.2, 3.1);
    n++;
  }
  S.flush(LMK, mats, -1);
  ctx.state.KL_ENTRANCES_DRAWN = n;
  if (typeof window !== 'undefined') window.__klEntrances = { total: KL_ENTRANCES.length, drawn: n, at: placed.map(([x, z]) => [Math.round(x), Math.round(z)]) };
}
