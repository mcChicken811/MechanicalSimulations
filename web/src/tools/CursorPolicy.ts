/**
 * What the drawing's cursor is at a point, now: what a press there would do. While editing, the
 * tool's own cursor (four arrows over a dimension that can be dragged, an arrow with a plus while
 * placing a copy); while it runs or is paused, what RunTool.press does there: a closed hand pulling,
 * an open one over a part to pull, a pointing one over what a click selects (a chip, a lever, a PID
 * controller, a spring) and over any part in a replay, which only measures; the arrow elsewhere.
 * ToolController, in charge of the drawing, asks it on each pointer event, key and frame, and sets the
 * drawing's cursor (panels/cursor/Cursor) to the form it gives.
 *
 * @module
 */
import type { CursorForm } from '../panels/cursor/cursorArt';
import { dimensionAt, toWorld, type Vec, type View } from '../render/render';
import type { DimensionTool } from './DimensionTool';
import type { PartLocator } from './PartLocator';
import type { ToolName } from './types';

/** What the cursor depends on. */
export interface CursorPolicyApp {
  readonly tool: () => ToolName;
  /** A run (or replay), if there is one. */
  readonly sim: () => boolean;
  readonly replay: () => boolean;
  /** Whether a part is being pulled. */
  readonly pulling: () => boolean;
  /** Whether a copy is following the pointer to be placed. */
  readonly placingCopy: () => boolean;
  /** Whether the background is being edited (its images take the presses). */
  readonly editingBackground: () => boolean;
  /** Whether what the view follows is being picked. */
  readonly pickingFollowed: () => boolean;
  readonly locate: Pick<PartLocator, 'at' | 'chip' | 'lever' | 'pid'>;
  readonly dimTool: Pick<DimensionTool, 'pressing' | 'digits' | 'scene'>;
  readonly view: () => View;
}

/** The cursor for what a press would do. */
export class CursorPolicy {
  constructor(private readonly app: CursorPolicyApp) {}

  /** The cursor at sp (px on the drawing). */
  at(sp: Vec): CursorForm {
    const { app } = this;
    const view = app.view();
    const w = toWorld(view, sp);
    if (app.pickingFollowed()) return 'point';
    if (app.sim()) return this.running(w);
    if (app.editingBackground()) return 'arrow';
    if (app.placingCopy()) return 'copy';
    const tool = app.tool();
    if (tool === 'dimension' && (app.dimTool.pressing?.live || (app.dimTool.digits() !== null && dimensionAt(view, app.dimTool.scene(), sp) !== null))) return 'move';
    return `tool:${tool}`;
  }

  /** While it runs: pulling, a pointing hand over what is selected (a chip, lever, controller, spring; anything in a replay), an open hand over what is pulled, else the arrow. */
  private running(w: Vec): CursorForm {
    const { app } = this;
    if (app.pulling()) return 'grabbing';
    const selects = !!(app.locate.chip(w) || app.locate.lever(w) || app.locate.pid(w));
    const part = app.locate.at(w);
    if (!part && !selects) return 'arrow';
    return app.replay() || selects || part?.kind === 'spring' ? 'point' : 'grab';
  }
}
