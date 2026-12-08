// Live data for JogSim. Every value shown comes from a source; when a source fails, the panel says so.
// Open-Meteo and USGS send CORS headers, so the page calls them directly.
// MAGMA, BMKG and adsb.lol do not, so the page calls them through the Dioramai Vercel relay (relay/vercel.json).
const RELAY = 'https://dioramai-relay.vercel.app';
const $ = (id) => document.getElementById(id);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const fmtAge = (ms) => { const m = Math.round((Date.now() - ms) / 60000); return m < 1 ? 'baru saja' : m < 60 ? m + ' mnt lalu' : Math.round(m / 60) + ' jam lalu'; };
const wibTime = (d) => new Date(d).toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit', timeZone: 'Asia/Jakarta' });
const STATE = {};
function status(key, kind, when) {
  STATE[key] = { kind, when }; $('d-' + key).className = 'dot ' + kind; $('t-' + key).textContent = when ? fmtAge(when) : kind === 'bad' ? 'gagal' : '—';
  const ok = Object.values(STATE).filter((s) => s.kind === 'ok').length, all = Object.keys(STATE).length;
  $('lsum').textContent = `${ok}/${all} sumber aktif`; $('ldot').className = 'dot ' + (ok === all ? 'ok' : ok ? 'warn' : 'bad');
}
async function getJSON(url, ms = 15000) {
  const c = new AbortController(); const t = setTimeout(() => c.abort(), ms);
  try { const r = await fetch(url, { signal: c.signal }); if (!r.ok) throw new Error('HTTP ' + r.status); return await r.json(); } finally { clearTimeout(t); }
}
async function getText(url, ms = 20000) {
  const c = new AbortController(); const t = setTimeout(() => c.abort(), ms);
  try { const r = await fetch(url, { signal: c.signal }); if (!r.ok) throw new Error('HTTP ' + r.status); return await r.text(); } finally { clearTimeout(t); }
}
function every(fn, ms) { const run = () => fn().catch((e) => console.warn(fn.name, e)).finally(() => setTimeout(run, ms)); run(); }

const WMO = { 0: 'Cerah', 1: 'Cerah berawan', 2: 'Berawan sebagian', 3: 'Berawan', 45: 'Kabut', 48: 'Kabut', 51: 'Gerimis', 53: 'Gerimis', 55: 'Gerimis lebat', 61: 'Hujan ringan',
  63: 'Hujan sedang', 65: 'Hujan lebat', 80: 'Hujan lokal', 81: 'Hujan lokal sedang', 82: 'Hujan lokal lebat', 95: 'Badai petir', 96: 'Badai petir + es', 99: 'Badai petir + es' };
const compass16 = (d) => ['U', 'UTL', 'TL', 'TTL', 'T', 'TTg', 'Tg', 'STg', 'S', 'SBD', 'BD', 'BBD', 'B', 'BBL', 'BL', 'UBL'][Math.round(d / 22.5) % 16];

export function startLive({ ll2xz, LIVE, setAircraft, setQuakes, bbox }) {
  // ---------------- weather: 5 x 4 grid of points over the province
  const pts = []; for (let r = 0; r < 4; r++) for (let c = 0; c < 5; c++) pts.push([bbox.n - 0.04 - r * (bbox.n - bbox.s - 0.08) / 3, bbox.w + 0.05 + c * (bbox.e - bbox.w - 0.1) / 4]);
  pts.push([-7.5407, 110.4457]);   // Merapi summit
  every(async function weather() {
    try {
      const u = 'https://api.open-meteo.com/v1/forecast?latitude=' + pts.map((p) => p[0].toFixed(3)).join(',') + '&longitude=' + pts.map((p) => p[1].toFixed(3)).join(',') +
        '&current=temperature_2m,relative_humidity_2m,precipitation,rain,showers,cloud_cover,weather_code,wind_speed_10m,wind_direction_10m,is_day&timezone=Asia%2FJakarta';
      const arr = await getJSON(u); const list = Array.isArray(arr) ? arr : [arr];
      const P = list.map((d, k) => { const [x, z] = ll2xz(pts[k][0], pts[k][1]); const c = d.current;
        return { x, z, t: c.temperature_2m, rh: c.relative_humidity_2m, rain: (c.precipitation ?? 0), cloud: c.cloud_cover, code: c.weather_code, ws: c.wind_speed_10m, wd: c.wind_direction_10m }; });
      const land = P.slice(0, 20), avg = (f) => land.reduce((a, p) => a + f(p), 0) / land.length;
      let sx = 0, sy = 0; for (const p of land) { sx += Math.sin(p.wd * Math.PI / 180) * p.ws; sy += Math.cos(p.wd * Math.PI / 180) * p.ws; }
      const windDir = (Math.atan2(sx, sy) * 180 / Math.PI + 360) % 360, raining = land.filter((p) => p.rain > 0.05);
      const city = P[7] || P[0], mer = P[20];   // grid point near the city; summit
      LIVE.wx = { points: P, cloud: avg((p) => p.cloud), wind: avg((p) => p.ws), windDir, thunder: land.some((p) => p.code >= 95), at: Date.now() };
      $('v-wx').innerHTML = `${esc(Math.round(avg((p) => p.t)))}°C <small>rata-rata · ${esc(WMO[city.code] || 'kode ' + city.code)}</small>`;
      $('s-wx').textContent = `Awan ${Math.round(LIVE.wx.cloud)}% · angin ${Math.round(LIVE.wx.wind)} km/j dari ${compass16(windDir)} · ` +
        (raining.length ? `hujan di ${raining.length} dari 20 titik (maks ${Math.max(...raining.map((p) => p.rain)).toFixed(1)} mm)` : 'tidak ada hujan') +
        (mer ? ` · puncak Merapi ${Math.round(mer.t)}°C` : '');
      status('wx', 'ok', Date.now());
    } catch (e) { status('wx', 'bad'); $('s-wx').textContent = 'Open-Meteo tidak menjawab (' + e.message + ').'; }
  }, 10 * 60000);
  every(async function marine() {
    try { const d = await getJSON('https://marine-api.open-meteo.com/v1/marine?latitude=-8.06&longitude=110.33&current=wave_height,wave_period,wave_direction&timezone=Asia%2FJakarta');
      const c = d.current; LIVE.marine = { wave: c.wave_height ?? 0.8, period: c.wave_period, dir: c.wave_direction };
      $('v-sea').innerHTML = `Ombak ${esc((c.wave_height ?? 0).toFixed(1))} m <small>· periode ${esc(Math.round(c.wave_period ?? 0))} s · dari ${esc(compass16(c.wave_direction ?? 0))}</small>`;
      status('sea', 'ok', Date.now());
    } catch (e) { status('sea', 'bad'); $('v-sea').textContent = 'Data laut tidak tersedia.'; }
  }, 30 * 60000);

  // ---------------- Merapi: activity level (MAGMA tingkat-aktivitas page) + latest VONA
  every(async function merapi() {
    const out = { level: null, vona: null };
    try {
      const html = await getText(RELAY + '/api/magma/v1/gunung-api/tingkat-aktivitas');
      const doc = new DOMParser().parseFromString(html, 'text/html'); const text = doc.body.textContent.replace(/\s+/g, ' ');
      // the page first explains the four levels, then lists volcanoes under each level heading:
      // take the last level heading before the word "Merapi"
      const mi = text.search(/\bMerapi\b/), N = { IV: 4, III: 3, II: 2, I: 1 };
      if (mi >= 0) { let m, last = null; const re = /Level (IV|III|II|I) \((Awas|Siaga|Waspada|Normal)\)/g;
        while ((m = re.exec(text.slice(0, mi)))) last = m[1]; if (last) out.level = N[last]; }
    } catch (e) { out.err = e.message; }
    try {
      const html = await getText(RELAY + '/api/magma/v1/vona?code=MER');
      const doc = new DOMParser().parseFromString(html, 'text/html');
      const a = [...doc.querySelectorAll("a[href*='/v1/vona/']")].find((x) => /\/v1\/vona\/\d+/.test(x.getAttribute('href') || ''));
      if (a) {
        const box = a.closest('div,li,tr,article,section') || a.parentElement; const t = box.textContent.replace(/\s+/g, ' ');
        const issued = t.match(/(\d{8})\/(\d{4})Z/); const color = t.match(/\b(RED|ORANGE|YELLOW|GREEN)\b/i);
        const ft = t.match(/ash[- ]cloud top is around\s+([\d,.]+)\s*FT/i), m = t.match(/ash[- ]cloud top is around\s+([\d,.]+)\s*M\b/i);
        let at = null; if (issued) { const s = issued[1], h = issued[2]; at = Date.UTC(+s.slice(0, 4), +s.slice(4, 6) - 1, +s.slice(6, 8), +h.slice(0, 2), +h.slice(2, 4)); }
        out.vona = { at, color: color && color[1].toUpperCase(), topM: m ? +m[1].replace(/[,.]/g, '') : ft ? Math.round(+ft[1].replace(/[,.]/g, '') * 0.3048) : null, notObserved: /not observed/i.test(t) };
      }
    } catch (e) { out.vonaErr = e.message; }
    const lv = out.level, v = out.vona;
    LIVE.merapi = { level: lv ?? null, ashTopM: v?.topM ?? null, vonaAgeH: v?.at ? (Date.now() - v.at) / 3.6e6 : 999 };
    const names = { 1: 'Normal', 2: 'Waspada', 3: 'Siaga', 4: 'Awas' };
    $('v-mer').innerHTML = lv ? `<span class="lvl l${lv}">LEVEL ${({ 1: 'I', 2: 'II', 3: 'III', 4: 'IV' })[lv]}</span>${esc(names[lv])}` : 'Status tidak terbaca';
    $('s-mer').textContent = v ? `VONA terakhir ${v.at ? new Date(v.at).toLocaleString('id-ID', { timeZone: 'Asia/Jakarta', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }) + ' WIB' : ''}` +
      `${v.color ? ' · kode ' + v.color : ''}${v.topM ? ' · puncak abu ±' + v.topM.toLocaleString('id-ID') + ' m' : v.notObserved ? ' · abu tidak teramati' : ''}` :
      (out.vonaErr ? 'VONA tidak terbaca (' + out.vonaErr + ').' : 'Tidak ada VONA.');
    status('mer', lv ? (v || !out.vonaErr ? 'ok' : 'warn') : out.err ? 'bad' : 'warn', lv ? Date.now() : null);
  }, 15 * 60000);

  // ---------------- earthquakes: BMKG (M5+ and felt) + USGS (M2.5+ within 400 km)
  every(async function quakes() {
    const list = []; let okB = false, okU = false;
    const parseBMKG = (g) => { const [la, lo] = String(g.Coordinates || '').split(',').map(Number); const t = Date.parse(g.DateTime);
      if (isFinite(la) && isFinite(lo)) list.push({ src: 'BMKG', lat: la, lon: lo, mag: +g.Magnitude, depth: g.Kedalaman, place: g.Wilayah, t }); };
    try { const [a, b] = await Promise.all([getJSON(RELAY + '/api/bmkg/DataMKG/TEWS/gempadirasakan.json'), getJSON(RELAY + '/api/bmkg/DataMKG/TEWS/gempaterkini.json')]);
      for (const d of [a, b]) for (const g of [].concat(d?.Infogempa?.gempa || [])) parseBMKG(g); okB = true; } catch (e) { console.warn('bmkg', e); }
    try { const start = new Date(Date.now() - 7 * 864e5).toISOString().slice(0, 10);
      const d = await getJSON(`https://earthquake.usgs.gov/fdsnws/event/1/query?format=geojson&latitude=-7.85&longitude=110.4&maxradiuskm=400&minmagnitude=2.5&starttime=${start}&orderby=time`);
      for (const f of d.features) list.push({ src: 'USGS', lat: f.geometry.coordinates[1], lon: f.geometry.coordinates[0], mag: f.properties.mag, depth: f.geometry.coordinates[2] + ' km', place: f.properties.place, t: f.properties.time });
      okU = true; } catch (e) { console.warn('usgs', e); }
    // nearest first among the last 7 days within 400 km; drop duplicates (same event from both sources)
    const R = (a) => Math.hypot((a.lat + 7.85) * 110.6, (a.lon - 110.4) * 109.6);
    const recent = list.filter((e) => Date.now() - e.t < 7 * 864e5 && R(e) < 400).sort((a, b) => b.t - a.t)
      .filter((e, k, all) => !all.slice(0, k).some((o) => Math.abs(o.t - e.t) < 120000 && Math.hypot(o.lat - e.lat, o.lon - e.lon) < 0.5));
    recent.forEach((e) => { e.ageH = (Date.now() - e.t) / 3.6e6; [e.x, e.z] = ll2xz(e.lat, e.lon); });
    LIVE.quakes = recent; setQuakes(recent);
    $('v-eq').innerHTML = recent.length ? recent.slice(0, 6).map((e) => `<div class="eq" data-x="${Math.round(e.x)}" data-z="${Math.round(e.z)}" title="${esc(e.src)} · kedalaman ${esc(e.depth)}"><span><b>M${esc(e.mag.toFixed(1))}</b> ${esc(e.place)}</span><span>${esc(e.ageH < 24 ? wibTime(e.t) : Math.round(e.ageH / 24) + ' hr')}</span></div>`).join('')
      : (okB || okU ? 'Tidak ada gempa ≥ M2,5 dalam 400 km selama 7 hari.' : 'Sumber gempa tidak menjawab.');
    status('eq', okB && okU ? 'ok' : okB || okU ? 'warn' : 'bad', okB || okU ? Date.now() : null);
  }, 5 * 60000);

  // ---------------- aircraft around both airports
  every(async function flights() {
    try { const d = await getJSON(RELAY + '/api/adsb/v2/point/-7.85/110.25/90'); const ac = d.ac || [];
      setAircraft(ac, Date.now());
      const air = ac.filter((a) => a.alt_baro !== 'ground'), gnd = ac.length - air.length;
      $('v-fl').innerHTML = `${esc(ac.length)} pesawat <small>· ${esc(air.length)} terbang, ${esc(gnd)} di darat</small>`;
      $('s-fl').textContent = air.slice(0, 4).map((a) => (a.flight || a.r || a.hex).trim() + (a.alt_baro ? ' ' + Math.round(a.alt_baro / 100) * 100 + ' ft' : '')).join(' · ');
      status('fl', 'ok', Date.now());
    } catch (e) { status('fl', 'bad'); $('s-fl').textContent = 'Data ADS-B tidak tersedia (' + e.message + ').'; }
  }, 10000);

  // ---------------- airport METAR (BMKG Aviation)
  every(async function metar() {
    try { const d = await getJSON(RELAY + '/api/bmkgav/va-map.php?data=1');
      const st = (d.stations || []).filter((s) => ['WAHH', 'WAHI'].includes(String(s.icao).toUpperCase()));
      $('v-mt').textContent = st.length ? st.map((s) => (s.metar || s.icao + ' —').trim()).join('\n') : 'METAR WAHH/WAHI tidak ada.';
      status('mt', st.length ? 'ok' : 'warn', Date.now());
    } catch (e) { status('mt', 'bad'); $('v-mt').textContent = 'BMKG Aviation tidak menjawab (' + e.message + ').'; }
  }, 15 * 60000);
}
