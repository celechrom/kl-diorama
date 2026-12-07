import * as THREE from 'three';

/**
 * Shared geometry helpers for KL Diorama landmark modules.
 * Triangle soups are collected per material and flushed into the LMK batcher.
 * All rings are arrays of [x, z] in engine metres (+X east, +Z south).
 */

export function ringFromRec(r, Qd, k = 0) {
  const f = r.r[k], o = [];
  for (let i = 0; i < f.length; i += 2) o.push([f[i] * Qd, f[i + 1] * Qd]);
  return o;
}

export function centroidOf(pts) {
  let a = 0, cx = 0, cz = 0;
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
    const f = pts[j][0] * pts[i][1] - pts[i][0] * pts[j][1];
    a += f; cx += (pts[j][0] + pts[i][0]) * f; cz += (pts[j][1] + pts[i][1]) * f;
  }
  if (Math.abs(a) < 1e-9) return [pts.reduce((s, p) => s + p[0], 0) / pts.length, pts.reduce((s, p) => s + p[1], 0) / pts.length];
  return [cx / (3 * a), cz / (3 * a)];
}

/** Distance from c along direction ang to the polygon boundary (largest hit). */
export function rayRadius(pts, c, ang) {
  const dx = Math.cos(ang), dz = Math.sin(ang);
  let best = 0;
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
    const ax = pts[j][0] - c[0], az = pts[j][1] - c[1], bx = pts[i][0] - c[0], bz = pts[i][1] - c[1];
    const ex = bx - ax, ez = bz - az, den = dx * ez - dz * ex;
    if (Math.abs(den) < 1e-12) continue;
    const t = (ax * ez - az * ex) / den, u = (ax * dz - az * dx) / den;
    if (t > 0 && u >= -1e-9 && u <= 1 + 1e-9) best = Math.max(best, t);
  }
  return best;
}

/** Resample a polygon to n points by rays from its own centre c (consistent correspondence for lofting). */
export function resampleByRays(pts, c, n, ang0 = 0) {
  return Array.from({ length: n }, (_, i) => {
    const a = ang0 + i / n * Math.PI * 2, r = rayRadius(pts, c, a);
    return [c[0] + Math.cos(a) * r, c[1] + Math.sin(a) * r];
  });
}

export function circle(c, r, n = 24, ang0 = 0) {
  return Array.from({ length: n }, (_, i) => [c[0] + r * Math.cos(ang0 + i / n * 2 * Math.PI), c[1] + r * Math.sin(ang0 + i / n * 2 * Math.PI)]);
}

export function createSoup() {
  const bins = new Map();
  const arr = key => { if (!bins.has(key)) bins.set(key, []); return bins.get(key); };
  /* face away from vertical axis through (cx, cz); cx === null -> face up */
  const tri = (key, a, b, c, cx, cz) => {
    const A = arr(key);
    const ux = b[0] - a[0], uy = b[1] - a[1], uz = b[2] - a[2], vx = c[0] - a[0], vy = c[1] - a[1], vz = c[2] - a[2];
    const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
    if (Math.hypot(nx, ny, nz) < 1e-9) return;
    const mx = (a[0] + b[0] + c[0]) / 3 - cx, mz = (a[2] + b[2] + c[2]) / 3 - cz;
    const out = cx === null ? ny : nx * mx + nz * mz;
    if (out < 0) A.push(...a, ...c, ...b); else A.push(...a, ...b, ...c);
  };
  const triDown = (key, a, b, c) => {
    const A = arr(key);
    const ux = b[0] - a[0], uz = b[2] - a[2], vx = c[0] - a[0], vz = c[2] - a[2];
    const ny = uz * vx - ux * vz;
    if (ny > 0) A.push(...a, ...c, ...b); else A.push(...a, ...b, ...c);
  };
  const api = {
    tri,
    /* wall loft between two rings of equal length; alt = alternate diagonals (diamond facets) */
    loft(key, r0, y0, r1, y1, c, alt = false) {
      const n = r0.length;
      for (let i = 0; i < n; i++) {
        const j = (i + 1) % n;
        const a = [r0[i][0], y0, r0[i][1]], b = [r0[j][0], y0, r0[j][1]], cc = [r1[j][0], y1, r1[j][1]], d = [r1[i][0], y1, r1[i][1]];
        if (alt && (i & 1)) { tri(key, a, b, d, c[0], c[1]); tri(key, b, cc, d, c[0], c[1]); } else { tri(key, a, b, cc, c[0], c[1]); tri(key, a, cc, d, c[0], c[1]); }
      }
    },
    /* loft where ring r1 is rotated half a step (zig-zag triangles: diamond / triangular facets) */
    zigzag(key, r0, y0, r1, y1, c) {
      const n = r0.length;
      for (let i = 0; i < n; i++) {
        const j = (i + 1) % n;
        const a = [r0[i][0], y0, r0[i][1]], b = [r0[j][0], y0, r0[j][1]], t0 = [r1[i][0], y1, r1[i][1]], t1 = [r1[j][0], y1, r1[j][1]];
        tri(key, a, b, t0, c[0], c[1]);
        tri(key, b, t1, t0, c[0], c[1]);
      }
    },
    annulus(key, ro, ri, y, up) {
      const n = ro.length;
      for (let i = 0; i < n; i++) {
        const j = (i + 1) % n;
        const a = [ro[i][0], y, ro[i][1]], b = [ro[j][0], y, ro[j][1]], c = [ri[j][0], y, ri[j][1]], d = [ri[i][0], y, ri[i][1]];
        if (up) { tri(key, a, b, c, null, null); tri(key, a, c, d, null, null); } else { triDown(key, a, b, c); triDown(key, a, c, d); }
      }
    },
    cap(key, ring, c, y, up) {
      const m = [c[0], y, c[1]];
      for (let i = 0; i < ring.length; i++) {
        const j = (i + 1) % ring.length, a = [ring[i][0], y, ring[i][1]], b = [ring[j][0], y, ring[j][1]];
        if (up) tri(key, m, a, b, null, null); else triDown(key, m, a, b);
      }
    },
    /* flush all bins: mats = { key: material } */
    flush(LMK, mats, fid) {
      for (const [key, A] of bins) {
        if (!A.length) continue;
        const g = new THREE.BufferGeometry();
        g.setAttribute('position', new THREE.Float32BufferAttribute(A.slice(), 3));
        g.computeVertexNormals();
        LMK.put(mats[key], g, fid);
        A.length = 0;
      }
    },
  };
  return api;
}
