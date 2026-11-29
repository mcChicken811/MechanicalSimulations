/**
 * The ground: a terrain line through waypoints, which parts land on, roll and slide along. Its
 * side-panel block (on or off, restitution, friction), selecting it and dragging its waypoints,
 * keeping it under the machine while editing, and the settings the simulator and the equations
 * panel take from it.
 *
 * @module
 */
import { groundSettingsOf } from '../mechanics/run/RunCore';
import type { Deriver } from '../app/Deriver';
import type { DesignDocument } from '../app/DesignDocument';
import type { SelectionModel } from '../app/SelectionModel';
import type { SimulationSession } from '../app/SimulationSession';
import type { Viewport } from '../app/Viewport';
import { type DGround, groundCeiling, groundHeight, lowerGroundUnder, straightGround } from '../mechanics/model';
import { CONTACT_OMEGA, dampingRatio, type GroundSettings } from '../mechanics/simulate';
import { $ } from '../ui/dom';
import { toWorld, type Vec } from '../render/render';
import type { Cue } from '../audio/sound';
import type { PartLocator } from './PartLocator';
import type { ToolName } from './types';

/** How far the ground stays below the machine while editing (m). */
export const GROUND_CLEARANCE = 0.002;

/** What ground editing needs from the rest of the app. */
export interface GroundEditorApp {
  readonly canvas: HTMLCanvasElement;
  readonly deriver: Deriver;
  readonly doc: DesignDocument;
  readonly locate: PartLocator;
  readonly renderInspector: () => void;
  readonly screenOf: (e: PointerEvent | WheelEvent) => Vec;
  readonly selModel: SelectionModel;
  readonly session: SimulationSession;
  readonly sfx: (c: Cue) => void;
  readonly tool: ToolName;
  readonly viewport: Viewport;
}

/** Editing the ground, and the contact settings it gives the simulation. */
/** Where a waypoint at x goes among the ground's (in order of x); null if one is there already (within 1 mm). */
export function freeSlot(points: [number, number][], x: number): number | null {
  const at = points.findIndex((q) => q[0] > x);
  if (at < 0) return points.length;
  const clear = points[at][0] - x > 1e-3 && (at === 0 || x - points[at - 1][0] > 1e-3);
  return clear ? at : null;
}

export class GroundEditor {
  /** The ground is selected (with the waypoint chosen, if any), or null. */
  selected: { waypoint: number | null } | null = null;
  /** A waypoint being dragged up or down. */
  drag: { index: number; pushed: boolean; downSp: Vec; downW: Vec; at: number; live: boolean } | null = null;
  readonly groundBox: HTMLInputElement;
  readonly groundPanel: HTMLDivElement;
  readonly groundInputs: { restitution: HTMLInputElement; friction: HTMLInputElement; };
  readonly groundOut: { restitution: HTMLOutputElement; friction: HTMLOutputElement; };

  constructor(private readonly app: GroundEditorApp) {
    this.groundBox = $<HTMLInputElement>('#ground');
    this.groundPanel = $<HTMLDivElement>('#ground-settings');
    this.groundInputs = {
      restitution: $<HTMLInputElement>('#ground-e'),
      friction: $<HTMLInputElement>('#ground-mu'),
    };
    this.groundOut = { restitution: $<HTMLOutputElement>('#ground-e-out'), friction: $<HTMLOutputElement>('#ground-mu-out') };
    this.groundBox.addEventListener('change', () => {
      this.app.doc.pushUndo();
      if (this.groundBox.checked) this.app.doc.design.ground = this.defaultGround();
      else delete this.app.doc.design.ground;
      this.selected = null;
      this.changed();
      this.app.renderInspector();
    });
    for (const key of ['restitution', 'friction'] as const) {
      this.groundInputs[key].addEventListener('input', () => {
        const g = this.app.doc.design.ground;
        const v = Number(this.groundInputs[key].value);
        if (!g || !Number.isFinite(v)) return;
        g[key] = Math.max(0, v);
        if (this.app.session.sim) this.app.session.sim.ground = this.settings();
        this.groundOut[key].textContent = g[key].toFixed(2);
      });
      this.groundInputs[key].addEventListener('change', this.changed.bind(this));
    }
    this.syncUI();
    /** Double-click on the ground (Select tool): add a waypoint there, on the terrain as it is. */
    this.app.canvas.addEventListener('dblclick', (e) => this.addWaypoint(toWorld(this.app.viewport.view, this.app.screenOf(e as unknown as PointerEvent))));
  }

  /** Double-click on the ground (Select tool, editing): a waypoint added there, on the terrain as it is (not over parts, nor on one). */
  private addWaypoint(w: Vec) {
    const g = this.app.doc.design.ground;
    if (!g || !this.onBareGround(w)) return;
    const x = +w[0].toFixed(3);
    const at = freeSlot(g.points, x);
    if (at === null) return;
    this.app.doc.pushUndo();
    g.points.splice(at, 0, [x, +groundHeight(g, x).toFixed(4)]);
    this.app.selModel.current = null;
    this.app.selModel.multi = null;
    this.selected = { waypoint: at };
    this.app.sfx('place');
    this.changed();
    this.app.renderInspector();
  }

  /**
   * Whether w is on bare ground, editing with the Select tool: double clicks over parts are clicks
   * cycling through what is there.
   */
  private onBareGround(w: Vec): boolean {
    if (this.app.session.sim || this.app.tool !== 'select' || this.distance(w) > 9) return false;
    return !this.app.locate.allAt(w).some((x) => x !== 'ground');
  }

  /** The design's ground for the simulator, or null. */
  settings(): GroundSettings | null {
    return groundSettingsOf(this.app.doc.design);
  }

  note() {
    const g = this.app.doc.design.ground;
    return g ? { ...g, zeta: dampingRatio(g.restitution), omega: CONTACT_OMEGA } : null;
  }

  /** The lowest points of the machine: every joint, and the bottom of every gear rim. */
  machineLows(): Vec[] {
    return [
      ...this.app.doc.design.points.map((p) => [p.x, p.y] as Vec),
      ...this.app.doc.design.gears.flatMap((g) => {
        const c = this.app.doc.design.points.find((p) => p.id === g.center);
        return c && !g.propeller ? [[c.x, c.y - g.radius] as Vec] : []; // a propeller touches nothing
      }),
    ];
  }

  /** Whether any part of the design lies below its ground. */
  belowGround(): boolean {
    const g = this.app.doc.design.ground;
    return !!g && this.machineLows().some(([x, y]) => y < groundHeight(g, x) - 1e-3);
  }

  /** The highest waypoint i can go while the ground stays under every part of the machine. */
  waypointCeiling(i: number): number {
    return groundCeiling(this.app.doc.design.ground!, i, this.machineLows(), GROUND_CLEARANCE);
  }

  /** Lower the ground wherever a part of the machine has gone below it (editing only). */
  keepGroundUnder() {
    if (this.app.doc.design.ground && !this.app.session.sim) lowerGroundUnder(this.app.doc.design.ground, this.machineLows(), GROUND_CLEARANCE);
  }

  /** A new ground: waypoints across the machine and beyond, just below its lowest part. */
  defaultGround(): DGround {
    const lows = this.machineLows();
    const xs = lows.map((p) => p[0]);
    const [lo, hi] = xs.length ? [Math.min(...xs), Math.max(...xs)] : [0, 0];
    const mid = (lo + hi) / 2;
    const half = Math.max(1.5, (hi - lo) / 2 + 1);
    const y = lows.length ? Math.floor((Math.min(...lows.map((p) => p[1])) - GROUND_CLEARANCE - 5e-4) * 100) / 100 : 0;
    return straightGround(y, 0, +(mid - half).toFixed(2), +(mid + half).toFixed(2), 9, 0.3, 0.8);
  }

  /** Distance in pixels from a screen point to the ground's terrain line (with its level ends). */
  distance(w: Vec): number {
    const g = this.app.doc.design.ground;
    if (!g) return Infinity;
    return Math.abs(w[1] - groundHeight(g, w[0])) * this.app.viewport.view.scale;
  }

  /** The waypoint handle under the pointer, if the ground is selected. */
  waypointAt(w: Vec): number | null {
    const g = this.app.doc.design.ground;
    if (!g || !this.selected) return null;
    let best: number | null = null;
    let bestD = 9 / this.app.viewport.view.scale;
    g.points.forEach(([x, y], i) => {
      const d = Math.hypot(x - w[0], y - w[1]);
      if (d < bestD) [best, bestD] = [i, d];
    });
    return best;
  }

  /** Move waypoint i to height y, but never above the machine. */
  setWaypointHeight(i: number, y: number) {
    const g = this.app.doc.design.ground!;
    g.points[i][1] = +Math.min(y, this.waypointCeiling(i)).toFixed(4);
  }

  /** Show the design's ground in the settings panel. */
  syncUI() {
    const g = this.app.doc.design.ground;
    this.groundBox.checked = !!g;
    this.groundPanel.hidden = !g;
    if (!g) this.selected = null;
    if (!g) return;
    this.groundInputs.restitution.value = String(g.restitution);
    this.groundInputs.friction.value = String(g.friction);
    this.groundOut.restitution.textContent = g.restitution.toFixed(2);
    this.groundOut.friction.textContent = g.friction.toFixed(2);
  }

  /** The ground changed: save it, hand it to a running simulation, and redescribe it. */
  changed() {
    this.app.doc.setUnsaved(true);
    this.app.doc.save();
    if (this.app.session.sim) this.app.session.sim.ground = this.settings();
    this.syncUI();
    this.app.deriver.retypeset();
  }

  /** A waypoint let go: the ground as dragged. */
  release() {
    if (this.drag) {
      const moved = this.drag.pushed;
      this.drag = null;
      if (moved) this.changed();
      this.app.renderInspector();
    }
  }
}
