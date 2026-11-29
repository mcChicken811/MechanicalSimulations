/**
 * What is chosen in the drawing: the selected part (inspected, measured, its path drawn), the
 * part under the mouse, the parts chosen together (a selection box, Select all or a paste), and
 * the parts copied.
 *
 * @module
 */
import type { PartSet } from '../mechanics/fragment';
import type { Design } from '../mechanics/model';
import type { Selection } from '../render/render';
import type { DesignDocument } from './DesignDocument';

/** What the selection needs from the rest of the app: the design its parts are in. */
export interface SelectionModelApp {
  readonly doc: DesignDocument;
}

/** The selection, the hover, the group chosen together and the clipboard. */
export class SelectionModel {
  current: Selection | null = null;
  hover: Selection | null = null;
  /** Parts chosen together by a selection box, Select all or a paste. */
  multi: PartSet | null = null;
  /** Parts copied with Ctrl/Cmd+C, as a design of their own. */
  clipboard: Design | null = null;

  constructor(private readonly app: SelectionModelApp) {}

  /** Whether a selected part is still in the design. */
  exists(s: Selection): boolean {
    const list = { point: this.app.doc.design.points, link: this.app.doc.design.links, spring: this.app.doc.design.springs, gear: this.app.doc.design.gears, lever: this.app.doc.design.gears, pid: this.app.doc.design.gears }[s.kind];
    return !!list?.some((x) => x.id === s.id);
  }
}
