import { cpSync, mkdirSync } from 'node:fs';
import { resolve } from 'node:path';
import type { Plugin } from 'vite';
import { viteSingleFile } from 'vite-plugin-singlefile';
import { defineConfig } from 'vitest/config';

/**
 * KaTeX's stylesheet lists every font as woff2, woff and ttf. Every current browser
 * reads woff2, so drop the other two before the fonts are inlined into the page.
 */
function katexWoff2Only(): Plugin {
  return {
    name: 'katex-woff2-only',
    enforce: 'pre',
    transform(code, id) {
      if (!/katex(\.min)?\.css/.test(id)) return null;
      return code.replace(/,\s*url\([^)]*\.woff\)\s*format\("woff"\)|,\s*url\([^)]*\.ttf\)\s*format\("truetype"\)/g, '');
    },
  };
}

/**
 * Copies of the libraries chips load when they need them (programs/assets.ts), in vendor/ beside the
 * built page (dist/vendor/): Pyodide's core (Python) and Blockly's scripts (block programs). Used
 * when the page is served; a page opened from disk loads them from the CDN. Not in git (about 13 MB).
 */
function vendorFiles(): Plugin {
  const files: Record<string, string[]> = {
    pyodide: ['pyodide.mjs', 'pyodide.asm.mjs', 'pyodide.asm.wasm', 'python_stdlib.zip', 'pyodide-lock.json'],
    blockly: ['blockly_compressed.js', 'blocks_compressed.js', 'python_compressed.js', 'msg/en.js', 'media'],
  };
  let outDir = '';
  return {
    name: 'vendor-files',
    apply: 'build',
    configResolved(config) {
      outDir = resolve(config.root, config.build.outDir); // dist/, or the build tools/crap-e2e.mjs asks for
    },
    closeBundle() {
      for (const [lib, names] of Object.entries(files))
        for (const n of names) {
          const to = `${outDir}/vendor/${lib}/${n}`;
          mkdirSync(to.slice(0, to.lastIndexOf('/')), { recursive: true });
          cpSync(`node_modules/${lib}/${n}`, to, { recursive: true });
        }
    },
  };
}

// The whole app (index.html included) lives in src/.
// `npm run build` produces one self-contained dist/index.html (scripts, styles and
// fonts inlined), so it can be opened straight from disk without a web server; and dist/vendor/.
export default defineConfig({
  root: 'src',
  cacheDir: '../node_modules/.vite',
  plugins: [katexWoff2Only(), viteSingleFile(), vendorFiles()],
  build: {
    outDir: '../dist',
    emptyOutDir: true,
    assetsInlineLimit: Number.MAX_SAFE_INTEGER,
  },
  test: {
    include: ['**/*.test.ts'],
    // `npm run crap`: statement coverage of the app's code, read by tools/crap.mjs
    coverage: {
      provider: 'v8',
      include: ['**/*.ts'],
      exclude: ['**/*.test.ts', '**/*.d.ts', 'testing/**'],
      reporter: ['json', 'html', 'text-summary'],
      reportsDirectory: '../coverage',
      reportOnFailure: true, // a failing test still ran what it ran
    },
  },
});
