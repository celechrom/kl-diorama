import * as THREE from 'three';
import { ringFromRec, centroidOf, circle, createSoup } from './kl-geom.js';

/**
 * Masjid Negara (National Mosque, 1965): the folded-plate "open umbrella" roof of the main
 * prayer hall and the 73 m minaret with its "folded umbrella" cap.
 *
 * Source classification (AGENTS.md section 2):
 * - VERIFIED (OSM): main hall outline r16545812 "Dewan Utama Masjid Negara"; minaret outline
 *   w122007489 (man_made=tower, tower:type=minaret, height=73); compound w585264338 (no roof:shape tag).
 * - VERIFIED (published, Wikipedia "National Mosque of Malaysia"): minaret 73 m; main roof a
 *   16-pointed star concrete roof like an open umbrella; the minaret cap like a folded umbrella;
 *   roof re-clad in green and blue tiles in 1987.
 *   Conflict: some sources (NST 2015, student reports) say 18 folded plates; Wikipedia and an
 *   aerial check on its talk page say 16. 16 is used.
 * - INFERRED: roof centre = centre of the main hall outline; eave radius = half the hall's longer side + 4 m.
 * - PROPOSED: eave height 9 m, apex 23 m, fold depth, minaret shaft taper and cap profile, colours.
 * The generic engine would put a dome on the compound (mosque type); that is turned off (KL_STYLE_FIX).
 */
export const MASJID_NEGARA_HALL = 'r16545812';
export const MASJID_NEGARA_MINARET = 'w122007489';
export const MASJID_NEGARA_COMPOUND = 'w585264338';
export const MASJID_NEGARA_OWNED_IDS = [MASJID_NEGARA_HALL, MASJID_NEGARA_MINARET];

export function initMasjidNegara(ctx) {
  const { REC, Qd, BID, LMK, patch, hoverable, rep } = ctx;
  if (!LMK || !REC?.b) return;
  const byId = new Map(REC.b.map(r => [r.id, r]));
  const hall = byId.get(MASJID_NEGARA_HALL), minaret = byId.get(MASJID_NEGARA_MINARET);
  if (!hall || !minaret) { console.warn('[Masjid Negara] OSM outlines missing; module skipped'); return; }

  const tileM = patch(new THREE.MeshStandardMaterial({ color: 0x2c7f95, roughness: 0.35, metalness: 0.15 }), 'klMnTile', sh => {
    hoverable?.(sh);
    /* alternating blue / green tile bands along each folded plate */
    sh.fragmentShader = rep(sh.fragmentShader, '#include <color_fragment>', `#include <color_fragment>
      diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.16, 0.52, 0.42), 0.35 * step(0.5, fract(vWPos.y * 0.55)));`);
  });
  const wallM = patch(new THREE.MeshStandardMaterial({ color: 0xece9e0, roughness: 0.8, metalness: 0.0 }), 'klMnWall', sh => {
    hoverable?.(sh);
    sh.fragmentShader = rep(sh.fragmentShader, '#include <emissivemap_fragment>', `#include <emissivemap_fragment>
      totalEmissiveRadiance += uNight * vec3(1.0, 0.92, 0.75) * 0.25;`);
  });
  const screenM = patch(new THREE.MeshStandardMaterial({ color: 0x9fb6bd, roughness: 0.5, metalness: 0.2 }), 'klMnScreen', sh => {
    hoverable?.(sh);
    sh.fragmentShader = rep(sh.fragmentShader, '#include <emissivemap_fragment>', `#include <emissivemap_fragment>
      totalEmissiveRadiance += uNight * vec3(1.2, 1.05, 0.8) * 0.6;`);
  });
  const goldM = patch(new THREE.MeshStandardMaterial({ color: 0xd4b25a, roughness: 0.3, metalness: 0.8 }), 'klMnGold');
  const mats = { tile: tileM, wall: wallM, screen: screenM, gold: goldM };

  /* ---- main hall + umbrella roof ---- */
  {
    const ring = ringFromRec(hall, Qd), c = centroidOf(ring);
    let x0 = Infinity, x1 = -Infinity, z0 = Infinity, z1 = -Infinity;
    for (const [x, z] of ring) { x0 = Math.min(x0, x); x1 = Math.max(x1, x); z0 = Math.min(z0, z); z1 = Math.max(z1, z); }
    const R = Math.max(x1 - x0, z1 - z0) / 2 + 4, EAVE = 9, APEX = 23, N = 16;
    const S = createSoup(), fid = BID?.get(MASJID_NEGARA_HALL) ?? -1;
    /* hall walls: the OSM outline to the eave (screens between solid piers) */
    S.loft('screen', ring, -0.15, ring, EAVE - 1.2, c);
    S.loft('wall', ring, EAVE - 1.2, ring, EAVE, c);
    S.cap('wall', ring, c, EAVE, true);
    /* 16-point folded plate: star points at R (eave), valleys at 0.80 R (eave + 1.4 m), ridges to the apex */
    const pts = [];
    for (let i = 0; i < 2 * N; i++) {
      const a = (i / (2 * N)) * Math.PI * 2 + Math.PI / (2 * N);
      const r = i % 2 ? R * 0.80 : R, y = i % 2 ? EAVE + 1.4 : EAVE;
      pts.push([c[0] + Math.cos(a) * r, y, c[1] + Math.sin(a) * r]);
    }
    const top = [c[0], APEX, c[1]], mid = r => [c[0] + (r[0] - c[0]) * 0.18, APEX - 1.0, c[1] + (r[2] - c[1]) * 0.18];
    for (let i = 0; i < 2 * N; i++) {
      const a = pts[i], b = pts[(i + 1) % (2 * N)], ma = mid(a), mb = mid(b);
      S.tri('tile', a, b, mb, c[0], c[1]); S.tri('tile', a, mb, ma, c[0], c[1]);
      S.tri('tile', ma, mb, top, null, null);
      /* soffit (underside), so the roof reads as a thin shell from below */
      S.tri('wall', [a[0], a[1] - 0.35, a[2]], [b[0], b[1] - 0.35, b[2]], [c[0], EAVE + 0.6, c[1]], null, null);
    }
    /* finial */
    S.loft('gold', circle(c, 0.6, 10), APEX - 0.2, circle(c, 0.12, 10), APEX + 3.2, c);
    S.flush(LMK, mats, fid);
  }

  /* ---- minaret 73 m: tapering shaft, gallery, folded-umbrella cap ---- */
  {
    const ring = ringFromRec(minaret, Qd), c = centroidOf(ring);
    let x0 = Infinity, x1 = -Infinity, z0 = Infinity, z1 = -Infinity;
    for (const [x, z] of ring) { x0 = Math.min(x0, x); x1 = Math.max(x1, x); z0 = Math.min(z0, z); z1 = Math.max(z1, z); }
    const r0 = Math.min(x1 - x0, z1 - z0) / 2 * 0.62, S = createSoup(), fid = BID?.get(MASJID_NEGARA_MINARET) ?? -1, N = 16;
    const sh = (r, y0, r1, y1, key = 'wall') => S.loft(key, circle(c, r, N), y0, circle(c, r1, N), y1, c);
    sh(r0, -0.15, r0 * 0.78, 52);
    sh(r0 * 0.78, 52, r0 * 1.15, 54.5);            // gallery corbel
    sh(r0 * 1.15, 54.5, r0 * 1.15, 55.4);
    sh(r0 * 0.70, 55.4, r0 * 0.70, 58, 'screen');  // gallery screen
    sh(r0 * 0.70, 58, r0 * 0.95, 59);
    /* folded umbrella: 8 narrow pleats from 59 m to the tip */
    const P = 16, base = [], tip = [c[0], 71.0, c[1]];
    for (let i = 0; i < P; i++) { const a = (i / P) * Math.PI * 2, r = (i % 2 ? 0.62 : 1.0) * r0 * 0.95; base.push([c[0] + Math.cos(a) * r, 59, c[1] + Math.sin(a) * r]); }
    for (let i = 0; i < P; i++) S.tri('tile', base[i], base[(i + 1) % P], tip, c[0], c[1]);
    S.cap('tile', base.map(p => [p[0], p[2]]), c, 59, false);
    S.loft('gold', circle(c, 0.25, 8), 71, circle(c, 0.05, 8), 73, c);
    S.flush(LMK, mats, fid);
  }
}
