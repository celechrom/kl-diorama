/**
 * Dioramai: daily Islamic prayer times for the diorama site (used to time the azan).
 *
 * Method: the JAKIM (Malaysia) parameters. Subuh: sun 20° below the horizon; Isyak: 18° below;
 * Asar: shadow = object + noon shadow (Shafi'i); Maghrib: sunset (centre 0.833° below);
 * plus 2 min "ihtiyat" (safety margin) on each time, as in the published Malaysian tables.
 * Sun position: NOAA low-precision formulas (declination and equation of time).
 * Checked against the Mufti WP (Kuala Lumpur) table for 1 Dec 2019 in tests/prayer-times.test.mjs.
 */
const RAD = Math.PI / 180;

function sunParams(dateUtc) {
  const jd = dateUtc.getTime() / 86400000 + 2440587.5;
  const n = jd - 2451545.0;
  const g = (357.529 + 0.98560028 * n) * RAD;
  const q = 280.459 + 0.98564736 * n;
  const L = (q + 1.915 * Math.sin(g) + 0.020 * Math.sin(2 * g)) * RAD;
  const e = (23.439 - 0.00000036 * n) * RAD;
  const dec = Math.asin(Math.sin(e) * Math.sin(L));
  const ra = Math.atan2(Math.cos(e) * Math.sin(L), Math.cos(L)) / RAD / 15;
  let eqt = q / 15 - ((ra % 24) + 24) % 24;
  eqt = ((eqt + 12) % 24 + 24) % 24 - 12; // hours
  return { dec, eqt };
}

/** Hour angle (hours) at which the sun is at altitude `alt` (degrees). */
function hourAngle(alt, lat, dec) {
  const c = (Math.sin(alt * RAD) - Math.sin(lat * RAD) * Math.sin(dec)) / (Math.cos(lat * RAD) * Math.cos(dec));
  return Math.acos(Math.max(-1, Math.min(1, c))) / RAD / 15;
}

/**
 * @param {Date} date  any instant on the local day
 * @param {number} lat degrees north
 * @param {number} lon degrees east
 * @param {number} tz  hours from UTC (MYT = 8)
 * @returns {{subuh:number, syuruk:number, zohor:number, asar:number, maghrib:number, isyak:number}} local hours
 */
export function prayerTimes(date, lat, lon, tz = 8) {
  const local = new Date(date.getTime() + tz * 3600000);
  const noonUtc = new Date(Date.UTC(local.getUTCFullYear(), local.getUTCMonth(), local.getUTCDate(), 12 - tz));
  const { dec, eqt } = sunParams(noonUtc);
  const noon = 12 + tz - lon / 15 - eqt;
  const asarAlt = Math.atan(1 / (1 + Math.tan(Math.abs(lat * RAD - dec)))) / RAD;
  const ih = 2 / 60;
  return {
    subuh: noon - hourAngle(-20, lat, dec) + ih,
    syuruk: noon - hourAngle(-0.833, lat, dec) - ih,
    zohor: noon + ih,
    asar: noon + hourAngle(asarAlt, lat, dec) + ih,
    maghrib: noon + hourAngle(-0.833, lat, dec) + ih,
    isyak: noon + hourAngle(-18, lat, dec) + ih,
  };
}

export const AZAN_KEYS = ['subuh', 'zohor', 'asar', 'maghrib', 'isyak'];
