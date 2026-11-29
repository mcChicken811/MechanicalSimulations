/**
 * Blockly in the page, loaded the first time a block program is edited or run: its scripts by
 * script tag (which a page opened from disk may load from beside it), from `vendor/` beside the
 * page if they are there, else the CDN. The chip's blocks are defined on it once loaded.
 *
 * @module
 */
import type * as BlocklyNS from 'blockly';
import type { PythonGenerator } from 'blockly/python';
import { BLOCKLY_CDN, blocklyBase } from '../assets';
import { defineChipBlocks } from './blocks';

export interface LoadedBlockly {
  B: typeof BlocklyNS;
  py: PythonGenerator;
  /** Where its media (icons, cursors) are. */
  base: string;
}

const SCRIPTS = ['blockly_compressed.js', 'blocks_compressed.js', 'python_compressed.js', 'msg/en.js'];

function script(src: string): Promise<void> {
  return new Promise((resolve, reject) => {
    const s = document.createElement('script');
    s.src = src;
    s.onload = () => resolve();
    s.onerror = () => {
      s.remove();
      reject(new Error(`${src} did not load`));
    };
    document.head.append(s);
  });
}

let loading: Promise<LoadedBlockly> | null = null;

/** Blockly, with the chip's blocks: loaded once (again after it failed). */
export function loadBlockly(): Promise<LoadedBlockly> {
  return (loading ??= load().catch((e: unknown) => {
    loading = null;
    throw e;
  }));
}

type BlocklyWindow = { Blockly?: typeof BlocklyNS; python?: { pythonGenerator: PythonGenerator } };

async function load(): Promise<LoadedBlockly> {
  const w = window as unknown as BlocklyWindow;
  const base = w.Blockly ? await blocklyBase() : await loadScripts(await blocklyBase());
  if (!w.Blockly || !w.python) throw new Error('Blockly did not load');
  defineChipBlocks(w.Blockly, w.python.pythonGenerator);
  return { B: w.Blockly, py: w.python.pythonGenerator, base };
}

/** Blockly's scripts from `base`, else (not beside the page) from the CDN; where they came from. */
async function loadScripts(base: string): Promise<string> {
  try {
    for (const s of SCRIPTS) await script(base + s);
    return base;
  } catch (e) {
    if (base === BLOCKLY_CDN) throw e;
    for (const s of SCRIPTS) await script(BLOCKLY_CDN + s);
    return BLOCKLY_CDN;
  }
}
