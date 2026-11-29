import { defineConfig } from 'vite';

// Linkage Lab without the page, for Node (src/headless/main.ts): one ES module, dist/headless.mjs,
// built after the app (whose build empties dist/), so the training tools can run the same physics.
export default defineConfig({
  root: 'src',
  cacheDir: '../node_modules/.vite',
  build: {
    ssr: 'headless/main.ts',
    outDir: '../dist',
    emptyOutDir: false,
    target: 'node22',
    rollupOptions: { output: { entryFileNames: 'headless.mjs', format: 'es' } },
  },
});
