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

export const KL_OWNED_BUILDINGS = new Map([
  ...PETRONAS_OWNED_IDS.map(id => [id, 'Petronas Twin Towers (KL Diorama landmark module)']),
]);

export const CITY_LANDMARKS_STAGE0 = [initPetronasTowers];
export const CITY_LANDMARKS_STAGE1 = [];
