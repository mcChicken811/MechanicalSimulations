/**
 * Propellers, projected onto the plane: the rotor disk edge-on, blades foreshortened as they
 * turn out of the page, the hub and the motor under it, and the thrust arrow. Their shapes are
 * shared with the joined-body hatching.
 *
 * @module
 */
import { type Design, gearLabel, leverOf } from '../../mechanics/model';
import { arrowLine, line, polygon } from '../draw';
import { C, drawLever, drawPadlock, drawPid, type RenderContext, type Scene, toScreen, type Vec, type View } from '../render';

/** Where a propeller is: `at(u, w)` is on screen the point u along its blade line e and w along its axis n (m). */
export interface PropellerFrame {
  c: Vec;
  R: number;
  e: Vec;
  n: Vec;
  at: (u: number, w: number) => Vec;
  /** Each blade's spin angle a, those behind the plane (sin a < 0) first. */
  blades: number[];
  hand: 1 | -1;
}

export function propellerFrame(v: View, s: Scene, g: Design['gears'][number]): PropellerFrame {
  const P = g.propeller!;
  const c = s.pos(g.center);
  const th = P.angle + s.gearAngle(g.id);
  const phi = s.spinAngle?.(g.id) ?? 0;
  const e: Vec = [Math.cos(th), Math.sin(th)];
  const n: Vec = [-Math.sin(th), Math.cos(th)];
  const N = Math.max(2, Math.min(6, Math.round(P.blades)));
  return {
    c,
    R: g.radius,
    e,
    n,
    at: (u, w) => toScreen(v, [c[0] + u * e[0] + w * n[0], c[1] + u * e[1] + w * n[1]]),
    blades: Array.from({ length: N }, (_, k) => phi + (2 * Math.PI * k) / N).sort((a, b) => Math.sin(a) - Math.sin(b)),
    hand: P.hand ?? 1,
  };
}

/** The motor's box, under the hub. */
export const propellerMotorBox = ({ at, R }: PropellerFrame): Vec[] => [at(-0.13 * R, -0.1 * R), at(0.13 * R, -0.1 * R), at(0.13 * R, -0.5 * R), at(-0.13 * R, -0.5 * R)];

/** The hub: a spinner along the axis. */
export const propellerHub = ({ at, R }: PropellerFrame): Vec[] => [at(-0.09 * R, -0.08 * R), at(0.09 * R, -0.08 * R), at(0.06 * R, 0.1 * R), at(0, 0.15 * R), at(-0.06 * R, 0.1 * R)];

/** The blade at spin angle a: from 0.1 R to the tip, its chord pitched β = 20° to the disk. */
export function propellerBlade({ at, R, hand }: PropellerFrame, a: number): Vec[] {
  const beta = (20 * Math.PI) / 180;
  const [ca, sa] = [Math.cos(a), Math.sin(a)];
  const chord: Vec = [-Math.cos(beta) * sa * hand, Math.sin(beta)]; // in (e, n)
  const pts: Vec[] = [];
  const back: Vec[] = [];
  for (let k = 0; k <= 8; k++) {
    const r = R * (0.1 + (0.9 * k) / 8);
    const w = R * (0.2 - (0.1 * k) / 8) * (k === 8 ? 0.6 : 1);
    pts.push(at(r * ca + 0.5 * w * chord[0], 0.5 * w * chord[1]));
    back.push(at(r * ca - 0.5 * w * chord[0], -0.5 * w * chord[1]));
  }
  return [...pts, ...back.reverse()];
}

/**
 * A propeller, projected onto the plane. Its spin axis n lies in the plane, square to the blade
 * line e; blade k, at spin angle a = φ + 2πk/N, points along cos a e + sin a z, so it shows as a
 * blade foreshortened to cos a of its length, and its chord (pitched 20° to the disk) as
 * −cos β sin a e + sin β n. Blades behind the plane (sin a < 0) are drawn first, paler. Below
 * the hub sits its motor, if it has one; an arrow along the axis shows the thrust while running
 * (which way it will push while editing).
 */
export function drawPropeller(rc: RenderContext, ctx: CanvasRenderingContext2D, v: View, s: Scene, g: Design['gears'][number], color: string, highlight: boolean) {
  const f = propellerFrame(v, s, g);
  const { c, R, at, blades } = f;
  ctx.save();
  if (highlight) {
    ctx.strokeStyle = C.accent;
    ctx.globalAlpha = 0.3;
    ctx.lineWidth = 14;
    ctx.lineCap = 'round';
    line(ctx, at(-R, 0), at(R, 0));
    ctx.globalAlpha = 1;
  }
  // the rotor disk, edge-on
  ctx.strokeStyle = color;
  ctx.globalAlpha = 0.5;
  ctx.lineWidth = 1;
  ctx.setLineDash([3, 4]);
  line(ctx, at(-R, 0), at(R, 0));
  ctx.setLineDash([]);
  ctx.globalAlpha = 1;
  if (g.motor) drawPropellerMotor(rc, ctx, f, g);
  // spinning fast, the blades blur into a band along the disk
  const rate = Math.abs(s.spinRate?.(g.id) ?? 0);
  if (rate > 15) drawBlur(ctx, f, color, rate);
  for (const a of blades) if (Math.sin(a) < 0) drawBlade(ctx, f, a, color);
  polygon(ctx, propellerHub(f));
  ctx.fillStyle = C.ink;
  ctx.fill();
  for (const a of blades) if (Math.sin(a) >= 0) drawBlade(ctx, f, a, color);
  drawThrust(ctx, v, f, s.thrust?.(g.id));
  ctx.font = 'italic 600 12px system-ui, sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillStyle = color;
  if (rc.labels) {
    const lp = at(R + 0.08, 0);
    ctx.fillText(`P${gearLabel(g.id)}`, lp[0] + 8, lp[1] + 10);
  }
  ctx.restore();
  drawControls(ctx, v, s, g, toScreen(v, c));
}

/** Its motor's controls (a PID controller, a lever), and a padlock if braked. */
function drawControls(ctx: CanvasRenderingContext2D, v: View, s: Scene, g: Design['gears'][number], sc: Vec) {
  if (g.motor?.pid) drawPid(ctx, v, s, g);
  if (leverOf(g.motor)) drawLever(ctx, v, s, g);
  if (g.locked) drawPadlock(ctx, [sc[0] - 16, sc[1] - 16]);
}

type Frame = ReturnType<typeof propellerFrame>;

/** The motor under the hub, in its group's colour if joined; a mount under it when on the ground. */
function drawPropellerMotor(rc: RenderContext, ctx: CanvasRenderingContext2D, f: Frame, g: Design['gears'][number]) {
  const joined = rc.groupColors.get(`gear:${g.id}`);
  polygon(ctx, propellerMotorBox(f));
  ctx.fillStyle = joined ?? '#5d6068';
  ctx.fill();
  ctx.strokeStyle = C.ink;
  ctx.lineWidth = 1.2;
  ctx.stroke();
  if (g.motor!.mounted === false || joined) return;
  ctx.strokeStyle = C.ground;
  line(ctx, f.at(-0.2 * f.R, -0.5 * f.R), f.at(0.2 * f.R, -0.5 * f.R));
}

/** A blade at spin angle a: paler when behind the plane. */
function drawBlade(ctx: CanvasRenderingContext2D, f: Frame, a: number, color: string) {
  const behind = Math.sin(a) < 0;
  polygon(ctx, propellerBlade(f, a));
  ctx.fillStyle = color;
  ctx.globalAlpha = behind ? 0.35 : 0.85;
  ctx.fill();
  ctx.globalAlpha = behind ? 0.5 : 1;
  ctx.strokeStyle = C.ink;
  ctx.lineWidth = 1;
  ctx.stroke();
  ctx.globalAlpha = 1;
}

/** Blades spinning at `rate` rad/s, blurred into a band along the disk (denser the faster). */
function drawBlur(ctx: CanvasRenderingContext2D, f: Frame, color: string, rate: number) {
  const { at, R } = f;
  const band = [at(-R, 0.09 * R), at(R, 0.09 * R), at(R, -0.09 * R), at(-R, -0.09 * R)];
  ctx.beginPath();
  band.forEach((p, i) => (i ? ctx.lineTo(p[0], p[1]) : ctx.moveTo(p[0], p[1])));
  ctx.closePath();
  ctx.fillStyle = color;
  ctx.globalAlpha = 0.25 * Math.min(1, rate / 120);
  ctx.fill();
  ctx.globalAlpha = 1;
}

/** The thrust arrow along the axis: its size while running (T, N), the way it pushes for forward spin while editing (T undefined). */
function drawThrust(ctx: CanvasRenderingContext2D, v: View, f: Frame, T: number | undefined) {
  const { c, R, n, hand } = f;
  const sc = toScreen(v, c);
  const tip = (len: number): Vec => [sc[0] + len * n[0], sc[1] - len * n[1]];
  const from = (dir: number) => toScreen(v, [c[0] + 0.18 * R * dir * n[0], c[1] + 0.18 * R * dir * n[1]]);
  if (T === undefined) {
    ctx.globalAlpha = 0.55;
    arrowLine(ctx, from(hand), tip(hand * Math.max(0.5 * R * v.scale, 22)), C.muted, 1.5);
    ctx.globalAlpha = 1;
  } else if (Math.abs(T) > 1e-3) {
    const len = Math.sign(T) * Math.min(14 * Math.sqrt(Math.abs(T)) + 6, 160);
    arrowLine(ctx, from(Math.sign(T)), tip(len + Math.sign(T) * 0.18 * R * v.scale), C.force, 2.5);
  }
}
