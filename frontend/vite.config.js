import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// In development (`npm run dev`), /api is proxied to the backend so the browser
// uses the same relative URLs as in Docker/Nginx. Override with VITE_DEV_API_TARGET.
const apiTarget = process.env.VITE_DEV_API_TARGET || 'http://localhost:5000';

export default defineConfig({
  plugins: [react()],
  server: {
    port: 3000,
    host: true,
    proxy: {
      '/api': { target: apiTarget, changeOrigin: true }
    }
  },
  preview: {
    port: 3000,
    host: true,
    proxy: {
      '/api': { target: apiTarget, changeOrigin: true }
    }
  },
  build: {
    outDir: 'dist',
    sourcemap: false,
    chunkSizeWarningLimit: 900
  },
  test: {
    environment: 'jsdom',
    globals: true,
    setupFiles: ['./src/test/setup.js'],
    css: false
  }
});
