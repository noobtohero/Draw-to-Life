import path from 'node:path';
import { defineConfig } from 'vite';
import tailwindcss from '@tailwindcss/vite';

const PROJECT_ROOT = import.meta.dirname;

export default defineConfig({
  root: path.join(PROJECT_ROOT, 'web'),
  plugins: [tailwindcss()],
  build: {
    // The build output is tracked in git and deployed as-is, because the
    // production host only runs `npm install` and cannot build the client.
    outDir: path.join(PROJECT_ROOT, 'public', 'build'),
    emptyOutDir: true,
    rollupOptions: {
      input: {
        index: path.join(PROJECT_ROOT, 'web', 'index.html'),
        create: path.join(PROJECT_ROOT, 'web', 'create.html'),
        play: path.join(PROJECT_ROOT, 'web', 'play.html'),
        cards: path.join(PROJECT_ROOT, 'web', 'cards.html'),
        characters: path.join(PROJECT_ROOT, 'web', 'characters.html'),
        simulate: path.join(PROJECT_ROOT, 'web', 'simulate.html'),
      },
    },
  },
  server: {
    port: 5173,
    // The Vite dev server proxies API calls to the Express backend.
    proxy: {
      '/api': 'http://localhost:3000',
    },
  },
});
