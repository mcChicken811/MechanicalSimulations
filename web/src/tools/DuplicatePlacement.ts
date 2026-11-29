/**
 * Duplicating (Ctrl/⌘+D) and importing: the copy follows the cursor as a dashed outline, on the
 * grid while Alt / Option is held, until a click places it there. Esc cancels, as do switching
 * tools and pressing Play.
 *
 * @module
 */
import type { DesignDocument } from '../app/DesignDocument';
import type { SelectionModel } from '../app/SelectionModel';
import type { SimulationSession } from '../app/SimulationSession';
import { extractParts, fragmentCentre, type PartSet, pasteParts } from '../mechanics/fragment';
import type { Design } from '../mechanics/model';
import type { Vec } from '../render/render';
import type { Cue } from '../audio/sound';
import type { ConstrainTool } from './ConstrainTool';
import type { Snapper } from './Snapper';
import type { MeshTarget, ToolName } from './types';

/** What placing a copy needs from the rest of the app. */
export interface DuplicatePlacementApp {
  readonly constrainTool: ConstrainTool;
  readonly currentParts: () => PartSet | null;
  readonly designChanged: (opts?: { keepInspector?: boolean; }) => void;
  readonly doc: DesignDocument;
  drawing: { kind: 'bar' | 'rack' | 'spring' | 'gear' | 'wheel' | 'propeller'; mesh: MeshTarget | null; fromId: number | null; from: Vec; to: Vec; toId: number | null; downAt: Vec; clickMode: boolean } | null;
  readonly mouseWorld: Vec;
  readonly refreshControls: () => void;
  readonly selModel: SelectionModel;
  readonly session: SimulationSession;
  readonly setTool: (t: ToolName) => void;
  readonly sfx: (c: Cue) => void;
  readonly snapper: Snapper;
}

/** A copy being placed with the mouse. */
export class DuplicatePlacement {
  /** A copy of the selected parts following the cursor as an outline, until a click places it (Esc cancels). */
  /** Parts being placed (a duplicate, or an imported design, named by `label`): an outline that follows the mouse until a click. */
  active: { frag: Design; centre: Vec; label?: string } | null = null;

  constructor(private readonly app: DuplicatePlacementApp) {}

  /** Start duplicating the selected parts (or the parts chosen together). */
  start(): boolean {
    const parts = this.app.currentParts();
    if (!parts || this.app.session.sim) return false;
    const frag = extractParts(this.app.doc.design, parts);
    if (!frag.points.length) return false;
    this.active = { frag, centre: fragmentCentre(frag) };
    this.app.drawing = null;
    this.app.constrainTool.active = null;
    this.app.sfx('copy');
    this.app.refreshControls();
    return true;
  }

  /** Where the duplicate would go now: its centre on the cursor, snapped like a paste. */
  offset(): Vec {
    const c = this.active!.centre;
    let off: Vec = [this.app.mouseWorld[0] - c[0], this.app.mouseWorld[1] - c[1]];
    if (this.app.snapper.on()) off = [this.app.snapper.value(off[0]), this.app.snapper.value(off[1])];
    return off;
  }

  /** Place the duplicate where its outline is; it becomes the new selection. */
  place() {
    if (!this.active) return;
    const off = this.offset();
    const frag = this.active.frag;
    this.active = null;
    this.app.doc.pushUndo();
    this.app.setTool('select');
    this.app.selModel.current = null;
    this.app.selModel.multi = pasteParts(this.app.doc.design, frag, off[0], off[1]);
    this.app.sfx('paste');
    this.app.designChanged();
    this.app.refreshControls();
  }

  cancel() {
    this.active = null;
    this.app.refreshControls();
  }
}
