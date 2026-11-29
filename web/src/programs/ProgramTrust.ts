/**
 * Which chips' programs this browser has run before, so that programs arriving in a design file
 * are asked about before they first run. A program is trusted once the user writes or uploads it,
 * opens it from the examples, or agrees to run it; the gallery's projects and the drawing kept in
 * the browser are the user's own, so their programs were trusted when they were made. Kept as
 * fingerprints in the browser's storage.
 *
 * @module
 */
import type { DProgram } from '../mechanics/model';

const KEY = 'linkage-lab-trusted-programs';
const MOST = 2000;

/** A program's fingerprint (FNV-1a, 32 bits, over its kind and code); null for a policy, which runs no code. */
export function programPrint(p: DProgram): string | null {
  const text = p.kind === 'python' ? `python\n${p.source}` : p.kind === 'blocks' ? `blocks\n${JSON.stringify(p.workspace)}` : null;
  if (text === null) return null;
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 0x01000193);
  return (h >>> 0).toString(16).padStart(8, '0') + text.length.toString(16);
}

/** The programs trusted in this browser. */
export class ProgramTrust {
  private readonly prints: string[];

  constructor(private readonly storage: Pick<Storage, 'getItem' | 'setItem'> | null = globalThis.localStorage ?? null) {
    let list: unknown = [];
    try {
      list = JSON.parse(this.storage?.getItem(KEY) ?? '[]');
    } catch {
      list = [];
    }
    this.prints = Array.isArray(list) ? list.filter((x): x is string => typeof x === 'string') : [];
  }

  trusted(p: DProgram): boolean {
    const f = programPrint(p);
    return f === null || this.prints.includes(f);
  }

  trust(...programs: (DProgram | null | undefined)[]) {
    let changed = false;
    for (const p of programs) {
      const f = p && programPrint(p);
      if (f && !this.prints.includes(f)) {
        this.prints.push(f);
        changed = true;
      }
    }
    if (!changed) return;
    this.prints.splice(0, Math.max(0, this.prints.length - MOST));
    try {
      this.storage?.setItem(KEY, JSON.stringify(this.prints));
    } catch {
      // (storage full or blocked: trusted for this page only)
    }
  }
}
