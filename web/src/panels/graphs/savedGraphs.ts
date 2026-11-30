/**
 * The graph panels as a project file keeps them: where each is in the drawing and which quantities
 * it shows. Not the run's record: a graph opened from a project waits for the next run.
 *
 * @module
 */
import type { BeamQ } from '../../mechanics/beam';
import type { Measure } from '../../ui/measure';
import { type Placement, validPlacement } from '../canvas/savedPlacement';
import { CHOICES, SPECTRUM_DEFAULTS, type SpectrumSettings } from './SpectrumView';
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

/** A saved graph panel: its place, its quantities (a phase plot's in order: x, y, z), and its spectrum's settings if it shows one. */
export interface SavedGraph extends Placement {
  series: SavedSeries[];
  spectrum?: SpectrumSettings;
}

/** A graph's spectrum settings from a file: each one that is a choice, the rest the defaults; none if it shows no spectrum. */
export function validSpectrum(v: unknown): SpectrumSettings | undefined {
  const s = v as Partial<Record<keyof SpectrumSettings, unknown>> | null;
  if (!s || typeof s !== 'object') return undefined;
  const out = { ...SPECTRUM_DEFAULTS };
  for (const k of ['mode', 'window', 'scale', 'trend'] as const) if ((CHOICES[k] as readonly unknown[]).includes(s[k])) (out[k] as string) = s[k] as string;
  out.average = s.average === true;
  return out.mode === 'time' ? undefined : out;
}

const KINDS: GraphKind[] = ['point', 'link', 'gear', 'spring', 'system'];
/** The most panels read from a project. */
const MOST = 50;

const text = (v: unknown): string => (typeof v === 'string' ? v.slice(0, 200) : '');
/** A symbol's text with its subscripts and superscripts, and no other markup (it is shown as HTML, and a file may hold anything). */
const symbol = (v: unknown): string => text(v).replace(/<(?!\/?su[bp]>)/g, '&lt;');

function validSeries(v: unknown): SavedSeries | null {
  const s = v as Partial<SavedSeries> | null;
  if (!s || !KINDS.includes(s.kind!) || !Number.isInteger(s.id) || typeof s.key !== 'string') return null;
  return { kind: s.kind!, id: s.id!, key: s.key, sym: symbol(s.sym), name: text(s.name), unit: text(s.unit), ...(s.angle === true && { angle: true }) };
}

function validGraph(v: unknown): SavedGraph | null {
  const place = validPlacement(v);
  const list = (v as Partial<SavedGraph> | null)?.series;
  if (!place || !Array.isArray(list)) return null;
  const series = list.slice(0, 3).map(validSeries);
  if (!series.length || series.includes(null)) return null;
  const spectrum = series.length === 1 ? validSpectrum((v as Partial<SavedGraph>).spectrum) : undefined;
  return { ...place, series: series as SavedSeries[], ...(spectrum && { spectrum }) };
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
