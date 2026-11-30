/**
 * The panels in the drawing as a project file keeps them: every kind of them, each under its own
 * key of the file, and what is in front of what.
 *
 * @module
 */
import type { ProjectFile } from '../../ui/files';
import type { CanvasPanels } from './CanvasPanels';

/** The keys of a project file that hold panels. */
export type PanelKey = 'graphs' | 'pins' | 'sidePanels' | 'programs';

/** A kind of panel in the drawing, as a project keeps it. */
export interface SavedPanelKind {
  key: PanelKey;
  saved(): unknown[];
  /** Those saved (as read, not checked) in place of those open; `project` is the file they are of. */
  restore(saved: unknown, project: ProjectFile): void;
}

/** Every kind of panel in the drawing. */
export class SavedPanels {
  constructor(
    private readonly kinds: SavedPanelKind[],
    private readonly layer: CanvasPanels,
  ) {}

  /** The panels open, by their keys in a project file. */
  saved(): Partial<Record<PanelKey, unknown[]>> {
    return Object.fromEntries(this.kinds.map((k) => [k.key, k.saved()]));
  }

  /** No panels, as a project file has none. */
  none(): Partial<Record<PanelKey, unknown[]>> {
    return Object.fromEntries(this.kinds.map((k) => [k.key, []]));
  }

  /** A project's panels in place of those open, in front of one another as saved; none selected. */
  restore(project: ProjectFile) {
    for (const k of this.kinds) k.restore(project[k.key], project);
    this.layer.restack();
    this.layer.select(null);
    this.layer.place();
  }
}
