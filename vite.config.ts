import path from 'node:path';
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';

export default defineConfig({
  // Relative paths, so the built index.html loads from file:// in Electron.
  base: './',
  plugins: [react(), tailwindcss()],
  resolve: { alias: { '@': path.resolve(import.meta.dirname, 'src/renderer') } },
  server: {
    host: '127.0.0.1',
    // 0: the OS picks a free port each run; scripts/dev.mjs hands it to Electron.
    port: 0,
    strictPort: true,
  },
});
