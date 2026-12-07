#!/usr/bin/env node
/**
 * Dioramai: render the loading poster (public/poster.jpg) from a running build.
 * The poster shows the same far view as the first camera, so the swap to the live city is smooth.
 * Usage: npm run build && npx vite preview &  then  node scripts/make-poster.mjs [url]
 * Needs Playwright with Chromium (dev only). Software rendering takes 1-3 minutes.
 */
import fs from 'node:fs';
import path from 'node:path';
let chromium;
try { ({ chromium } = await import('playwright')); } catch { ({ chromium } = await import('/opt/node-tools/node_modules/playwright/index.mjs')); }
const url = process.argv[2] || 'http://127.0.0.1:8098/?live=0&clean=1';
const out = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..', 'public', 'poster.jpg');
const b = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
const p = await b.newPage({ viewport: { width: 1600, height: 1000 } });
await p.goto(url, { waitUntil: 'load' });
for (let i = 0; i < 120; i++) { await p.waitForTimeout(2000); if (await p.evaluate(() => !!window.__bootProfile && !document.querySelector('#loader'))) break; }
// late morning light, no UI, no clouds in front of the view
await p.evaluate(() => {
  const C = window.__klCtx?.CAM?.cur;
  if (window.__dioramaiJump && C) window.__dioramaiJump(C.x, C.z, C.zoom, C.yaw, 0, 10.5);
  const st = document.createElement('style');
  st.textContent = 'body > :not(#gl){visibility:hidden !important}';
  document.head.appendChild(st);
});
await p.waitForTimeout(12000);
await p.screenshot({ path: out, type: 'jpeg', quality: 72, timeout: 240000 });
console.log('poster written', out, fs.statSync(out).size, 'bytes');
await b.close();
