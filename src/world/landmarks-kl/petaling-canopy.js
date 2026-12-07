import * as THREE from 'three';
import { ringFromRec, createSoup } from './kl-geom.js';

/**
 * Jalan Petaling (Petaling Street) covered market street.
 *
 * Source classification (AGENTS.md section 2):
 * - VERIFIED (OSM): the pedestrian ways w24570780 and w1248146315 "Jalan Petaling" have covered=yes;
 *   way w446256442 is the market (tourism=attraction, marketplace).
 * - INFERRED: the roof spans the street between the shophouse fronts; its half width is measured
 *   from the OSM building outlines on each side (3.5 to 6.5 m).
 * - PROPOSED: roof form (shallow translucent barrel on steel arches), arch spacing 6 m, eave 6.5 m,
 *   crown 8.5 m, colours. The Chinatown gateways are not drawn (no OSM position).
 */
const WAYS = ['w24570780', 'w1248146315'];

export function initPetalingCanopy(ctx) {
  const { REC, Qd, LMK, patch } = ctx;
  if (!LMK || !REC?.r) return;
  const ways = REC.r.filter(r => WAYS.includes(r.id) && r.p?.length >= 4);
  if (!ways.length) { console.warn('[Petaling canopy] OSM ways missing; module skipped'); return; }

  /* building outlines near the street, for the half width */
  const near = [];
  const pts = ways.flatMap(w => { const o = []; for (let i = 0; i < w.p.length; i += 2) o.push([w.p[i] * Qd, w.p[i + 1] * Qd]); return o; });
  let x0 = Infinity, x1 = -Infinity, z0 = Infinity, z1 = -Infinity;
  for (const [x, z] of pts) { x0 = Math.min(x0, x); x1 = Math.max(x1, x); z0 = Math.min(z0, z); z1 = Math.max(z1, z); }
  for (const b of REC.b || []) {
    if (!b.r) continue; let ring; try { ring = ringFromRec(b, Qd); } catch (_) { continue; }
    if (ring.some(([x, z]) => x > x0 - 30 && x < x1 + 30 && z > z0 - 30 && z < z1 + 30)) near.push(ring);
  }
  const inPoly = (x, z, ring) => { let c = false; for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) { const [xi, zi] = ring[i], [xj, zj] = ring[j]; if (((zi > z) !== (zj > z)) && (x < (xj - xi) * (z - zi) / (zj - zi) + xi)) c = !c; } return c; };
  const blocked = (x, z) => near.some(r => inPoly(x, z, r));

  const steelM = patch(new THREE.MeshStandardMaterial({ color: 0x5b6266, roughness: 0.5, metalness: 0.6 }), 'klPetSteel');
  const roofM = patch(new THREE.MeshStandardMaterial({ color: 0xd9e3df, roughness: 0.35, metalness: 0.05, transparent: true, opacity: 0.62, side: THREE.DoubleSide }), 'klPetRoof', sh => {
    sh.fragmentShader = sh.fragmentShader.replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
      totalEmissiveRadiance += uNight * vec3(1.25, 0.85, 0.5) * 0.55;`);
  });
  const mats = { steel: steelM, roof: roofM };
  const S = createSoup();
  const EAVE = 6.5, CROWN = 8.5, STEP = 6, SEG = 8;

  for (const w of ways) {
    const p = []; for (let i = 0; i < w.p.length; i += 2) p.push([w.p[i] * Qd, w.p[i + 1] * Qd]);
    /* resample the way every STEP metres */
    const samples = [];
    for (let i = 0; i < p.length - 1; i++) {
      const [ax, az] = p[i], [bx, bz] = p[i + 1], L = Math.hypot(bx - ax, bz - az), n = Math.max(1, Math.round(L / STEP));
      for (let k = 0; k < n; k++) { const t = k / n; samples.push([ax + (bx - ax) * t, az + (bz - az) * t, (bx - ax) / L, (bz - az) / L]); }
    }
    const last = p[p.length - 1], pl = p[p.length - 2], Ll = Math.hypot(last[0] - pl[0], last[1] - pl[1]) || 1;
    samples.push([last[0], last[1], (last[0] - pl[0]) / Ll, (last[1] - pl[1]) / Ll]);
    /* arch profile at each sample, half width limited by the shophouse fronts */
    const prof = samples.map(([x, z, dx, dz]) => {
      const nx = -dz, nz = dx;
      let hw = 6.5; while (hw > 3.5 && (blocked(x + nx * hw, z + nz * hw) || blocked(x - nx * hw, z - nz * hw))) hw -= 0.5;
      const arc = [];
      for (let k = 0; k <= SEG; k++) { const s = -1 + 2 * k / SEG; arc.push([x + nx * hw * s, EAVE + (CROWN - EAVE) * (1 - s * s), z + nz * hw * s]); }
      return { x, z, nx, nz, hw, arc };
    });
    for (let i = 0; i < prof.length; i++) {
      const P = prof[i];
      /* posts on both sides + the steel arch rib */
      for (const s of [-1, 1]) {
        const px = P.x + P.nx * P.hw * s, pz = P.z + P.nz * P.hw * s, q = 0.12;
        const sq = [[px - q, pz - q], [px + q, pz - q], [px + q, pz + q], [px - q, pz + q]];
        S.loft('steel', sq, 0, sq, EAVE, [px, pz]);
      }
      for (let k = 0; k < SEG; k++) {
        const a = P.arc[k], b = P.arc[k + 1];
        S.tri('steel', a, b, [b[0], b[1] + 0.18, b[2]], null, null); S.tri('steel', a, [b[0], b[1] + 0.18, b[2]], [a[0], a[1] + 0.18, a[2]], null, null);
      }
      /* roof panels to the next arch */
      if (i < prof.length - 1) {
        const Q = prof[i + 1];
        for (let k = 0; k < SEG; k++) {
          const a = P.arc[k], b = P.arc[k + 1], cc = Q.arc[k + 1], d = Q.arc[k];
          const lift = v => [v[0], v[1] + 0.2, v[2]];
          S.tri('roof', lift(a), lift(b), lift(cc), null, null); S.tri('roof', lift(a), lift(cc), lift(d), null, null);
        }
      }
    }
  }
  S.flush(LMK, mats, -1);
}
