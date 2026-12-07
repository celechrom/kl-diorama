import * as THREE from 'three';

/**
 * Petronas Twin Towers (Menara Berkembar Petronas), KLCC, Kuala Lumpur.
 *
 * Source classification (see AGENTS.md section 2):
 * - VERIFIED (OSM): tower centres, plan shape and orientation (OSM building:part
 *   w137396348 / w137331252: 8 points + 8 curved lobes), tier radii (29.4, 27.4,
 *   24.9, 19.8, 13.2 m), bustle footprints and heights (w137396360/62,
 *   w137331255/56), skybridge footprint (w137396365, 170-180 m).
 * - VERIFIED (published): 88 floors; height 451.9 m; top floor L88 375 m;
 *   observatory L86 370 m; roof 378.6 m; pinnacle + spire 73.5 m; setbacks at
 *   floors 60, 73, 82 with sloped columns over 3 floors; walls slope above L84;
 *   16 perimeter columns on the inner corners of the star; skybridge L41-42,
 *   170 m, 58.4 m long, two storeys, on arches bolted to level 29; spire ring
 *   ball of 14 rings; stainless steel and glass skin.
 * - INFERRED: floor-to-height curve between published levels (L0 0 m, L41 170 m,
 *   L86 370 m); lobe curvature fitted to the OSM ring (corner 0.84 R, lobe peak
 *   0.945 R); bustle ring of 12 columns not modelled separately.
 * - PROPOSED: sunshade fin depth (0.6 m), band height, pinnacle tier sizes
 *   between the OSM pinnacle rings, skybridge width (from OSM polygon) and leg
 *   section sizes.
 */

const TOWERS = [
  { id: 'w137396348', name: 'Tower 1 (west, Petronas HQ)' },
  { id: 'w137331252', name: 'Tower 2 (east)' },
];
/* OSM building:part IDs that this module replaces (tiers, pinnacle rings, bustles, skybridge) */
export const PETRONAS_OWNED_IDS = [
  'w137396348', 'w137396383', 'w137396351', 'w137396381', 'w137396367', 'w137396374', 'w137396379', 'w137396371', 'w137396372',
  'w137331252', 'w137331265', 'w137331253', 'w137331264', 'w137331258', 'w137331263', 'w137331259', 'w137331260', 'w137331262',
  'w137396360', 'w137396362', 'w137331255', 'w137331256',
  'w137396365',
];
const BUSTLES = [['w137396360', 'w137396362'], ['w137331255', 'w137331256']];
const SKYBRIDGE_ID = 'w137396365';

const D2R = Math.PI / 180;
/* Floor level -> height (m). Piecewise linear through published levels. */
const floorY = n => (n <= 41 ? n * (170 / 41) : 170 + (n - 41) * (200 / 45));
const ROOF_Y = 378.6;
const TIP_Y = 451.9;

export function initPetronasTowers(ctx) {
  const { REC, Qd, BID, LMK, patch, hoverable, rep } = ctx;
  if (!LMK || !REC?.b) return;
  const byId = new Map(REC.b.map(r => [r.id, r]));
  const base = TOWERS.map(t => byId.get(t.id));
  if (base.some(r => !r)) { console.warn('[KL Petronas] OSM tower parts not found; module skipped'); return; }

  /* ---------- materials ---------- */
  const steelM = patch(new THREE.MeshStandardMaterial({ color: 0xdfe3e7, roughness: 0.22, metalness: 0.78 }), 'klPetSteel', sh => {
    hoverable(sh);
    /* floodlit stainless steel at night (cool white) */
    sh.fragmentShader = rep(sh.fragmentShader, '#include <emissivemap_fragment>', `#include <emissivemap_fragment>
      totalEmissiveRadiance += uNight * vec3(0.62, 0.68, 0.80) * 0.55 * smoothstep(8.0, 60.0, vWPos.y);`);
  });
  const glassM = patch(new THREE.MeshStandardMaterial({ color: 0x5d6f80, roughness: 0.06, metalness: 0.55 }), 'klPetGlass', sh => {
    hoverable(sh);
    sh.fragmentShader = rep(sh.fragmentShader, '#include <emissivemap_fragment>', `#include <emissivemap_fragment>
      totalEmissiveRadiance += uNight * vec3(1.35, 1.12, 0.78) * (0.35 + 0.65 * step(0.38, hash11(floor((vWPos.x + vWPos.z) * 0.45) + floor(vWPos.y / 4.3) * 13.0))) * 0.55;`);
  });
  const darkM = patch(new THREE.MeshStandardMaterial({ color: 0x585e66, roughness: 0.5, metalness: 0.55 }), 'klPetDark', hoverable);

  const P = r => r.r[0];
  const ringPts = r => { const f = P(r), o = []; for (let i = 0; i < f.length; i += 2) o.push([f[i] * Qd, f[i + 1] * Qd]); return o; };
  const centre = pts => [pts.reduce((s, p) => s + p[0], 0) / pts.length, pts.reduce((s, p) => s + p[1], 0) / pts.length];

  /* ---------- plan: OSM star + lobes, parametric in R ---------- */
  function orientationOf(pts, c) {
    let best = 0, bestR = -1;
    for (const p of pts) { const r = Math.hypot(p[0] - c[0], p[1] - c[1]); if (r > bestR) { bestR = r; best = Math.atan2(p[1] - c[1], p[0] - c[0]); } }
    return ((best % (Math.PI / 4)) + Math.PI / 4) % (Math.PI / 4);
  }
  /* Returns unit-plan as [angle, radiusFactor] list (closed implicitly). Shared vertex count for lofting. */
  const UNIT = (() => {
    const out = [];
    const ARC = 6; // samples inside each lobe arc
    for (let k = 0; k < 8; k++) {
      const a0 = k * 45;
      out.push([a0, 1.0]);
      out.push([a0 + 11.25, 0.84]);
      /* lobe: circle through corner(a0+11.25, 0.84), peak(a0+22.5, 0.945), corner(a0+33.75, 0.84) */
      const A = [0.84 * Math.cos((a0 + 11.25) * D2R), 0.84 * Math.sin((a0 + 11.25) * D2R)];
      const B = [0.945 * Math.cos((a0 + 22.5) * D2R), 0.945 * Math.sin((a0 + 22.5) * D2R)];
      const C = [0.84 * Math.cos((a0 + 33.75) * D2R), 0.84 * Math.sin((a0 + 33.75) * D2R)];
      const d = 2 * (A[0] * (B[1] - C[1]) + B[0] * (C[1] - A[1]) + C[0] * (A[1] - B[1]));
      const ux = ((A[0] ** 2 + A[1] ** 2) * (B[1] - C[1]) + (B[0] ** 2 + B[1] ** 2) * (C[1] - A[1]) + (C[0] ** 2 + C[1] ** 2) * (A[1] - B[1])) / d;
      const uy = ((A[0] ** 2 + A[1] ** 2) * (C[0] - B[0]) + (B[0] ** 2 + B[1] ** 2) * (A[0] - C[0]) + (C[0] ** 2 + C[1] ** 2) * (B[0] - A[0])) / d;
      const rr = Math.hypot(A[0] - ux, A[1] - uy);
      const t0 = Math.atan2(A[1] - uy, A[0] - ux), t1 = Math.atan2(C[1] - uy, C[0] - ux);
      let dt = t1 - t0; if (dt > Math.PI) dt -= 2 * Math.PI; if (dt < -Math.PI) dt += 2 * Math.PI;
      for (let s = 1; s <= ARC; s++) {
        const t = t0 + dt * s / (ARC + 1), x = ux + rr * Math.cos(t), y = uy + rr * Math.sin(t);
        out.push([Math.atan2(y, x) / D2R, Math.hypot(x, y)]);
      }
      out.push([a0 + 33.75, 0.84]);
    }
    return out;
  })();
  const planRing = (c, rot, mirror, R) => UNIT.map(([a, f]) => {
    const ang = (mirror ? -a : a) * D2R + rot;
    return [c[0] + Math.cos(ang) * R * f, c[1] + Math.sin(ang) * R * f];
  });

  /* ---------- geometry helpers ---------- */
  const pos = { steel: [], glass: [], dark: [] };
  const fidOf = new Map();
  const tri = (arr, a, b, c, cx, cz) => {
    /* make the face point away from the axis (cx, cz) for walls, up for caps */
    const ux = b[0] - a[0], uy = b[1] - a[1], uz = b[2] - a[2], vx = c[0] - a[0], vy = c[1] - a[1], vz = c[2] - a[2];
    const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
    const mx = (a[0] + b[0] + c[0]) / 3 - cx, mz = (a[2] + b[2] + c[2]) / 3 - cz;
    const out = cx === null ? ny : nx * mx + nz * mz;
    if (out < 0) arr.push(...a, ...c, ...b); else arr.push(...a, ...b, ...c);
  };
  const triDown = (arr, a, b, c) => {
    const ux = b[0] - a[0], uz = b[2] - a[2], vx = c[0] - a[0], vz = c[2] - a[2];
    const ny = uz * vx - ux * vz; if (ny > 0) arr.push(...a, ...c, ...b); else arr.push(...a, ...b, ...c);
  };
  /* wall loft between two rings with the same vertex count */
  const loft = (arr, r0, y0, r1, y1, c) => {
    const n = r0.length;
    for (let i = 0; i < n; i++) {
      const j = (i + 1) % n;
      const a = [r0[i][0], y0, r0[i][1]], b = [r0[j][0], y0, r0[j][1]], cc = [r1[j][0], y1, r1[j][1]], d = [r1[i][0], y1, r1[i][1]];
      tri(arr, a, b, cc, c[0], c[1]); tri(arr, a, cc, d, c[0], c[1]);
    }
  };
  /* flat annulus (outer ring, inner ring, same count) at y; up or down facing */
  const annulus = (arr, ro, ri, y, up) => {
    const n = ro.length;
    for (let i = 0; i < n; i++) {
      const j = (i + 1) % n;
      const a = [ro[i][0], y, ro[i][1]], b = [ro[j][0], y, ro[j][1]], c = [ri[j][0], y, ri[j][1]], d = [ri[i][0], y, ri[i][1]];
      if (up) { tri(arr, a, b, c, null, null); tri(arr, a, c, d, null, null); } else { triDown(arr, a, b, c); triDown(arr, a, c, d); }
    }
  };
  const cap = (arr, ring, c, y, up) => {
    const n = ring.length, m = [c[0], y, c[1]];
    for (let i = 0; i < n; i++) {
      const j = (i + 1) % n, a = [ring[i][0], y, ring[i][1]], b = [ring[j][0], y, ring[j][1]];
      if (up) tri(arr, m, a, b, null, null); else triDown(arr, m, a, b);
    }
  };
  const circle = (c, r, n = 24) => Array.from({ length: n }, (_, i) => [c[0] + r * Math.cos(i / n * 2 * Math.PI), c[1] + r * Math.sin(i / n * 2 * Math.PI)]);

  /* banded facade: glass ribbon recessed 0.6 m behind stainless spandrel bands, one band per floor */
  const FIN = 0.6, BAND = 1.25;
  function bandedTier(ringAt, c, y0, y1, n0, n1) {
    const g = ringAt(-FIN), s = ringAt(0);
    loft(pos.glass, g, y0, g, y1, c);
    for (let n = n0; n <= n1; n++) {
      const y = floorY(n); if (y < y0 - 0.01 || y + BAND > y1 + 0.01) continue;
      loft(pos.steel, s, y, s, y + BAND, c);
      annulus(pos.steel, s, g, y + BAND, true);
      annulus(pos.steel, s, g, y, false);
      /* mid-window stainless sunshade (PROPOSED depth/height; the skin reads mostly steel in photos) */
      const ys = y + BAND + (floorY(n + 1) - y - BAND) * 0.52;
      if (ys + 0.32 < y1) { loft(pos.steel, s, ys, s, ys + 0.32, c); annulus(pos.steel, s, g, ys + 0.32, true); annulus(pos.steel, s, g, ys, false); }
    }
  }
  /* sloped setback band (solid stainless) between two plan radii */
  function slopeBand(c, rot, mirror, Ra, ya, Rb, yb) {
    const ra = planRing(c, rot, mirror, Ra), rb = planRing(c, rot, mirror, Rb);
    loft(pos.steel, ra, ya, rb, yb, c);
  }

  const centres = base.map(r => centre(ringPts(r)));
  const rot0 = orientationOf(ringPts(base[0]), centres[0]);
  /* Tower 2 plan = Tower 1 plan mirrored across the line between the two centres (VERIFIED on OSM rings) */
  const axis = Math.atan2(centres[1][1] - centres[0][1], centres[1][0] - centres[0][0]);
  const rots = [[rot0, false], [2 * axis - rot0, true]];

  const TIERS = [
    /* [R plan, floor from, floor to] VERIFIED radii (OSM) and setback floors (published) */
    [29.4, 0, 57],
    [27.4, 60, 70],
    [24.9, 73, 79],
    [19.8, 82, 84],
  ];

  base.forEach((r0, t) => {
    const c = centres[t], [rot, mir] = rots[t];
    const fid = BID?.get(r0.id) ?? -1;
    fidOf.set(t, fid);
    const ringAt = R => off => planRing(c, rot, mir, R + off);
    /* lobby plinth: L0-L1 glass with dark stone base */
    loft(pos.dark, planRing(c, rot, mir, 29.4), -0.15, planRing(c, rot, mir, 29.4), 1.2, c);
    for (let k = 0; k < TIERS.length; k++) {
      const [R, f0, f1] = TIERS[k];
      const y0 = k === 0 ? 1.2 : floorY(f0);
      const yTop = k < TIERS.length - 1 ? floorY(TIERS[k + 1][1] - 3) : floorY(84);
      bandedTier(ringAt(R), c, y0, yTop, f0, f1 + 3);
      if (k < TIERS.length - 1) {
        /* setback: sloped columns over three floors (published) */
        const Rn = TIERS[k + 1][0];
        slopeBand(c, rot, mir, R, yTop, Rn, floorY(TIERS[k + 1][1]));
      }
    }
    /* L84-L88: sloping walls up to the roof (published), R 19.8 -> 13.2 (OSM) */
    const yA = floorY(84), yR = ROOF_Y;
    const steps = 4;
    for (let s = 0; s < steps; s++) {
      const ya = yA + (yR - yA) * s / steps, yb = yA + (yR - yA) * (s + 1) / steps;
      const Ra = 19.8 + (13.2 - 19.8) * s / steps, Rb = 19.8 + (13.2 - 19.8) * (s + 1) / steps;
      const ga = planRing(c, rot, mir, Ra - FIN), gb = planRing(c, rot, mir, Rb - FIN);
      loft(pos.glass, ga, ya, gb, yb - 1.0, c);
      loft(pos.steel, planRing(c, rot, mir, Ra), yb - 1.0, planRing(c, rot, mir, Rb), yb, c);
      annulus(pos.steel, planRing(c, rot, mir, Rb), planRing(c, rot, mir, Rb - FIN), yb, true);
    }
    cap(pos.steel, planRing(c, rot, mir, 13.2 - FIN), c, yR, true);

    /* ---------- pinnacle (73.3 m): stepped star crowns, cone, ring ball, spire ---------- */
    const crowns = [[11.6, 378.6, 383.2], [9.4, 384.0, 388.6], [7.6, 389.4, 394.0], [5.9, 394.8, 399.4]];
    for (const [R, ya, yb] of crowns) {
      const rr = planRing(c, rot, mir, R), ri = planRing(c, rot, mir, R * 0.82);
      loft(pos.steel, rr, ya, rr, yb, c);
      annulus(pos.steel, rr, ri, yb, true);
      loft(pos.dark, ri, yb, ri, yb + 0.8, c); // recessed open ring between tiers
    }
    /* drum + cone (OSM pinnacle rings r 8 -> 2.5) */
    loft(pos.steel, circle(c, 4.6), 399.4, circle(c, 2.6), 410.0, c);
    loft(pos.steel, circle(c, 2.6), 410.0, circle(c, 1.5), 414.0, c);
    /* ring ball: 14 rings on a sphere (published count) */
    const ballY = 419.0, ballR = 3.4;
    for (let i = 0; i < 14; i++) {
      const phi = -Math.PI / 2 + Math.PI * (i + 0.5) / 14;
      const y = ballY + ballR * Math.sin(phi), rr = Math.max(0.5, ballR * Math.cos(phi));
      const outer = circle(c, rr, 20), inner = circle(c, rr - 0.22, 20);
      loft(pos.steel, outer, y - 0.13, outer, y + 0.13, c);
      annulus(pos.steel, outer, inner, y + 0.13, true);
      annulus(pos.steel, outer, inner, y - 0.13, false);
    }
    /* mast through the ball and needle to 451.9 m */
    loft(pos.steel, circle(c, 1.2, 12), 414.0, circle(c, 0.75, 12), 432.0, c);
    loft(pos.steel, circle(c, 0.75, 12), 432.0, circle(c, 0.32, 12), 446.0, c);
    loft(pos.steel, circle(c, 0.32, 12), 446.0, circle(c, 0.05, 12), TIP_Y, c);
    for (const [y, r] of [[434, 1.1], [438.5, 0.9], [442.5, 0.7]]) {
      const o = circle(c, r, 12), i = circle(c, 0.4, 12);
      loft(pos.steel, o, y - 0.2, o, y + 0.2, c); annulus(pos.steel, o, i, y + 0.2, true); annulus(pos.steel, o, i, y - 0.2, false);
    }
    flushTo(fid);
  });

  /* ---------- bustles: 44-storey round annexes on OSM footprints ---------- */
  BUSTLES.forEach(ids => {
    for (const id of ids) {
      const r = byId.get(id); if (!r) continue;
      const pts = ringPts(r), c = centre(pts), fid = BID?.get(id) ?? -1;
      /* resample to a regular ring so bands and glass share vertices */
      const inset = (off) => pts.map(p => { const dx = p[0] - c[0], dz = p[1] - c[1], l = Math.hypot(dx, dz) || 1; return [p[0] + dx / l * off, p[1] + dz / l * off]; });
      const yTop = r.h;
      const g = inset(-FIN), s = inset(0);
      loft(pos.dark, s, -0.15, s, 1.2, c);
      loft(pos.glass, g, 1.2, g, yTop - 1.4, c);
      for (let n = 1; floorY(n) + BAND < yTop - 1.4; n++) {
        const y = floorY(n);
        loft(pos.steel, s, y, s, y + BAND, c); annulus(pos.steel, s, g, y + BAND, true); annulus(pos.steel, s, g, y, false);
      }
      loft(pos.steel, s, yTop - 1.4, s, yTop, c);
      cap(pos.steel, s, c, yTop, true);
      flushTo(fid);
    }
  });

  /* ---------- skybridge: L41-L42, 58.4 m, on arches from L29 ---------- */
  {
    const fid = BID?.get(SKYBRIDGE_ID) ?? -1;
    const sb = byId.get(SKYBRIDGE_ID);
    const mid = [(centres[0][0] + centres[1][0]) / 2, (centres[0][1] + centres[1][1]) / 2];
    const ux = Math.cos(axis), uz = Math.sin(axis), vx = -uz, vz = ux;
    /* width from the OSM skybridge polygon measured across the axis (fallback 5.2 m) */
    let wMin = 1e9, wMax = -1e9;
    if (sb) for (const p of ringPts(sb)) { const dv = (p[0] - mid[0]) * vx + (p[1] - mid[1]) * vz; wMin = Math.min(wMin, dv); wMax = Math.max(wMax, dv); }
    let W = wMax - wMin; if (!(W > 3 && W < 14)) W = 5.2;
    const L = 58.4, y0 = 170.0, y1 = floorY(43) - 0.4;
    const P = (du, dv) => [mid[0] + ux * du + vx * dv, mid[1] + uz * du + vz * dv];
    const boxRing = (hl, hw) => [P(-hl, -hw), P(hl, -hw), P(hl, hw), P(-hl, hw)];
    const outer = boxRing(L / 2, W / 2), inner = boxRing(L / 2, W / 2 - 0.45);
    /* two decks: steel deck edges + glazed walls with mullion bands */
    loft(pos.steel, outer, y0 - 1.1, outer, y0 + 0.4, mid);
    annulus(pos.steel, outer, inner, y0 - 1.1, false);
    loft(pos.glass, inner, y0 + 0.4, inner, y1 - 0.6, mid);
    const yMid = floorY(42);
    loft(pos.steel, outer, yMid - 0.35, outer, yMid + 0.35, mid);
    annulus(pos.steel, outer, inner, yMid + 0.35, true); annulus(pos.steel, outer, inner, yMid - 0.35, false);
    loft(pos.steel, outer, y1 - 0.6, outer, y1, mid);
    cap(pos.steel, outer, mid, y1, true);
    /* vertical mullions every 3 m on both long sides */
    for (let du = -L / 2 + 1.5; du <= L / 2 - 1.4; du += 3.0) for (const sv of [-1, 1]) {
      const a = P(du - 0.12, sv * W / 2), b = P(du + 0.12, sv * W / 2), a2 = P(du - 0.12, sv * (W / 2 + 0.22)), b2 = P(du + 0.12, sv * (W / 2 + 0.22));
      loft(pos.steel, [a, b, b2, a2], y0 + 0.4, [a, b, b2, a2], y1 - 0.6, mid);
    }
    /* arch legs: from each tower face at L29 up to a bearing under midspan (two legs per side) */
    const yLeg = floorY(29), bearing = [mid[0], y0 - 2.6, mid[1]];
    const legR0 = 0.95, legR1 = 0.65;
    for (const side of [-1, 1]) {
      const cT = centres[side < 0 ? 0 : 1];
      const dirx = mid[0] - cT[0], dirz = mid[1] - cT[1], dl = Math.hypot(dirx, dirz);
      const faceR = 25.2; // lobe face toward the bridge (OSM ring between 24.2 and 27.7)
      for (const sv of [-1, 1]) {
        const fx = cT[0] + dirx / dl * faceR + vx * sv * 3.4, fz = cT[1] + dirz / dl * faceR + vz * sv * 3.4;
        const A = new THREE.Vector3(fx, yLeg, fz), B = new THREE.Vector3(bearing[0] + vx * sv * 0.8, bearing[1], bearing[2] + vz * sv * 0.8);
        const len = A.distanceTo(B);
        const g = new THREE.CylinderGeometry(legR1, legR0, len, 10, 1, false);
        g.translate(0, len / 2, 0);
        const q = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), B.clone().sub(A).normalize());
        g.applyQuaternion(q).translate(A.x, A.y, A.z);
        LMK.put(steelM, g, fid);
        /* pin bracket at the tower face */
        LMK.put(darkM, new THREE.BoxGeometry(2.0, 2.4, 2.0).rotateY(-axis).translate(fx, yLeg + 0.6, fz), fid);
      }
    }
    /* bearing housing and vertical hangers from bearing to deck */
    LMK.put(darkM, new THREE.CylinderGeometry(1.4, 1.6, 2.6, 12).translate(bearing[0], bearing[1] + 1.3, bearing[2]), fid);
    flushTo(fid);
  }

  function flushTo(fid) {
    const putArr = (arr, mat) => {
      if (!arr.length) return;
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.Float32BufferAttribute(arr.slice(), 3));
      g.computeVertexNormals();
      LMK.put(mat, g, fid);
      arr.length = 0;
    };
    putArr(pos.steel, steelM); putArr(pos.glass, glassM); putArr(pos.dark, darkM);
  }

  /* trees and parcels must not enter the towers: tower plinth footprints are already in OCC from the OSM parts */
  ctx.state.KL_PETRONAS = { centres, axis, rot: rots.map(r => r[0]) };
}
