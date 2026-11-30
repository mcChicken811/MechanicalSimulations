/**
 * The graph panels as a project file keeps them: where each is in the drawing and which quantities
 * it shows. Not the run's record: a graph opened from a project waits for the next run.
 *
 * @module
 */
import type { BeamQ } from '../../mechanics/beam';
import type { Measure } from '../../ui/measure';
import type { Placement } from '../canvas/CanvasPanel';
import type { GraphKind } from './GraphPanel';

/** A quantity of a saved graph: its part, which one, and how it is labelled until a run works it out. */
export interface SavedSeries {
  kind: GraphKind;
  id: number;
  key: string;
  sym: string;
  name: string;
  unit: string;
  angle?: boolean;
}

/** A saved graph panel: its place, and its quantities (a phase plot's in order: x, y, z). */
export interface SavedGraph extends Placement {
  series: SavedSeries[];
}

const KINDS: GraphKind[] = ['point', 'link', 'gear', 'spring', 'system'];
/** The most panels read from a project, and a panel's largest side (px). */
const MOST = 50;
const LARGEST = 4000;

const positive = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v) && v > 0;
const text = (v: unknown): string => (typeof v === 'string' ? v.slice(0, 200) : '');
/** A symbol's text with its subscripts and superscripts, and no other markup (it is shown as HTML, and a file may hold anything). */
const symbol = (v: unknown): string => text(v).replace(/<(?!\/?su[bp]>)/g, '&lt;');
const side = (v: unknown): number | undefined => (positive(v) ? Math.min(v, LARGEST) : undefined);

function validSeries(v: unknown): SavedSeries | null {
  const s = v as Partial<SavedSeries> | null;
  if (!s || !KINDS.includes(s.kind!) || !Number.isInteger(s.id) || typeof s.key !== 'string') return null;
  return { kind: s.kind!, id: s.id!, key: s.key, sym: symbol(s.sym), name: text(s.name), unit: text(s.unit), ...(s.angle === true && { angle: true }) };
}

function validGraph(v: unknown): SavedGraph | null {
  const g = v as Partial<SavedGraph> | null;
  if (!g || !Array.isArray(g.at) || !g.at.every(Number.isFinite) || g.at.length !== 2 || !positive(g.zoom) || !Array.isArray(g.series)) return null;
  const series = g.series.slice(0, 3).map(validSeries);
  if (!series.length || series.includes(null)) return null;
  return { at: [g.at[0], g.at[1]], zoom: g.zoom, width: side(g.width), height: side(g.height), collapsed: g.collapsed === true, series: series as SavedSeries[] };
}

/** The graphs in a project file that can be shown (none from a project without them). */
export function validGraphs(v: unknown): SavedGraph[] {
  if (!Array.isArray(v)) return [];
  return v.slice(0, MOST).map(validGraph).filter((g) => g !== null);
}

/** The internal force a saved quantity is, if it is a bar's diagram. */
export function beamOf(s: SavedSeries): BeamQ | null {
  return s.kind === 'link' && /^B:[NVMw]$/.test(s.key) ? (s.key.slice(2) as BeamQ) : null;
}

/** A saved quantity as a measure with no value yet. */
export function unmeasured(s: SavedSeries): Measure {
  return { key: s.key, sym: s.sym, name: s.name, unit: s.unit, angle: s.angle, value: () => NaN };
}
