import * as THREE from 'three';

/**
 * Dioramai: real ground height ("terrain warp").
 *
 * The city is built on a flat y = 0 datum (roads, buildings, rail, trees, people). This module lifts the whole
 * world to the real Copernicus DEM in the vertex stage: every vertex gets  y += H(x, z),  where H is the bare-earth
 * elevation minus the datum, on a smoothed ~200 m grid. Because all objects at one place move up by the same
 * amount, roads stay on the ground, buildings stay on their plots and the Klang river stays in its channel.
 *
 * - Built-in three.js materials (and the shadow depth materials): THREE.ShaderChunk.project_vertex is patched.
 * - Custom ShaderMaterials: `#include <dio_terrain>` + `dioWarp(worldPos)` (see warpVS below).
 * - CPU (camera target, ground picking, labels): ctx.terrH(x, z) uses the same grid and the same bilinear filter.
 *
 * Scale and on/off: city.config.json -> terrain.warp, terrain.warpScale. `?terrain=flat` turns it off.
 */
const GW = 22, GH = 20;

/* Default chunk: no warp (H = 0). Set before any program compiles, so custom shaders can always include it. */
function chunk(vals, rect, k) {
  const n = vals.length;
  return `#ifndef DIO_TERRAIN
#define DIO_TERRAIN
const float DIO_T[${n}] = float[${n}](${vals.map(v => v.toFixed(2)).join(',')});
const vec4 DIO_TR = vec4(${rect.map(v => v.toFixed(1)).join(',')});
float dioTerrH(vec2 xz) {
  ${k === 0 ? 'return 0.0;' : `vec2 g = clamp((xz - DIO_TR.xy) / DIO_TR.zw, 0.0, 1.0) * vec2(${(GW - 1).toFixed(1)}, ${(GH - 1).toFixed(1)});
  ivec2 i0 = ivec2(floor(g)); ivec2 i1 = min(i0 + 1, ivec2(${GW - 1}, ${GH - 1})); vec2 f = g - vec2(i0);
  float a = mix(DIO_T[i0.y * ${GW} + i0.x], DIO_T[i0.y * ${GW} + i1.x], f.x);
  float b = mix(DIO_T[i1.y * ${GW} + i0.x], DIO_T[i1.y * ${GW} + i1.x], f.x);
  return mix(a, b, f.y);`}
}
vec4 dioWarp(vec4 w) { w.y += dioTerrH(w.xz) * w.w; return w; }
#endif`;
}
THREE.ShaderChunk.dio_terrain = chunk([0], [0, 0, 1, 1], 0);
/* vertex-only chunks: mesh, line, point, depth and distance vertex shaders include one of these; fragment shaders never do */
for (const k of ['logdepthbuf_pars_vertex', 'clipping_planes_pars_vertex']) {
  if (!THREE.ShaderChunk[k].includes('<dio_terrain>')) THREE.ShaderChunk[k] += '\n#include <dio_terrain>\n';
}
const PV_OLD = 'mvPosition = modelViewMatrix * mvPosition;';
if (THREE.ShaderChunk.project_vertex.includes(PV_OLD)) {
  /* background / cube / equirect shaders include neither chunk: they keep the plain transform */
  THREE.ShaderChunk.project_vertex = THREE.ShaderChunk.project_vertex.replace(PV_OLD, '#ifdef DIO_TERRAIN\nmvPosition = viewMatrix * dioWarp(modelMatrix * mvPosition);\n#else\nmvPosition = modelViewMatrix * mvPosition;\n#endif');
}

/**
 * Custom vertex shaders: include the chunk and wrap every world-space position that goes through `viewMatrix *`
 * in dioWarp(...). `projectionMatrix * modelViewMatrix * X` becomes `projectionMatrix * viewMatrix * dioWarp(modelMatrix * X)`.
 * dioWarp only moves points (w = 1); directions (w = 0) are unchanged.
 */
export function warpVS(src) {
  if (src.includes('dioWarp(')) return src;
  let s = src.replace(/projectionMatrix\s*\*\s*modelViewMatrix\s*\*\s*/g, 'projectionMatrix * viewMatrix * modelMatrix * ');
  const re = /(?<![A-Za-z_(])viewMatrix\s*\*\s*/g;
  let out = '', last = 0, m;
  while ((m = re.exec(s))) {
    const start = m.index + m[0].length;
    let i = start, depth = 0;
    for (; i < s.length; i++) {
      const c = s[i];
      if (c === '(') depth++;
      else if (c === ')') { if (depth === 0) break; depth--; }
      else if ((c === ';' || c === ',') && depth === 0) break;
    }
    out += s.slice(last, start) + 'dioWarp(' + s.slice(start, i).trimEnd() + ')';
    last = i; re.lastIndex = i;
  }
  out += s.slice(last);
  return '#include <dio_terrain>\n' + out;
}
/** onBeforeCompile for custom world ShaderMaterials (pass it in the material parameters). */
export function DIO_WARP_OBC(sh) { sh.vertexShader = warpVS(sh.vertexShader); }

/**
 * @param {object} ctx engine context (gets ctx.terrH and ctx.terrainWarp)
 * @param {{w:number,h:number,data:Uint8Array,extra:{minASL:number,maxASL:number,monasASL:number}}|null} dem baked terrainDem (R = DEM norm)
 * @param {[number,number,number,number]} slab [SX0, SZ0, SX1, SZ1]
 * @param {{enabled?:boolean, scale?:number}} opts
 */
export function setupTerrainWarp(ctx, dem, slab, opts = {}) {
  const off = () => { ctx.terrH = () => 0; ctx.terrainWarp = { on: false }; return ctx.terrainWarp; };
  if (!opts.enabled || !dem?.data || !dem.extra) return off();
  const [SX0, SZ0, SX1, SZ1] = slab, SW = SX1 - SX0, SD = SZ1 - SZ0;
  const { minASL, maxASL, monasASL } = dem.extra, span = Math.max(1, maxASL - minASL), k = opts.scale ?? 1;
  /* box-average the DEM (R channel) to GW x GH node values, in metres relative to the datum */
  const raw = new Float32Array(GW * GH);
  for (let j = 0; j < GH; j++) for (let i = 0; i < GW; i++) {
    const u0 = Math.floor((i - 0.5) / (GW - 1) * dem.w), u1 = Math.ceil((i + 0.5) / (GW - 1) * dem.w);
    const v0 = Math.floor((j - 0.5) / (GH - 1) * dem.h), v1 = Math.ceil((j + 0.5) / (GH - 1) * dem.h);
    let s = 0, n = 0;
    for (let v = Math.max(0, v0); v < Math.min(dem.h, v1); v++) for (let u = Math.max(0, u0); u < Math.min(dem.w, u1); u++) { s += dem.data[(v * dem.w + u) * 4]; n++; }
    raw[j * GW + i] = n ? (minASL + (s / n / 255) * span - monasASL) * k : 0;
  }
  /* one binomial smoothing pass: no sharp kinks that would bend long buildings */
  const vals = new Array(GW * GH);
  for (let j = 0; j < GH; j++) for (let i = 0; i < GW; i++) {
    let s = 0, w = 0;
    for (let dj = -1; dj <= 1; dj++) for (let di = -1; di <= 1; di++) {
      const ii = Math.min(GW - 1, Math.max(0, i + di)), jj = Math.min(GH - 1, Math.max(0, j + dj)), ww = (2 - Math.abs(di)) * (2 - Math.abs(dj));
      s += raw[jj * GW + ii] * ww; w += ww;
    }
    vals[j * GW + i] = s / w;
  }
  THREE.ShaderChunk.dio_terrain = chunk(vals, [SX0, SZ0, SW, SD], 1);
  const H = (x, z) => {
    const gx = Math.min(1, Math.max(0, (x - SX0) / SW)) * (GW - 1), gz = Math.min(1, Math.max(0, (z - SZ0) / SD)) * (GH - 1);
    const i0 = Math.floor(gx), j0 = Math.floor(gz), i1 = Math.min(GW - 1, i0 + 1), j1 = Math.min(GH - 1, j0 + 1), fx = gx - i0, fz = gz - j0;
    const a = vals[j0 * GW + i0] * (1 - fx) + vals[j0 * GW + i1] * fx, b = vals[j1 * GW + i0] * (1 - fx) + vals[j1 * GW + i1] * fx;
    return a * (1 - fz) + b * fz;
  };
  ctx.terrH = H;
  let lo = Infinity, hi = -Infinity; for (const v of vals) { lo = Math.min(lo, v); hi = Math.max(hi, v); }
  ctx.terrainWarp = { on: true, grid: [GW, GH], datumASL: monasASL, min: lo, max: hi, scale: k };
  if (typeof window !== 'undefined') window.__dioTerrain = { ...ctx.terrainWarp, H };
  return ctx.terrainWarp;
}
