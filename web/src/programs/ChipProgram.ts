/**
 * Chips' programs as the design keeps them (`DProgram`: plain data, files as base64) and as a
 * runtime runs them (`CompiledProgram`: bytes). Policy programs so far; Python and block programs
 * come with the chips plan's phases C3 to C5.
 *
 * @module
 */
import type { CompiledProgram } from '../mechanics/chips/runtime';
import type { DProgram } from '../mechanics/model';
import type { PolicyDoc } from './PolicyNetwork';

/** Bytes as base64 (in pieces, so large files don't overflow the call stack). */
export function toBase64(bytes: Uint8Array): string {
  let s = '';
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
}

/** Base64 as bytes. */
export function fromBase64(text: string): Uint8Array {
  const s = atob(text);
  const out = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i);
  return out;
}

/** A trained policy as a chip's program: its policy.json and .npz, kept as attachments. */
export function policyProgram(name: string, json: Uint8Array, npz: Uint8Array): DProgram {
  return { kind: 'policy', policy: `${name}.json`, attachments: [{ name: `${name}.json`, data: toBase64(json) }, { name: `${name}.npz`, data: toBase64(npz) }] };
}

/** A policy program's policy.json, if it is one (for the inspector). */
export function policyDoc(p: DProgram | null): PolicyDoc | null {
  if (p?.kind !== 'policy') return null;
  const a = p.attachments?.find((x) => x.name === p.policy);
  try {
    return a ? (JSON.parse(new TextDecoder().decode(fromBase64(a.data))) as PolicyDoc) : null;
  } catch {
    return null;
  }
}

/** A program as a runtime runs it: its files as bytes. Null for a kind with no runtime yet (Python, blocks). */
export function compileProgram(p: DProgram): CompiledProgram | null {
  if (p.kind !== 'policy') return null;
  return { source: '', attachments: (p.attachments ?? []).map((a) => ({ name: a.name, data: fromBase64(a.data) })) };
}
