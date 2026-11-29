/**
 * Keeping chips and wires consistent with the rest of the design: dropping those whose body or
 * end is gone, and keeping one driver per motor and per PID controller.
 *
 * @module
 */
import type { DBodyRef, Design, DWire } from '../model';

/** Whether a body a chip can sit on is in the design (a housing: its gear has a motor). */
export function chipBodyExists(d: Design, ref: DBodyRef): boolean {
  if (ref.kind === 'link') return d.links.some((l) => l.id === ref.id);
  const g = d.gears.find((x) => x.id === ref.id);
  return !!g && (ref.kind === 'gear' || !!g.motor);
}

/** Whether what a wire's far end is on is in the design. */
export function wireEndExists(d: Design, w: DWire): boolean {
  const t = w.to;
  if (t.kind === 'motor') return !!d.gears.find((g) => g.id === t.gear)?.motor;
  if (t.kind === 'pid') return !!d.gears.find((g) => g.id === t.gear)?.motor?.pid;
  if (t.body.kind === 'point') return d.points.some((p) => p.id === t.body.id);
  return chipBodyExists(d, { kind: t.body.kind, id: t.body.id });
}

/**
 * Drop chips on bodies that are gone and wires whose chip or end is gone; then keep one driver per
 * motor (a motor with a PID controller is driven by the controller, so its motor wire goes) and
 * one chip per PID controller. Returns whether anything changed.
 */
export function pruneChips(d: Design): boolean {
  const before = (d.chips?.length ?? 0) + (d.wires?.length ?? 0);
  if (!d.chips?.length && !d.wires?.length) return false;
  d.chips = (d.chips ?? []).filter((c) => !c.on || chipBodyExists(d, c.on));
  const chips = new Set(d.chips.map((c) => c.id));
  const driven = new Set<string>();
  d.wires = (d.wires ?? []).filter((w) => {
    if (!chips.has(w.chip) || !wireEndExists(d, w)) return false;
    if (w.to.kind === 'sensor') return true;
    if (w.to.kind === 'motor' && d.gears.find((g) => g.id === (w.to as { gear: number }).gear)?.motor?.pid) return false;
    const key = `${w.to.kind}:${w.to.gear}`;
    if (driven.has(key)) return false;
    driven.add(key);
    return true;
  });
  return d.chips.length + d.wires.length !== before;
}
