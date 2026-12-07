import * as THREE from 'three';
import { CITY } from './config/city.js';
import { createGeomCache } from './core/geom-cache.js';
import './styles/main.css';

/* Runtime creator signature (0xNihilist) */
export const JAKSIM_META = Object.freeze({
  project: 'JakSim',
  version: '2.0.0',
  creator: '0xNihilist',
  handle: '0xnihilist',
  license: 'MIT',
  repo: 'https://github.com/alexandephilia/JakSim',
});
if (typeof window !== 'undefined') {
  Object.defineProperty(window, '__jaksim', { value: JAKSIM_META, enumerable: true, configurable: false, writable: false });
  if (typeof console !== 'undefined' && console.info) {
    console.info(
      '%c JAKSIM %c Jakarta 3D Diorama · Created by 0xNihilist ',
      'background:#52a67f;color:#0e120f;font-weight:700;padding:2px 6px;border-radius:3px 0 0 3px;',
      'background:#141816;color:#8bc7aa;font-weight:500;padding:2px 8px;border-radius:0 3px 3px 0;'
    );
  }
}
import { initDom } from './core/dom.js';
import { initOsmData } from './data/osm-loader.js';
import { initMath } from './core/math.js';
import { initRenderer } from './engine/renderer.js';
import { initBuildingMat } from './world/buildings/building-mat.js';
import { initFacadeModules } from './world/buildings/facade-modules.js';
import { initGround } from './world/ground.js';
import { initRoads } from './world/roads.js';
import { initOsmBuildings } from './world/buildings/osm-buildings.js';
import { initLandmarkToolkit } from './world/landmarks/toolkit.js';
import { initVegetationAndBakes } from './world/vegetation/trees-wind-bakes.js';
import { initTraffic } from './sim/traffic.js';
import { initStreetFurniture } from './world/streetscape/street-furniture.js';
import { initSurfaceMaps } from './data/surf-loader.js';
import { initTransitDecor } from './world/streetscape/transit-decor.js';
import { initTrainsPedsLife } from './sim/trains-peds-life.js';
import { initCloudsAviationPrecip } from './atmosphere/clouds-aviation-precip.js';
import { initSkyWeather } from './atmosphere/sky-weather.js';
import { initPostPipeline } from './post/pipeline.js';
import { initCameraPickingHud } from './ui/camera-picking-hud.js';
import { initShadowsWindAQ } from './loop/shadows-wind-aq.js';
import { initAudio } from './audio/audio-engine.js';
import { initFrameLoop } from './loop/frame-loop.js';
import { createTileDecodePool, loadPrebakedAssets } from './core/compiled-loader.js';
import { createResourceRegistry } from './core/resource-registry.js';
import { createTileStreamManager } from './world/tile-stream-manager.js';
import { CITY_LANDMARKS_STAGE0, CITY_LANDMARKS_STAGE1 } from './world/landmarks-kl/index.js';
import { initLiveLayer } from './live/live-layer.js';

// css-ok: main.css sudah terpasang (import di atas dievaluasi lebih dulu); fonts-ok: font loader siap atau timeout 1,2 dtk
document.documentElement.classList.add('css-ok');
{
  const lt = window.__longTasks = {
    count: 0, totalMs: 0, maxMs: 0,
    duringBootCount: 0, duringBootMaxMs: 0,
    afterBootCount: 0, afterBootMaxMs: 0,
    bootDoneAt: 0,
  };
  try {
    if (typeof PerformanceObserver !== 'undefined') {
      const po = new PerformanceObserver(list => {
        for (const e of list.getEntries()) {
          const d = e.duration || 0;
          lt.count++;
          lt.totalMs += d;
          if (d > lt.maxMs) lt.maxMs = +d.toFixed(1);
          if (!lt.bootDoneAt || e.startTime <= lt.bootDoneAt) {
            lt.duringBootCount++;
            if (d > lt.duringBootMaxMs) lt.duringBootMaxMs = +d.toFixed(1);
          } else {
            lt.afterBootCount++;
            if (d > lt.afterBootMaxMs) lt.afterBootMaxMs = +d.toFixed(1);
          }
        }
      });
      po.observe({ type: 'longtask', buffered: true });
    }
  } catch (_) {}
}
{
  const root = document.documentElement, ok = () => root.classList.add('fonts-ok');
  const t = setTimeout(ok, 1200);
  const gate = () => {
    const f = document.fonts;
    (f && f.load ? Promise.all([f.load('400 48px "Bricolage Grotesque"'), f.load('780 48px "Bricolage Grotesque"')]) : Promise.resolve())
      .catch(() => {}).then(() => { clearTimeout(t); ok(); });
  };
  // aktifkan stylesheet Google Fonts (non-blocking, tanpa inline onload karena CSP), baru tunggu fontnya
  const g = document.getElementById('gfonts');
  if (!g) gate();
  else if (g.sheet) { g.media = 'all'; gate(); }
  else g.addEventListener('load', () => { g.media = 'all'; gate(); }, { once: true });
}

async function boot() {
  const _tBoot0 = performance.now();
  const _prof = [];
  const _heapDeltas = [];
  const step = async (name, fn) => {
    const h0 = performance.memory?.usedJSHeapSize || 0;
    const t0 = performance.now();
    const res = await fn();
    const h1 = performance.memory?.usedJSHeapSize || 0;
    _prof.push([name, Math.round(performance.now() - t0)]);
    if (h0 && h1) _heapDeltas.push([name, +((h1 - h0) / 1048576).toFixed(1), +(h1 / 1048576).toFixed(1)]);
    return res;
  };
  const ctx = {
    state: { hydrationDone: false, _loopFaultCount: 0 },
    resources: createResourceRegistry(),
    worldB: null,
    worldBPromise: null,
    // volCloudMat uses analytic C1 _vn3() and never samples uNoise3D — skip wasted 1M-hash CPU 3D texture build at boot
    cloudNoise3D: null,
    WORLD_ANCHORS: { seats: [], crosswalks: [], sidewalks: [], halteDecks: [], pklSpots: [] },
    _pedY: new THREE.Vector3(0, 1, 0),
    VEH: [], PEDS: [], EDGES: [], TRAINS: [], STOPS: [], VMESH: {}, TRAIN_MESHES: [],
    AVIATION_MESHES: [], REAL_JETS: [],
  };

  /* KL Diorama: gradual loading. The first view is far; detail tasks (street furniture, transit decor, trains,
     people, landmark detail, the ground-detail map) wait for the first zoom-in past CITY.detailZoom, or ?full=1. */
  const _detailQ = [];
  let _detailOn = false;
  ctx.whenDetail = fn => { if (_detailOn) Promise.resolve().then(fn).catch(e => console.error('[detail]', e)); else _detailQ.push(fn); };
  ctx.startDetail = () => {
    if (_detailOn) return;
    _detailOn = true; ctx.state.detailOn = true;
    for (const fn of _detailQ.splice(0)) Promise.resolve().then(fn).catch(e => console.error('[detail]', e));
  };
  /* geometry cache (deploy file or browser IndexedDB); fetched in parallel with the city data */
  ctx.geomCache = createGeomCache({ base: import.meta.env?.BASE_URL || './', buildId: typeof __KL_BUILD_ID__ !== 'undefined' ? __KL_BUILD_ID__ : 'dev' });
  window.__klGeomCache = ctx.geomCache;
  await step('dom', () => initDom(ctx));
  ctx.tileDecodePool = createTileDecodePool(2);
  ctx.resources.createScope('core').trackCleanup(() => ctx.tileDecodePool?.dispose?.());
  const prebakedPromise = loadPrebakedAssets(import.meta.env?.BASE_URL || './', ctx.tileDecodePool);
  await step('osmData', () => initOsmData(ctx));
  ctx.PREBAKED = await prebakedPromise;
  await step('math', () => initMath(ctx));
  await step('renderer', () => initRenderer(ctx));
  ctx.tileStream = createTileStreamManager(ctx);
  await step('buildingMat', () => initBuildingMat(ctx));
  await step('facadeModules', () => initFacadeModules(ctx));
  await step('ground', () => initGround(ctx));
  await step('geomCache', () => ctx.geomCache.ready);
  await step('roads', () => initRoads(ctx));
  await step('osmBuildings', () => initOsmBuildings(ctx));
  await step('landmarkToolkit', () => initLandmarkToolkit(ctx));
  await step('cityLandmarks', () => {
    /* KL Diorama: bespoke landmark modules register here (see src/world/landmarks-kl/).
       The JakSim Jakarta landmark modules are not loaded; OSM buildings and building:part
       records carry the real KL massing. */
    for (const init of CITY_LANDMARKS_STAGE0) init(ctx);
    if (ctx.LMK?.bins?.size) ctx.LMK.flush();
  });
  await step('vegAndBakes', () => initVegetationAndBakes(ctx));
  await step('traffic', () => initTraffic(ctx));
  await step('surfaceMaps', () => initSurfaceMaps(ctx));
  await step('cloudsAviation', () => initCloudsAviationPrecip(ctx));
  await step('skyWeather', () => initSkyWeather(ctx));
  await step('postPipeline', () => initPostPipeline(ctx));
  await step('cameraHud', () => initCameraPickingHud(ctx));
  await step('liveLayer', () => initLiveLayer(ctx));
  await step('audio', () => initAudio(ctx));
  await step('shadowsWindAQ', () => initShadowsWindAQ(ctx));
  await step('frameLoop', () => initFrameLoop(ctx));

  const totalMs = Math.round(performance.now() - _tBoot0);
  /* service worker: repeat visits read the static files from the browser (not in dev builds) */
  try {
    const bid = typeof __KL_BUILD_ID__ !== 'undefined' ? __KL_BUILD_ID__ : 'dev';
    if ('serviceWorker' in navigator && !bid.startsWith('dev') && !/[?&]sw=0/.test(location.search)) {
      const base = import.meta.env?.BASE_URL || '/';
      setTimeout(() => navigator.serviceWorker.register(`${base}sw.js?v=${bid}`, { scope: base }).catch(() => {}), 3000);
    }
  } catch (e) { /* no service worker */ }
  /* save the geometry built in this visit for the next visit (idle, after the first view) */
  setTimeout(() => (window.requestIdleCallback || (f => setTimeout(f, 1)))(() => ctx.geomCache.persist().then(ok => { window.__klGeomPersisted = ok; }), { timeout: 5000 }), 6000);
  window.__bootProfile = {
    totalMs,
    hydratedMs: null,
    steps: _prof,
    top: _prof.slice().sort((a, b) => b[1] - a[1]).slice(0, 12),
    heapDeltas: _heapDeltas,
    vegProf: window.__vegProf,
    flProf: window.__flProf,
  };

  // Stage 1: Budgeted post-reveal hydration (yields between modules so user can pan/zoom immediately)
  const yieldFrame = () => new Promise(r => requestAnimationFrame(r));
  const stage1Tasks = [
    /* KL Diorama: close-up building detail (facade modules + zoom streamer). JakSim started it from a Jakarta landmark. */
    ['facadeModules', () => ctx.buildModules?.(ctx.MODB)],
    ...CITY_LANDMARKS_STAGE1.map((init, i) => [`cityLandmark${i}`, () => init(ctx)]),
    ['lmkFlushStage1', () => {
      if (ctx.LMK?.bins?.size) ctx.LMK.flush();
      ctx.flushStage1Trees?.();
      ctx.rebuildPickIndex?.();
      window.__modKey = '';
    }],
    ['streetFurniture', async () => {
      await initStreetFurniture(ctx);
      window.__modKey = '';
      ctx.audio?.refreshDynamicAnchors?.();
    }],
    ['transitDecor', () => initTransitDecor(ctx)],
    ['trainsPedsLife', () => initTrainsPedsLife(ctx)],
  ];
  const hint = document.createElement('div');
  hint.id = 'klDetailHint';
  hint.style.cssText = 'position:fixed;left:50%;bottom:22px;transform:translateX(-50%);z-index:40;padding:7px 14px;border-radius:999px;'
    + 'background:rgba(16,18,15,.78);color:#e9f5c8;font:500 12px/1.2 ui-monospace,Menlo,monospace;letter-spacing:.02em;pointer-events:none;'
    + 'border:1px solid rgba(200,240,49,.35);transition:opacity .6s';
  hint.textContent = 'Zoom in to load street detail';
  document.body.appendChild(hint);
  const FULL = /[?&]full=1/.test(location.search);
  const gate = setInterval(() => {
    if (FULL || (ctx.CAM?.cur?.zoom || 0) >= CITY.detailZoom) { clearInterval(gate); ctx.startDetail(); }
  }, 250);
  (async () => {
    await new Promise(r => ctx.whenDetail(r));
    hint.textContent = 'Loading street detail…';
    for (const [name, fn] of stage1Tasks) {
      await yieldFrame();
      try {
        await step(name, fn);
      } catch (e) {
        console.error(`[Stage1 ${name}]`, e);
      }
    }
    const spEl = ctx.$?.('#sp');
    if (spEl) spEl.textContent = (ctx.PEDS?.length || 0).toLocaleString('en-MY');
    ctx.freezeStaticMatrices?.();
    ctx.state.hydrationDone = true;
    ctx.state._rescanShadows = true;
    window.__modKey = '';
    ctx.applyWorldModeVisibility?.((ctx.CEL?.cur || 0) > 0.35, true);
    if (ctx.SH) ctx.SH.needStatic = true;
    if (ctx.DYN) ctx.DYN.scanF = -999;
    window.__bootProfile.hydratedMs = Math.round(performance.now() - _tBoot0);
    hint.style.opacity = '0'; setTimeout(() => hint.remove(), 800);
    window.__bootProfile.top = _prof.slice().sort((a, b) => b[1] - a[1]).slice(0, 12);
  })();
}

boot().catch(err => {
  console.error('[KL Diorama boot failed]', err);
  const el = document.getElementById('err');
  if (el) {
    el.style.display = 'block';
    el.textContent = 'Boot error: ' + (err?.message || String(err));
  }
});
