/**
 * The design being edited, as a document: kept in the browser (and brought up to date when read,
 * as files are), its undo history, whether it has changes not saved to a file, and the title
 * files are named by.
 *
 * @module
 */
import { anglesToJoins, CHIP_RATE, cloneDesign, type DBodyRef, type Design, type DGear, type DGround, straightGround, WIRE_LENGTH } from '../mechanics/model';
import { pruneChips } from '../mechanics/chips/wiring';
import { presets } from '../ui/presets';
import type { SimulationSession } from './SimulationSession';

/** Whether the drawing has changes not saved to a file (kept across reloads): opening an example asks first. */
export const UNSAVED_KEY = 'linkage-lab:unsaved';

/** The id of the gallery project the drawing kept in the browser is of. */
export const PROJECT_KEY = 'linkage-lab:project';

export const STORAGE_KEY = 'linkage-lab-design';

/**
 * A design read from storage or a file, made whole: what older versions saved is brought up to
 * date, and references to parts that are not there are dropped. Null if it is not a design.
 */
export function normaliseDesign(raw: unknown): Design | null {
  try {
    const d = raw as Design;
    if (!d || !Array.isArray(d.points) || !Array.isArray(d.links)) return null;
    for (const step of NORMALISE) step(d);
    return d;
  } catch {
    return null;
  }
}

/** A ground saved as a straight line (height and slope): waypoints across the machine; one that is neither: none. */
function oldGround(d: Design) {
  const old = d.ground as unknown as { y?: number; slope?: number; restitution: number; friction: number } | undefined;
  if (!old || Array.isArray((old as unknown as DGround).points)) return;
  if (typeof old.y !== 'number' || typeof old.slope !== 'number') {
    delete d.ground;
    return;
  }
  const xs = d.points.map((p) => p.x);
  const [lo, hi] = xs.length ? [Math.min(...xs) - 2, Math.max(...xs) + 2] : [-2, 2];
  d.ground = straightGround(old.y, old.slope, lo, hi, 9, old.restitution ?? 0.3, old.friction ?? 0.8);
}

const pair = (a: unknown) => Array.isArray(a) && a.length === 2 && a.every((x) => typeof x === 'number');

/** Chips well formed (a place, on a body or the ground), with a rate and a program (none) if they had none. */
function chipsOf(d: Design) {
  d.chips = (Array.isArray(d.chips) ? d.chips : []).filter((c) => typeof c?.id === 'number' && pair(c.at) && (c.on === null || typeof c.on?.id === 'number'));
  for (const c of d.chips) {
    if (!(c.rateHz > 0)) c.rateHz = CHIP_RATE;
    if (c.program === undefined) c.program = null;
  }
}

/** Wires well formed (a sensor's end with a body and a place), with a length if they had none. */
function wiresOf(d: Design) {
  const formed = (w: Design['wires'] extends (infer W)[] | undefined ? W : never) => typeof w?.id === 'number' && typeof w.chip === 'number' && !!w.to && (w.to.kind !== 'sensor' || (typeof w.to.body?.id === 'number' && pair(w.to.at)));
  d.wires = (Array.isArray(d.wires) ? d.wires : []).filter(formed);
  for (const w of d.wires) if (!(w.length > 0)) w.length = WIRE_LENGTH;
}

/**
 * The steps bringing a saved design up to date, in order: lists missing from older versions,
 * gears in the earlier gear-pair format dropped, the old straight ground, the old Fix angle
 * tool's angles as joins; and references to parts that are not there dropped (meshes, joins,
 * pins, rails, rack meshes, chips and wires, one driver per motor).
 */
const NORMALISE: ((d: Design) => void)[] = [
  (d) => (d.springs = Array.isArray(d.springs) ? d.springs : []),
  (d) => (d.gears = Array.isArray(d.gears) && d.gears.every((g) => typeof (g as Partial<DGear>).center === 'number') ? d.gears : []),
  (d) => (d.meshes = (Array.isArray(d.meshes) ? d.meshes : []).filter((m) => d.gears.some((g) => g.id === m.a) && d.gears.some((g) => g.id === m.b))),
  oldGround,
  (d) => {
    if (d.ground && (d.ground.points.length < 2 || d.ground.points.some((p) => !Array.isArray(p) || p.length !== 2))) delete d.ground;
  },
  (d) => (d.joins = Array.isArray(d.joins) ? d.joins : []),
  anglesToJoins,
  (d) => (d.joins = d.joins!.filter((j) => bodyExists(d, j.a) && bodyExists(d, j.b))),
  (d) => {
    for (const p of d.points) {
      if (p.pin && !bodyExists(d, p.pin)) delete p.pin;
      if (p.slide && (typeof p.slide.angle !== 'number' || (p.slide.on && !bodyExists(d, p.slide.on)))) delete p.slide;
    }
  },
  (d) => (d.rackMeshes = (Array.isArray(d.rackMeshes) ? d.rackMeshes : []).filter((m) => d.gears.some((g) => g.id === m.gear) && d.links.some((l) => l.id === m.rack && l.rack))),
  chipsOf,
  wiresOf,
  pruneChips,
  (d) => {
    for (const w of d.wires!) if (w.to.kind === 'motor') delete d.gears.find((g) => g.id === (w.to as { gear: number }).gear)?.motor?.lever; // a chip drives it, not a lever
  },
];

// ---- joined bodies ---------------------------------------------------------------
export function bodyExists(d: Design, ref: DBodyRef): boolean {
  if (ref.kind === 'motor') return d.gears.some((g) => g.id === ref.id && !!g.motor);
  return ref.kind === 'gear' ? d.gears.some((g) => g.id === ref.id) : d.links.some((l) => l.id === ref.id);
}

/** What the document needs from the rest of the app: the run, whose broken bars are never saved. */
export interface DesignDocumentApp {
  readonly session: SimulationSession;
}

/** What a design is, as text: everything but its dimensions (where they are drawn), an empty list the same as none, whatever order its data is written in. */
export function designSignature(d: Design): string {
  return JSON.stringify(d, (key, v: unknown) => {
    if (key === 'dimensions' || (Array.isArray(v) && !v.length)) return undefined;
    return v && typeof v === 'object' && !Array.isArray(v) ? Object.fromEntries(Object.entries(v).sort(([a], [b]) => (a < b ? -1 : 1))) : v;
  });
}

/** The design, its undo history and its saved state. */
export class DesignDocument {
  unsaved: boolean;
  design: Design; // first visit: the Strandbeest leg
  private readonly undoStack: { design: Design; drawing: number; opening: number; title: string }[] = [];
  /** Which drawing this is: another once one is opened in its place (an example, a project, Clear), the same again with Undo. Parts' numbers mean nothing from one to another. */
  drawing = 0;
  private drawings = 0;
  /** While a number box is dragged: whether the drag has taken its one undo step yet (null: no drag). */
  private scrubUndo: boolean | null = null;
  /** The gallery project open (its id), which Save saves to; null with none (a first visit, an example, a file). Kept beside the drawing, so that a reload finds the two together. */
  project: string | null = localStorage.getItem(PROJECT_KEY);
  /** How many times another project (or none) was opened, as far as Undo has not gone back. */
  private opening = 0;
  private openings = 0;
  /** A title for files: the project, or the example or file it came from; else "linkage". */
  title: string = 'linkage';
  private saveTimer: number = 0;

  constructor(private readonly app: DesignDocumentApp) {
    this.unsaved = localStorage.getItem(UNSAVED_KEY) === '1';
    this.design = this.loadDesign() ?? presets[0].build();
  }

  setUnsaved(v: boolean) {
    if (this.unsaved === v) return;
    this.unsaved = v;
    localStorage.setItem(UNSAVED_KEY, v ? '1' : '0');
  }

  /** The design kept in the browser, if any (see normaliseDesign). */
  loadDesign(): Design | null {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      return raw ? normaliseDesign(JSON.parse(raw)) : null;
    } catch {
      return null;
    }
  }

  /** Open another drawing in this one's place (the same one, if it is: a file saved from it, opened again). */
  open(d: Design) {
    if (designSignature(d) !== designSignature(this.persistable())) this.drawing = ++this.drawings;
    this.design = d;
  }

  /** The drawing becomes a gallery project's, or (null) no project's, opened in place of the one before; kept in the browser at the next `save`. */
  become(project: string | null, title: string) {
    if (project === null || project !== this.project) this.opening = ++this.openings;
    this.project = project;
    this.title = title;
  }

  /** The drawing as it is, saved as a gallery project: that project is the one open. */
  savedAs(project: string, title: string) {
    this.project = project;
    this.title = title;
    this.setUnsaved(false);
    this.save();
  }

  /** The project open is no longer in the gallery: the drawing is nowhere else. */
  lostProject() {
    this.project = null;
    this.setUnsaved(true);
    this.save();
  }

  pushUndo() {
    if (this.scrubUndo === true) return; // the rest of a drag on a number box: one undo step for it all
    if (this.scrubUndo === false) this.scrubUndo = true;
    this.undoStack.push({ design: cloneDesign(this.persistable()), drawing: this.drawing, opening: this.opening, title: this.title });
    if (this.undoStack.length > 200) this.undoStack.shift();
  }

  /**
   * The design to save and to undo to: as drawn, never with broken bars. What can be edited while
   * it runs (springs, gears and motors, the ground) is taken from the running copy.
   */
  persistable(): Design {
    return this.app.session.unbroken ? { ...this.app.session.unbroken, springs: this.design.springs, gears: this.design.gears, ground: this.design.ground } : this.design;
  }

  /** Save the design shortly, once a stream of changes (a lever being dragged) pauses. */
  saveSoon() {
    clearTimeout(this.saveTimer);
    this.saveTimer = window.setTimeout(() => this.save(), 250);
  }

  /** Keep the design in the browser now, with the project it is of. */
  save() {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(this.persistable()));
    localStorage.removeItem(PROJECT_KEY); // (never one beside another's drawing, should there be no room)
    try {
      if (this.project !== null) localStorage.setItem(PROJECT_KEY, this.project);
    } catch {
      /* no room: a reload finds no project open */
    }
  }

  /**
   * The design before the last edit, taken off the undo stack (null: nothing to undo). Back past
   * the opening of another project it is no project's: the settings are still the other one's, so
   * saving it over either would lose something.
   */
  popUndo(): Design | null {
    const before = this.undoStack.pop();
    if (!before) return null;
    this.drawing = before.drawing;
    if (before.opening !== this.opening) {
      [this.opening, this.title] = [before.opening, before.title];
      this.project = null;
    }
    return before.design;
  }

  /** A number box is being dragged: the drag takes one undo step, however many changes it makes. */
  beginScrub() {
    this.scrubUndo = false;
  }

  endScrub() {
    this.scrubUndo = null;
  }
}
