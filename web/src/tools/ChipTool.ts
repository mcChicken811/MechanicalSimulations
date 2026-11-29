/**
 * The Chip tool: a click puts a chip on the body there (a bar or rack, a gear, wheel or propeller,
 * a motor housing) or, in empty space, on the ground. A click on a chip selects it.
 *
 * @module
 */
import type { DesignDocument } from '../app/DesignDocument';
import type { SelectionModel } from '../app/SelectionModel';
import type { Cue } from '../audio/sound';
import { offsetOn } from '../mechanics/chips/anchors';
import { CHIP_RATE, type DBodyRef, nextId } from '../mechanics/model';
import type { Vec } from '../render/render';
import type { PartLocator } from './PartLocator';

/** What placing chips needs from the rest of the app. */
export interface ChipToolApp {
  readonly designChanged: (opts?: { keepInspector?: boolean }) => void;
  readonly doc: DesignDocument;
  readonly locate: PartLocator;
  readonly selModel: SelectionModel;
  readonly sfx: (c: Cue) => void;
}

/** Placing chips. */
export class ChipTool {
  constructor(private readonly app: ChipToolApp) {}

  press(w: Vec) {
    const there = this.app.locate.chip(w);
    if (there) {
      this.app.selModel.current = { kind: 'chip', id: there.id };
      this.app.designChanged({ keepInspector: false });
      return;
    }
    const on = this.bodyAt(w);
    const d = this.app.doc.design;
    const at = offsetOn(d, on, w, this.app.locate.pose);
    if (!at) return;
    this.app.doc.pushUndo();
    const id = nextId(d.chips ?? []);
    (d.chips ??= []).push({ id, on, at: [+at[0].toFixed(4), +at[1].toFixed(4)], rateHz: CHIP_RATE, program: null });
    this.app.sfx('chip');
    this.app.selModel.current = { kind: 'chip', id };
    this.app.designChanged();
  }

  /** The body a chip clicked at w goes on: a bar or rack, a propeller, a gear or wheel, a motor housing; null for the ground. */
  private bodyAt(w: Vec): DBodyRef | null {
    const l = this.app.locate.link(w);
    if (l) return { kind: 'link', id: l.id };
    const g = this.app.locate.propeller(w) ?? this.app.locate.gear(w);
    if (g) return { kind: 'gear', id: g.id };
    const h = this.app.locate.housing(w);
    return h ? { kind: 'motor', id: h.id } : null;
  }
}
