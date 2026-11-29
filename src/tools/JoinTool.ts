/**
 * The Join bodies tool: click two bodies (bars, racks, gears, motor housings) to make them one
 * rigid body; the same pair again separates them.
 *
 * @module
 */
import { bodyExists, DesignDocument } from '../app/DesignDocument';
import { SelectionModel } from '../app/SelectionModel';
import { type DBodyRef, sameBody } from '../mechanics/model';
import type { Selection, Vec } from '../render/render';
import { PartEditor } from './PartEditor';
import type { PartLocator } from './PartLocator';
import type { Tool } from './Tool';

/** What joining bodies needs from the rest of the app. */
export interface JoinToolApp {
  readonly locate: PartLocator;
  readonly doc: DesignDocument;
  readonly editor: PartEditor;
  readonly refreshControls: () => void;
  readonly selModel: SelectionModel;
}

/** The Join bodies tool: the first body clicked, waiting for the second. */
export class JoinTool implements Tool {
  /** The first body clicked with the Join tool, waiting for the second. */
  first: DBodyRef | null = null;

  constructor(private readonly app: JoinToolApp) {}

  /** The bar, rack or gear under the cursor (bars first, as they are drawn over gears). */
  bodyAt(w: Vec): DBodyRef | null {
    const l = this.app.locate.link(w);
    if (l) return { kind: 'link', id: l.id };
    const g = this.app.locate.propeller(w) ?? this.app.locate.gear(w); // a propeller's motor is its hub, so it picks the propeller
    if (g) return { kind: 'gear', id: g.id };
    // the part of a motor's housing outside its gear is the motor
    const h = this.app.locate.housing(w);
    return h ? { kind: 'motor', id: h.id } : null;
  }

  bodySelection(ref: DBodyRef): Selection {
    return (ref.kind === 'link' ? { kind: 'link', id: ref.id } : { kind: 'gear', id: ref.id });
  }

  press(w: Vec) {
    const hit = this.bodyAt(w);
    if (!hit) {
      this.first = null;
      this.app.selModel.current = null;
    } else if (!this.first || sameBody(this.first, hit) || !bodyExists(this.app.doc.design, this.first)) {
      this.first = this.first && sameBody(this.first, hit) ? null : hit; // the same body again cancels
      this.app.selModel.current = this.first ? this.bodySelection(hit) : null;
    } else {
      const first = this.first;
      this.first = null;
      this.app.selModel.current = this.bodySelection(hit);
      this.app.editor.toggleJoin(first, hit);
    }
    this.app.refreshControls();
  }
}
