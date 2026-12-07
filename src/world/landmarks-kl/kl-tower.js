import * as THREE from 'three';
import { ringFromRec, centroidOf, circle, createSoup } from './kl-geom.js';

/**
 * Menara Kuala Lumpur (KL Tower) on Bukit Nanas.
 *
 * Source classification (AGENTS.md section 2):
 * - VERIFIED (OSM): axis position 3.15286 N, 101.70376 E (building:part stack
 *   w546501416 ... w546501418); shaft radius 9.3 m at the base tapering to
 *   8.0 m (w546501416, w622004755, w622004756); pod maximum radius 22.5 m
 *   (w546501414); antenna base drum radius 4.8 m (w546501418).
 * - VERIFIED (published): antenna top 421 m; pod roof 335 m; observation deck
 *   276 m; top floor 282 m (revolving restaurant); open-air Sky Deck 300 m;
 *   reinforced concrete shaft; tower inside Bukit Nanas Forest Reserve.
 * - INFERRED: pod starts at about 255 m (below the 276 m deck); pod profile
 *   between the published levels.
 * - PROPOSED: exact pod curve, glazing band heights, antenna section sizes,
 *   aviation light positions.
 * Note: the diorama ground is flat by default, so the Bukit Nanas hill (about
 * 90 m above sea level) is not raised; heights here are above local ground.
 */
const PART_IDS = ['w546501416', 'w622004755', 'w622004756', 'w546282150', 'w546282149', 'w546282148', 'w546501415', 'w623782881', 'w546501414', 'w546501418'];
export const KL_TOWER_OWNED_IDS = PART_IDS;

export function initKLTower(ctx) {
  const { REC, Qd, BID, LMK, patch, hoverable, rep } = ctx;
  if (!LMK || !REC?.b) return;
  const byId = new Map(REC.b.map(r => [r.id, r]));
  const shaft = byId.get('w546501416');
  if (!shaft) { console.warn('[KL Tower] OSM parts missing; module skipped'); return; }
  const c = centroidOf(ringFromRec(shaft, Qd));
  const fid = BID?.get('w546501416') ?? -1;

  const concM = patch(new THREE.MeshStandardMaterial({ color: 0xe9e6de, roughness: 0.72, metalness: 0.02 }), 'klTowerConc', sh => {
    hoverable(sh);
    /* vertical formwork lines on the slip-formed shaft */
    sh.fragmentShader = rep(sh.fragmentShader, '#include <color_fragment>', `#include <color_fragment>
      { float a = atan(vWPos.z - ${c[1].toFixed(2)}, vWPos.x - ${c[0].toFixed(2)}) * 9.549; float w = fwidth(a) + 1e-4;
        diffuseColor.rgb *= 1.0 - 0.06 * (1.0 - smoothstep(0.0, w * 1.5 + 0.04, abs(fract(a) - 0.5) - 0.44)); }`);
    sh.fragmentShader = rep(sh.fragmentShader, '#include <emissivemap_fragment>', `#include <emissivemap_fragment>
      totalEmissiveRadiance += uNight * vec3(0.55, 0.62, 0.95) * 0.45 * smoothstep(30.0, 120.0, vWPos.y);`);
  });
  const glassM = patch(new THREE.MeshStandardMaterial({ color: 0x3f6f7a, roughness: 0.06, metalness: 0.45 }), 'klTowerGlass', sh => {
    hoverable(sh);
    sh.fragmentShader = rep(sh.fragmentShader, '#include <emissivemap_fragment>', `#include <emissivemap_fragment>
      totalEmissiveRadiance += uNight * vec3(1.3, 1.08, 0.75) * 0.75;`);
  });
  const whiteM = patch(new THREE.MeshStandardMaterial({ color: 0xf3f4f2, roughness: 0.4, metalness: 0.2 }), 'klTowerWhite', sh => {
    hoverable(sh);
    sh.fragmentShader = rep(sh.fragmentShader, '#include <emissivemap_fragment>', `#include <emissivemap_fragment>
      totalEmissiveRadiance += uNight * vec3(0.45, 0.6, 1.0) * 0.6;`);
  });
  const steelM = patch(new THREE.MeshStandardMaterial({ color: 0xb8bec6, roughness: 0.35, metalness: 0.7 }), 'klTowerSteel', hoverable);
  const redM = patch(new THREE.MeshStandardMaterial({ color: 0xc63a2f, roughness: 0.5, metalness: 0.2 }), 'klTowerRed', sh => {
    hoverable(sh);
    /* aviation obstruction lights: slow red flash at night */
    sh.fragmentShader = rep(sh.fragmentShader, '#include <emissivemap_fragment>', `#include <emissivemap_fragment>
      totalEmissiveRadiance += uNight * vec3(3.0, 0.25, 0.15) * (0.25 + 0.75 * step(0.5, fract(uTime * 0.5)));`);
  });
  const mats = { conc: concM, glass: glassM, white: whiteM, steel: steelM, red: redM };
  const S = createSoup();
  const N = 40;
  const ring = r => circle(c, r, N);
  const band = (key, r0, y0, r1, y1) => S.loft(key, ring(r0), y0, ring(r1), y1, c);

  /* shaft: 9.3 m -> 8.0 m radius (OSM), with a slight entasis */
  const shaftPts = [[-0.15, 9.3], [80, 8.9], [160, 8.4], [250, 8.0], [255, 8.0]];
  for (let i = 0; i < shaftPts.length - 1; i++) band('conc', shaftPts[i][1], shaftPts[i][0], shaftPts[i + 1][1], shaftPts[i + 1][0]);

  /* pod (head), bottom to top */
  band('white', 8.0, 255, 14.5, 262);        // lower bowl
  band('white', 14.5, 262, 19.5, 270);
  band('white', 19.5, 270, 21.0, 273.5);
  band('glass', 20.4, 273.5, 21.4, 280.5);   // observation deck glazing (276 m)
  band('white', 21.4, 280.5, 22.5, 281.6);
  band('glass', 22.0, 281.6, 22.4, 288.0);   // revolving restaurant (282 m)
  band('white', 22.5, 288.0, 22.5, 291.0);
  band('glass', 21.6, 291.0, 21.6, 297.4);
  band('white', 22.5, 297.4, 22.5, 300.0);
  /* Sky Deck (300 m, open air): deck ring, glass balustrade, set-back wall */
  S.annulus('white', ring(22.5), ring(17.8), 300.0, true);
  band('glass', 22.3, 300.0, 22.3, 301.3);
  band('white', 17.8, 300.0, 17.8, 306.5);
  band('glass', 17.4, 306.5, 16.4, 315.0);
  band('white', 16.4, 315.0, 13.0, 322.0);
  band('white', 13.0, 322.0, 10.2, 330.0);
  band('white', 10.2, 330.0, 6.5, 335.0);    // pod roof 335 m
  S.cap('white', ring(6.5), c, 335.0, true);

  /* antenna: drum (OSM r 4.8 to 360 m), mast to 421 m, red-white bands */
  band('steel', 4.8, 335.0, 4.6, 360.0);
  S.annulus('steel', ring(4.6), ring(2.2), 360.0, true);
  const mast = [[360, 2.2], [380, 1.7], [400, 1.2], [414, 0.75], [421, 0.12]];
  for (let i = 0; i < mast.length - 1; i++) {
    const [ya, ra] = mast[i], [yb, rb] = mast[i + 1];
    const bands = 4;
    for (let k = 0; k < bands; k++) {
      const y0 = ya + (yb - ya) * k / bands, y1 = ya + (yb - ya) * (k + 1) / bands;
      const r0 = ra + (rb - ra) * k / bands, r1 = ra + (rb - ra) * (k + 1) / bands;
      S.loft(k % 2 ? 'red' : 'steel', circle(c, r0, 12), y0, circle(c, r1, 12), y1, c);
    }
  }
  /* aviation lights on the pod roof rim */
  for (let k = 0; k < 4; k++) {
    const a = k * Math.PI / 2, x = c[0] + Math.cos(a) * 9.0, z = c[1] + Math.sin(a) * 9.0;
    S.loft('red', circle([x, z], 0.45, 8), 331.5, circle([x, z], 0.45, 8), 332.6, [x, z]);
  }
  S.flush(LMK, mats, fid);
}
