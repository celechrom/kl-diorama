import * as THREE from 'three';
import { ringFromRec, centroidOf, createSoup } from './kl-geom.js';

/**
 * The Exchange 106 (TRX), 2019.
 *
 * Source classification (AGENTS.md section 2):
 * - VERIFIED (OSM): outline w503451214, height=453.6, building:levels=95, roof:shape=quadruple_saltbox,
 *   building:colour=#000066 (dark blue glass).
 * - VERIFIED (published): about 445 m to the roof, 453.6 m to the top; glass curtain wall; the crown is lit at night.
 * - INFERRED: the shaft keeps the OSM outline to about 395 m; above it the four faces lean in to a
 *   four-sided crown (OSM roof:shape=quadruple_saltbox); the tip is the OSM height.
 * - PROPOSED: crown start height, taper, mullion spacing, crown light colour.
 */
export const EXCHANGE106_ID = 'w503451214';
export const EXCHANGE106_OWNED_IDS = [EXCHANGE106_ID];

export function initExchange106(ctx) {
  const { REC, Qd, BID, LMK, patch, hoverable, rep } = ctx;
  if (!LMK || !REC?.b) return;
  const r = REC.b.find(b => b.id === EXCHANGE106_ID);
  if (!r) { console.warn('[Exchange 106] OSM outline missing; module skipped'); return; }
  const ring = ringFromRec(r, Qd), c = centroidOf(ring), fid = BID?.get(EXCHANGE106_ID) ?? -1;
  const H = r.h || 453.6, CROWN0 = 395, ROOF = 445;

  const glassM = patch(new THREE.MeshStandardMaterial({ color: 0x1d2c52, roughness: 0.08, metalness: 0.6 }), 'klX106Glass', sh => {
    hoverable?.(sh);
    /* vertical mullions every 1.5 m (world-space), floor lines every 4.2 m, office lights at night */
    sh.fragmentShader = rep(sh.fragmentShader, '#include <color_fragment>', `#include <color_fragment>
      { float u = (vWPos.x + vWPos.z) / 1.5; float w = fwidth(u) + 1e-4;
        float mull = 1.0 - smoothstep(0.0, w * 1.5 + 0.03, abs(fract(u) - 0.5) - 0.44);
        float fl = 1.0 - smoothstep(0.0, fwidth(vWPos.y / 4.2) * 1.5 + 0.03, abs(fract(vWPos.y / 4.2) - 0.5) - 0.45);
        diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.62, 0.66, 0.72), max(mull, fl) * 0.55); }`);
    sh.fragmentShader = rep(sh.fragmentShader, '#include <emissivemap_fragment>', `#include <emissivemap_fragment>
      { vec2 cell = floor(vec2((vWPos.x + vWPos.z) / 3.0, vWPos.y / 4.2)); float on = step(0.55, fract(sin(dot(cell, vec2(12.9898, 78.233))) * 43758.5453));
        totalEmissiveRadiance += uNight * on * vec3(1.0, 0.9, 0.72) * 0.5 * step(vWPos.y, ${CROWN0.toFixed(1)}); }`);
  });
  const crownM = patch(new THREE.MeshStandardMaterial({ color: 0x2b3f6e, roughness: 0.12, metalness: 0.55 }), 'klX106Crown', sh => {
    hoverable?.(sh);
    sh.fragmentShader = rep(sh.fragmentShader, '#include <emissivemap_fragment>', `#include <emissivemap_fragment>
      totalEmissiveRadiance += uNight * vec3(0.55, 0.75, 1.25) * (0.7 + 0.3 * sin(uTime * 0.6 + vWPos.y * 0.08));`);
  });
  const mats = { glass: glassM, crown: crownM };
  const S = createSoup();
  const scaled = k => ring.map(([x, z]) => [c[0] + (x - c[0]) * k, c[1] + (z - c[1]) * k]);

  S.loft('glass', ring, -0.15, ring, CROWN0, c);
  /* crown: four faces lean in (two steps, then a short pyramid to the tip) */
  const r1 = scaled(0.78), r2 = scaled(0.42), r3 = scaled(0.12);
  S.loft('crown', ring, CROWN0, r1, 420, c);
  S.loft('crown', r1, 420, r2, ROOF, c);
  S.loft('crown', r2, ROOF, r3, H - 2, c);
  S.cap('crown', r3, c, H - 2, true);
  S.flush(LMK, mats, fid);
}
