// JogSim is built into dist/jogsim of the Dioramai Pages site (see .github/workflows/pages.yml).
export default {
  base: process.env.JOGSIM_BASE || './',
  build: { target: 'es2022', assetsInlineLimit: 0, chunkSizeWarningLimit: 2000 },
  server: {
    proxy: {
      '/api/': { target: 'https://dioramai-relay.vercel.app', changeOrigin: true },
    },
  },
};
