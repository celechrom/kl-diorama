import * as THREE from 'three';
import { ringFromRec, centroidOf, rayRadius, circle, createSoup } from './kl-geom.js';

/**
 * Dataran Merdeka heritage cluster: Sultan Abdul Samad Building, National
 * Textile Museum towers, Masjid Jamek, and the Dataran Merdeka flagpole.
 *
 * Source classification (AGENTS.md section 2):
 * - VERIFIED (OSM): all footprints, part heights and positions (Sultan Abdul
 *   Samad Building outline w801337963 and its parts; flanking round towers
 *   r8752587 / w628733684 at 26.6 m; corner pavilions w629004712 /
 *   w629007360 at 19 m; Masjid Jamek dome drums w581467270-272 and minarets
 *   w581467273-274 tagged tower:type=minaret; flagpole node at the south end
 *   of the square).
 * - VERIFIED (published): Sultan Abdul Samad Building 1894-1897, red brick with
 *   white plastered arches and banding, verandas on both floors, front facade
 *   about 137 m; central clock tower 41 m; all three towers topped by
 *   copper-clad onion domes; copper domes also on the corners; illuminated at
 *   night. Masjid Jamek 1909 (A. B. Hubback): three onion domes, largest
 *   21.3 m high, brick-and-plaster banded minarets, chhatris. Flagpole 95 m.
 * - CONFLICT: Masjid Jamek minaret height: OSM part 35 m (levels estimate) vs
 *   27 m (published travel source). 27 m is used.
 * - INFERRED: dome start heights (OSM part top minus dome height); clock
 *   face level.
 * - PROPOSED: band spacing, arch bay width, dome profiles, flag size.
 */

const SAS_HOST = 'w801337963';
const SAS_EXTRA = ['r8752587', 'w628733684', 'w628733685', 'w629004713']; // unhosted parts of the same building
const TEXTILE = ['r8746291', 'r8746292', 'w585291300', 'w628470530'];
const JAMEK_DOMES = { w581467270: 21.3, w581467271: 17.4, w581467272: 17.4 }; // main dome 21.3 m (published); side domes INFERRED
const JAMEK_MINARETS = ['w581467273', 'w581467274'];
const JAMEK_HALL = ['w581467268', 'w581467269', 'w581467275', 'w581467276', 'w581467279', 'w581467280'];
const MINARET_H = 27.0;
const CLOCK_TOWER_TOP = 41.0;
const FLAGPOLE_H = 95.0;

export function heritageOwnedIds(REC) {
  const ids = new Set([...SAS_EXTRA, ...TEXTILE, ...Object.keys(JAMEK_DOMES), ...JAMEK_MINARETS, ...JAMEK_HALL]);
  for (const r of REC.b) if (r.host === SAS_HOST) ids.add(r.id);
  return ids;
}
/* static list for the loader (host links are in the compiled data) */
export const HERITAGE_STATIC_IDS = [...SAS_EXTRA, ...TEXTILE, ...Object.keys(JAMEK_DOMES), ...JAMEK_MINARETS, ...JAMEK_HALL];
export const HERITAGE_HOSTS = [SAS_HOST];

export function initHeritageMerdeka(ctx) {
  const { REC, Qd, BID, LMK, LK, patch, hoverable, rep, DX } = ctx;
  if (!LMK || !REC?.b || !LK) return;
  const byId = new Map(REC.b.map(r => [r.id, r]));
  const owned = [...heritageOwnedIds(REC)].map(id => byId.get(id)).filter(Boolean);
  if (!owned.length) { console.warn('[KL heritage] no OSM parts found; module skipped'); return; }

  /* ---------- materials ---------- */
  const brickM = patch(new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.8, metalness: 0.0 }), 'klHeritageBrick', sh => {
    hoverable(sh);
    sh.fragmentShader = rep(sh.fragmentShader, '#include <color_fragment>', `#include <color_fragment>
      {
        vec3 hN = normalize(cross(dFdx(vWPos), dFdy(vWPos)));
        vec3 brick = vec3(0.50, 0.19, 0.11), plaster = vec3(0.93, 0.91, 0.86), shade = vec3(0.17, 0.13, 0.11);
        vec3 col = brick;
        if (abs(hN.y) > 0.6) { col = vec3(0.74, 0.72, 0.68); } else {
          vec2 hT = normalize(vec2(-hN.z, hN.x) + 1e-5);
          float u = dot(vWPos.xz, hT), y = vWPos.y;
          /* white plaster bands (red brick with white banding) */
          float by = fract(y / 1.8); float bw = fwidth(y / 1.8) + 1e-4;
          float band = smoothstep(0.88 - bw, 0.88, by) * (1.0 - smoothstep(0.98, 0.98 + bw, by));
          col = mix(col, plaster, band * (1.0 - smoothstep(0.25, 0.6, bw)));
          /* two-storey arcades (verandas): 3.6 m bays, round/horseshoe arches with white trim */
          float bay = 3.6, fu = (fract(u / bay) - 0.5) * bay, hw = 1.25;
          for (int L = 0; L < 2; L++) {
            float y0 = L == 0 ? 0.6 : 6.1, ys = L == 0 ? 3.6 : 8.9;
            if (y < y0 || y > ys + hw + 0.5) continue;
            float d = y < ys ? abs(fu) - hw : length(vec2(fu, y - ys)) - hw;
            if (y < ys && y > y0 && abs(fu) < hw + 0.32 && abs(fu) > hw) col = plaster;
            if (y >= ys && d > 0.0 && d < 0.32) col = plaster;
            if (d < 0.0 && y > y0) col = shade;
          }
        }
        diffuseColor.rgb = col * (0.94 + 0.08 * vnoise(vWPos.xz * 0.6 + vWPos.y * 0.4)) * (1.0 - 0.2 * wetAt(vWPos.xz));
      }`);
    /* warm floodlight at night (the building is illuminated after dark) */
    sh.fragmentShader = rep(sh.fragmentShader, '#include <emissivemap_fragment>', `#include <emissivemap_fragment>
      totalEmissiveRadiance += uNight * diffuseColor.rgb * vec3(1.6, 1.25, 0.85) * 0.55 * (1.0 - smoothstep(0.0, 45.0, vWPos.y) * 0.4);`);
  });
  const copperM = patch(new THREE.MeshStandardMaterial({ color: 0x9a6a3c, roughness: 0.38, metalness: 0.78 }), 'klCopperDome', sh => {
    hoverable(sh);
    sh.fragmentShader = rep(sh.fragmentShader, '#include <color_fragment>', `#include <color_fragment>
      { float r = fract(atan(vWPos.z, vWPos.x) * 7.6); diffuseColor.rgb *= 0.9 + 0.12 * smoothstep(0.42, 0.5, abs(r - 0.5)); }`);
    sh.fragmentShader = rep(sh.fragmentShader, '#include <emissivemap_fragment>', `#include <emissivemap_fragment>
      totalEmissiveRadiance += uNight * vec3(1.5, 0.95, 0.5) * 0.65;`);
  });
  const whiteDomeM = patch(new THREE.MeshStandardMaterial({ color: 0xf2ede2, roughness: 0.5, metalness: 0.02 }), 'klWhiteDome', sh => {
    hoverable(sh);
    sh.fragmentShader = rep(sh.fragmentShader, '#include <emissivemap_fragment>', `#include <emissivemap_fragment>
      totalEmissiveRadiance += uNight * vec3(1.2, 1.1, 0.95) * 0.6;`);
  });
  const goldM = patch(new THREE.MeshStandardMaterial({ color: 0xd4af37, roughness: 0.3, metalness: 0.9 }), 'klFinial', hoverable);
  const clockM = patch(new THREE.MeshStandardMaterial({ color: 0xf6f3ea, roughness: 0.4, metalness: 0.0 }), 'klClockFace', sh => {
    hoverable(sh);
    sh.fragmentShader = rep(sh.fragmentShader, '#include <emissivemap_fragment>', `#include <emissivemap_fragment>
      totalEmissiveRadiance += uNight * vec3(1.6, 1.45, 1.1);`);
  });
  const darkM = patch(new THREE.MeshStandardMaterial({ color: 0x2b2622, roughness: 0.6 }), 'klClockHand', hoverable);
  const poleM = patch(new THREE.MeshStandardMaterial({ color: 0xe8e8e4, roughness: 0.32, metalness: 0.6 }), 'klFlagpole', hoverable);
  const mats = { brick: brickM, copper: copperM, white: whiteDomeM, gold: goldM, clock: clockM, dark: darkM, pole: poleM };

  /* ---------- helpers ---------- */
  const fidOf = r => BID?.get(r.id) ?? -1;
  const ringsOf = r => r.r.map((_, k) => ringFromRec(r, Qd, k));
  const isRound = r => r.r[0].length / 2 >= 16;
  const radiusOf = (pts, c) => pts.reduce((s, p) => s + Math.hypot(p[0] - c[0], p[1] - c[1]), 0) / pts.length;
  const extrude = (r, y0, y1, fid) => {
    const rings = ringsOf(r);
    try { LMK.put(brickM, LK.ext(rings, y0, y1), fid); } catch (e) { /* degenerate footprint */ }
  };
  /* onion dome: profile [t, radius factor] (PROPOSED Mughal onion), plus finial */
  const ONION = [[0, 1.0], [0.1, 1.08], [0.24, 1.15], [0.4, 1.1], [0.55, 0.9], [0.68, 0.64], [0.8, 0.38], [0.9, 0.16], [0.97, 0.05]];
  const onion = (S, key, c, r, y0, h, seg = 24) => {
    for (let i = 0; i < ONION.length - 1; i++) {
      const [ta, fa] = ONION[i], [tb, fb] = ONION[i + 1];
      S.loft(key, circle(c, r * fa, seg), y0 + h * ta, circle(c, r * fb, seg), y0 + h * tb, c);
    }
    const yTop = y0 + h * 0.97;
    S.cap(key, circle(c, r * 0.05, seg), c, yTop, true);
    return yTop;
  };
  const finial = (S, c, y0, h) => {
    S.loft('gold', circle(c, 0.12, 8), y0, circle(c, 0.04, 8), y0 + h, c);
    S.loft('gold', circle(c, 0.28, 8), y0 + h * 0.35, circle(c, 0.28, 8), y0 + h * 0.45, c);
  };
  const chhatri = (S, c, s, y0, h, domeKey) => {
    for (const [dx, dz] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) {
      const p = [c[0] + dx * s, c[1] + dz * s];
      S.loft('brick', circle(p, 0.18, 6), y0, circle(p, 0.18, 6), y0 + h, p);
    }
    const sq = [[c[0] - s - 0.35, c[1] - s - 0.35], [c[0] + s + 0.35, c[1] - s - 0.35], [c[0] + s + 0.35, c[1] + s + 0.35], [c[0] - s - 0.35, c[1] + s + 0.35]];
    S.loft('brick', sq, y0 + h, sq, y0 + h + 0.35, c);
    S.cap('brick', sq, c, y0 + h + 0.35, true);
    const top = onion(S, domeKey, c, s * 0.95, y0 + h + 0.35, s * 2.0, 16);
    finial(S, c, top, s * 0.9);
  };

  /* ---------- Sultan Abdul Samad Building + Textile Museum ---------- */
  const S = createSoup();
  const roundGroups = [];
  for (const r of owned) {
    if (JAMEK_HALL.includes(r.id) || JAMEK_MINARETS.includes(r.id) || JAMEK_DOMES[r.id]) continue;
    const fid = fidOf(r), pts = ringFromRec(r, Qd), c = centroidOf(pts);
    if (r.id === 'w628749436') { roundGroups.push({ r, c, rad: radiusOf(pts, c), clock: true }); continue; }
    if (isRound(r) && radiusOf(pts, c) < 4.6) { roundGroups.push({ r, c, rad: radiusOf(pts, c) }); continue; }
    if (r.id === 'w629004712' || r.id === 'w629007360') {
      /* corner pavilions (19 m, OSM): body to 15.2 m + copper dome to 19 m */
      extrude(r, -0.15, 15.2, fid);
      const rr = Math.min(3.4, radiusOf(pts, c) * 0.62);
      onion(S, 'copper', c, rr, 15.2, 19.0 - 15.2 - 0.6);
      finial(S, c, 18.4, 0.6);
      S.flush(LMK, mats, fid);
      continue;
    }
    extrude(r, -0.15, r.h, fid);
  }
  /* clock faces: four faces on the outer clock-tower part (r8751727), squared to the tower base
     (r8755485) edges, at 27 m below the 30.4 m lantern (INFERRED level) */
  {
    const outer = byId.get('r8751727'), base = byId.get('r8755485') || byId.get('w629006261'), dome = byId.get('w628749436');
    if (outer && base) {
      const fid = fidOf(outer), op = ringFromRec(outer, Qd), bp = ringFromRec(base, Qd);
      const c = dome ? centroidOf(ringFromRec(dome, Qd)) : centroidOf(op);
      const e0 = [bp[1][0] - bp[0][0], bp[1][1] - bp[0][1]], a0 = Math.atan2(e0[1], e0[0]);
      const yC = 27.0;
      for (let k = 0; k < 4; k++) {
        const ang = a0 + Math.PI / 2 + k * Math.PI / 2, nx = Math.cos(ang), nz = Math.sin(ang);
        const R = Math.max(rayRadius(op, c, ang), rayRadius(bp, c, ang)) + 0.12;
        const fx = c[0] + nx * R, fz = c[1] + nz * R;
        LMK.put(clockM, new THREE.CylinderGeometry(1.7, 1.7, 0.2, 28).rotateZ(Math.PI / 2).rotateY(-ang).translate(fx, yC, fz), fid);
        const hx = fx + nx * 0.14, hz = fz + nz * 0.14;
        LMK.put(darkM, new THREE.BoxGeometry(0.08, 1.2, 0.12).translate(0, 0.5, 0).rotateX(0.6).rotateY(-ang).translate(hx, yC, hz), fid);
        LMK.put(darkM, new THREE.BoxGeometry(0.08, 0.8, 0.1).translate(0, 0.35, 0).rotateX(-1.9).rotateY(-ang).translate(hx, yC, hz), fid);
      }
    }
  }
  /* round towers: the tallest part at each centre gets the onion dome */
  roundGroups.sort((a, b) => b.r.h - a.r.h);
  const done = [];
  for (const g of roundGroups) {
    const fid = fidOf(g.r);
    if (done.some(d => Math.hypot(d[0] - g.c[0], d[1] - g.c[1]) < 1.5)) { extrude(g.r, -0.15, g.r.h, fid); continue; }
    done.push(g.c);
    if (g.clock) {
      /* clock tower lantern + copper onion dome + finial to 41 m (published) */
      const rad = Math.max(2.6, g.rad);
      S.loft('brick', circle(g.c, rad, 20), 30.4, circle(g.c, rad, 20), 33.2, g.c);
      const top = onion(S, 'copper', g.c, rad * 0.98, 33.2, 6.0);
      finial(S, g.c, top, CLOCK_TOWER_TOP - top);
    } else {
      const domeH = Math.min(6.0, g.rad * 1.55);
      const yDome = g.r.h - domeH;
      S.loft('brick', circle(g.c, g.rad, 20), -0.15, circle(g.c, g.rad, 20), yDome, g.c);
      const top = onion(S, 'copper', g.c, g.rad * 0.95, yDome, domeH * 0.82);
      finial(S, g.c, top, domeH * 0.18);
    }
    S.flush(LMK, mats, fid);
  }

  /* ---------- Masjid Jamek ---------- */
  for (const id of JAMEK_HALL) { const r = byId.get(id); if (r) extrude(r, -0.15, r.h, fidOf(r)); }
  for (const [id, top] of Object.entries(JAMEK_DOMES)) {
    const r = byId.get(id); if (!r) continue;
    const pts = ringFromRec(r, Qd), c = centroidOf(pts), rad = radiusOf(pts, c), fid = fidOf(r);
    const drumTop = r.h; // OSM 11.4 m: hall roof and drum
    S.loft('brick', circle(c, rad, 24), -0.15, circle(c, rad, 24), drumTop, c);
    S.annulus('brick', circle(c, rad, 24), circle(c, rad * 0.82, 24), drumTop, true);
    const h = top - drumTop;
    const yT = onion(S, 'white', c, rad * 0.8, drumTop, h * 0.86);
    finial(S, c, yT, top - yT);
    S.flush(LMK, mats, fid);
  }
  for (const id of JAMEK_MINARETS) {
    const r = byId.get(id); if (!r) continue;
    const pts = ringFromRec(r, Qd), c = centroidOf(pts), rad = Math.min(2.4, radiusOf(pts, c)), fid = fidOf(r);
    /* octagonal banded shaft, balcony at 18 m, chhatri top to 27 m */
    S.loft('brick', circle(c, rad, 8, Math.PI / 8), -0.15, circle(c, rad * 0.82, 8, Math.PI / 8), 18.0, c);
    S.annulus('brick', circle(c, rad * 1.35, 8, Math.PI / 8), circle(c, rad * 0.82, 8, Math.PI / 8), 18.4, true);
    S.loft('brick', circle(c, rad * 1.35, 8, Math.PI / 8), 18.0, circle(c, rad * 1.35, 8, Math.PI / 8), 18.4, c);
    S.loft('brick', circle(c, rad * 0.7, 8, Math.PI / 8), 18.4, circle(c, rad * 0.62, 8, Math.PI / 8), 21.5, c);
    chhatri(S, c, rad * 0.62, 21.5, 2.2, 'white');
    S.flush(LMK, mats, fid);
  }

  /* ---------- Dataran Merdeka flagpole (95 m, published) at the OSM flagpole node ---------- */
  const fl = DX?.flag?.d || [];
  const sq = REC.a?.find?.(a => /Dataran Merdeka/i.test(a.n || '')) || null;
  let pole = null;
  if (fl.length) {
    /* the flagpole node nearest to the Sultan Abdul Samad clock tower inside 260 m */
    const ct = byId.get('w628749436'); const tc = ct ? centroidOf(ringFromRec(ct, Qd)) : null;
    let best = 1e9;
    for (let i = 0; i < fl.length; i += 2) {
      const x = fl[i] * Qd, z = fl[i + 1] * Qd, d = tc ? Math.hypot(x - tc[0], z - tc[1]) : 0;
      if (d < 260 && d < best) { best = d; pole = [x, z]; }
    }
  }
  if (pole) {
    const P = createSoup();
    P.loft('pole', circle(pole, 2.4, 8), -0.15, circle(pole, 2.4, 8), 1.2, pole);
    P.cap('pole', circle(pole, 2.4, 8), pole, 1.2, true);
    P.loft('pole', circle(pole, 0.95, 16), 1.2, circle(pole, 0.28, 16), FLAGPOLE_H, pole); // PROPOSED section
    P.loft('gold', circle(pole, 0.32, 12), FLAGPOLE_H, circle(pole, 0.02, 12), FLAGPOLE_H + 0.9, pole);
    P.flush(LMK, mats, -1);
    ctx.state.KL_TALL_FLAGPOLES = [{ x: pole[0], z: pole[1], flagY: FLAGPOLE_H - 4.2, scale: 2.9 }];
  }
  void sq;
}
