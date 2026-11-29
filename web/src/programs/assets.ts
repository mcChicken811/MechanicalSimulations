/**
 * Where the big libraries the chips use come from: Pyodide (for Python programs) and Blockly (for
 * block programs), loaded only when a chip needs them. The build puts copies beside the page
 * (`dist/vendor/`), used when the page is served (`npm run preview`, `linkage-lab serve`); a page
 * opened from disk cannot read files beside it, so it, and a build without them, uses the CDN.
 *
 * @module
 */
import type { PyodideFiles } from './worker/protocol';

/** The versions, the same as package.json's (a test checks). */
export const PYODIDE_VERSION = '314.0.8';
export const BLOCKLY_VERSION = '13.4.0';

export const PYODIDE_CDN = `https://cdn.jsdelivr.net/pyodide/v${PYODIDE_VERSION}/full/`;
export const BLOCKLY_CDN = `https://cdn.jsdelivr.net/npm/blockly@${BLOCKLY_VERSION}/`;

const found = new Map<string, Promise<boolean>>();

/** Whether the page has a file of `vendor/` beside it it can read. */
function hasVendor(path: string): Promise<boolean> {
  if (!/^https?:$/.test(location.protocol)) return Promise.resolve(false);
  let p = found.get(path);
  if (!p) {
    p = fetch(new URL(`vendor/${path}`, location.href), { method: 'HEAD' }).then((r) => r.ok, () => false);
    found.set(path, p);
  }
  return p;
}

/** Where Pyodide's files are: beside the page if it can read them, else the CDN; the packages programs import, from the CDN. */
export async function pyodideFiles(): Promise<PyodideFiles> {
  const local = await hasVendor('pyodide/pyodide.mjs');
  return { core: local ? new URL('vendor/pyodide/', location.href).href : PYODIDE_CDN, packages: PYODIDE_CDN };
}

/** Where Blockly's files are. Its scripts load by script tag, which a page opened from disk may do. */
export async function blocklyBase(): Promise<string> {
  if (location.protocol === 'file:') return new URL('vendor/blockly/', location.href).href; // (tried first; the CDN if it is not there)
  return (await hasVendor('blockly/blockly_compressed.js')) ? new URL('vendor/blockly/', location.href).href : BLOCKLY_CDN;
}
