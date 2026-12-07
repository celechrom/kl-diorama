import * as THREE from 'three';
import { ringFromRec, centroidOf, rayRadius, circle, createSoup } from './kl-geom.js';

/**
 * Merdeka 118 (Menara Merdeka Maybank / Merdeka PNB 118) and Stadium Merdeka.
 *
 * Source classification (AGENTS.md section 2):
 * - VERIFIED (OSM): tower plan tiers at 0, 125, 250, 375, 500, 525 m
 *   (building:part w471963796, w629114913, w629114914, w629126589,
 *   w629126767, w629746150; top of last tier 550 m); spire axis position
 *   (w629116776 / w629116778); Stadium Merdeka bowl outer and inner rings
 *   (relation r1770441, building=stadium, unnamed in OSM; position matches
 *   Stadium Merdeka at 3.1394 N, 101.7006 E).
 * - VERIFIED (published): architectural height 678.9 m, tip 680.5 m, 118 floors,
 *   top floor 502.8 m, roof 518.9 m, crown 531.2 m, spire 160 m (about 40
 *   storeys, 3D truss frame with 30 % porosity, lit by 865 LEDs), spire
 *   observation level 16 at 566 m; facade of triangular glass facets
 *   (sculptural folds inspired by songket patterns).
 * - INFERRED: continuous taper between the OSM tier plans (OSM tiers are
 *   stepped prisms; the real tower tapers with folded facets); floor height
 *   4.26 m (502.8 m / 118).
 * - PROPOSED: fold depth (1.1 m), facet module (4 floors), mullion pattern
 *   scale, spire cross-section (hexagon from the OSM spire part), stadium
 *   terrace rows and rake.
 */

const TIER_IDS = ['w471963796', 'w629114913', 'w629114914', 'w629126589', 'w629126767', 'w629746150'];
const TIER_Y = [0, 125, 250, 375, 500, 525];
const TIER5_TOP = 550;
const SPIRE_IDS = ['w629116776', 'w629116778'];
const WEDGE_ID = 'w630111262';
export const STADIUM_MERDEKA_ID = 'r1770441';
export const MERDEKA118_OWNED_IDS = [...TIER_IDS, ...SPIRE_IDS, WEDGE_ID];

const FLOOR_H = 502.8 / 118;
const SPIRE_BASE_Y = 566.0; // spire observation level 16 (published)
const ARCH_TOP = 678.9, TIP = 680.5;

export function initMerdeka118(ctx) {
  const { REC, Qd, BID, LMK, patch, hoverable, rep, latticeM } = ctx;
  if (!LMK || !REC?.b) return;
  const byId = new Map(REC.b.map(r => [r.id, r]));
  const tiers = TIER_IDS.map(id => byId.get(id));
  if (tiers.some(t => !t)) { console.warn('[KL Merdeka 118] OSM tier parts missing; module skipped'); return; }

  /* ---------- materials ---------- */
  const glassM = patch(new THREE.MeshStandardMaterial({ color: 0x86a3ba, roughness: 0.05, metalness: 0.55 }), 'klM118Glass', sh => {
    hoverable(sh);
    sh.fragmentShader = rep(sh.fragmentShader, '#include <color_fragment>', `#include <color_fragment>
      vec3 _mN = normalize(cross(dFdx(vWPos), dFdy(vWPos)));
      vec2 _mT = normalize(vec2(-_mN.z, _mN.x) + 1e-5);
      float _mU = dot(vWPos.xz, _mT) / 4.3;
      float _mV = vWPos.y / ${(FLOOR_H * 2).toFixed(3)};
      float _mF = vWPos.y / ${FLOOR_H.toFixed(3)};
      vec3 _mG = vec3(fract(_mU + _mV), fract(_mU - _mV), fract(_mF));
      vec3 _mW = fwidth(vec3(_mU + _mV, _mU - _mV, _mF)) + 1e-4;
      vec3 _mL = 1.0 - smoothstep(vec3(0.0), _mW * 1.6 + vec3(0.03, 0.03, 0.02), min(_mG, 1.0 - _mG));
      float _mFade = 1.0 - smoothstep(0.18, 0.45, max(_mW.x, _mW.z));
      float _mLine = max(max(_mL.x, _mL.y) * 0.9, _mL.z * 0.55) * _mFade;
      diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.86, 0.89, 0.92), _mLine);`);
    sh.fragmentShader = rep(sh.fragmentShader, '#include <emissivemap_fragment>', `#include <emissivemap_fragment>
      totalEmissiveRadiance += uNight * vec3(1.25, 1.05, 0.78) * 0.42 * step(0.42, hash11(floor(vWPos.y / ${FLOOR_H.toFixed(3)}) * 7.0 + floor((vWPos.x - vWPos.z) * 0.22)));`);
  });
  const steelM = patch(new THREE.MeshStandardMaterial({ color: 0xd4d8dc, roughness: 0.3, metalness: 0.75 }), 'klM118Steel', sh => {
    hoverable(sh);
    /* spire LED lighting (865 LEDs, published): white-gold glow at night */
    sh.fragmentShader = rep(sh.fragmentShader, '#include <emissivemap_fragment>', `#include <emissivemap_fragment>
      totalEmissiveRadiance += uNight * vec3(1.6, 1.4, 1.0) * 0.9 * smoothstep(${SPIRE_BASE_Y - 20}.0, ${SPIRE_BASE_Y}.0, vWPos.y);`);
  });
  const concM = patch(new THREE.MeshStandardMaterial({ color: 0xe4e1d8, roughness: 0.82, metalness: 0.02 }), 'klConcrete', sh => {
    hoverable(sh);
    sh.fragmentShader = rep(sh.fragmentShader, '#include <color_fragment>', `#include <color_fragment>
      diffuseColor.rgb *= (0.94 + 0.08 * vnoise(vWPos.xz * 0.35 + vWPos.y * 0.2)) * (1.0 - 0.22 * wetAt(vWPos.xz));`);
  });
  const seatM = patch(new THREE.MeshStandardMaterial({ color: 0xb8b2a6, roughness: 0.9, metalness: 0.0 }), 'klSeat', hoverable);
  const mats = { glass: glassM, steel: steelM, conc: concM, seat: seatM };

  /* ---------- tower: lofted folded facets between OSM tier plans ---------- */
  const rings = tiers.map(t => ringFromRec(t, Qd));
  const cents = rings.map(centroidOf);
  const spireR = byId.get(SPIRE_IDS[1]) || byId.get(SPIRE_IDS[0]);
  const spireC = spireR ? centroidOf(ringFromRec(spireR, Qd)) : cents[5];
  /* keyframes: [y, polygon, centre]; crown converges onto the spire axis */
  const K = rings.map((r, i) => [TIER_Y[i], r, cents[i]]);
  K.push([TIER5_TOP, rings[5], cents[5]]);
  const crownPoly = circle(spireC, 7.5, 6, Math.PI / 6);
  K.push([SPIRE_BASE_Y, crownPoly, spireC]);

  const N = 40, MOD = FLOOR_H * 4, FOLD = 1.1;
  const sampleK = (k, ang) => { const [, poly, c] = K[k]; return rayRadius(poly, c, ang); };
  const fid = BID?.get(TIER_IDS[0]) ?? -1;
  const S = createSoup();
  let level = 0;
  let prev = null;
  for (let k = 0; k < K.length - 1; k++) {
    const [ya, , ca] = K[k], [yb, , cb] = K[k + 1];
    const steps = Math.max(1, Math.round((yb - ya) / MOD));
    for (let s = (k === 0 ? 0 : 1); s <= steps; s++) {
      const t = s / steps, y = ya + (yb - ya) * t;
      const c = [ca[0] + (cb[0] - ca[0]) * t, ca[1] + (cb[1] - ca[1]) * t];
      const off = (level & 1) ? Math.PI / N : 0;
      const fold = (level & 1) && y < TIER5_TOP ? FOLD : 0;
      const ring = Array.from({ length: N }, (_, i) => {
        const ang = off + i / N * Math.PI * 2;
        const r = sampleK(k, ang) * (1 - t) + sampleK(k + 1, ang) * t + fold;
        return [c[0] + Math.cos(ang) * r, c[1] + Math.sin(ang) * r];
      });
      if (prev) S.zigzag(prev.y < TIER5_TOP - 0.1 ? 'glass' : 'steel', prev.ring, prev.y, ring, y, c);
      prev = { ring, y, c };
      level++;
    }
  }
  /* base plinth band (grounded -0.15 m) */
  {
    const r0 = Array.from({ length: N }, (_, i) => { const a = i / N * Math.PI * 2, r = sampleK(0, a); return [cents[0][0] + Math.cos(a) * r, cents[0][1] + Math.sin(a) * r]; });
    S.loft('steel', r0, -0.15, r0, 0.0, cents[0]);
  }

  /* ---------- spire: 160 m truss (30 % porosity -> lattice skin), inner mast, rings ---------- */
  const hexAt = (y) => { const t = (y - SPIRE_BASE_Y) / (ARCH_TOP - SPIRE_BASE_Y); return circle(spireC, 7.5 * (1 - t) + 0.35 * t, 6, Math.PI / 6); };
  const LAT0 = SPIRE_BASE_Y + 6, LAT1 = ARCH_TOP - 8;
  S.loft('steel', hexAt(SPIRE_BASE_Y), SPIRE_BASE_Y, hexAt(LAT0), LAT0, spireC);
  for (let y = LAT0; y < LAT1 - 0.1; y += 14) {
    const y2 = Math.min(LAT1, y + 14);
    /* solid ring frame at each module, lattice in between */
    S.loft('steel', hexAt(y), y, hexAt(y + 0.8), y + 0.8, spireC);
    const g = new THREE.BufferGeometry(), A = [];
    const r0 = hexAt(y + 0.8), r1 = hexAt(y2);
    for (let i = 0; i < 6; i++) {
      const j = (i + 1) % 6;
      A.push(r0[i][0], y + 0.8, r0[i][1], r0[j][0], y + 0.8, r0[j][1], r1[j][0], y2, r1[j][1]);
      A.push(r0[i][0], y + 0.8, r0[i][1], r1[j][0], y2, r1[j][1], r1[i][0], y2, r1[i][1]);
    }
    g.setAttribute('position', new THREE.Float32BufferAttribute(A, 3)); g.computeVertexNormals();
    if (latticeM) LMK.put(latticeM, g, fid); else LMK.put(steelM, g, fid);
  }
  S.loft('steel', hexAt(LAT1), LAT1, hexAt(ARCH_TOP), ARCH_TOP, spireC);
  /* inner mast to the tip (680.5 m) */
  S.loft('steel', circle(spireC, 1.4, 10), SPIRE_BASE_Y, circle(spireC, 0.5, 10), ARCH_TOP, spireC);
  S.loft('steel', circle(spireC, 0.5, 10), ARCH_TOP, circle(spireC, 0.04, 10), TIP, spireC);
  S.flush(LMK, mats, fid);

  /* ---------- Stadium Merdeka: raked terraces on the OSM bowl rings ---------- */
  const st = byId.get(STADIUM_MERDEKA_ID);
  if (st && st.r.length >= 2) {
    const outer = ringFromRec(st, Qd, 0), inner = ringFromRec(st, Qd, 1);
    const c = centroidOf(outer), M = 120, ROWS = 16, TOP = 15.5;
    const ro = Array.from({ length: M }, (_, i) => rayRadius(outer, c, i / M * Math.PI * 2));
    const ri = Array.from({ length: M }, (_, i) => rayRadius(inner, c, i / M * Math.PI * 2));
    const at = t => Array.from({ length: M }, (_, i) => { const a = i / M * Math.PI * 2, r = ri[i] + (ro[i] - ri[i]) * t; return [c[0] + Math.cos(a) * r, c[1] + Math.sin(a) * r]; });
    const sfid = BID?.get(STADIUM_MERDEKA_ID) ?? -1;
    const T = createSoup();
    const y0 = 1.1;
    const innerRing = at(0);
    for (let i = 0; i < ROWS; i++) {
      const ta = i / ROWS * 0.92, tb = (i + 1) / ROWS * 0.92;
      const ya = y0 + (TOP - y0) * i / ROWS;
      T.annulus('seat', at(tb), at(ta), ya, true); // tread
    }
    /* concourse ring and outer wall to the OSM outer ring */
    T.annulus('conc', at(1.0), at(0.92), TOP, true);
    T.loft('conc', at(1.0), -0.15, at(1.0), TOP + 1.2, c);
    T.annulus('conc', at(1.0), at(0.985), TOP + 1.2, true);
    T.flush(LMK, mats, sfid);
    /* risers, pitch wall and parapet inner face point toward the pitch (inward winding) */
    const inward = [];
    const pushIn = (rA, yA, yB) => {
      for (let i = 0; i < M; i++) {
        const j = (i + 1) % M, a = [rA[i][0], yA, rA[i][1]], b = [rA[j][0], yA, rA[j][1]], d = [rA[i][0], yB, rA[i][1]], e = [rA[j][0], yB, rA[j][1]];
        /* inward normal: (b-a) x (d-a) must point toward c */
        const ux = b[0] - a[0], uz = b[2] - a[2], vy = d[1] - a[1];
        const nx = -uz * vy, nz = ux * vy; // cross((ux,0,uz),(0,vy,0))
        const mx = c[0] - a[0], mz = c[1] - a[2];
        if (nx * mx + nz * mz > 0) inward.push(...a, ...b, ...e, ...a, ...e, ...d); else inward.push(...a, ...e, ...b, ...a, ...d, ...e);
      }
    };
    pushIn(innerRing, -0.15, y0);
    pushIn(at(0.985), TOP, TOP + 1.2); // inner face of the top parapet
    for (let i = 0; i < ROWS; i++) {
      const tb = (i + 1) / ROWS * 0.92;
      pushIn(at(tb), y0 + (TOP - y0) * i / ROWS, y0 + (TOP - y0) * (i + 1) / ROWS);
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(inward, 3)); g.computeVertexNormals();
    LMK.put(concM, g, sfid);
  }
}
