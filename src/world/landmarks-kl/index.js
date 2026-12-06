/**
 * KL Diorama bespoke landmark registry.
 *
 * Stage 0 modules build before the first frame. Stage 1 modules build after the
 * first frame, one per animation frame. Each entry is `(ctx) => void`.
 *
 * Every landmark module must anchor to real OSM IDs or names in the city data
 * and must not change raw OSM geometry (see AGENTS.md).
 */
export const CITY_LANDMARKS_STAGE0 = [];
export const CITY_LANDMARKS_STAGE1 = [];
