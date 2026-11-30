/**
 * Where a canvas panel is, as a project file keeps it, read back safely.
 *
 * @module
 */
import type { Vec } from '../../render/render';

/** Where a panel is, to keep: its corner (world, m), the zoom it is drawn at its own size at (px per m), its size if resized (px), whether collapsed, its place from back to front, and the zoom it is drawn at its own size at if its corner has scaled it down past its smallest. */
export interface Placement {
  at: Vec;
  zoom: number;
  width?: number;
  height?: number;
  collapsed?: boolean;
  z?: number;
  own?: number;
}

/** A panel's largest side (px). */
const LARGEST = 4000;

const positive = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v) && v > 0;
const side = (v: unknown): number | undefined => (positive(v) ? Math.min(v, LARGEST) : undefined);

/** A panel's place from a file, or null if it is not one. */
export function validPlacement(v: unknown): Placement | null {
  const p = v as Partial<Placement> | null | undefined;
  if (!p || !Array.isArray(p.at) || p.at.length !== 2 || !p.at.every(Number.isFinite) || !positive(p.zoom)) return null;
  return { at: [p.at[0], p.at[1]], zoom: p.zoom, width: side(p.width), height: side(p.height), collapsed: p.collapsed === true, ...(Number.isInteger(p.z) && { z: p.z }), ...(positive(p.own) && { own: p.own }) };
}
