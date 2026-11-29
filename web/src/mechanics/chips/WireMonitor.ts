/**
 * Wires during a run: each intact wire's stretch (distance between its ends over its length) at the
 * simulator's state, and snapping one stretched past its length. Snapped wires stay snapped for
 * the rest of the run, across rebuilds and bars breaking. Checking makes no garbage: it runs
 * every step.
 *
 * @module
 */
import type { Design } from '../model';
import type { Simulator } from '../simulate';
import { type Anchor, chipAnchor, placeAnchor, type Pose, wireEndAnchor } from './anchors';

const NONE: readonly number[] = [];

/** The wires of a run: their stretch, and which have snapped. */
export class WireMonitor {
  /** Wires that have snapped this run, by id. */
  readonly snapped = new Set<number>();
  private wires: { id: number; chip: Anchor; end: Anchor; length: number }[] = [];
  /** Stretch of each wire at the last check, in `wires` order. */
  private ratio = new Float64Array(0);
  private sim!: Simulator;
  private drawn = new Map<number, { x: number; y: number }>();
  private pos = new Float64Array(0);
  private gears = new Float64Array(0);
  private housings = new Float64Array(0);
  private gearSlot = new Map<number, number>();
  private housingSlot = new Map<number, number>();
  private readonly xy = new Float64Array(4);
  private readonly pose: Pose = {
    x: (id) => this.coord(id, 0),
    y: (id) => this.coord(id, 1),
    gearAngle: (id) => this.gears[this.gearSlot.get(id) ?? -1] ?? 0,
    motorAngle: (id) => this.housings[this.housingSlot.get(id) ?? -1] ?? 0,
  };

  constructor(design: Design, sim: Simulator) {
    this.rebind(design, sim);
  }

  /** Whether the design has any wires to watch. */
  get empty(): boolean {
    return this.wires.length === 0;
  }

  /** Follow a new simulator (a rebuild, or bars broken): the wires snapped so far stay snapped. */
  rebind(design: Design, sim: Simulator) {
    this.drawn = new Map(design.points.map((p) => [p.id, p]));
    this.sim = sim;
    this.wires = (design.wires ?? []).flatMap((w) => {
      const c = design.chips?.find((x) => x.id === w.chip);
      const chip = c && chipAnchor(design, c);
      const end = wireEndAnchor(design, w);
      return chip && end ? [{ id: w.id, chip, end, length: w.length }] : [];
    });
    this.ratio = new Float64Array(this.wires.length);
    const sys = sim.sys;
    this.pos = new Float64Array(2 * sys.pointIndex.size);
    this.gears = new Float64Array(sys.gearIds.length);
    this.gearSlot = new Map(sys.gearIds.map((id, i) => [id, i]));
    this.housings = new Float64Array(sys.derivation.motorAngles.length);
    this.housingSlot = new Map(sys.derivation.motorAngles.map((m, i) => [m.id, i]));
  }

  /** Measure every intact wire at the simulator's state; the ids of those that snapped now. */
  check(): readonly number[] {
    if (!this.wires.length) return NONE;
    const sys = this.sim.sys;
    sys.positions(this.sim.q, this.pos);
    if (this.gears.length) sys.gearAngles(this.sim.q, this.gears);
    if (this.housings.length) sys.motorAngles(this.sim.q, this.housings);
    let out: number[] | null = null;
    for (let i = 0; i < this.wires.length; i++) {
      const w = this.wires[i];
      if (this.snapped.has(w.id)) {
        this.ratio[i] = Infinity;
        continue;
      }
      placeAnchor(w.chip, this.pose, this.xy, 0);
      placeAnchor(w.end, this.pose, this.xy, 2);
      const r = Math.hypot(this.xy[2] - this.xy[0], this.xy[3] - this.xy[1]) / Math.max(w.length, 1e-9);
      this.ratio[i] = r;
      if (r > 1) {
        this.snapped.add(w.id);
        this.ratio[i] = Infinity;
        (out ??= []).push(w.id);
      }
    }
    return out ?? NONE;
  }

  /** A wire's distance over its length at the last check: Infinity once snapped, NaN if not watched. */
  stretch(id: number): number {
    if (this.snapped.has(id)) return Infinity;
    const i = this.wires.findIndex((w) => w.id === id);
    return i < 0 ? NaN : this.ratio[i];
  }

  /** A joint's coordinate now: from the simulator, or as drawn for a joint it does not move. */
  private coord(id: number, axis: 0 | 1): number {
    const i = this.sim.sys.pointIndex.get(id);
    if (i !== undefined) return this.pos[2 * i + axis];
    const p = this.drawn.get(id);
    return p ? (axis === 0 ? p.x : p.y) : 0;
  }
}
