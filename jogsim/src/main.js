import * as THREE from 'three';
import { MapControls } from 'three/examples/jsm/controls/MapControls.js';
import { startLive } from './live.js';

const $ = (id) => document.getElementById(id);
const hash = (n) => { n = (n ^ 61) ^ (n >>> 16); n = n + (n << 3); n = n ^ (n >>> 4); n = Math.imul(n, 0x27d4eb2d); n = n ^ (n >>> 15); return (n >>> 0) / 4294967296; };
const DATA = './data/';

// ------------------------------------------------------------------ loading helpers
let gotBytes = 0;
async function fetchBytes(url, track = true) {
  const r = await fetch(url);
  if (!r.ok) throw new Error(url + ' ' + r.status);
  const rd = r.body.getReader(); const parts = []; let n = 0;
  for (;;) { const { done, value } = await rd.read(); if (done) break; parts.push(value); n += value.length;
    if (track) { gotBytes += value.length; $('lpct').textContent = (gotBytes / 1e6).toFixed(1) + ' MB'; $('lbar').style.width = Math.min(97, gotBytes / 60000) + '%'; } }
  const out = new Uint8Array(n); let o = 0; for (const p of parts) { out.set(p, o); o += p.length; }
  return out;
}
async function gunzip(u8) {
  if (u8[0] !== 0x1f || u8[1] !== 0x8b) return u8.buffer;            // server already decoded it
  return new Response(new Blob([u8]).stream().pipeThrough(new DecompressionStream('gzip'))).arrayBuffer();
}
const gz = async (url, track) => gunzip(await fetchBytes(url, track));
const loadImg = (src) => new Promise((res, rej) => { const i = new Image(); i.onload = () => res(i); i.onerror = () => rej(new Error(src)); i.src = src; });

let meta;
try { $('lmsg').textContent = 'Memuat peta…'; meta = JSON.parse(new TextDecoder().decode(await fetchBytes(DATA + 'meta.json'))); }
catch (e) { $('lerr').textContent = 'Data peta belum tersedia (' + e.message + '). Data dibuat oleh GitHub Actions; coba lagi nanti.'; throw e; }
const F = meta.frame;
const { T, X0, Z0, NTX, NTZ, FINE, COARSE } = F;
const X1 = X0 + NTX * T, Z1 = Z0 + NTZ * T, WX = X1 - X0, WZ = Z1 - Z0;
const NXC = WX / COARSE, NZC = WZ / COARSE, CPT = T / COARSE, FN = T / FINE + 1;
const [hcB, maskB, linesB, groundImg] = await Promise.all([gz(DATA + 'base/height100.bin.gz'), gz(DATA + 'base/mask100.bin.gz'), gz(DATA + 'base/lines.bin.gz'), loadImg(DATA + 'base/ground.jpg')]);
const HC = new Uint16Array(hcB), MASK = new Uint8Array(maskB);
const SUM = F.summit; let SH = null, sNormImg = null, sCavImg = null;
if (SUM) [SH, sNormImg, sCavImg] = await Promise.all([gz(DATA + 'base/summit.bin.gz').then((b) => new Uint16Array(b)), loadImg(DATA + 'base/summit_n.png'), loadImg(DATA + 'base/summit_c.png')]);
const [SX0, SX1, SZ0, SZ1, SPS] = SUM || [0, 0, 0, 0, 10]; const SN = SUM ? (SX1 - SX0) / SPS + 1 : 0;
const ll2xz = (lat, lon) => [(lon - F.LON_S) * F.KX, -(lat - F.LAT_S) * F.KZ];
const xz2ll = (x, z) => [F.LAT_S - z / F.KZ, F.LON_S + x / F.KX];
const maskAt = (x, z) => { const i = Math.floor((x - X0) / COARSE), j = Math.floor((z - Z0) / COARSE); return i < 0 || j < 0 || i >= NXC || j >= NZC ? 0 : MASK[j * NXC + i]; };
const inSummit = (x, z) => SUM && x > SX0 && x < SX1 && z > SZ0 && z < SZ1;

// ------------------------------------------------------------------ heights
const TILES = new Map();             // key -> tile state
const tkey = (i, j) => i + '_' + j;
function bil(A, n, x, y) {           // A: row-major u16 decimetres, n: row length
  const i = Math.floor(x), j = Math.floor(y), fx = x - i, fy = y - j, k = j * n + i;
  return ((A[k] * (1 - fx) + A[k + 1] * fx) * (1 - fy) + (A[k + n] * (1 - fx) + A[k + n + 1] * fx) * fy) * 0.1;
}
function Hc(x, z) {
  const gx = Math.min(Math.max((x - X0) / COARSE, 0), NXC - 0.001), gz_ = Math.min(Math.max((z - Z0) / COARSE, 0), NZC - 0.001);
  return bil(HC, NXC + 1, gx, gz_);
}
function H(x, z) {
  if (inSummit(x, z)) return bil(SH, SN, Math.min((x - SX0) / SPS, SN - 1.001), Math.min((z - SZ0) / SPS, SN - 1.001));
  const i = Math.floor((x - X0) / T), j = Math.floor((z - Z0) / T), t = TILES.get(tkey(i, j));
  if (t && t.h) return bil(t.h, FN, Math.min((x - X0 - i * T) / FINE, FN - 1.001), Math.min((z - Z0 - j * T) / FINE, FN - 1.001));
  return Hc(x, z);
}
const BASE = -260;

// ------------------------------------------------------------------ renderer, cameras, controls
const renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
renderer.setPixelRatio(Math.min(devicePixelRatio, 1.75)); renderer.setSize(innerWidth, innerHeight);
renderer.shadowMap.enabled = true; renderer.shadowMap.type = THREE.PCFSoftShadowMap;
renderer.toneMapping = THREE.AgXToneMapping;
$('view').appendChild(renderer.domElement);
const scene = new THREE.Scene();
const aspect = () => innerWidth / innerHeight;
const persp = new THREE.PerspectiveCamera(40, aspect(), 5, 400000);
const ortho = new THREE.OrthographicCamera(-1, 1, 1, -1, -200000, 400000);
let cam = persp; const FRUST = 6000;
const sizeOrtho = () => { const a = aspect(); ortho.left = -FRUST * a; ortho.right = FRUST * a; ortho.top = FRUST; ortho.bottom = -FRUST; ortho.updateProjectionMatrix(); };
sizeOrtho();
const controls = new MapControls(cam, renderer.domElement);
controls.enableDamping = true; controls.dampingFactor = 0.08; controls.screenSpacePanning = false;
controls.maxPolarAngle = Math.PI * 0.47; controls.minDistance = 120; controls.maxDistance = 160000; controls.minZoom = 0.05; controls.maxZoom = 40;

const sun = new THREE.DirectionalLight(0xffffff, 3); sun.castShadow = true; sun.shadow.mapSize.set(4096, 4096);
sun.shadow.bias = -0.0004; sun.shadow.normalBias = 0.6; scene.add(sun, sun.target);
const hemi = new THREE.HemisphereLight(0xbfd8ff, 0x55503f, 0.8); scene.add(hemi);
const craterLight = new THREE.PointLight(0xff5a1e, 0, 2500, 1.6); craterLight.position.set(0, 2960, 0); scene.add(craterLight);
const night = { value: 0 }, rainU = { value: 0 }, timeU = { value: 0 };

// ------------------------------------------------------------------ shared materials
const detailTex = (() => {
  const c = document.createElement('canvas'); c.width = c.height = 256; const x = c.getContext('2d'); const im = x.createImageData(256, 256);
  for (let i = 0; i < 65536; i++) { const px = i % 256, py = i >> 8; let v = 0, a = 0.5;
    for (let o = 1; o <= 32; o *= 2, a *= 0.55) v += a * (hash(((px * o >> 3) & 255) * 7919 + ((py * o >> 3) & 255) * 104729 + o) - 0.5);
    const g = Math.max(0, Math.min(255, 128 + v * 200)); im.data[i * 4] = im.data[i * 4 + 1] = im.data[i * 4 + 2] = g; im.data[i * 4 + 3] = 255; }
  x.putImageData(im, 0, 0); const t = new THREE.CanvasTexture(c); t.wrapS = t.wrapT = THREE.RepeatWrapping; return t;
})();
function groundMat(map, extra) {
  const m = new THREE.MeshStandardMaterial({ map, roughness: 0.93, metalness: 0 });
  m.onBeforeCompile = (sh) => {
    sh.uniforms.uRain = rainU; sh.uniforms.uDetail = { value: detailTex };
    sh.vertexShader = 'varying vec2 vWXZ;\n' + sh.vertexShader.replace('#include <begin_vertex>', '#include <begin_vertex>\n vWXZ = position.xz;');
    sh.fragmentShader = 'uniform float uRain; uniform sampler2D uDetail; varying vec2 vWXZ;\n' + sh.fragmentShader
      .replace('#include <map_fragment>', `#include <map_fragment>
        float dt1 = texture2D(uDetail, vWXZ / 61.0).r, dt2 = texture2D(uDetail, vWXZ / 9.0).r;
        diffuseColor.rgb *= 0.86 + 0.28 * mix(dt1, dt2, 0.45);`)
      .replace('#include <roughnessmap_fragment>', '#include <roughnessmap_fragment>\n roughnessFactor = mix(roughnessFactor, 0.35, uRain*0.7);\n diffuseColor.rgb *= 1.0 - 0.25*uRain;');
    if (extra) extra(sh);
  };
  return m;
}
const groundTex = new THREE.Texture(groundImg); groundTex.colorSpace = THREE.SRGBColorSpace; groundTex.anisotropy = 8; groundTex.needsUpdate = true;
const coarseMat = groundMat(groundTex);

// ------------------------------------------------------------------ coarse terrain (one mesh per 4 km tile)
const terrainG = new THREE.Group(); scene.add(terrainG);
const COARSE_MESH = new Map();
function cellIncluded(ci, cj, want = 1) {   // coarse cell index
  if (ci < 0 || cj < 0 || ci >= NXC || cj >= NZC) return false;
  if (MASK[cj * NXC + ci] !== want) return false;
  const x = X0 + ci * COARSE, z = Z0 + cj * COARSE;
  return !(SUM && x >= SX0 && x + COARSE <= SX1 && z >= SZ0 && z + COARSE <= SZ1);
}
for (const [i, j] of meta.tiles) {
  const n = CPT + 1, pos = new Float32Array(n * n * 3), uv = new Float32Array(n * n * 2), idx = [];
  for (let b = 0; b < n; b++) for (let a = 0; a < n; a++) {
    const x = X0 + i * T + a * COARSE, z = Z0 + j * T + b * COARSE, k = b * n + a;
    pos.set([x, HC[(j * CPT + b) * (NXC + 1) + i * CPT + a] * 0.1, z], k * 3); uv.set([(x - X0) / WX, 1 - (z - Z0) / WZ], k * 2);
  }
  for (let b = 0; b < CPT; b++) for (let a = 0; a < CPT; a++) {
    if (!cellIncluded(i * CPT + a, j * CPT + b)) continue;
    const k = b * n + a; idx.push(k, k + n, k + 1, k + 1, k + n, k + n + 1);
  }
  if (!idx.length) continue;
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(pos, 3)); g.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  g.setIndex(idx); g.computeVertexNormals();
  const m = new THREE.Mesh(g, coarseMat); m.receiveShadow = true; m.castShadow = true; terrainG.add(m); COARSE_MESH.set(tkey(i, j), m);
}
// sea band
const seaMat = new THREE.MeshStandardMaterial({ color: 0x23515e, roughness: 0.18, metalness: 0.1, transparent: true, opacity: 0.94 });
const waveU = { value: 0.6 };
seaMat.onBeforeCompile = (sh) => {
  sh.uniforms.uT = timeU; sh.uniforms.uWave = waveU;
  sh.vertexShader = 'uniform float uT; uniform float uWave; varying vec2 vS;\n' + sh.vertexShader.replace('#include <begin_vertex>',
    '#include <begin_vertex>\n vS = position.xz; transformed.y += uWave * 0.6 * sin(position.x * 0.012 + uT * 1.3) * sin(position.z * 0.009 - uT * 0.9);');
  sh.fragmentShader = 'uniform float uT; uniform float uWave; varying vec2 vS;\n' + sh.fragmentShader.replace('#include <normal_fragment_maps>',
    `#include <normal_fragment_maps>
     float w1 = sin(vS.x * 0.05 + uT * 1.7) + sin(vS.y * 0.071 - uT * 1.3) + 0.5 * sin((vS.x + vS.y) * 0.13 + uT * 2.1);
     normal = normalize(normal + vec3(0.06 * w1, 0.0, 0.05 * cos(vS.y * 0.06 + uT)) * (0.4 + uWave));`)
    .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
     float br = 0.5 + 0.5 * sin(vS.x * 0.021 + 1.7 * sin(vS.y * 0.013) + uT * 0.4);
     float foam = smoothstep(0.975, 1.0, fract(vS.y / 160.0 - uT * 0.05 + 0.3 * sin(vS.x * 0.004))) * smoothstep(0.55, 0.9, br);
     diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.80), foam * 0.12 * uWave);`);
};
{
  const pos = []; for (let cj = 0; cj < NZC; cj++) for (let ci = 0; ci < NXC; ci++) {
    if (MASK[cj * NXC + ci] !== 2) continue;
    const x = X0 + ci * COARSE, z = Z0 + cj * COARSE, s = COARSE;
    pos.push(x, 0, z, x, 0, z + s, x + s, 0, z, x + s, 0, z, x, 0, z + s, x + s, 0, z + s);
  }
  if (pos.length) {
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.computeVertexNormals();
    const sea = new THREE.Mesh(g, seaMat); sea.receiveShadow = true; scene.add(sea);
  }
}
// slab walls along the province border (cut section)
{
  const pos = [], col = [];
  const strata = (y, top) => { const d = top - y, c = new THREE.Color();
    if (y < BASE + 55) c.setRGB(0.70, 0.39, 0.23); else if (d < 6) c.setRGB(0.40, 0.29, 0.19); else if (d < 40) c.setRGB(0.55, 0.43, 0.30);
    else { const t = Math.sin(y * 0.045) * 0.5 + 0.5, t2 = Math.sin(y * 0.013 + 1) * 0.5 + 0.5; c.setRGB(0.50 + 0.12 * t - 0.08 * t2, 0.45 + 0.09 * t - 0.06 * t2, 0.40 + 0.06 * t - 0.03 * t2); }
    return c; };
  const topAt = (x, z, sea) => sea ? 0 : H(x, z);
  const quad = (x0, z0, x1, z1, sea) => {
    const n = 2; for (let s = 0; s < n; s++) {
      const ax = x0 + (x1 - x0) * s / n, az = z0 + (z1 - z0) * s / n, bx = x0 + (x1 - x0) * (s + 1) / n, bz = z0 + (z1 - z0) * (s + 1) / n;
      const ha = topAt(ax, az, sea), hb = topAt(bx, bz, sea);
      const levels = [Math.min(ha, hb)]; for (let y = Math.floor(Math.min(ha, hb) / 60) * 60; y > BASE + 55; y -= 60) levels.push(y);
      levels.push(BASE + 55, BASE); levels.sort((p, q) => q - p);
      for (let l = 0; l < levels.length - 1; l++) {
        const ya = levels[l], yb = levels[l + 1], c = strata((ya + yb) / 2, (ha + hb) / 2);
        const ta = l === 0 ? ha : ya, tb = l === 0 ? hb : ya;
        for (const p of [[ax, ta, az], [ax, yb, az], [bx, tb, bz], [bx, tb, bz], [ax, yb, az], [bx, yb, bz]]) { pos.push(...p); col.push(c.r, c.g, c.b); }
      }
    }
  };
  const M = (ci, cj) => ci < 0 || cj < 0 || ci >= NXC || cj >= NZC ? 0 : MASK[cj * NXC + ci];
  for (let cj = 0; cj < NZC; cj++) for (let ci = 0; ci < NXC; ci++) {
    const m = M(ci, cj); if (!m) continue;
    const x = X0 + ci * COARSE, z = Z0 + cj * COARSE, s = COARSE, sea = m === 2;
    if (!M(ci, cj - 1)) quad(x, z, x + s, z, sea);
    if (!M(ci + 1, cj)) quad(x + s, z, x + s, z + s, sea);
    if (!M(ci, cj + 1)) quad(x + s, z + s, x, z + s, sea);
    if (!M(ci - 1, cj)) quad(x, z + s, x, z, sea);
  }
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  g.computeVertexNormals();
  const wall = new THREE.Mesh(g, new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 1, side: THREE.DoubleSide })); wall.receiveShadow = true; scene.add(wall);
  const floor = new THREE.Mesh(new THREE.PlaneGeometry(1e6, 1e6), new THREE.MeshStandardMaterial({ color: 0x33454e, roughness: 1 }));
  floor.rotation.x = -Math.PI / 2; floor.position.y = BASE - 1; floor.receiveShadow = true; scene.add(floor);
}
// Merapi summit patch (10 m)
if (SUM) {
  const sn = new THREE.Texture(sNormImg); sn.channel = 1; sn.anisotropy = 4; sn.needsUpdate = true;
  const sc = new THREE.Texture(sCavImg); sc.needsUpdate = true;
  const N = SN, pos = new Float32Array(N * N * 3), uv = new Float32Array(N * N * 2), uv1 = new Float32Array(N * N * 2), idx = [];
  for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) {
    const x = SX0 + i * SPS, z = SZ0 + j * SPS, k = j * N + i; pos.set([x, SH[k] * 0.1, z], k * 3);
    uv.set([(x - X0) / WX, 1 - (z - Z0) / WZ], k * 2); uv1.set([i / (N - 1), 1 - j / (N - 1)], k * 2);
  }
  for (let j = 0; j < N - 1; j++) for (let i = 0; i < N - 1; i++) {
    const x = SX0 + i * SPS + 5, z = SZ0 + j * SPS + 5; if (!maskAt(x, z)) continue;
    const a = j * N + i; idx.push(a, a + N, a + 1, a + 1, a + N, a + N + 1);
  }
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(pos, 3)); g.setAttribute('uv', new THREE.BufferAttribute(uv, 2)); g.setAttribute('uv1', new THREE.BufferAttribute(uv1, 2));
  g.setIndex(idx); g.computeVertexNormals();
  const pm = groundMat(groundTex, (sh) => {
    sh.uniforms.uCav = { value: sc };
    sh.fragmentShader = 'uniform sampler2D uCav;\n' + sh.fragmentShader.replace('#include <map_fragment>', '#include <map_fragment>\n diffuseColor.rgb *= texture2D(uCav, vNormalMapUv).r * 1.15;');
  });
  pm.normalMap = sn; pm.normalMapType = THREE.ObjectSpaceNormalMap;
  const patch = new THREE.Mesh(g, pm); patch.receiveShadow = patch.castShadow = true; scene.add(patch);
}

// ------------------------------------------------------------------ building / tree / road builders (per tile)
const WALL = [[0.93, 0.91, 0.85], [0.95, 0.93, 0.88], [0.88, 0.86, 0.80], [0.90, 0.84, 0.72], [0.82, 0.88, 0.86], [0.92, 0.82, 0.70], [0.80, 0.82, 0.84], [0.96, 0.95, 0.92]];
const ROOF = [[0.62, 0.27, 0.17], [0.55, 0.23, 0.15], [0.68, 0.33, 0.20], [0.48, 0.22, 0.16], [0.42, 0.40, 0.38], [0.58, 0.30, 0.22], [0.36, 0.38, 0.40], [0.64, 0.31, 0.18]];
function nightWindows(mat, strength) {
  mat.onBeforeCompile = (sh) => {
    sh.uniforms.uNight = night;
    sh.vertexShader = 'varying vec3 vWP;\n' + sh.vertexShader.replace('#include <worldpos_vertex>', '#include <worldpos_vertex>\n vec4 wpp = vec4(transformed,1.0);\n #ifdef USE_INSTANCING\n wpp = instanceMatrix*wpp;\n #endif\n vWP = (modelMatrix*wpp).xyz;');
    sh.fragmentShader = 'uniform float uNight;\nvarying vec3 vWP;\nfloat hh(vec3 p){return fract(sin(dot(p,vec3(12.9898,78.233,37.719)))*43758.5453);}\n' +
      sh.fragmentShader.replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
      if (uNight > 0.01) {
        vec3 n = normalize(cross(dFdx(vWP), dFdy(vWP)));
        float side = 1.0 - step(0.5, abs(n.y));
        float fl = fract(vWP.y / 3.4); float h = fract((vWP.x + vWP.z) / 2.6);
        float win = step(0.35, fl) * step(fl, 0.78) * step(0.22, h) * step(h, 0.78);
        float lit = step(0.45, hh(floor(vec3(vWP.x/2.6+vWP.z/2.6, vWP.y/3.4, 0.0))));
        totalEmissiveRadiance += vec3(1.0, 0.66, 0.34) * win * lit * side * uNight * ${(strength * 2.2).toFixed(2)};
      }`);
  };
}
const wallM = new THREE.MeshStandardMaterial({ roughness: 0.85 }); nightWindows(wallM, 1.6);
const roofM = new THREE.MeshStandardMaterial({ roughness: 0.8, flatShading: true });
const bigM = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.8, side: THREE.DoubleSide, flatShading: true }); nightWindows(bigM, 1.9);
const wallG = new THREE.BoxGeometry(1, 1, 1); wallG.translate(0, 0.5, 0);
const roofG = (() => { const r = 0.28, g = new THREE.BufferGeometry(); const P = [[-0.5, 0, -0.5], [0.5, 0, -0.5], [0.5, 0, 0.5], [-0.5, 0, 0.5], [-0.5 + r, 1, 0], [0.5 - r, 1, 0]];
  const Tt = [[0, 4, 5], [0, 5, 1], [1, 5, 2], [2, 5, 4], [2, 4, 3], [3, 4, 0]]; const rp = []; for (const t of Tt) for (const i of t) rp.push(...P[i]);
  g.setAttribute('position', new THREE.Float32BufferAttribute(rp, 3)); g.computeVertexNormals(); return g; })();
const crownG = new THREE.OctahedronGeometry(1, 1); crownG.scale(1, 0.85, 1);
const coneG = new THREE.ConeGeometry(1, 1, 6); coneG.translate(0, 0.5, 0);
const palmG = new THREE.IcosahedronGeometry(1, 0); palmG.scale(1.3, 0.35, 1.3);
const teakG = new THREE.OctahedronGeometry(1, 1); teakG.scale(0.8, 1.1, 0.8);
const trunkG = new THREE.CylinderGeometry(0.12, 0.18, 1, 4); trunkG.translate(0, 0.5, 0);
const treeM = new THREE.MeshStandardMaterial({ roughness: 0.9, flatShading: true }), trunkM = new THREE.MeshStandardMaterial({ color: 0x5a4632, roughness: 1 });
const roadMat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.9, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -4 });
roadMat.onBeforeCompile = (sh) => {
  sh.uniforms.uNight = night; sh.uniforms.uRain = rainU;
  sh.vertexShader = 'attribute float lum;\nvarying float vLum;\n' + sh.vertexShader.replace('#include <begin_vertex>', '#include <begin_vertex>\n vLum = lum;');
  sh.fragmentShader = 'uniform float uNight; uniform float uRain;\nvarying float vLum;\n' + sh.fragmentShader
    .replace('#include <roughnessmap_fragment>', '#include <roughnessmap_fragment>\n roughnessFactor = mix(roughnessFactor, 0.25, uRain);')
    .replace('#include <emissivemap_fragment>', '#include <emissivemap_fragment>\n totalEmissiveRadiance += vec3(1.0,0.5,0.16) * vLum * uNight * 0.075;');
};
const RW = [16, 12, 10, 8, 5.5, 4], RC = [[0.22, 0.23, 0.24], [0.26, 0.27, 0.28], [0.30, 0.30, 0.31], [0.34, 0.34, 0.34], [0.42, 0.41, 0.40], [0.50, 0.48, 0.45]];
function ribbonGeo(lines, lift, step) {
  const pos = [], col = [], lum = [];
  for (const L of lines) {
    const pts = [];
    for (let i = 0; i < L.pts.length - 1; i++) {
      const a = L.pts[i], b = L.pts[i + 1], len = Math.hypot(b[0] - a[0], b[1] - a[1]), n = Math.max(1, Math.ceil(len / step));
      for (let k = 0; k < n; k++) pts.push([a[0] + (b[0] - a[0]) * k / n, a[1] + (b[1] - a[1]) * k / n]);
    }
    pts.push(L.pts[L.pts.length - 1]); if (pts.length < 2) continue;
    const rail = L.c === 9, w = (rail ? 6 : RW[L.c]) / 2, cc = rail ? [0.36, 0.30, 0.26] : RC[L.c], lv = L.c <= 3 ? 1 : 0;
    let prev = null;
    for (let i = 0; i < pts.length; i++) {
      const a = pts[Math.max(0, i - 1)], b = pts[Math.min(pts.length - 1, i + 1)];
      let dx = b[0] - a[0], dz = b[1] - a[1]; const l = Math.hypot(dx, dz) || 1; dx /= l; dz /= l;
      const [u, v] = pts[i], y = H(u, v) + lift + (rail ? 0.25 : 0);
      const cur = [u - dz * w, y, v + dx * w, u + dz * w, y, v - dx * w];
      if (prev) { pos.push(prev[0], prev[1], prev[2], cur[0], cur[1], cur[2], prev[3], prev[4], prev[5], prev[3], prev[4], prev[5], cur[0], cur[1], cur[2], cur[3], cur[4], cur[5]);
        for (let k = 0; k < 6; k++) { col.push(...cc); lum.push(lv); } }
      prev = cur;
    }
  }
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  g.setAttribute('lum', new THREE.Float32BufferAttribute(lum, 1)); g.computeVertexNormals(); return g;
}

// ------------------------------------------------------------------ tile streaming
const LODS = new Set();
let lodScale = 1;
const tileLimit = () => (lodScale < 0.6 ? 16 : 26);
async function loadTile(i, j) {
  const key = tkey(i, j); const st = { i, j, status: 'loading', group: new THREE.Group(), lods: [], disp: [] };
  TILES.set(key, st);
  try {
    const [buf, img] = await Promise.all([gz(DATA + `tiles/${key}.bin.gz`, false), loadImg(DATA + `tiles/${key}.jpg`)]);
    if (st.status === 'cancel') { TILES.delete(key); return; }
    const dv = new DataView(buf); const nsec = dv.getUint32(4, true); const sec = [];
    for (let s = 0; s < nsec; s++) sec.push([dv.getUint32(8 + s * 8, true), dv.getUint32(12 + s * 8, true)]);
    st.h = new Uint16Array(buf.slice(sec[0][0], sec[0][0] + sec[0][1]));
    const bx0 = X0 + i * T, bz0 = Z0 + j * T, g = st.group;
    // fine terrain with skirts
    const tex = new THREE.Texture(img); tex.colorSpace = THREE.SRGBColorSpace; tex.anisotropy = 8; tex.needsUpdate = true; st.disp.push(tex);
    const n = FN, pos = new Float32Array(n * n * 3), uv = new Float32Array(n * n * 2), idx = []; const inc = new Uint8Array((n - 1) * (n - 1));
    for (let b = 0; b < n; b++) for (let a = 0; a < n; a++) { const k = b * n + a; pos.set([bx0 + a * FINE, st.h[k] * 0.1, bz0 + b * FINE], k * 3); uv.set([a / (n - 1), 1 - b / (n - 1)], k * 2); }
    for (let b = 0; b < n - 1; b++) for (let a = 0; a < n - 1; a++) {
      const x = bx0 + a * FINE + 1, z = bz0 + b * FINE + 1;
      if (maskAt(x, z) !== 1 || inSummit(x, z) && inSummit(x + FINE - 2, z + FINE - 2)) continue;
      inc[b * (n - 1) + a] = 1; const k = b * n + a; idx.push(k, k + n, k + 1, k + 1, k + n, k + n + 1);
    }
    const P = Array.from(pos); const U = Array.from(uv);
    const skirt = (k0, k1) => { const base = P.length / 3;
      for (const k of [k0, k1]) { P.push(P[k * 3], P[k * 3 + 1] - 30, P[k * 3 + 2]); U.push(U[k * 2], U[k * 2 + 1]); }
      idx.push(k0, base, k1, k1, base, base + 1); };
    const I = (a, b) => a >= 0 && b >= 0 && a < n - 1 && b < n - 1 && inc[b * (n - 1) + a];
    for (let b = 0; b < n - 1; b++) for (let a = 0; a < n - 1; a++) { if (!I(a, b)) continue; const k = b * n + a;
      if (!I(a, b - 1)) skirt(k + 1, k); if (!I(a + 1, b)) skirt(k + n + 1, k + 1); if (!I(a, b + 1)) skirt(k + n, k + n + 1); if (!I(a - 1, b)) skirt(k, k + n); }
    const tg = new THREE.BufferGeometry(); tg.setAttribute('position', new THREE.Float32BufferAttribute(P, 3)); tg.setAttribute('uv', new THREE.Float32BufferAttribute(U, 2));
    tg.setIndex(idx); tg.computeVertexNormals();
    const tm = groundMat(tex); const terr = new THREE.Mesh(tg, tm); terr.receiveShadow = terr.castShadow = true; g.add(terr); st.disp.push(tg, tm);
    // small buildings
    const sd = new DataView(buf, sec[1][0], sec[1][1]); const ns = sec[1][1] / 10;
    const order = Array.from({ length: ns }, (_, k) => k).sort((p, q) => sd.getUint8(q * 10 + 4) * sd.getUint8(q * 10 + 5) - sd.getUint8(p * 10 + 4) * sd.getUint8(p * 10 + 5));
    if (ns) {
      const walls = new THREE.InstancedMesh(wallG, wallM, ns), roofs = new THREE.InstancedMesh(roofG, roofM, ns);
      const roofPrefix = new Uint32Array(ns + 1); let nr = 0;
      const m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), s = new THREE.Vector3(), p = new THREE.Vector3(), up = new THREE.Vector3(0, 1, 0), c = new THREE.Color();
      order.forEach((r, k) => {
        roofPrefix[k] = nr; const o = r * 10;
        const u = bx0 + sd.getUint16(o, true) / 16, v = bz0 + sd.getUint16(o + 2, true) / 16;
        const w = Math.max(sd.getUint8(o + 4) / 4, 2.5), d = Math.max(sd.getUint8(o + 5) / 4, 2.5), a = sd.getUint8(o + 6) / 255 * Math.PI, h = sd.getUint8(o + 7) / 4;
        const fb = sd.getUint8(o + 8), kind = fb & 15, flat = fb & 16, rv = sd.getUint8(o + 9) / 255, hk = (i * 92821 + j * 68917 + r) | 0;
        const ca = Math.cos(a), sa = Math.sin(a); let y = Infinity;
        for (const [x, z] of [[w / 2, d / 2], [-w / 2, d / 2], [w / 2, -d / 2], [-w / 2, -d / 2]]) y = Math.min(y, H(u + x * ca - z * sa, v + x * sa + z * ca));
        y -= 0.4;
        q.setFromAxisAngle(up, -a); walls.setMatrixAt(k, m4.compose(p.set(u, y, v), q, s.set(w, h + 0.4, d)));
        const wc = kind === 4 ? [0.78, 0.79, 0.80] : WALL[Math.floor(rv * 7.99)], tint = 0.92 + hash(hk) * 0.12;
        walls.setColorAt(k, c.setRGB(wc[0] * tint, wc[1] * tint, wc[2] * tint));
        if (!flat) {
          const along = w >= d, rh = Math.min(Math.min(w, d) * 0.42, 7);
          q.setFromAxisAngle(up, -a + (along ? 0 : Math.PI / 2));
          roofs.setMatrixAt(nr, m4.compose(p.set(u, y + h + 0.4, v), q, s.set(along ? w + 0.8 : d + 0.8, rh, along ? d + 0.8 : w + 0.8)));
          const rc = kind === 4 || kind === 5 ? ROOF[6] : ROOF[Math.floor(hash(hk * 7 + 3) * 7.99)]; roofs.setColorAt(nr, c.setRGB(rc[0], rc[1], rc[2])); nr++;
        }
      });
      roofPrefix[ns] = nr; roofs.count = nr;
      walls.castShadow = walls.receiveShadow = roofs.castShadow = roofs.receiveShadow = true;
      walls.computeBoundingSphere(); roofs.computeBoundingSphere(); g.add(walls, roofs); st.disp.push(walls, roofs);
      st.lods.push({ walls, roofs, roofPrefix, n: ns, R: 3600 });
    }
    // big footprints
    { const bd = new DataView(buf, sec[2][0], sec[2][1]); const nb = bd.getUint32(0, true); let o = 4; const pos2 = [], col2 = [];
      for (let b = 0; b < nb; b++) {
        const np = bd.getUint16(o, true), h = bd.getUint16(o + 2, true) / 10, kind = bd.getUint8(o + 4), flat = bd.getUint8(o + 5); o += 6;
        const pts = []; for (let k = 0; k < np; k++) { pts.push(new THREE.Vector2(bd.getFloat32(o, true), bd.getFloat32(o + 4, true))); o += 8; }
        let y = Infinity; for (const pt of pts) y = Math.min(y, H(pt.x, pt.y)); y -= 0.5; const top = y + h + 0.5;
        const hk = (i * 7919 + j * 104729 + b) | 0;
        const wc = kind === 4 ? [0.80, 0.81, 0.82] : kind === 3 ? [0.95, 0.93, 0.86] : WALL[Math.floor(hash(hk + 99) * 7.99)];
        const rc = flat ? (kind === 1 ? [0.62, 0.64, 0.66] : [0.70, 0.69, 0.66]) : ROOF[Math.floor(hash(hk) * 5.99)];
        for (let k = 0; k < np; k++) { const a = pts[k], c = pts[(k + 1) % np];
          pos2.push(a.x, y, a.y, c.x, y, c.y, a.x, top, a.y, a.x, top, a.y, c.x, y, c.y, c.x, top, c.y); for (let q = 0; q < 6; q++) col2.push(...wc); }
        if (THREE.ShapeUtils.isClockWise(pts)) pts.reverse();
        for (const t of THREE.ShapeUtils.triangulateShape(pts, [])) for (const ix of [t[0], t[2], t[1]]) { pos2.push(pts[ix].x, top, pts[ix].y); col2.push(...rc); }
      }
      if (pos2.length) { const bg = new THREE.BufferGeometry(); bg.setAttribute('position', new THREE.Float32BufferAttribute(pos2, 3)); bg.setAttribute('color', new THREE.Float32BufferAttribute(col2, 3)); bg.computeVertexNormals();
        const bm = new THREE.Mesh(bg, bigM); bm.castShadow = bm.receiveShadow = true; g.add(bm); st.disp.push(bg); } }
    // trees
    { const td = new DataView(buf, sec[3][0], sec[3][1]); const nt = sec[3][1] / 6;
      const kinds = [[], [], [], []]; for (let k = 0; k < nt; k++) kinds[Math.min(3, td.getUint8(k * 6 + 5))].push(k);
      const GREENS = [[0.20, 0.36, 0.15], [0.24, 0.40, 0.17], [0.17, 0.31, 0.14], [0.29, 0.43, 0.19], [0.22, 0.33, 0.13]];
      const m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), s = new THREE.Vector3(), p = new THREE.Vector3(), c = new THREE.Color(), up = new THREE.Vector3(0, 1, 0);
      kinds.forEach((list, kind) => {
        if (!list.length) return;
        const im = new THREE.InstancedMesh([crownG, coneG, palmG, teakG][kind], treeM, list.length), tr = new THREE.InstancedMesh(trunkG, trunkM, list.length);
        list.forEach((k, n2) => {
          const o = k * 6, u = bx0 + td.getUint16(o, true) / 16, v = bz0 + td.getUint16(o + 2, true) / 16, sz = td.getUint8(o + 4) / 100, y = H(u, v), r = hash((i * 31 + j) * 100003 + k);
          let cy;
          if (kind === 1) { s.set(2.6 * sz, 11 * sz, 2.6 * sz); cy = y + 2.5 * sz; }
          else if (kind === 2) { const rad = 3.2 * sz; s.set(rad, rad, rad); cy = y + 10 * sz; }
          else if (kind === 3) { const rad = 3.0 * sz; s.set(rad, rad, rad); cy = y + rad + 4 * sz; }
          else { const rad = (3.4 + r * 2.2) * sz; s.set(rad, rad, rad); cy = y + rad * 0.9 + 2.2 * sz; }
          q.setFromAxisAngle(up, r * 6.28); im.setMatrixAt(n2, m4.compose(p.set(u, cy, v), q, s));
          const gc = kind === 1 ? [0.14, 0.26, 0.15] : kind === 3 ? [0.30, 0.38, 0.17] : GREENS[Math.floor(r * 4.99)], t = 0.85 + hash(k * 3 + i) * 0.3;
          im.setColorAt(n2, c.setRGB(gc[0] * t, gc[1] * t, gc[2] * t));
          tr.setMatrixAt(n2, m4.compose(p.set(u, y - 0.2, v), q, s.set(sz * 2, (kind === 2 ? 10 : kind === 3 ? 4.5 : 3.2) * sz + 0.4, sz * 2)));
        });
        im.castShadow = im.receiveShadow = true; im.computeBoundingSphere(); tr.computeBoundingSphere(); g.add(im, tr); st.disp.push(im, tr);
        st.lods.push({ walls: im, n: list.length, R: 2600, tree: true }, { walls: tr, n: list.length, R: 600, tree: true });
      }); }
    // roads + rail
    { const rd = new DataView(buf, sec[4][0], sec[4][1]); const nrd = rd.getUint32(0, true); let o = 4; const L = [];
      for (let k = 0; k < nrd; k++) { const c = rd.getUint8(o), br = rd.getUint8(o + 1), np = rd.getUint16(o + 2, true); o += 4; const pts = [];
        for (let q = 0; q < np; q++) { pts.push([bx0 + rd.getUint16(o, true) / 16, bz0 + rd.getUint16(o + 2, true) / 16]); o += 4; } L.push({ c, br, pts }); }
      if (L.length) { const rg = ribbonGeo(L, 0.45, 30); const rm = new THREE.Mesh(rg, roadMat); rm.receiveShadow = true; g.add(rm); st.disp.push(rg); } }
    for (const l of st.lods) LODS.add(l);
    scene.add(g); const cm = COARSE_MESH.get(key); if (cm) cm.visible = false;
    st.status = 'ready';
  } catch (e) { console.warn('tile', key, e); st.status = 'error'; }
}
function unloadTile(key) {
  const st = TILES.get(key); if (!st) return;
  if (st.status === 'loading') { st.status = 'cancel'; return; }
  for (const l of st.lods) LODS.delete(l);
  scene.remove(st.group); for (const d of st.disp) d.dispose?.();
  TILES.delete(key); const cm = COARSE_MESH.get(key); if (cm) cm.visible = true;
}
const TILE_SET = new Set(meta.tiles.map(([i, j]) => tkey(i, j)));
let inflight = 0, lastTileCheck = 0;
function updateTiles(target, dist) {
  const R = Math.min(Math.max(dist * 1.3, 3500), 15000);
  const want = [];
  for (const [i, j] of meta.tiles) {
    const cx = X0 + (i + 0.5) * T, cz = Z0 + (j + 0.5) * T, d = Math.max(Math.hypot(cx - target.x, cz - target.z) - T * 0.7, 0);
    if (d < R && dist < 30000) want.push([d, i, j]);
  }
  want.sort((a, b) => a[0] - b[0]); const keep = new Set(want.slice(0, tileLimit()).map(([, i, j]) => tkey(i, j)));
  for (const k of [...TILES.keys()]) if (!keep.has(k)) unloadTile(k);
  for (const [, i, j] of want.slice(0, tileLimit())) {
    const k = tkey(i, j); if (TILES.has(k) || inflight >= 3) continue;
    inflight++; loadTile(i, j).finally(() => { inflight--; });
  }
  let ready = 0; for (const t of TILES.values()) if (t.status === 'ready') ready++;
  $('tstat').textContent = `ubin detail ${ready}/${keep.size}` + (inflight ? ` · memuat ${inflight}` : '');
}

// ------------------------------------------------------------------ global lines: traffic paths, trains
function readLines(buf) {
  const dv = new DataView(buf); const n = dv.getUint32(0, true); let o = 4; const out = [];
  for (let i = 0; i < n; i++) { const c = dv.getUint8(o), br = dv.getUint8(o + 1), np = dv.getUint16(o + 2, true); o += 4;
    const pts = []; for (let k = 0; k < np; k++) { pts.push([dv.getFloat32(o, true), dv.getFloat32(o + 4, true)]); o += 8; } out.push({ c, br, pts }); }
  return out;
}
const LINES = readLines(linesB);
function mkPath(L) { const cum = [0]; let x0 = Infinity, x1 = -Infinity, z0 = Infinity, z1 = -Infinity;
  for (let i = 0; i < L.pts.length; i++) { if (i) cum.push(cum[i - 1] + Math.hypot(L.pts[i][0] - L.pts[i - 1][0], L.pts[i][1] - L.pts[i - 1][1]));
    x0 = Math.min(x0, L.pts[i][0]); x1 = Math.max(x1, L.pts[i][0]); z0 = Math.min(z0, L.pts[i][1]); z1 = Math.max(z1, L.pts[i][1]); }
  return { pts: L.pts, cum, len: cum[cum.length - 1], c: L.c, bb: [x0, z0, x1, z1] }; }
function at(path, d, out) {
  d = Math.max(0, Math.min(path.len - 0.01, d)); let lo = 1, hi = path.cum.length - 1;
  while (lo < hi) { const m = (lo + hi) >> 1; if (path.cum[m] < d) lo = m + 1; else hi = m; }
  const a = path.pts[lo - 1], b = path.pts[lo], t = (d - path.cum[lo - 1]) / (path.cum[lo] - path.cum[lo - 1] || 1);
  out[0] = a[0] + (b[0] - a[0]) * t; out[1] = a[1] + (b[1] - a[1]) * t; out[2] = Math.atan2(b[1] - a[1], b[0] - a[0]); return out;
}
const carPaths = LINES.filter((l) => l.c <= 2).map(mkPath).filter((p) => p.len > 200);
const traffic = new THREE.Group(); scene.add(traffic);
const VEH = []; const NCAR = 2600;
const cars = new THREE.InstancedMesh((() => { const g = new THREE.BoxGeometry(4.4, 1.6, 1.9); g.translate(0, 0.8, 0); return g; })(), new THREE.MeshStandardMaterial({ roughness: 0.4, metalness: 0.2 }), NCAR);
{ const CC = [0xf2f2ef, 0x1d1f22, 0x9aa1a8, 0xb3261e, 0x2c4f8c, 0xe8e2d0, 0x3d6b4a, 0xf0c419]; const c = new THREE.Color();
  for (let i = 0; i < NCAR; i++) { const moto = hash(i * 13 + 1) < 0.55;
    VEH.push({ p: -1, d: hash(i * 3 + 2) * 1e6, sp: (moto ? 11 : 9) + hash(i) * 6, dir: hash(i * 5) < 0.5 ? 1 : -1, moto, lane: 1.5 + hash(i * 11) * 2.2 });
    cars.setColorAt(i, c.set(moto ? 0x2b2b2b : CC[Math.floor(hash(i * 17) * 7.99)])); }
  cars.frustumCulled = false; traffic.add(cars); }
let nearPaths = [];
function refreshNearPaths(t) {
  nearPaths = []; const R = 6000;
  carPaths.forEach((p, k) => { const [x0, z0, x1, z1] = p.bb; if (t.x > x0 - R && t.x < x1 + R && t.z > z0 - R && t.z < z1 + R) nearPaths.push(k); });
  const w = nearPaths.map((k) => carPaths[k].len * [4, 3, 2][carPaths[k].c]); const tot = w.reduce((a, b) => a + b, 0);
  VEH.forEach((v, i) => { if (v.p >= 0 && nearPaths.includes(v.p)) return; if (!nearPaths.length) { v.p = -1; return; }
    let x = hash(i * 7 + 5 + Math.floor(performance.now() / 997)) * tot, pick = nearPaths[0]; for (let k = 0; k < nearPaths.length; k++) { x -= w[k]; if (x <= 0) { pick = nearPaths[k]; break; } } v.p = pick; });
}
const trainPath = (() => {
  const segs = LINES.filter((l) => l.c === 9).map((l) => l.pts.slice()); if (!segs.length) return null;
  segs.sort((a, b) => b.length - a.length); let chain = segs.shift(), grew = true;
  const near = (p, q) => Math.hypot(p[0] - q[0], p[1] - q[1]) < 30;
  while (grew) { grew = false; for (let i = 0; i < segs.length; i++) { const s = segs[i];
    if (near(chain[chain.length - 1], s[0])) chain = chain.concat(s.slice(1)); else if (near(chain[chain.length - 1], s[s.length - 1])) chain = chain.concat(s.slice(0, -1).reverse());
    else if (near(chain[0], s[s.length - 1])) chain = s.slice(0, -1).concat(chain); else if (near(chain[0], s[0])) chain = s.slice(1).reverse().concat(chain); else continue;
    segs.splice(i, 1); grew = true; break; } }
  return mkPath({ pts: chain, c: 9 });
})();
const TRAINS = [];
if (trainPath) { const g = new THREE.BoxGeometry(19.5, 3.6, 2.9); g.translate(0, 1.8, 0);
  for (const [k, colr] of [[0, 0xe9edf0], [1, 0xd8dde0], [2, 0x3a64a8]]) { const m = new THREE.InstancedMesh(g, new THREE.MeshStandardMaterial({ color: colr, roughness: 0.4, metalness: 0.3 }), 8);
    m.castShadow = true; m.frustumCulled = false; traffic.add(m); TRAINS.push({ m, n: 8, d: trainPath.len * [0.1, 0.55, 0.8][k], dir: k === 1 ? -1 : 1, sp: [22, 19, 25][k] }); } }

// ------------------------------------------------------------------ aircraft (live ADS-B)
const planeGeo = (() => { const parts = [];
  const f = new THREE.CylinderGeometry(1.9, 1.9, 36, 8); f.rotateZ(Math.PI / 2); parts.push(f);
  const w = new THREE.BoxGeometry(8, 0.5, 34); parts.push(w); const t = new THREE.BoxGeometry(5, 7, 0.6); t.translate(-16, 4, 0); parts.push(t);
  const s = new THREE.BoxGeometry(4, 0.4, 12); s.translate(-16, 1, 0); parts.push(s);
  const pos = []; for (const p of parts) { const q = p.toNonIndexed(); pos.push(...q.attributes.position.array); }
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.computeVertexNormals(); return g; })();
const planeMat = new THREE.MeshStandardMaterial({ color: 0xf4f6f8, roughness: 0.35, metalness: 0.2, emissive: 0x000000 });
const PLANES = new Map(); const planeG = new THREE.Group(); scene.add(planeG);
function setAircraft(list, at_) {
  const seen = new Set();
  for (const a of list) {
    if (a.lat == null || a.lon == null) continue; const id = a.hex; seen.add(id);
    const [x, z] = ll2xz(a.lat, a.lon); const alt = a.alt_baro === 'ground' ? null : (a.alt_geom ?? a.alt_baro);
    let p = PLANES.get(id);
    if (!p) { const m = new THREE.Mesh(planeGeo, planeMat); m.castShadow = true; planeG.add(m); const el = document.createElement('div'); el.className = 'lbl3 f'; $('labels').appendChild(el);
      p = { m, el }; PLANES.set(id, p); }
    p.x = x; p.z = z; p.t = at_; p.y = alt == null ? null : alt * 0.3048; p.trk = (a.track ?? a.true_heading ?? 0) * Math.PI / 180; p.gs = (a.gs ?? 0) * 0.514444;
    p.call = (a.flight || a.r || a.hex || '').trim(); p.typ = a.t || ''; p.el.textContent = `${p.call}${p.typ ? ' · ' + p.typ : ''}${alt != null ? ' · ' + Math.round(alt / 100) * 100 + ' ft' : ''}`;
  }
  for (const [id, p] of PLANES) if (!seen.has(id)) { planeG.remove(p.m); p.el.remove(); PLANES.delete(id); }
}

// ------------------------------------------------------------------ sprites: plume, lava, clouds, rain, quakes
function puffTex(r, g, b) { const c = document.createElement('canvas'); c.width = c.height = 128; const x = c.getContext('2d');
  for (let i = 0; i < 14; i++) { const px = 64 + (hash(i * 3 + r) - 0.5) * 50, py = 64 + (hash(i * 5 + g) - 0.5) * 40, rr = 22 + hash(i * 7) * 22;
    const gr = x.createRadialGradient(px, py, 0, px, py, rr); gr.addColorStop(0, `rgba(${r},${g},${b},0.55)`); gr.addColorStop(1, `rgba(${r},${g},${b},0)`); x.fillStyle = gr; x.beginPath(); x.arc(px, py, rr, 0, 7); x.fill(); }
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; return t; }
const plumeTex = puffTex(236, 234, 228), cloudTex = puffTex(255, 255, 255);
const plume = new THREE.Group(); scene.add(plume); const PL = [];
for (let i = 0; i < 56; i++) { const sp = new THREE.Sprite(new THREE.SpriteMaterial({ map: plumeTex, transparent: true, depthWrite: false })); plume.add(sp); PL.push({ sp, t: i / 56 }); }
const glowTex = (() => { const c = document.createElement('canvas'); c.width = c.height = 64; const x = c.getContext('2d'); const g = x.createRadialGradient(32, 32, 0, 32, 32, 32); g.addColorStop(0, 'rgba(255,160,60,1)'); g.addColorStop(0.3, 'rgba(255,80,20,.6)'); g.addColorStop(1, 'rgba(255,40,0,0)'); x.fillStyle = g; x.fillRect(0, 0, 64, 64); return new THREE.CanvasTexture(c); })();
const lava = new THREE.Group(); scene.add(lava);
for (let i = 0; i < 26; i++) { const t = i / 25, x = -1500 * t + Math.sin(t * 9) * 60, z = 2300 * t;   // south-west flank (Bebeng / Krasak)
  const sp = new THREE.Sprite(new THREE.SpriteMaterial({ map: glowTex, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, opacity: 0 }));
  sp.position.set(x, H(x, z) + 12, z); const s = 120 * (1 - t * 0.7); sp.scale.set(s, s, 1); lava.add(sp); }
const crater = new THREE.Sprite(new THREE.SpriteMaterial({ map: glowTex, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, opacity: 0 }));
crater.position.set(0, 2935, 0); crater.scale.set(420, 420, 1); lava.add(crater);
const clouds = new THREE.Group(); scene.add(clouds); const CL = [];
for (let i = 0; i < 90; i++) { const g = new THREE.Group(); const k = 4 + Math.floor(hash(i * 9) * 5); const sz = 300 + hash(i * 4) * 500;
  for (let j = 0; j < k; j++) { const sp = new THREE.Sprite(new THREE.SpriteMaterial({ map: cloudTex, transparent: true, depthWrite: false }));
    sp.position.set((hash(i * 31 + j) - 0.5) * sz * 1.6, (hash(i * 17 + j) - 0.3) * sz * 0.35, (hash(i * 13 + j) - 0.5) * sz * 0.9);
    const s = sz * (0.7 + hash(i * 7 + j) * 0.6); sp.scale.set(s, s * 0.75, 1); g.add(sp); }
  g.position.set(X0 + hash(i * 3) * WX, 1600 + hash(i * 6) * 2400, Z0 + hash(i * 5 + 1) * WZ); g.userData.r = hash(i * 23); clouds.add(g); CL.push(g); }
const RAIN_N = 12000; const rainGeo = new THREE.BufferGeometry(); rainGeo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(RAIN_N * 6), 3));
const rainLines = new THREE.LineSegments(rainGeo, new THREE.LineBasicMaterial({ color: 0xaab8c4, transparent: true, opacity: 0.45 })); rainLines.frustumCulled = false; scene.add(rainLines);
const RDROP = Array.from({ length: RAIN_N }, (_, i) => [hash(i * 3) - 0.5, hash(i * 7 + 1), hash(i * 11 + 2) - 0.5]);
const quakeG = new THREE.Group(); scene.add(quakeG); const QUAKES = [];
function setQuakes(list) {
  for (const q of QUAKES) { quakeG.remove(q.m); q.el.remove(); } QUAKES.length = 0;
  for (const e of list.slice(0, 12)) {
    const [x, z] = ll2xz(e.lat, e.lon);
    const m = new THREE.Mesh(new THREE.RingGeometry(0.92, 1, 64), new THREE.MeshBasicMaterial({ color: 0xff7a55, transparent: true, depthWrite: false, side: THREE.DoubleSide, blending: THREE.AdditiveBlending }));
    m.rotation.x = -Math.PI / 2; const y = maskAt(x, z) === 1 ? H(x, z) + 30 : BASE + 4; m.position.set(x, y, z); quakeG.add(m);
    const el = document.createElement('div'); el.className = 'lbl3 q'; el.textContent = 'M' + e.mag.toFixed(1); const sm = document.createElement('small'); sm.textContent = e.place; el.appendChild(sm); $('labels').appendChild(el);
    QUAKES.push({ m, el, x, z, y, mag: e.mag, age: e.ageH });
  }
}

// ------------------------------------------------------------------ labels
const ALL_L = [];
for (const l of meta.labels) ALL_L.push({ n: l.n, s: l.s, x: l.x, z: l.z, minor: l.r });
for (const p of meta.places) if (p.p !== 'village') ALL_L.push({ n: p.n, s: '', x: p.x, z: p.z, minor: 2 }); else ALL_L.push({ n: p.n, s: '', x: p.x, z: p.z, minor: 3 });
ALL_L.sort((a, b) => a.minor - b.minor);
for (const l of ALL_L) { const e = document.createElement('div'); e.className = 'lbl3' + (l.minor >= 2 ? ' v' : ''); e.textContent = l.n;
  if (l.s) { const sm = document.createElement('small'); sm.textContent = l.s; e.appendChild(sm); } e.style.display = 'none'; $('labels').appendChild(e); l.el = e; }
let showLabels = true;

// ------------------------------------------------------------------ minimap
const mcv = $('mcv'), mx = mcv.getContext('2d');
const miniBg = document.createElement('canvas'); miniBg.width = mcv.width; miniBg.height = mcv.height;
{ const b = miniBg.getContext('2d'); b.fillStyle = '#1b2428'; b.fillRect(0, 0, mcv.width, mcv.height); b.filter = 'saturate(0.7) brightness(0.85)'; b.drawImage(groundImg, 0, 0, mcv.width, mcv.height); b.filter = 'none'; }
const toMini = (x, z) => [(x - X0) / WX * mcv.width, (z - Z0) / WZ * mcv.height];

// ------------------------------------------------------------------ camera helpers, tour
const lab = (n) => meta.labels.find((l) => l.n === n);
const STOP_DEF = [
  ['Puncak Merapi', 9000, Math.PI, 1.05, 'Gunung api teraktif di Indonesia. Status dan asap memakai data MAGMA dan angin langsung.'],
  ['Kaliurang', 4200, Math.PI, 0.92, 'Kota peristirahatan di ±900 m, di bawah hutan Taman Nasional Gunung Merapi.'],
  ['Candi Prambanan', 2200, Math.PI * 0.8, 0.9, 'Kompleks candi Hindu abad ke-9 di dataran timur Sleman.'],
  ['Tugu Yogyakarta', 1600, Math.PI, 0.82, 'Titik pada sumbu filosofi Merapi – Tugu – Kraton – Laut Selatan.'],
  ['Kraton Yogyakarta', 1800, Math.PI * 0.15, 0.85, 'Pusat kota lama. Dari sini garis lurus ke utara menuju Merapi.'],
  ['Makam Imogiri', 3200, Math.PI * 1.1, 0.95, 'Perbukitan selatan Bantul: makam raja-raja Mataram.'],
  ['Pantai Parangtritis', 5000, Math.PI * 0.05, 1.0, 'Gumuk pasir dan ombak Samudra Hindia. Tinggi ombak dari data laut langsung.'],
  ['Gunung Api Purba Nglanggeran', 3500, Math.PI * 0.9, 0.95, 'Gunung api purba di tepi plato Gunungkidul.'],
  ['Pantai Indrayanti', 4000, Math.PI * 0.1, 1.0, 'Pantai karst Gunung Sewu di selatan Gunungkidul.'],
  ['Bandara YIA', 5000, Math.PI * 1.25, 1.0, 'Bandara baru di pantai Kulon Progo. Pesawat dari data ADS-B langsung.'],
  ['Puncak Suroloyo', 6000, Math.PI * 0.7, 1.0, 'Puncak Pegunungan Menoreh di barat laut provinsi.'],
];
const STOPS = STOP_DEF.map(([n, dist, az, pol, d]) => { const l = lab(n); return l && { x: l.x, z: l.z, dist, az, pol, t: n, d }; }).filter(Boolean);
const camDist = () => cam === persp ? cam.position.distanceTo(controls.target) : FRUST / ortho.zoom / Math.tan(persp.fov * Math.PI / 360);
const azimuth = () => controls.getAzimuthalAngle();
function placeCamera(x, z, dist, az, pol) {
  controls.target.set(x, H(x, z), z); const off = new THREE.Vector3().setFromSphericalCoords(dist, pol, az);
  persp.position.copy(controls.target).add(off); ortho.position.copy(controls.target).add(off.clone().setLength(60000));
  ortho.zoom = FRUST / (dist * Math.tan(persp.fov * Math.PI / 360)); ortho.updateProjectionMatrix(); persp.lookAt(controls.target); ortho.lookAt(controls.target);
}
let fly = null, tour = null;
function flyTo(s, dur = 3.2) { const from = { x: controls.target.x, z: controls.target.z, dist: camDist(), az: azimuth(), pol: controls.getPolarAngle() };
  let daz = s.az - from.az; daz = Math.atan2(Math.sin(daz), Math.cos(daz)); fly = { from, to: { ...s, az: from.az + daz }, t: 0, dur }; }
function caption(s) { const c = $('cap'); c.querySelector('b').textContent = s.t; c.querySelector('span').textContent = s.d; c.classList.add('on'); clearTimeout(caption.k); caption.k = setTimeout(() => c.classList.remove('on'), 6500); }
function goStop(i) { const s = STOPS[i]; if (!s) return; const far = Math.hypot(s.x - controls.target.x, s.z - controls.target.z);
  flyTo(s, Math.min(7, 2.5 + far / 9000)); caption(s); document.querySelectorAll('#tour button').forEach((b) => b.classList.toggle('on', +b.dataset.s === i)); }
$('tour').innerHTML = ['Merapi', 'Prambanan', 'Kraton', 'Parangtritis', 'Gunungkidul', 'YIA'].map((t, k) => {
  const idx = STOPS.findIndex((s) => s.t.includes(t) || (t === 'Merapi' && s.t === 'Puncak Merapi') || (t === 'Gunungkidul' && s.t === 'Pantai Indrayanti'));
  return idx >= 0 ? `<button data-s="${idx}"${k === 0 ? ' class="on"' : ''}>${t}</button>` : ''; }).join('');
$('tour').addEventListener('click', (e) => { const b = e.target.closest('button'); if (!b) return; stopTour(); goStop(+b.dataset.s); });
function stopTour() { tour = null; $('tourBtn').textContent = '▶ Tur Merapi → Samudra Hindia'; }
$('tourBtn').onclick = () => { if (tour) return stopTour(); tour = { i: 0, wait: 0 }; $('tourBtn').textContent = '■ Hentikan tur'; goStop(0); };

// ------------------------------------------------------------------ time, weather state
let minutes = 0, playing = false, liveTime = true, wxMode = 'live';
const LIVE = { wx: null, merapi: null, quakes: [], marine: null };
const setClock = () => { const h = Math.floor(minutes / 60) % 24, m = Math.floor(minutes % 60);
  const part = h < 4 ? 'DINI HARI' : h < 11 ? 'PAGI' : h < 15 ? 'SIANG' : h < 18 ? 'SORE' : 'MALAM';
  $('clock').innerHTML = `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}<small>${part} · WIB</small>`; $('tod').value = minutes; };
const wib = () => { const d = new Date(); return ((d.getUTCHours() + 7) % 24) * 60 + d.getUTCMinutes() + d.getUTCSeconds() / 60; };
minutes = wib();
$('tod').oninput = () => { minutes = +$('tod').value; liveTime = false; $('liveT').classList.remove('on'); setClock(); };
$('play').onclick = () => { playing = !playing; $('play').innerHTML = playing ? '<svg viewBox="0 0 16 16"><path d="M4 2h3v12H4zM9 2h3v12H9z" fill="currentColor"/></svg>' : '<svg viewBox="0 0 16 16"><path d="M4 2l10 6-10 6z" fill="currentColor"/></svg>'; if (playing) { liveTime = false; $('liveT').classList.remove('on'); } };
$('liveT').onclick = () => { liveTime = !liveTime; $('liveT').classList.toggle('on', liveTime); if (liveTime) { playing = false; } };
$('wx').addEventListener('click', (e) => { const b = e.target.closest('button'); if (!b) return; wxMode = b.dataset.w; document.querySelectorAll('#wx button').forEach((x) => x.classList.toggle('on', x === b)); });
function sunDir(min) {
  const now = new Date(); const doy = Math.floor((now - new Date(now.getFullYear(), 0, 0)) / 864e5);
  const decl = -23.44 * Math.cos(2 * Math.PI / 365 * (doy + 10)) * Math.PI / 180, lat = -7.8 * Math.PI / 180, ha = ((min / 60) - 11.62) * 15 * Math.PI / 180;
  const el = Math.asin(Math.sin(lat) * Math.sin(decl) + Math.cos(lat) * Math.cos(decl) * Math.cos(ha));
  const az = Math.atan2(-Math.sin(ha), Math.tan(decl) * Math.cos(lat) - Math.sin(lat) * Math.cos(ha));
  return { el, v: new THREE.Vector3(Math.cos(el) * Math.sin(az), Math.sin(el), -Math.cos(el) * Math.cos(az)).normalize() };
}
// rain intensity (mm/h) at a world point from live grid
function liveRainAt(x, z) {
  const W = LIVE.wx; if (!W) return 0; let num = 0, den = 0;
  for (const p of W.points) { const d2 = (p.x - x) ** 2 + (p.z - z) ** 2 + 4e6; const w = 1 / d2; num += w * p.rain; den += w; }
  return num / den;
}

// ------------------------------------------------------------------ UI toggles
$('proj').onclick = () => { const d = camDist(), az = azimuth(), pol = controls.getPolarAngle(), t = controls.target.clone();
  cam = cam === persp ? ortho : persp; controls.object = cam; placeCamera(t.x, t.z, d, az, pol); controls.update(); $('proj').textContent = cam === persp ? '◇ Persp' : '▣ Ortho'; };
let cel = false; const realMats = new Map();
$('style').onclick = () => { cel = !cel; $('style').textContent = cel ? '✎ Ilustrasi' : '✦ Realism'; $('style').classList.toggle('on', cel);
  const grad = new THREE.DataTexture(new Uint8Array([90, 170, 255]), 3, 1, THREE.RedFormat); grad.minFilter = grad.magFilter = THREE.NearestFilter; grad.needsUpdate = true;
  scene.traverse((o) => { if (!o.isMesh || Array.isArray(o.material)) return;
    if (cel) { if (!o.material.isMeshStandardMaterial || realMats.has(o)) return; realMats.set(o, o.material); const m = o.material;
      o.material = new THREE.MeshToonMaterial({ color: m.color, map: m.map, vertexColors: m.vertexColors, gradientMap: grad, side: m.side }); }
    else if (realMats.has(o)) { o.material.dispose(); o.material = realMats.get(o); } });
  if (!cel) realMats.clear(); renderer.toneMapping = cel ? THREE.NeutralToneMapping : THREE.AgXToneMapping; };
const tg = (id, fn) => { $(id).onclick = () => { const on = !$(id).classList.contains('on'); $(id).classList.toggle('on', on); fn(on); }; };
tg('tLabels', (on) => { showLabels = on; if (!on) ALL_L.forEach((l) => (l.el.style.display = 'none')); });
tg('tTraffic', (on) => { traffic.visible = on; planeG.visible = on; if (!on) PLANES.forEach((p) => (p.el.style.display = 'none')); });
tg('tPlume', (on) => { plume.visible = on; });
tg('tTrees', (on) => { for (const t of TILES.values()) t.group?.children.forEach((c) => { if (c.material === treeM || c.material === trunkM) c.visible = on; }); treesOn = on; });
tg('tQuake', (on) => { quakeG.visible = on; if (!on) QUAKES.forEach((q) => (q.el.style.display = 'none')); });
let treesOn = true;
$('collapse').onclick = () => { $('dock').classList.toggle('min'); $('collapse').style.transform = $('dock').classList.contains('min') ? 'rotate(180deg)' : ''; };
const rot90 = (dir) => flyTo({ x: controls.target.x, z: controls.target.z, dist: camDist(), az: azimuth() + dir * Math.PI / 2, pol: controls.getPolarAngle() }, 0.8);
$('rotL').onclick = () => rot90(1); $('rotR').onclick = () => rot90(-1);
const zoomBy = (f) => flyTo({ x: controls.target.x, z: controls.target.z, dist: camDist() * f, az: azimuth(), pol: controls.getPolarAngle() }, 0.6);
$('zin').onclick = () => zoomBy(0.6); $('zout').onclick = () => zoomBy(1.6);
$('compass').onclick = () => flyTo({ x: controls.target.x, z: controls.target.z, dist: camDist(), az: 0, pol: controls.getPolarAngle() }, 1);
mcv.addEventListener('click', (e) => { const r = mcv.getBoundingClientRect(); flyTo({ x: X0 + (e.clientX - r.left) / r.width * WX, z: Z0 + (e.clientY - r.top) / r.height * WZ, dist: Math.min(camDist(), 12000), az: azimuth(), pol: controls.getPolarAngle() }, 2); });
const keys = new Set();
addEventListener('keydown', (e) => { if (e.target.tagName === 'INPUT') return; const k = e.key.toLowerCase();
  if (k === 'q') rot90(1); else if (k === 'e') rot90(-1); else if (k === 'c') $('style').click(); else if (k === 'n') $('compass').click(); else keys.add(k); });
addEventListener('keyup', (e) => keys.delete(e.key.toLowerCase()));
controls.addEventListener('start', () => { fly = null; if (tour) stopTour(); });
const ray = new THREE.Raycaster(), ndc = new THREE.Vector2();
renderer.domElement.addEventListener('pointermove', (e) => {
  ndc.set(e.clientX / innerWidth * 2 - 1, -e.clientY / innerHeight * 2 + 1); ray.setFromCamera(ndc, cam);
  const o = ray.ray.origin, d = ray.ray.direction; let t = cam === ortho ? Math.max(0, (o.y - 3200) / -d.y) : 0, hit = null;
  for (let i = 0; i < 800 && t < 500000; i++) { const x = o.x + d.x * t, y = o.y + d.y * t, z = o.z + d.z * t, m = maskAt(x, z), hh = m === 1 ? H(x, z) : m === 2 ? 0 : BASE;
    if (y <= hh) { hit = [x, z]; break; } t += Math.max(4, (y - hh) * 0.6); }
  if (hit) { const [la, lo] = xz2ll(hit[0], hit[1]); $('cur').textContent = `${la.toFixed(5)}°, ${lo.toFixed(5)}°`; $('elev').textContent = maskAt(hit[0], hit[1]) === 1 ? `${Math.round(H(hit[0], hit[1]))} m dpl` : '—'; }
});
$('v-eq').addEventListener('click', (e) => { const r = e.target.closest('[data-x]'); if (!r) return; flyTo({ x: +r.dataset.x, z: +r.dataset.z, dist: 40000, az: azimuth(), pol: 0.9 }, 3); });

// ------------------------------------------------------------------ frame loop
const clock = new THREE.Clock(); const tmp = [0, 0, 0]; const m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), sc = new THREE.Vector3(), ps = new THREE.Vector3(), Y = new THREE.Vector3(0, 1, 0), v3 = new THREE.Vector3();
const skyDay = new THREE.Color(0x8fb4cc), skyDusk = new THREE.Color(0xe39a6b), skyNight = new THREE.Color(0x0e1820), skyStorm = new THREE.Color(0x4a565e), WHITE = new THREE.Color(0xffffff), FLASH = new THREE.Color(0xd8e4ff), DUSKC = new THREE.Color(0xffb27a);
scene.background = new THREE.Color(); scene.fog = new THREE.Fog(0x8fb4cc, 20000, 200000);
let wxLevel = 0, flash = 0, fpsAcc = 0, fpsN = 0, lastNear = 0;
const mpp = () => cam === persp ? 2 * camDist() * Math.tan(persp.fov * Math.PI / 360) / innerHeight : 2 * FRUST / ortho.zoom / innerHeight;
function frame() {
  const dt = Math.min(clock.getDelta(), 0.1), Tm = clock.elapsedTime; timeU.value = Tm;
  fpsAcc += dt; fpsN++; if (fpsAcc > 2) { const fps = fpsN / fpsAcc; fpsAcc = 0; fpsN = 0; if (fps < 28) lodScale = Math.max(0.35, lodScale * 0.8); else if (fps > 52) lodScale = Math.min(1.3, lodScale * 1.1); }
  if (liveTime) minutes = wib(); else if (playing) minutes = (minutes + dt * 12) % 1440; setClock();
  if (fly) { fly.t += dt / fly.dur; const k = fly.t >= 1 ? 1 : 0.5 - 0.5 * Math.cos(Math.PI * fly.t), a = fly.from, b = fly.to, L = (x, y) => x + (y - x) * k;
    const hop = Math.sin(Math.PI * k) * Math.min(1.5, Math.hypot(b.x - a.x, b.z - a.z) / 8000) * 0.7;
    placeCamera(L(a.x, b.x), L(a.z, b.z), Math.exp(L(Math.log(a.dist), Math.log(b.dist))) * (1 + hop), L(a.az, b.az), L(a.pol, b.pol));
    if (fly.t >= 1) { fly = null; if (tour) tour.wait = 3.5; } }
  else if (tour) { tour.wait -= dt; if (tour.wait <= 0) { tour.i++; if (tour.i >= STOPS.length) stopTour(); else goStop(tour.i); if (tour) tour.wait = 99; } }
  if (keys.size) { const d = camDist() * dt * 0.8, az = azimuth(); const f = new THREE.Vector3(-Math.sin(az), 0, -Math.cos(az)), r = new THREE.Vector3(Math.cos(az), 0, -Math.sin(az)), mv = new THREE.Vector3();
    if (keys.has('w') || keys.has('arrowup')) mv.add(f); if (keys.has('s') || keys.has('arrowdown')) mv.sub(f); if (keys.has('d') || keys.has('arrowright')) mv.add(r); if (keys.has('a') || keys.has('arrowleft')) mv.sub(r);
    if (mv.lengthSq()) { mv.setLength(d); controls.target.add(mv); cam.position.add(mv); } }
  controls.target.x = Math.min(Math.max(controls.target.x, X0), X1); controls.target.z = Math.min(Math.max(controls.target.z, Z0), Z1);
  controls.update();
  const dist = camDist(); persp.near = Math.max(2, dist * 0.004); persp.far = Math.max(120000, dist * 12); persp.updateProjectionMatrix();
  if (Tm - lastTileCheck > 0.4) { lastTileCheck = Tm; updateTiles(controls.target, dist); }
  if (Tm - lastNear > 2) { lastNear = Tm; refreshNearPaths(controls.target); }

  // ---- weather: live (Open-Meteo) or manual
  const W = LIVE.wx;
  let target, cloudCover, windDir = 90, windSp = 3, storm = false;
  if (wxMode === 'live' && W) { const r = liveRainAt(controls.target.x, controls.target.z); target = r > 4 ? 2 : r > 0.1 ? Math.min(1, 0.4 + r / 3) : 0;
    cloudCover = W.cloud / 100; windDir = W.windDir; windSp = W.wind / 3.6; storm = W.thunder; }
  else { target = { live: 0, cerah: 0, hujan: 1, badai: 2 }[wxMode]; cloudCover = [0.25, 0.8, 1][Math.round(target)]; storm = target >= 2; }
  wxLevel += (target - wxLevel) * Math.min(1, dt * 1.2);
  const rain = Math.max(0, Math.min(1, wxLevel)); rainU.value = rain;
  const s = sunDir(minutes), el = s.el, day = THREE.MathUtils.smoothstep(el, -0.1, 0.12), dusk = Math.max(0, 1 - Math.abs(el - 0.05) / 0.2) * (1 - rain * 0.7);
  night.value = 1 - THREE.MathUtils.smoothstep(el, -0.12, 0.04);
  const sky = scene.background; sky.copy(skyNight).lerp(skyDay, day).lerp(skyDusk, dusk * 0.6).lerp(skyStorm, Math.max(rain, cloudCover * 0.5) * 0.75 * (0.3 + 0.7 * day));
  if ((storm || wxLevel > 1.2) && hash(Math.floor(Tm * 10)) < dt * 0.6) flash = 1; flash = Math.max(0, flash - dt * 3.5); sky.lerp(FLASH, flash * 0.6);
  scene.fog.color.copy(sky); scene.fog.near = dist * (2.4 - rain * 1.4); scene.fog.far = dist * (10 - rain * 5) + 12000;
  sun.color.setHSL(0.09 - 0.03 * dusk, 0.25 + 0.5 * dusk, 0.62 + 0.25 * day);
  sun.intensity = (el > -0.02 ? 3.2 * THREE.MathUtils.smoothstep(el, -0.02, 0.25) : 0.12) * (1 - rain * 0.6) * (1 - cloudCover * 0.35) + flash * 2;
  hemi.intensity = 0.07 + 0.9 * day * (1 - rain * 0.3) + flash; hemi.color.copy(sky).lerp(WHITE, 0.4);
  renderer.toneMappingExposure = 1.0 + night.value * 0.1;
  const sd = el > -0.02 ? s.v : v3.set(0.3, 0.8, 0.4).normalize();
  const ext = Math.min(Math.max(dist * 0.9, 600), 20000);
  sun.target.position.copy(controls.target); sun.position.copy(controls.target).addScaledVector(sd, 40000);
  const sc2 = sun.shadow.camera; sc2.left = -ext; sc2.right = ext; sc2.top = ext; sc2.bottom = -ext; sc2.near = 1000; sc2.far = 90000; sc2.updateProjectionMatrix();
  if (LIVE.marine) waveU.value = Math.min(2.5, LIVE.marine.wave);

  // ---- traffic, trains, aircraft
  if (traffic.visible) {
    const vis = dist < 9000; cars.visible = vis;
    if (vis) { const density = 0.35 + 0.65 * (minutes > 360 && minutes < 1320 ? 1 : 0.3);
      for (let i = 0; i < VEH.length; i++) { const c = VEH[i];
        if (c.p < 0 || hash(i * 19) > density) { cars.setMatrixAt(i, m4.makeScale(0, 0, 0)); continue; }
        const p = carPaths[c.p]; c.d += c.sp * dt * c.dir * (1 - rain * 0.3);
        let dd = ((c.d % (2 * p.len)) + 2 * p.len) % (2 * p.len); const back = dd > p.len; if (back) dd = 2 * p.len - dd;
        at(p, dd, tmp); const ang = tmp[2] + (back ? Math.PI : 0), side = c.lane * (p.c <= 1 ? 1.6 : 1);
        const x = tmp[0] + Math.sin(ang) * -side, z = tmp[1] + Math.cos(ang) * side; q.setFromAxisAngle(Y, -ang);
        cars.setMatrixAt(i, m4.compose(ps.set(x, H(x, z) + 0.45, z), q, c.moto ? sc.set(0.45, 0.8, 0.4) : sc.set(1, 1, 1))); }
      cars.instanceMatrix.needsUpdate = true; }
    if (trainPath) for (const tr of TRAINS) { tr.d += tr.sp * dt * tr.dir; const L = trainPath.len;
      let base = ((tr.d % (2 * L)) + 2 * L) % (2 * L); const back = base > L; if (back) base = 2 * L - base;
      for (let k = 0; k < tr.n; k++) { at(trainPath, base - (back ? -1 : 1) * k * 20.5, tmp); q.setFromAxisAngle(Y, -tmp[2]);
        tr.m.setMatrixAt(k, m4.compose(ps.set(tmp[0], H(tmp[0], tmp[1]) + 1.1, tmp[1]), q, sc.set(1, 1, 1))); }
      tr.m.instanceMatrix.needsUpdate = true; }
  }
  const now = Date.now();
  for (const p of PLANES.values()) {   // dead-reckon from the last ADS-B position
    const age = Math.min((now - p.t) / 1000, 60), x = p.x + Math.sin(p.trk) * p.gs * age, z = p.z - Math.cos(p.trk) * p.gs * age;
    const y = p.y == null ? (maskAt(x, z) === 1 ? H(x, z) : 0) + 2 : Math.max(p.y, (maskAt(x, z) === 1 ? H(x, z) : 0) + 20);
    p.m.position.set(x, y, z); p.m.rotation.set(0, Math.PI / 2 - p.trk, 0); const s_ = Math.max(1, dist / 5000); p.m.scale.setScalar(s_); p.sx = x; p.sy = y; p.sz = z;
  }
  planeMat.emissive.setScalar(night.value * 0.25);

  // ---- Merapi plume: height from VONA when recent, vigour from activity level, drift from live wind
  if (plume.visible) {
    const mer = LIVE.merapi, lvl = mer?.level ?? 3, ash = mer?.ashTopM && mer.vonaAgeH < 12 ? mer.ashTopM : null;
    const rise = ash ? Math.max(400, ash - 2930) : 700 + lvl * 300, wr = (windDir + 180) * Math.PI / 180, drift = 1200 + windSp * 450;
    for (const p of PL) { p.t = (p.t + dt * 0.012) % 1; const t = p.t, r = 120 + t * (900 + lvl * 250);
      p.sp.position.set(Math.sin(wr) * t * t * drift * 3, 2950 + Math.sqrt(t) * rise, -Math.cos(wr) * t * t * drift * 3 + Math.sin(Tm * 0.1 + t * 9) * 80);
      p.sp.scale.set(r, r, 1); p.sp.material.opacity = Math.min(1, t * 8) * (1 - t) * (ash ? 1 : 0.55 + lvl * 0.12);
      p.sp.material.color.setScalar(ash ? 0.55 + 0.35 * Math.max(day, 0.15) : 0.35 + 0.65 * Math.max(day, 0.15)).lerp(DUSKC, dusk * 0.4); }
  }
  const lvlGlow = (LIVE.merapi?.level ?? 3) >= 3 ? 1 : 0.4, glow = night.value * lvlGlow * (0.75 + 0.25 * Math.sin(Tm * 1.7));
  lava.children.forEach((sp, i) => { sp.material.opacity = glow * (i === lava.children.length - 1 ? 0.9 : 0.55 + 0.45 * Math.sin(Tm * 2 + i)); });
  craterLight.intensity = glow * 3e5;
  // ---- clouds: count from live cloud cover, drift with live wind
  const wv = (windDir + 180) * Math.PI / 180, ncl = Math.round(CL.length * Math.min(1, 0.15 + cloudCover));
  CL.forEach((g, k) => { g.visible = g.userData.r < ncl / CL.length; if (!g.visible) return;
    g.position.x += Math.sin(wv) * windSp * dt * 8; g.position.z -= Math.cos(wv) * windSp * dt * 8;
    if (g.position.x < X0 - 8000) g.position.x = X1 + 4000; if (g.position.x > X1 + 8000) g.position.x = X0 - 4000;
    if (g.position.z < Z0 - 8000) g.position.z = Z1 + 4000; if (g.position.z > Z1 + 8000) g.position.z = Z0 - 4000;
    const r = W && wxMode === 'live' ? liveRainAt(g.position.x, g.position.z) : rain * 3, dark = Math.min(0.55, r / 6);
    g.children.forEach((s_) => { s_.material.color.copy(sky).lerp(WHITE, 0.55 + 0.4 * day - dark); }); });
  // ---- rain near the camera target
  rainLines.visible = rain > 0.05;
  if (rainLines.visible) { const a = rainGeo.attributes.position.array, R = Math.min(dist * 1.1, 6000), t = controls.target;
    for (let i = 0; i < RAIN_N; i++) { const d = RDROP[i]; d[1] -= dt * 0.9; if (d[1] < 0) d[1] += 1;
      const x = t.x + d[0] * R * 2, z = t.z + d[2] * R * 2, y = t.y + d[1] * R * 0.9, l = R * 0.012; a.set([x, y, z, x - l * 0.15, y - l, z], i * 6); }
    rainGeo.attributes.position.needsUpdate = true; rainLines.material.opacity = 0.25 + 0.35 * rain; }
  // ---- quake rings
  for (const qk of QUAKES) { const ph = (Tm * 0.35 + qk.mag) % 1, R = (1500 + qk.mag * 2500) * ph; qk.m.scale.set(R, R, R); qk.m.material.opacity = (1 - ph) * (qk.age < 24 ? 0.9 : 0.45); }

  // ---- level of detail
  const eye = cam === persp ? persp.position : null, pxm = 1 / Math.max(mpp(), 0.05);
  for (const L of LODS) { const bs = L.walls.boundingSphere; let f;
    if (eye) { const d = Math.max(eye.distanceTo(bs.center) - bs.radius * 0.7, 1); f = Math.pow(L.R * lodScale / d, 1.5); } else f = Math.pow(pxm * L.R * lodScale / 1500, 1.5);
    const cnt = Math.max(Math.min(L.n, Math.ceil(L.n * Math.min(1, f))), Math.min(L.n, 40)); L.walls.count = cnt; if (L.roofs) L.roofs.count = L.roofPrefix[cnt];
    if (L.tree) L.walls.visible = treesOn; }
  renderer.render(scene, cam);

  // ---- labels (de-cluttered), aircraft and quake tags
  const W2 = innerWidth / 2, H2 = innerHeight / 2, boxes = [];
  const place = (el, x, y, z, w, h) => { v3.set(x, y, z); const far = v3.distanceTo(cam.position); v3.project(cam);
    if (v3.z > 1 || Math.abs(v3.x) > 1.05 || Math.abs(v3.y) > 1.05 || cam === persp && far > dist * 4) { el.style.display = 'none'; return; }
    const sx = v3.x * W2 + W2, sy = -v3.y * H2 + H2;
    if (boxes.some((b) => Math.abs(b[0] - sx) < b[2] + w && Math.abs(b[1] - sy) < (b[3] + h) / 2 + 4)) { el.style.display = 'none'; return; }
    boxes.push([sx, sy, w, h]); el.style.display = 'flex'; el.style.transform = `translate(${sx.toFixed(1)}px,${sy.toFixed(1)}px) translate(-50%,-100%)`; };
  if (quakeG.visible) for (const qk of QUAKES) place(qk.el, qk.x, qk.y + 200, qk.z, 40, 30);
  if (planeG.visible) for (const p of PLANES.values()) if (p.sx != null) place(p.el, p.sx, p.sy + 30, p.sz, p.el.textContent.length * 3.2, 16);
  if (showLabels) for (const l of ALL_L) {
    if (l.minor === 3 && dist > 5000 || l.minor === 2 && dist > 16000 || l.minor === 1 && dist > 45000) { l.el.style.display = 'none'; continue; }
    const m = maskAt(l.x, l.z); place(l.el, l.x, (m === 1 ? H(l.x, l.z) : 0) + (l.n === 'Puncak Merapi' ? 30 : 20), l.z, l.n.length * (l.minor >= 2 ? 3.4 : 4.2) + 10, l.s ? 34 : 22);
  }
  // ---- compass, scale, minimap
  const az = azimuth(); $('compass').firstChild.style.transform = `rotate(${az * 180 / Math.PI}deg)`;
  const m_ = mpp(); const nice = [10, 20, 50, 100, 200, 500, 1000, 2000, 5000, 10000, 20000].find((x) => x / m_ > 70) || 20000;
  $('sbar').style.width = (nice / m_).toFixed(0) + 'px'; $('stxt').textContent = nice >= 1000 ? nice / 1000 + ' km' : nice + ' m';
  mx.drawImage(miniBg, 0, 0); const [cx, cy] = toMini(controls.target.x, controls.target.z), vw = Math.max(6, dist * 1.2 / WX * mcv.width);
  mx.save(); mx.translate(cx, cy); mx.rotate(-az); mx.strokeStyle = '#c9f26b'; mx.lineWidth = 2; mx.strokeRect(-vw / 2, -vw / 2, vw, vw); mx.restore();
  mx.fillStyle = '#ffd48a'; for (const p of PLANES.values()) if (p.sx != null) { const [px, py] = toMini(p.sx, p.sz); mx.fillRect(px - 2, py - 2, 4, 4); }
  mx.strokeStyle = '#ff7a55'; for (const qk of QUAKES) { const [px, py] = toMini(qk.x, qk.z); if (px > 0 && py > 0 && px < mcv.width && py < mcv.height) { mx.beginPath(); mx.arc(px, py, 5, 0, 7); mx.stroke(); } }
  requestAnimationFrame(frame);
}

// ------------------------------------------------------------------ start at Merapi
addEventListener('resize', () => { renderer.setSize(innerWidth, innerHeight); persp.aspect = aspect(); persp.updateProjectionMatrix(); sizeOrtho(); });
placeCamera(0, 0, 16000, Math.PI, 1.12); controls.update(); setClock();
$('load').style.opacity = 0; setTimeout(() => $('load').remove(), 700);
requestAnimationFrame(frame); setTimeout(() => goStop(0), 500);
startLive({ ll2xz, LIVE, setAircraft, setQuakes, bbox: { s: -8.22, n: -7.50, w: 109.98, e: 110.86 } });
window.__jog = { info: () => ({ ...renderer.info.render }), view: (x, z, d, az, pol) => { fly = null; placeCamera(x, z, d, az, pol); controls.update(); }, goStop, STOPS, H, LIVE, TILES,
  setTime: (m) => { liveTime = false; minutes = m; }, setWeather: (w) => { wxMode = w; } };
