/**
 * The controls drawn on motors: a lever with its coloured knob, a PID controller's box, its
 * sensor (a flashing light on what it measures, wired to the controller), and the padlock of a
 * locked gear.
 *
 * @module
 */
import { type Design, type DPid, leverOf, motorHousingRadius } from '../../mechanics/model';
import { line } from '../draw';
import { C, isSelected, type Scene, toScreen, type Vec, type View } from '../render';

/**
 * Where the lever on a motor's housing is drawn (screen): its pivot on top of the housing's far
 * end, the knob, and the knob's radius. It tilts with its position, up to 34° either way
 * (forward leans away from the axle), and turns with the housing.
 */
export function leverGeometry(v: View, centre: Vec, turn: number, g: Design['gears'][number]): { base: Vec; knob: Vec; radius: number } {
  if (g.motor?.pid?.lever) {
    // on the PID controller's outer side, sticking out sideways and leaning up for a higher target
    const P = pidGeometry(v, centre, turn, g);
    const t = g.motor.pid.lever.position * 0.6;
    const local: [Vec, Vec] = [[P.side * P.w * 0.5, 0], [P.side * (P.w * 0.5 + 20 * Math.cos(t)), -20 * Math.sin(t)]];
    const [cs, sn] = [Math.cos(P.rot), Math.sin(P.rot)];
    const [base, knob] = local.map(([x, y]): Vec => [P.c[0] + x * cs - y * sn, P.c[1] + x * sn + y * cs]);
    return { base, knob, radius: 6 };
  }
  if (g.propeller) {
    // on the side of the propeller's motor, leaning towards the blades for forward
    const th = g.propeller.angle + turn;
    const [e, n] = [[Math.cos(th), Math.sin(th)], [-Math.sin(th), Math.cos(th)]];
    const R = g.radius;
    const base = toScreen(v, [centre[0] + 0.13 * R * e[0] - 0.32 * R * n[0], centre[1] + 0.13 * R * e[1] - 0.32 * R * n[1]]);
    const t = (g.motor?.lever?.position ?? 0) * 0.6;
    const [dx, dy] = [Math.cos(t) * e[0] + Math.sin(t) * n[0], Math.cos(t) * e[1] + Math.sin(t) * n[1]];
    const len = Math.max(0.4 * R * v.scale, 18);
    return { base, knob: [base[0] + len * dx, base[1] - len * dy], radius: Math.min(Math.max(0.1 * R * v.scale, 6), 12) };
  }
  const c = toScreen(v, centre);
  const r = Math.max(motorHousingRadius(g) * v.scale, 9);
  const len = Math.max(r * 1.1, 18);
  const tilt = (g.motor?.lever?.position ?? 0) * 0.6;
  // in the housing's frame (screen axes: y down), then turned by −turn like the housing
  const local: [Vec, Vec] = [[r * 2.15, -r * 0.9], [r * 2.15 + len * Math.sin(tilt), -r * 0.9 - len * Math.cos(tilt)]];
  const [cs, sn] = [Math.cos(-turn), Math.sin(-turn)];
  const [base, knob] = local.map(([x, y]): Vec => [c[0] + x * cs - y * sn, c[1] + x * sn + y * cs]);
  return { base, knob, radius: Math.min(Math.max(r * 0.28, 6), 14) };
}

/**
 * Where a motor's PID controller is drawn (screen): a small box under the far end of a gear's
 * motor housing (beside a propeller's motor), its centre, size, turn (screen radians) and the
 * side its lever sticks out of.
 */
export function pidGeometry(v: View, centre: Vec, turn: number, g: Design['gears'][number]): { c: Vec; w: number; h: number; rot: number; side: 1 | -1 } {
  const [w, h] = [30, 15];
  if (g.propeller) {
    const th = g.propeller.angle + turn;
    const [e, n] = [[Math.cos(th), Math.sin(th)], [-Math.sin(th), Math.cos(th)]];
    const R = g.radius;
    const at = toScreen(v, [centre[0] - 0.13 * R * e[0] - 0.32 * R * n[0], centre[1] - 0.13 * R * e[1] - 0.32 * R * n[1]]);
    const [ex, ey] = [e[0], -e[1]]; // e on screen
    return { c: [at[0] - (w / 2 + 3) * ex, at[1] - (w / 2 + 3) * ey], w, h, rot: Math.atan2(ey, ex), side: -1 };
  }
  const c = toScreen(v, centre);
  const r = Math.max(motorHousingRadius(g) * v.scale, 9);
  const [x, y] = [r * 2.15, r * 0.9 + h / 2 + 3];
  const [cs, sn] = [Math.cos(-turn), Math.sin(-turn)];
  return { c: [c[0] + x * cs - y * sn, c[1] + x * sn + y * cs], w, h, rot: -turn, side: 1 };
}

/** The motor's turn the PID box and its lever ride on: the housing's, or a propeller's hub. */
export const motorTurn = (s: Scene, g: Design['gears'][number]) => (g.propeller ? s.gearAngle(g.id) : (s.motorAngle?.(g.id) ?? 0));

/** A PID controller: a dark box with its name and a light in its colour. */
export function drawPid(ctx: CanvasRenderingContext2D, v: View, s: Scene, g: Design['gears'][number]) {
  const pid = g.motor!.pid!;
  const P = pidGeometry(v, s.pos(g.center), motorTurn(s, g), g);
  const selected = isSelected(s, 'pid', g.id);
  const hovered = s.hover?.kind === 'pid' && s.hover.id === g.id;
  ctx.save();
  ctx.translate(P.c[0], P.c[1]);
  ctx.rotate(P.rot);
  if (selected || hovered) {
    ctx.fillStyle = C.accent;
    ctx.globalAlpha = selected ? 0.4 : 0.25;
    ctx.beginPath();
    ctx.roundRect(-P.w / 2 - 5, -P.h / 2 - 5, P.w + 10, P.h + 10, 7);
    ctx.fill();
    ctx.globalAlpha = 1;
  }
  ctx.fillStyle = '#26282d';
  ctx.strokeStyle = pid.color;
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.roundRect(-P.w / 2, -P.h / 2, P.w, P.h, 4);
  ctx.fill();
  ctx.stroke();
  ctx.fillStyle = '#fff';
  ctx.font = '700 8.5px system-ui, sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText('PID', 3, 0.5);
  ctx.fillStyle = pid.sensor ? pid.color : '#777';
  ctx.beginPath();
  ctx.arc(-P.w / 2 + 5, 0, 2.2, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();
}

/** Where a sensor sits (world): on its joint, at its bar's middle, or at its gear's centre. */
export function sensorAt(s: Scene, sensor: NonNullable<DPid['sensor']>): Vec | null {
  const { kind, id } = sensor.body;
  const has = (pid: number) => s.design.points.some((p) => p.id === pid);
  if (kind === 'point') return has(id) ? s.pos(id) : null;
  if (kind === 'link') return barMiddle(s, id, has);
  const g = s.design.gears.find((x) => x.id === id);
  return g && has(g.center) ? s.pos(g.center) : null;
}

/** A bar's middle now, or null if it or a joint of it is gone. */
function barMiddle(s: Scene, id: number, has: (pid: number) => boolean): Vec | null {
  const l = s.design.links.find((x) => x.id === id);
  if (!l || !has(l.a) || !has(l.b)) return null;
  const [a, b] = [s.pos(l.a), s.pos(l.b)];
  return [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
}

export const QUANTITY_MARK: Record<string, string> = { x: 'x', y: 'y', angle: 'θ', vx: 'ẋ', vy: 'ẏ', omega: 'θ̇', spin: 'rpm' };

/** A sensor: a little box with a flashing light in its controller's colour, wired to the controller. */
export function drawSensor(ctx: CanvasRenderingContext2D, v: View, s: Scene, g: Design['gears'][number]) {
  const pid = g.motor!.pid!;
  const at = sensorAt(s, pid.sensor!);
  if (!at) return;
  const sc = toScreen(v, at);
  const p: Vec = [sc[0] + 11, sc[1] - 11]; // beside the joint or centre, not on it
  const P = pidGeometry(v, s.pos(g.center), motorTurn(s, g), g);
  ctx.save();
  ctx.strokeStyle = pid.color;
  ctx.globalAlpha = 0.45;
  ctx.lineWidth = 1.2;
  ctx.setLineDash([4, 4]);
  line(ctx, p, P.c);
  ctx.setLineDash([]);
  ctx.globalAlpha = 1;
  ctx.fillStyle = '#26282d';
  ctx.strokeStyle = '#fff';
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.roundRect(p[0] - 7, p[1] - 7, 14, 14, 3);
  ctx.fill();
  ctx.stroke();
  // the light flashes twice a second
  const on = (performance.now() / 1000) % 0.5 < 0.18;
  ctx.fillStyle = pid.color;
  ctx.globalAlpha = on ? 1 : 0.3;
  if (on) {
    ctx.shadowColor = pid.color;
    ctx.shadowBlur = 10;
  }
  ctx.beginPath();
  ctx.arc(p[0], p[1], 3.6, 0, Math.PI * 2);
  ctx.fill();
  ctx.shadowBlur = 0;
  ctx.globalAlpha = 1;
  ctx.font = 'italic 600 11px system-ui, sans-serif';
  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';
  ctx.fillStyle = pid.color;
  ctx.fillText(QUANTITY_MARK[pid.sensor!.quantity], p[0] + 10, p[1]);
  ctx.restore();
}

export function drawLever(ctx: CanvasRenderingContext2D, v: View, s: Scene, g: Design['gears'][number]) {
  const lever = leverOf(g.motor)!.lever;
  const { base, knob, radius } = leverGeometry(v, s.pos(g.center), motorTurn(s, g), g);
  const selected = isSelected(s, 'lever', g.id);
  const hovered = s.hover?.kind === 'lever' && s.hover.id === g.id;
  ctx.save();
  ctx.lineCap = 'round';
  ctx.strokeStyle = C.ink;
  ctx.lineWidth = Math.max(2.5, radius * 0.45);
  line(ctx, base, knob);
  ctx.fillStyle = C.ink; // the pivot
  ctx.beginPath();
  ctx.arc(base[0], base[1], Math.max(3, radius * 0.5), 0, Math.PI * 2);
  ctx.fill();
  if (selected || hovered) {
    ctx.fillStyle = C.accent;
    ctx.globalAlpha = selected ? 0.4 : 0.25;
    ctx.beginPath();
    ctx.arc(knob[0], knob[1], radius + 6, 0, Math.PI * 2);
    ctx.fill();
    ctx.globalAlpha = 1;
  }
  ctx.fillStyle = lever.color;
  ctx.strokeStyle = '#fff';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.arc(knob[0], knob[1], radius, 0, Math.PI * 2);
  ctx.fill();
  ctx.stroke();
  ctx.restore();
}

/** Small padlock marking a gear that is locked against turning. */
export function drawPadlock(ctx: CanvasRenderingContext2D, [x, y]: Vec) {
  ctx.save();
  ctx.strokeStyle = C.ink;
  ctx.fillStyle = C.ink;
  ctx.lineWidth = 1.8;
  ctx.beginPath();
  ctx.arc(x, y - 3, 3.6, Math.PI, 0);
  ctx.lineTo(x + 3.6, y);
  ctx.moveTo(x - 3.6, y);
  ctx.lineTo(x - 3.6, y - 3);
  ctx.stroke();
  ctx.beginPath();
  ctx.roundRect(x - 5.5, y, 11, 8, 1.5);
  ctx.fill();
  ctx.restore();
}
