import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { CITY } from '../config/city.js';
import { decodeVehiclePositions } from './gtfs-rt.js';

/**
 * Live open-data layer.
 *
 * Flights: ADS-B positions from adsb.lol (ODbL), fetched through the same-site
 *   proxy /api/adsb (api.adsb.lol sends no CORS headers). Static builds
 *   (VITE_STATIC_HOST) call live.flights.staticUrls directly instead.
 *   - Radar panel: every aircraft within live.flights.radiusNm of the city
 *     origin, at true position (geographically correct, true scale).
 *   - 3D scene: aircraft within live.flights.scene3dRadiusKm, at true
 *     horizontal position and heading. HEIGHT IS NOT TO SCALE: the diorama
 *     camera cannot show 3-11 km altitudes, so height is mapped into a
 *     260-700 m sky band (the tooltip and the radar show the true altitude).
 * Buses: GTFS Realtime VehiclePosition feeds from data.gov.my (CC BY 4.0),
 *   updated every 30 s. Each bus is snapped to the nearest drivable OSM road
 *   within live.buses.snapM and moves smoothly between two reports.
 *
 * Nothing here is simulated: when a feed fails, its vehicles fade out and the
 * panel says that the feed is offline.
 */
export function initLiveLayer(ctx) {
  const LIVE = CITY.live;
  if (!LIVE) return;
  const { scene, patch, toXZ, toLL, ROADS, SX0, SX1, SZ0, SZ1 } = ctx;
  const $ = s => document.querySelector(s);
  const now = () => performance.now() / 1000;
  const FT_M = 0.3048, KT_MS = 0.514444;
  const FADE_K = /[?&]liveFast=1\b/.test(location.search) ? 1000 : 1; // test flag: no fade-in

  /* ---------- geometry: neutral liveries (no airline or operator branding) ---------- */
  const colored = (g, hex) => { g = g.index ? g.toNonIndexed() : g; const c = new THREE.Color(hex), n = g.attributes.position.count, a = new Float32Array(n * 3); for (let i = 0; i < n; i++) { a[i * 3] = c.r; a[i * 3 + 1] = c.g; a[i * 3 + 2] = c.b; } g.setAttribute('color', new THREE.BufferAttribute(a, 3)); for (const k of Object.keys(g.attributes)) if (!['position', 'normal', 'color'].includes(k)) g.deleteAttribute(k); return g; };
  /* airliner, about A320 size (37.6 m long, 35.8 m span), nose toward +X */
  const planeGeo = mergeGeometries([
    colored(new THREE.CylinderGeometry(1.95, 1.95, 30, 12).rotateZ(Math.PI / 2), 0xf2f3f5),
    colored(new THREE.ConeGeometry(1.95, 4.2, 12).rotateZ(-Math.PI / 2).translate(17.1, 0, 0), 0xf2f3f5),
    colored(new THREE.ConeGeometry(1.95, 5.5, 12).rotateZ(Math.PI / 2).translate(-17.7, 0.4, 0), 0xe6e8eb),
    colored(new THREE.BoxGeometry(5.2, 0.35, 35.8).translate(0.5, -0.9, 0), 0xc9cdd3),
    colored(new THREE.BoxGeometry(2.6, 0.3, 12.4).translate(-16.8, 0.6, 0), 0xc9cdd3),
    colored(new THREE.BoxGeometry(4.0, 6.0, 0.35).translate(-16.6, 3.6, 0), 0xdfe2e6),
    colored(new THREE.CylinderGeometry(1.0, 1.0, 3.6, 10).rotateZ(Math.PI / 2).translate(2.2, -1.9, 5.6), 0x9aa1aa),
    colored(new THREE.CylinderGeometry(1.0, 1.0, 3.6, 10).rotateZ(Math.PI / 2).translate(2.2, -1.9, -5.6), 0x9aa1aa),
  ]);
  /* city bus, 12 m x 2.55 m x 3.2 m, front toward +X */
  const busGeo = mergeGeometries([
    colored(new THREE.BoxGeometry(12.0, 1.25, 2.55).translate(0, 0.95, 0), 0xf4f4f2),
    colored(new THREE.BoxGeometry(11.6, 1.15, 2.57).translate(-0.1, 2.15, 0), 0x2a3440),
    colored(new THREE.BoxGeometry(12.0, 0.45, 2.55).translate(0, 2.95, 0), 0xf4f4f2),
    colored(new THREE.BoxGeometry(4.5, 0.35, 1.9).translate(-1.5, 3.35, 0), 0xb9bec4),
    colored(new THREE.BoxGeometry(0.1, 1.6, 2.3).translate(6.01, 1.9, 0), 0x1e2730),
    colored(new THREE.BoxGeometry(11.0, 0.22, 2.58).translate(0, 0.55, 0), 0x3d4752),
  ]);
  const mkMat = (key, rough, metal) => patch(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: rough, metalness: metal }), key, sh => {
    sh.fragmentShader = sh.fragmentShader.replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
      totalEmissiveRadiance += uNight * vec3(1.0, 0.9, 0.7) * 0.35 * step(0.5, 1.0 - diffuseColor.r);`);
  });
  const planeMat = mkMat('klLivePlane', 0.35, 0.3), busMat = mkMat('klLiveBus', 0.55, 0.1);
  const MAXP = 48, MAXB = 96;
  const planeMesh = new THREE.InstancedMesh(planeGeo, planeMat, MAXP);
  const busMesh = new THREE.InstancedMesh(busGeo, busMat, MAXB);
  for (const m of [planeMesh, busMesh]) { m.count = 0; m.frustumCulled = false; m.castShadow = true; m.receiveShadow = true; m.instanceMatrix.setUsage(THREE.DynamicDrawUsage); scene.add(m); }

  /* ---------- road snapping grid (drivable classes only) ---------- */
  const DRIVE = /^(motorway|trunk|primary|secondary|tertiary|unclassified|residential|service|living_street|busway)(_link)?$/;
  const G = new Map(), GC = 60;
  for (const rd of ROADS || []) {
    if (!rd?.pl?.p || !DRIVE.test(rd.r?.c || '')) continue;
    const p = rd.pl.p, c = rd.pl.c;
    for (let i = 0; i < p.length - 1; i++) {
      const seg = [p[i][0], p[i][1], p[i + 1][0], p[i + 1][1], c[i], c[i + 1], rd];
      const x0 = Math.floor(Math.min(seg[0], seg[2]) / GC), x1 = Math.floor(Math.max(seg[0], seg[2]) / GC);
      const z0 = Math.floor(Math.min(seg[1], seg[3]) / GC), z1 = Math.floor(Math.max(seg[1], seg[3]) / GC);
      for (let gx = x0; gx <= x1; gx++) for (let gz = z0; gz <= z1; gz++) { const k = gx + ',' + gz; if (!G.has(k)) G.set(k, []); G.get(k).push(seg); }
    }
  }
  const snap = (x, z, maxD) => {
    let best = null, bd = maxD * maxD;
    const gx = Math.floor(x / GC), gz = Math.floor(z / GC);
    for (let dx = -1; dx <= 1; dx++) for (let dz = -1; dz <= 1; dz++) {
      for (const s of G.get((gx + dx) + ',' + (gz + dz)) || []) {
        const vx = s[2] - s[0], vz = s[3] - s[1], L2 = vx * vx + vz * vz || 1;
        const t = Math.max(0, Math.min(1, ((x - s[0]) * vx + (z - s[1]) * vz) / L2));
        const px = s[0] + vx * t, pz = s[1] + vz * t, d = (px - x) ** 2 + (pz - z) ** 2;
        if (d < bd) { bd = d; const rd = s[6], sl = s[4] + (s[5] - s[4]) * t; best = { x: px, z: pz, y: (rd.yfn ? rd.yfn(sl) : (rd.y0 || 0)) + 0.05, ang: Math.atan2(vz, vx) }; }
      }
    }
    return best;
  };

  /* ---------- state ---------- */
  const planes = new Map(), buses = new Map();
  const status = { flights: { ok: null, n: 0, t: 0 }, buses: { ok: null, n: 0, t: 0 } };
  const inSlab = (x, z, pad = 0) => x > SX0 - pad && x < SX1 + pad && z > SZ0 - pad && z < SZ1 + pad;
  const bearingAng = b => Math.atan2(-Math.cos(b * Math.PI / 180), Math.sin(b * Math.PI / 180)); // compass bearing -> engine angle (atan2(z, x))
  const skyY = altM => 260 + 440 * Math.min(1, Math.max(0, altM) / 11000);

  async function pollFlights() {
    const F = LIVE.flights;
    /* Static hosting (GitHub Pages) has no same-site proxy: call the open ADS-B APIs directly, first that answers wins */
    const STATIC = Boolean(import.meta.env?.VITE_STATIC_HOST);
    const tpl = STATIC && F.staticUrls?.length ? F.staticUrls : [F.url];
    const fill = u => u.replace('{lat}', CITY.lat.toFixed(4)).replace('{lon}', CITY.lon.toFixed(4)).replace('{nm}', String(F.radiusNm));
    let done = false, lastErr = '';
    for (let i = 0; i < tpl.length && !done; i++) {
      const k = ((F._okIdx ?? 0) + i) % tpl.length;
      try {
        const r = await fetch(fill(tpl[k]), { cache: 'no-store' });
        if (!r.ok) throw new Error('HTTP ' + r.status);
        ingestFlights(await r.json());
        F._okIdx = k; done = true;
      } catch (e) { lastErr = String(e.message || e); }
    }
    status.flights.ok = done; if (!done) status.flights.err = lastErr;
    status.flights.t = Date.now();
    renderPanel();
  }
  function ingestFlights(j) {
    const t = now(), seen = new Set();
    for (const a of j.ac || []) {
      if (!Number.isFinite(a.lat) || !Number.isFinite(a.lon)) continue;
      const altFt = typeof a.alt_baro === 'number' ? a.alt_baro : (a.alt_geom ?? 0);
      if (a.alt_baro === 'ground') continue;
      const [x, z] = toXZ(a.lon, a.lat), id = a.hex;
      seen.add(id);
      const age = (a.seen_pos ?? a.seen ?? 0);
      const P = planes.get(id) || { fade: 0 };
      Object.assign(P, { id, x, z, t: t - age, gs: (a.gs || 0) * KT_MS, trk: a.track ?? a.true_heading ?? 0, altM: altFt * FT_M, call: (a.flight || '').trim(), type: a.t || '', reg: a.r || '' });
      planes.set(id, P);
    }
    for (const id of planes.keys()) if (!seen.has(id)) planes.get(id).gone = true;
    status.flights.n = seen.size;
  }

  function ingestBusVehicles(vehicles, feedName, feedTs, t, seen) {
    const B = LIVE.buses; let n = 0;
    for (const v of vehicles) {
      const ageS = Date.now() / 1000 - (v.ts || feedTs);
      if (ageS > B.maxAgeS) continue;
      const [x, z] = toXZ(v.lon, v.lat);
      if (!inSlab(x, z, 50)) continue;
      const s = snap(x, z, B.snapM);
      if (!s) continue;
      const id = feedName + ':' + v.id; seen.add(id); n++;
      let ang = s.ang;
      if (v.bearing) { const ba = bearingAng(v.bearing); if (Math.cos(ba - ang) < 0) ang += Math.PI; }
      const V = buses.get(id);
      if (V) { V.from = { x: V.cx, z: V.cz, y: V.cy, a: V.ca }; V.to = { x: s.x, z: s.z, y: s.y, a: ang }; V.t0 = t; V.gone = false; Object.assign(V, { route: v.routeId, plate: v.plate || v.id }); }
      else buses.set(id, { id, from: null, to: { x: s.x, z: s.z, y: s.y, a: ang }, t0: t, cx: s.x, cz: s.z, cy: s.y, ca: ang, fade: 0, route: v.routeId, plate: v.plate || v.id, feed: feedName });
    }
    return n;
  }
  async function pollBuses() {
    let ok = 0, n = 0;
    const t = now(), seen = new Set();
    for (const f of LIVE.buses.feeds) {
      try {
        const r = await fetch(f.url, { cache: 'no-store' });
        if (!r.ok) throw new Error('HTTP ' + r.status);
        const d = decodeVehiclePositions(await r.arrayBuffer());
        ok++;
        n += ingestBusVehicles(d.vehicles, f.name, d.ts, t, seen);
      } catch (e) { status.buses.err = String(e.message || e); }
    }
    if (ok) for (const id of buses.keys()) if (!seen.has(id)) buses.get(id).gone = true;
    status.buses.ok = ok > 0; status.buses.n = n; status.buses.t = Date.now();
    renderPanel();
  }

  /* ---------- per-frame update ---------- */
  const M = new THREE.Matrix4(), Q = new THREE.Quaternion(), S = new THREE.Vector3(), P3 = new THREE.Vector3(), E = new THREE.Euler();
  ctx.stepLive = (dt) => {
    if (!ctx.state.LIVE_ON) { planeMesh.count = 0; busMesh.count = 0; return; }
    const t = now(), R3 = LIVE.flights.scene3dRadiusKm * 1000;
    let np = 0;
    for (const [id, p] of planes) {
      p.fade = Math.max(0, Math.min(1, p.fade + (p.gone ? -dt : dt) * 0.8 * FADE_K));
      if (p.gone && p.fade <= 0) { planes.delete(id); continue; }
      /* dead reckoning from the last report along the track (max 60 s) */
      const el = Math.min(60, t - p.t), a = bearingAng(p.trk);
      const x = p.x + Math.cos(a) * p.gs * el, z = p.z + Math.sin(a) * p.gs * el;
      p.cx = x; p.cz = z;
      if (Math.hypot(x, z) > R3 || np >= MAXP) continue;
      S.setScalar(Math.max(0.001, p.fade));
      Q.setFromEuler(E.set(0, -a, 0));
      M.compose(P3.set(x, skyY(p.altM), z), Q, S);
      planeMesh.setMatrixAt(np++, M);
    }
    planeMesh.count = np; planeMesh.instanceMatrix.needsUpdate = true;
    let nb = 0;
    const T = LIVE.buses.intervalS;
    for (const [id, b] of buses) {
      b.fade = Math.max(0, Math.min(1, b.fade + (b.gone ? -dt : dt) * 0.7 * FADE_K));
      if (b.gone && b.fade <= 0) { buses.delete(id); continue; }
      const u = b.from ? Math.min(1, (t - b.t0) / T) : 1, k = u * u * (3 - 2 * u);
      const f = b.from || b.to;
      b.cx = f.x + (b.to.x - f.x) * k; b.cz = f.z + (b.to.z - f.z) * k; b.cy = f.y + (b.to.y - f.y) * k;
      let da = b.to.a - f.a; while (da > Math.PI) da -= 2 * Math.PI; while (da < -Math.PI) da += 2 * Math.PI;
      b.ca = f.a + da * k;
      if (nb >= MAXB) continue;
      S.set(1, Math.max(0.001, b.fade), 1);
      Q.setFromEuler(E.set(0, -b.ca, 0));
      M.compose(P3.set(b.cx, b.cy, b.cz), Q, S);
      busMesh.setMatrixAt(nb++, M);
    }
    busMesh.count = nb; busMesh.instanceMatrix.needsUpdate = true;
  };

  /* ---------- panel: status + radar (true scale) ---------- */
  const panel = document.createElement('section');
  panel.id = 'klLive';
  panel.setAttribute('aria-label', 'Live data');
  panel.innerHTML = `<header><b>LIVE</b><span id="klLiveSt"></span><button id="klLiveX" aria-label="Hide live layer" title="Live layer on / off (L)">on</button></header>
    <canvas id="klRadar" width="360" height="360" aria-label="Flight radar, true scale"></canvas>
    <ol id="klLiveList"></ol>
    <footer>Flights: adsb.lol (ODbL) · Buses: data.gov.my (CC BY 4.0) · 3D flight height not to scale</footer>`;
  document.body.appendChild(panel);
  const css = document.createElement('style');
  css.textContent = `#klLive{position:fixed;left:calc(var(--gap,16px) + env(safe-area-inset-left,0px));top:calc(var(--gap,16px) + 70px + env(safe-area-inset-top,0px));width:206px;z-index:30;
  background:var(--brush,none),var(--steel,rgba(22,28,32,.88));-webkit-backdrop-filter:blur(14px);backdrop-filter:blur(14px);border:1px solid var(--line,rgba(196,218,228,.13));border-radius:3px;
  box-shadow:inset 0 1px 0 rgba(255,255,255,.1),0 10px 28px rgba(0,0,0,.35);color:#eef4f6;font:400 10.5px/1.35 var(--mono,ui-monospace,monospace);padding:8px 9px}
#klLive header{display:flex;align-items:center;gap:7px;margin-bottom:7px}
#klLive header b{font-weight:500;color:var(--teal,#4fe3d6);letter-spacing:.16em;text-shadow:0 0 8px rgba(79,227,214,.5)}
#klLive header b::before{content:"";display:inline-block;width:6px;height:6px;margin-right:6px;border-radius:50%;background:var(--teal,#4fe3d6);box-shadow:0 0 6px var(--teal,#4fe3d6);vertical-align:1px;animation:klLivePulse 2s ease-in-out infinite}
@keyframes klLivePulse{50%{opacity:.35}}
#klLiveSt{flex:1;color:rgba(222,234,239,.74);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
#klLiveX{background:transparent;border:1px solid rgba(79,227,214,.42);border-radius:2px;color:var(--teal,#4fe3d6);font:500 9.5px/1 var(--mono,monospace);letter-spacing:.12em;text-transform:uppercase;padding:4px 6px;cursor:pointer}
#klLiveX[aria-pressed=false]{color:rgba(222,234,239,.6);border-color:rgba(196,218,228,.27)}
#klRadar{width:186px;height:186px;display:block;background:radial-gradient(circle,#0f171b 0,#0a1013 70%);border:1px solid rgba(196,218,228,.13)}
#klLiveList{list-style:none;margin:7px 0 4px;padding:0;max-height:112px;overflow:auto}#klLiveList li{display:flex;justify-content:space-between;gap:6px;color:rgba(222,234,239,.9);padding:1px 0;border-bottom:1px solid rgba(196,218,228,.07)}
#klLive footer{font-size:8.5px;letter-spacing:.04em;color:rgba(196,214,222,.5);margin-top:5px}#klLive.off canvas,#klLive.off ol{display:none}
@media (max-width:900px){#klLive{width:150px}#klRadar{width:130px;height:130px}#klLiveList{display:none}}
@media (max-width:640px){#klLive{top:calc(var(--gap,12px) + 58px);width:auto;max-width:180px}#klLive canvas,#klLive ol,#klLive footer{display:none}}
@media (prefers-reduced-motion:reduce){#klLive header b::before{animation:none}}`;
  document.head.appendChild(css);
  const setOn = on => { ctx.state.LIVE_ON = !!on; panel.classList.toggle('off', !on); $('#klLiveX').textContent = on ? 'on' : 'off'; $('#klLiveX').setAttribute('aria-pressed', String(!!on)); };
  $('#klLiveX').addEventListener('click', () => setOn(!ctx.state.LIVE_ON));
  addEventListener('keydown', e => { const tg = e.target; if (tg && (tg.tagName === 'INPUT' || tg.tagName === 'TEXTAREA' || tg.isContentEditable)) return; if (e.key === 'l' || e.key === 'L') setOn(!ctx.state.LIVE_ON); });
  setOn(!/[?&]live=0\b/.test(location.search));

  function renderPanel() {
    const f = status.flights, b = status.buses;
    const fs = f.ok === null ? '…' : f.ok ? `${f.n} flights` : 'flights offline';
    const bs = b.ok === null ? '…' : b.ok ? `${b.n} buses` : 'buses offline';
    $('#klLiveSt').textContent = `${fs} · ${bs}`;
    const list = [...planes.values()].filter(p => !p.gone).map(p => ({ p, d: Math.hypot(p.cx ?? p.x, p.cz ?? p.z) })).sort((a, c) => a.d - c.d).slice(0, 6);
    $('#klLiveList').innerHTML = list.map(({ p, d }) => `<li><span>${p.call || p.reg || p.id}</span><span>${p.type || ''}</span><span>${Math.round(p.altM / FT_M / 100) * 100} ft</span><span>${(d / 1000).toFixed(0)} km</span></li>`).join('');
  }
  const radar = $('#klRadar'), g2 = radar.getContext('2d');
  const airports = (LIVE.flights.airports || []).map(a => ({ ...a, xz: toXZ(a.lon, a.lat) }));
  function drawRadar() {
    if (!ctx.state.LIVE_ON) return;
    const W = radar.width, H = radar.height, R = LIVE.flights.radiusNm * 1852, k = (W / 2 - 8) / R;
    g2.clearRect(0, 0, W, H);
    g2.save(); g2.translate(W / 2, H / 2);
    g2.strokeStyle = 'rgba(79,227,214,.18)'; g2.lineWidth = 1;
    for (const rr of [0.25, 0.5, 0.75, 1]) { g2.beginPath(); g2.arc(0, 0, R * rr * k, 0, Math.PI * 2); g2.stroke(); }
    g2.strokeStyle = 'rgba(255,255,255,.55)'; g2.strokeRect(SX0 * k, SZ0 * k, (SX1 - SX0) * k, (SZ1 - SZ0) * k); // diorama area
    g2.fillStyle = 'rgba(255,255,255,.7)'; g2.font = '18px ui-monospace,monospace';
    for (const a of airports) { const [x, z] = a.xz; g2.fillRect(x * k - 3, z * k - 3, 6, 6); g2.fillText(a.code, x * k + 6, z * k + 6); }
    g2.fillText('N', -5, -H / 2 + 22);
    for (const p of planes.values()) {
      if (p.gone) continue;
      const x = (p.cx ?? p.x) * k, z = (p.cz ?? p.z) * k, a = bearingAng(p.trk);
      g2.save(); g2.translate(x, z); g2.rotate(a);
      g2.fillStyle = p.altM < 3000 ? '#ffb454' : '#7fd3ff';
      g2.beginPath(); g2.moveTo(9, 0); g2.lineTo(-6, -5); g2.lineTo(-3, 0); g2.lineTo(-6, 5); g2.closePath(); g2.fill();
      g2.restore();
    }
    g2.restore();
  }

  /* ---------- polling (paused while the tab is hidden) ---------- */
  /* Dioramai: the first live fetch waits 4 s after the city shows (it is not needed for the first view) */
  const loop = (fn, s) => { let busy = false; const run = async () => { if (busy || document.hidden || !ctx.state.LIVE_ON) return; busy = true; try { await fn(); } finally { busy = false; } }; setTimeout(run, 4000); return setInterval(run, s * 1000); };
  setInterval(drawRadar, 1000);
  loop(pollFlights, LIVE.flights.intervalS);
  loop(pollBuses, LIVE.buses.intervalS);
  document.addEventListener('visibilitychange', () => { if (!document.hidden && ctx.state.LIVE_ON) { pollFlights(); pollBuses(); } });

  /* test hook: inject recorded feeds (headless checks without network) */
  window.__klLiveInject = ({ flights, busVehicles } = {}) => {
    if (flights) { ingestFlights(flights); status.flights.ok = true; }
    if (busVehicles) { const seen = new Set(); status.buses.n = ingestBusVehicles(busVehicles, 'test', Date.now() / 1000, now(), seen); status.buses.ok = true; }
    renderPanel(); drawRadar(); return { planes: planes.size, buses: buses.size };
  };
  window.__klLiveState = () => ({ status, planes: [...planes.values()].map(p => ({ id: p.id, call: p.call, x: Math.round(p.cx ?? p.x), z: Math.round(p.cz ?? p.z), altM: Math.round(p.altM) })), buses: [...buses.values()].map(b => ({ id: b.id, route: b.route, x: Math.round(b.cx), z: Math.round(b.cz) })) });
  ctx.LIVE = { planes, buses, status };
}
