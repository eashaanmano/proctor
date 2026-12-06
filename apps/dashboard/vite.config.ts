import { fileURLToPath } from 'node:url';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

const gateway = process.env.PROCTOR_URL ?? 'http://127.0.0.1:4100';

export default defineConfig({
  plugins: [react()],
  resolve: {
    alias: {
      '@api-types': fileURLToPath(new URL('../../packages/gateway/src/api-types.ts', import.meta.url)),
    },
  },
  server: {
    port: 5173,
    proxy: {
      '/api': { target: gateway, changeOrigin: false },
      '/mcp': { target: gateway, changeOrigin: false },
    },
  },
  build: {
    target: 'es2022',
    sourcemap: true,
    assetsInlineLimit: 0,
  },
});
