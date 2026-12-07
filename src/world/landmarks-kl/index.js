/**
 * Dioramai bespoke landmark registry.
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
import { initStationEntrances } from './station-entrances.js';
import { initMasjidNegara, MASJID_NEGARA_OWNED_IDS, MASJID_NEGARA_COMPOUND } from './masjid-negara.js';
import { initExchange106, EXCHANGE106_OWNED_IDS } from './exchange-106.js';
import { initPetalingCanopy } from './petaling-canopy.js';

export const KL_OWNED_BUILDINGS = new Map([
  ...PETRONAS_OWNED_IDS.map(id => [id, 'Petronas Twin Towers (Dioramai landmark module)']),
  ...MERDEKA118_OWNED_IDS.map(id => [id, 'Merdeka 118 (Dioramai landmark module)']),
  [STADIUM_MERDEKA_ID, 'Stadium Merdeka (Dioramai landmark module)'],
  ...KL_TOWER_OWNED_IDS.map(id => [id, 'Menara Kuala Lumpur / KL Tower (Dioramai landmark module)']),
  ...HERITAGE_STATIC_IDS.map(id => [id, 'Dataran Merdeka heritage (Dioramai landmark module)']),
  ...MASJID_NEGARA_OWNED_IDS.map(id => [id, 'Masjid Negara (Dioramai landmark module)']),
  ...EXCHANGE106_OWNED_IDS.map(id => [id, 'The Exchange 106 (Dioramai landmark module)']),
]);
/* Parts whose OSM host outline is drawn by a module: every part with r.host in this map is owned */
export const KL_OWNED_HOSTS = new Map([
  ...HERITAGE_HOSTS.map(id => [id, 'Sultan Abdul Samad Building (Dioramai landmark module)']),
]);

/* Names for OSM features that have no name tag. Each entry must be backed by
   position or other evidence (see the module header). */
export const KL_NAME_FIX = new Map([
  [STADIUM_MERDEKA_ID, 'Stadium Merdeka'], // OSM relation unnamed; position matches 3.1394 N, 101.7006 E
  ['w546501416', 'Menara Kuala Lumpur'], // OSM parts unnamed; axis matches 3.15286 N, 101.70376 E
  ['w581467270', 'Masjid Jamek Sultan Abdul Samad'], // OSM parts unnamed; position matches 3.14884 N, 101.69572 E
]);

/* Style fixes anchored to OSM IDs (evidence in the comment). They change how the engine draws a
   building, not the OSM geometry. */
export const KL_STYLE_FIX = new Map([
  [MASJID_NEGARA_COMPOUND, { dome: 0, rf: 0 }], // the National Mosque has folded-plate roofs (module) and flat veranda roofs, no dome and no hip roof; OSM has no roof:shape
  ['w23768012', { c: '#9fcbe3' }], // Pasar Seni / Central Market: pale blue Art Deco facade (1937); OSM has no building:colour (INFERRED from photos)
]);

export const CITY_LANDMARKS_STAGE0 = [initPetronasTowers, initMerdeka118, initKLTower, initHeritageMerdeka, initMasjidNegara, initExchange106];
export const CITY_LANDMARKS_STAGE1 = [initStationEntrances, initPetalingCanopy];
