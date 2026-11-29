/**
 * Where chips and wire ends are: a point fixed on a bar, a gear, a motor housing or the ground,
 * resolved once from the design into an `Anchor`, then placed at any pose without lookups or
 * allocation (the wires are checked every step).
 *
 * @module
 */
import type { DBodyRef, DChip, Design, DWire } from '../model';

/** A pose to place anchors in: joint positions and turns since the drawing (rad). */
export interface Pose {
  x(id: number): number;
  y(id: number): number;
  gearAngle(id: number): number;
  motorAngle(id: number): number;
}

/**
 * A point fixed on something, resolved: on a bar (u along a → b from a, v to its left, m), turning
 * with a gear or a motor housing about its centre (u, v in its drawn frame, m), on a joint, or
 * fixed in the world.
 */
export type Anchor =
  | { kind: 'bar'; a: number; b: number; u: number; v: number }
  | { kind: 'gear'; center: number; gear: number; u: number; v: number }
  | { kind: 'housing'; center: number; gear: number; u: number; v: number }
  | { kind: 'point'; id: number }
  | { kind: 'world'; x: number; y: number };

/** The anchor of a point `at` on a body (null: the ground), or null if the body is not in the design. */
export function anchorOn(d: Design, on: DBodyRef | null, at: readonly [number, number]): Anchor | null {
  if (!on) return { kind: 'world', x: at[0], y: at[1] };
  if (on.kind === 'link') {
    const l = d.links.find((x) => x.id === on.id);
    return l ? { kind: 'bar', a: l.a, b: l.b, u: at[0], v: at[1] } : null;
  }
  const g = d.gears.find((x) => x.id === on.id);
  if (!g || (on.kind === 'motor' && !g.motor)) return null;
  return { kind: on.kind === 'motor' ? 'housing' : 'gear', center: g.center, gear: g.id, u: at[0], v: at[1] };
}

/** Where a chip is fixed. */
export const chipAnchor = (d: Design, c: DChip): Anchor | null => anchorOn(d, c.on, c.at);

/** Where a wire's far end is: the motor's axle (for a motor or its PID controller), or the point on the part it senses. */
export function wireEndAnchor(d: Design, w: DWire): Anchor | null {
  const t = w.to;
  if (t.kind !== 'sensor') {
    const g = d.gears.find((x) => x.id === t.gear);
    if (!g?.motor || (t.kind === 'pid' && !g.motor.pid)) return null;
    return { kind: 'point', id: g.center };
  }
  if (t.body.kind === 'point') return d.points.some((p) => p.id === t.body.id) ? { kind: 'point', id: t.body.id } : null;
  return anchorOn(d, { kind: t.body.kind, id: t.body.id }, t.at);
}

/** Place an anchor at a pose: writes x, y into out[k], out[k + 1]. */
export function placeAnchor(an: Anchor, pose: Pose, out: { [i: number]: number }, k: number) {
  switch (an.kind) {
    case 'world':
      out[k] = an.x;
      out[k + 1] = an.y;
      return;
    case 'point':
      out[k] = pose.x(an.id);
      out[k + 1] = pose.y(an.id);
      return;
    case 'bar': {
      const [ax, ay] = [pose.x(an.a), pose.y(an.a)];
      let [dx, dy] = [pose.x(an.b) - ax, pose.y(an.b) - ay];
      const L = Math.hypot(dx, dy) || 1;
      [dx, dy] = [dx / L, dy / L];
      out[k] = ax + an.u * dx - an.v * dy;
      out[k + 1] = ay + an.u * dy + an.v * dx;
      return;
    }
    default: {
      const t = an.kind === 'gear' ? pose.gearAngle(an.gear) : pose.motorAngle(an.gear);
      const [c, s] = [Math.cos(t), Math.sin(t)];
      out[k] = pose.x(an.center) + an.u * c - an.v * s;
      out[k + 1] = pose.y(an.center) + an.u * s + an.v * c;
    }
  }
}

/** An anchor's place at a pose, as [x, y]. */
export function anchorAt(an: Anchor, pose: Pose): [number, number] {
  const out: [number, number] = [0, 0];
  placeAnchor(an, pose, out, 0);
  return out;
}

/**
 * The offset `at` that puts a point at world position w on a body (null: the ground) at a pose:
 * the inverse of placing it, for putting chips and sensor ends where they are clicked.
 */
export function offsetOn(d: Design, on: DBodyRef | null, w: readonly [number, number], pose: Pose): [number, number] | null {
  if (!on) return [w[0], w[1]];
  if (on.kind === 'link') {
    const l = d.links.find((x) => x.id === on.id);
    if (!l) return null;
    const [ax, ay] = [pose.x(l.a), pose.y(l.a)];
    let [dx, dy] = [pose.x(l.b) - ax, pose.y(l.b) - ay];
    const L = Math.hypot(dx, dy) || 1;
    [dx, dy] = [dx / L, dy / L];
    const [rx, ry] = [w[0] - ax, w[1] - ay];
    return [rx * dx + ry * dy, -rx * dy + ry * dx];
  }
  const g = d.gears.find((x) => x.id === on.id);
  if (!g) return null;
  const t = on.kind === 'motor' ? pose.motorAngle(g.id) : pose.gearAngle(g.id);
  const [c, s] = [Math.cos(t), Math.sin(t)];
  const [rx, ry] = [w[0] - pose.x(g.center), w[1] - pose.y(g.center)];
  return [rx * c + ry * s, -rx * s + ry * c];
}

/** The pose of the drawing itself: joints where drawn, nothing turned. */
export function drawnPose(d: Design): Pose {
  const at = new Map(d.points.map((p) => [p.id, p]));
  return { x: (id) => at.get(id)?.x ?? 0, y: (id) => at.get(id)?.y ?? 0, gearAngle: () => 0, motorAngle: () => 0 };
}
