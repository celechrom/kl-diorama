import { defineConfig } from 'vite';

const JAKSIM_BANNER = '/*! KL Diorama | Engine: JakSim 2.0 by 0xNihilist (https://github.com/alexandephilia/JakSim) | MIT License | Map data (c) OpenStreetMap contributors */\n';

/* Same-site proxy for live ADS-B aircraft (api.adsb.lol sends no CORS headers). Vercel: see vercel.json rewrites. */
const LIVE_PROXY = {
  '/api/adsb': {
    target: 'https://api.adsb.lol',
    changeOrigin: true,
    rewrite: p => p.replace(/^\/api\/adsb/, ''),
    headers: { 'User-Agent': 'KL-Diorama (github.com/celechrom/kl-diorama)' },
  },
};

const jaksimBannerPlugin = {
  name: 'jaksim-creator-banner',
  apply: 'build',
  generateBundle(_, bundle) {
    for (const chunk of Object.values(bundle)) {
      if (chunk.type === 'chunk' && chunk.fileName.endsWith('.js')) {
        chunk.code = JAKSIM_BANNER + chunk.code;
      }
    }
  },
};

/* Build id for caches (geometry cache, service worker): the git commit in CI, else 'dev' (caches off) */
const KL_BUILD_ID = process.env.GITHUB_SHA ? process.env.GITHUB_SHA.slice(0, 12) : (process.env.KL_BUILD_ID || 'dev');

export default defineConfig({
  define: { __KL_BUILD_ID__: JSON.stringify(KL_BUILD_ID) },
  /* GitHub Pages builds set VITE_BASE=/kl-diorama/ (see .github/workflows/pages.yml) */
  base: process.env.VITE_BASE || '/',
  publicDir: 'public',
  plugins: [jaksimBannerPlugin],
  server: {
    host: '127.0.0.1',
    port: 8098,
    strictPort: true,
    proxy: LIVE_PROXY,
  },
  preview: {
    host: '127.0.0.1',
    port: 8098,
    strictPort: true,
    proxy: LIVE_PROXY,
  },
  worker: {
    format: 'es',
  },
  build: {
    target: 'es2022',
    outDir: 'dist',
    assetsDir: 'assets',
    sourcemap: false,
    chunkSizeWarningLimit: 900,
    rollupOptions: {
      output: {
        manualChunks(id) {
          if (id.includes('node_modules/three')) return 'vendor-three';
          if (id.includes('node_modules/motion')) return 'vendor-motion';
          if (id.includes('/src/world-b/')) return 'world-b';
          if (id.includes('/src/world/arch/')) return 'arch-kernel';
          if (id.includes('/src/world/landmarks/')) return 'city-landmarks';
          if (id.includes('/src/world/')) return 'city-world';
          if (id.includes('/src/sim/')) return 'city-sim';
          if (id.includes('/src/post/') || id.includes('/src/atmosphere/')) return 'city-atmosphere';
          return undefined;
        },
      },
    },
  },
});
