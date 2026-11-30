/**
 * The pinned inspectors as a project file keeps them: whose each is, and where.
 *
 * @module
 */
import type { Selection } from '../../render/render';
import { type Placement, validPlacement } from '../canvas/savedPlacement';

/** A saved pinned inspector: its part, and its place. */
export interface SavedPin extends Placement {
  part: Selection;
}

const KINDS: Selection['kind'][] = ['point', 'link', 'spring', 'gear', 'lever', 'pid', 'chip', 'wire'];
/** The most read from a project. */
const MOST = 50;

function validPin(v: unknown): SavedPin | null {
  const place = validPlacement(v);
  const part = (v as Partial<SavedPin> | null)?.part;
  if (!place || !part || !KINDS.includes(part.kind) || !Number.isInteger(part.id)) return null;
  return { ...place, part: { kind: part.kind, id: part.id } };
}

/** The pinned inspectors in a project file (none from a project without them), one to a part. */
export function validPins(v: unknown): SavedPin[] {
  if (!Array.isArray(v)) return [];
  const pins = v.slice(0, MOST).map(validPin).filter((p) => p !== null);
  return [...new Map(pins.map((p) => [`${p.part.kind}:${p.part.id}`, p])).values()];
}
