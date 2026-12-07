/**
 * City configuration for the client. Values come from city.config.json, which
 * the data scripts (scripts/fetch-city-osm.py, scripts/fetch-city-dem.mjs) also read.
 */
import CFG from '../../city.config.json';

const D2R = Math.PI / 180;

export const CITY = Object.freeze({
  name: CFG.name,
  slug: CFG.slug,
  start: CFG.start ? [CFG.start.lon, CFG.start.lat] : [CFG.origin.lon, CFG.origin.lat],
  startZoom: CFG.start?.zoom ?? 1.5,
  detailZoom: CFG.detail?.zoom ?? 0.85,
  lon: CFG.origin.lon,
  lat: CFG.origin.lat,
  utcOffsetHours: CFG.utcOffsetHours,
  timeZone: CFG.timeZone,
  tzLabel: CFG.tzLabel,
  locale: CFG.locale || 'en-MY',
  skyline: CFG.skyline || null,
  live: CFG.live || null,
  azan: CFG.azan || null,
  pedHubs: CFG.pedHubs?.hubs || [],
  terrain: CFG.terrain || {},
  flag: CFG.flag || 'ID',
  features: Object.freeze({ brandSigns: false, jakartaGrammars: false, transjakartaHaltes: false, syntheticJets: false, ...(CFG.features || {}) }),
});

/** Current local clock hour in the city's time zone (0..24). */
export function cityClockHour(d = new Date()) {
  const utcH = d.getUTCHours() + d.getUTCMinutes() / 60 + d.getUTCSeconds() / 3600;
  return (((utcH + CITY.utcOffsetHours) % 24) + 24) % 24;
}

function dayOfYear(d) {
  const start = Date.UTC(d.getUTCFullYear(), 0, 1);
  return Math.floor((d.getTime() - start) / 86400000) + 1;
}

/**
 * Real solar position (NOAA general solar position equations, accuracy ~0.5 deg)
 * for the city origin at local clock hour `hour` on the day of `date`.
 * Writes a unit vector in engine space (+X east, +Y up, +Z south) into `out`
 * and returns local apparent solar time in hours.
 */
export function solarDirection(hour, out, date = new Date()) {
  const doy = dayOfYear(date);
  const g = (2 * Math.PI / 365) * (doy - 1 + (hour - 12) / 24);
  const eqMin = 229.18 * (0.000075 + 0.001868 * Math.cos(g) - 0.032077 * Math.sin(g)
    - 0.014615 * Math.cos(2 * g) - 0.040849 * Math.sin(2 * g));
  const decl = 0.006918 - 0.399912 * Math.cos(g) + 0.070257 * Math.sin(g)
    - 0.006758 * Math.cos(2 * g) + 0.000907 * Math.sin(2 * g)
    - 0.002697 * Math.cos(3 * g) + 0.00148 * Math.sin(3 * g);
  const tstMin = hour * 60 + eqMin + 4 * CITY.lon - 60 * CITY.utcOffsetHours;
  const solarHour = ((tstMin / 60) % 24 + 24) % 24;
  const H = (tstMin / 4 - 180) * D2R;
  const phi = CITY.lat * D2R;
  const east = -Math.cos(decl) * Math.sin(H);
  const north = Math.cos(phi) * Math.sin(decl) - Math.sin(phi) * Math.cos(decl) * Math.cos(H);
  const up = Math.sin(phi) * Math.sin(decl) + Math.cos(phi) * Math.cos(decl) * Math.cos(H);
  if (out) out.set(east, up, -north).normalize();
  return solarHour;
}
