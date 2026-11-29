/**
 * What every tool does: respond to a press on the drawing while editing. Tools with something
 * under way (a part being drawn, a joint dragged, a rail's direction being chosen) follow the
 * mouse and the release themselves; the tool controller passes those on.
 *
 * @module
 */
import type { Vec } from '../render/render';

export interface Tool {
  /** A left press at w (world, m), sp on the screen (CSS px). */
  press(w: Vec, sp: Vec): void;
}
