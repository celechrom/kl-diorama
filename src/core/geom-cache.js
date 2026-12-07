/**
 * KL Diorama geometry cache (load-time trick 3 + 4).
 *
 * Heavy, deterministic geometry builders (footbridges, vehicle models, tree models) run once and their
 * BufferGeometry results are kept:
 *   1. in a file made at deploy time (compiled/geom-cache.bin.gz, written by scripts/bake-geom-cache.mjs in CI), and
 *   2. in the browser (IndexedDB) after the first visit, when no deploy file matches.
 * On the next load the builder is skipped and the saved arrays are used directly.
 *
 * A cache entry is valid only for the same build id (__KL_BUILD_ID__, the git commit in CI). Any code or data
 * change makes a new build id, so a stale cache is never used.
 *
 * API: memo(key, buildFn) -> BufferGeometry | null result of buildFn (single geometry)
 *      memoObj(key, buildFn) -> object of BufferGeometry values (all values must be BufferGeometry)
 *      ready: Promise (resolves when the deploy file / IndexedDB lookup is done)
 *      exportGz(): Promise<Uint8Array> (bake mode only: ?geomBake=1)
 */
import * as THREE from 'three';

const DB_NAME = 'kl-diorama-geom', STORE = 'entries';
const TYPES = { Float32Array, Uint8Array, Int8Array, Uint16Array, Int16Array, Uint32Array, Int32Array };

function encodeEntries(map, buildId) {
  const header = { buildId, entries: [] };
  const blobs = [];
  let off = 0;
  const addArr = arr => {
    const bytes = new Uint8Array(arr.buffer, arr.byteOffset, arr.byteLength);
    const pad = (4 - (off % 4)) % 4;
    if (pad) { blobs.push(new Uint8Array(pad)); off += pad; }
    const rec = { type: arr.constructor.name, offset: off, length: arr.length };
    blobs.push(bytes); off += bytes.byteLength;
    return rec;
  };
  for (const [key, geos] of map) {
    const e = { key, geos: [] };
    if ([...geos.values()].some(g => Object.values(g.attributes).some(a => !a?.array) || (g.index && !g.index.array))) continue; // CPU copy dropped after upload
    for (const [name, g] of geos) {
      const ge = { name, attrs: [], index: null, groups: g.groups?.length ? g.groups.map(x => ({ ...x })) : [] };
      for (const an of Object.keys(g.attributes)) {
        const a = g.attributes[an];
        if (!a || a.isInterleavedBufferAttribute || !a.array) continue;
        ge.attrs.push({ name: an, itemSize: a.itemSize, normalized: !!a.normalized, ...addArr(a.array) });
      }
      if (g.index) ge.index = addArr(g.index.array);
      e.geos.push(ge);
    }
    header.entries.push(e);
  }
  const hjson = new TextEncoder().encode(JSON.stringify(header));
  const hpad = (4 - ((4 + hjson.byteLength) % 4)) % 4;
  const out = new Uint8Array(4 + hjson.byteLength + hpad + off);
  new DataView(out.buffer).setUint32(0, hjson.byteLength + hpad, true);
  out.set(hjson, 4);
  for (let i = 0; i < hpad; i++) out[4 + hjson.byteLength + i] = 0x20;
  let p = 4 + hjson.byteLength + hpad;
  for (const b of blobs) { out.set(b, p); p += b.byteLength; }
  return out;
}

function decodeEntries(buf) {
  const u8 = new Uint8Array(buf);
  const hlen = new DataView(u8.buffer, u8.byteOffset).getUint32(0, true);
  const header = JSON.parse(new TextDecoder().decode(u8.subarray(4, 4 + hlen)));
  const base = 4 + hlen;
  const body = u8.buffer.slice(u8.byteOffset + base, u8.byteOffset + u8.byteLength);
  const mkArr = r => new TYPES[r.type](body, r.offset, r.length);
  const map = new Map();
  for (const e of header.entries) {
    const geos = new Map();
    for (const ge of e.geos) {
      const g = new THREE.BufferGeometry();
      for (const a of ge.attrs) g.setAttribute(a.name, new THREE.BufferAttribute(mkArr(a), a.itemSize, a.normalized));
      if (ge.index) g.setIndex(new THREE.BufferAttribute(mkArr(ge.index), 1));
      for (const gr of ge.groups || []) g.addGroup(gr.start, gr.count, gr.materialIndex);
      geos.set(ge.name, g);
    }
    map.set(e.key, geos);
  }
  return { buildId: header.buildId, map };
}

async function gunzip(buf) {
  const ds = new DecompressionStream('gzip');
  return new Response(new Blob([buf]).stream().pipeThrough(ds)).arrayBuffer();
}
async function gzip(u8) {
  const cs = new CompressionStream('gzip');
  return new Uint8Array(await new Response(new Blob([u8]).stream().pipeThrough(cs)).arrayBuffer());
}

function idb() {
  return new Promise((res, rej) => {
    const r = indexedDB.open(DB_NAME, 1);
    r.onupgradeneeded = () => r.result.createObjectStore(STORE);
    r.onsuccess = () => res(r.result);
    r.onerror = () => rej(r.error);
  });
}
async function idbGet(k) {
  const db = await idb();
  return new Promise((res) => { const t = db.transaction(STORE).objectStore(STORE).get(k); t.onsuccess = () => res(t.result || null); t.onerror = () => res(null); });
}
async function idbPut(k, v) {
  const db = await idb();
  return new Promise((res) => {
    const tx = db.transaction(STORE, 'readwrite');
    tx.objectStore(STORE).clear();
    tx.objectStore(STORE).put(v, k);
    tx.oncomplete = () => res(true); tx.onerror = () => res(false);
  });
}

export function createGeomCache({ base = './', buildId = 'dev' } = {}) {
  const BAKE = /[?&]geomBake=1/.test(location.search);
  const OFF = /[?&]geomCache=0/.test(location.search) || buildId.startsWith('dev');
  let loaded = new Map();
  const recorded = new Map();
  let source = 'none', hits = 0, misses = 0;

  const ready = (async () => {
    if (BAKE || OFF) return;
    /* deploy file: not shipped (4.4 MB gz cost more download than the CPU it saved); ?geomDeploy=1 tries it */
    if (/[?&]geomDeploy=1/.test(location.search)) try {
      const r = await fetch(`${base}compiled/geom-cache.bin.gz`, { cache: 'force-cache' });
      if (r.ok) {
        const d = decodeEntries(await gunzip(await r.arrayBuffer()));
        if (d.buildId === buildId) { loaded = d.map; source = 'deploy'; return; }
      }
    } catch (e) { /* no deploy file */ }
    try {
      const v = await idbGet(buildId);
      if (v) { loaded = decodeEntries(v).map; source = 'browser'; }
    } catch (e) { /* IndexedDB blocked (private mode) */ }
  })();

  const take = key => {
    const geos = loaded.get(key);
    if (geos) { loaded.delete(key); hits++; return geos; }
    misses++;
    return null;
  };
  const record = (key, geos) => {
    if (OFF) return;
    recorded.set(key, geos);
  };

  const api = {
    ready,
    get source() { return source; },
    stats: () => ({ source, hits, misses, recorded: recorded.size }),
    memo(key, build) {
      const hit = take(key);
      if (hit) return hit.get('g') || null;
      const g = build();
      if (g && g.isBufferGeometry) record(key, new Map([['g', g]]));
      return g;
    },
    memoObj(key, build) {
      const hit = take(key);
      if (hit) return Object.fromEntries(hit);
      const obj = build();
      const ents = Object.entries(obj || {}).filter(([, v]) => v != null); // null values are allowed (not stored)
      if (ents.length && ents.every(([, v]) => v.isBufferGeometry)) record(key, new Map(ents));
      return obj;
    },
    /* after the city is ready: save what was built this visit to IndexedDB (for the next visit) */
    async persist() {
      if (OFF || BAKE || source !== 'none' || !recorded.size) return false;
      try { return await idbPut(buildId, encodeEntries(recorded, buildId).buffer); } catch (e) { return false; }
    },
    async exportGz() { return gzip(encodeEntries(recorded, buildId)); },
  };
  return api;
}
