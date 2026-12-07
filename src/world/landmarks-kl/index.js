/**
 * KL Diorama bespoke landmark registry.
 *
 * Stage 0 modules build before the first frame. Stage 1 modules build after the
 * first frame, one per animation frame. Each entry is `(ctx) => void`.
 *
 * Every landmark module must anchor to real OSM IDs or names in the city data
 * and must not change raw OSM geometry (see AGENTS.md).
 *
 * KL_OWNED_BUILDINGS: OSM building / building:part IDs that a bespoke module
 * draws itself. osm-loader marks them `lm.kind = 'own'`, so the generic
 * extruder skips them but they stay in picking and the occupancy grid.
 */
import { initPetronasTowers, PETRONAS_OWNED_IDS } from './petronas-towers.js';
import { initMerdeka118, MERDEKA118_OWNED_IDS, STADIUM_MERDEKA_ID } from './merdeka-118.js';
import { initKLTower, KL_TOWER_OWNED_IDS } from './kl-tower.js';
import { initHeritageMerdeka, HERITAGE_STATIC_IDS, HERITAGE_HOSTS } from './heritage-merdeka.js';

export const KL_OWNED_BUILDINGS = new Map([
  ...PETRONAS_OWNED_IDS.map(id => [id, 'Petronas Twin Towers (KL Diorama landmark module)']),
  ...MERDEKA118_OWNED_IDS.map(id => [id, 'Merdeka 118 (KL Diorama landmark module)']),
  [STADIUM_MERDEKA_ID, 'Stadium Merdeka (KL Diorama landmark module)'],
  ...KL_TOWER_OWNED_IDS.map(id => [id, 'Menara Kuala Lumpur / KL Tower (KL Diorama landmark module)']),
  ...HERITAGE_STATIC_IDS.map(id => [id, 'Dataran Merdeka heritage (KL Diorama landmark module)']),
]);
/* Parts whose OSM host outline is drawn by a module: every part with r.host in this map is owned */
export const KL_OWNED_HOSTS = new Map([
  ...HERITAGE_HOSTS.map(id => [id, 'Sultan Abdul Samad Building (KL Diorama landmark module)']),
]);

/* Names for OSM features that have no name tag. Each entry must be backed by
   position or other evidence (see the module header). */
export const KL_NAME_FIX = new Map([
  [STADIUM_MERDEKA_ID, 'Stadium Merdeka'], // OSM relation unnamed; position matches 3.1394 N, 101.7006 E
  ['w546501416', 'Menara Kuala Lumpur'], // OSM parts unnamed; axis matches 3.15286 N, 101.70376 E
  ['w581467270', 'Masjid Jamek Sultan Abdul Samad'], // OSM parts unnamed; position matches 3.14884 N, 101.69572 E
]);

export const CITY_LANDMARKS_STAGE0 = [initPetronasTowers, initMerdeka118, initKLTower, initHeritageMerdeka];
export const CITY_LANDMARKS_STAGE1 = [];
