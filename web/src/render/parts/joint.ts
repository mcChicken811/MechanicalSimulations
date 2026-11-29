/**
 * Joints and how they are held: pins to the ground, rails (on the ground or on a body) with their
 * end stops, the rail being set with the Slider tool, and masses hung on joints.
 *
 * @module
 */
import { type DBodyRef, type DPoint, pointLabel, railOf } from '../../mechanics/model';
import { dot, line } from '../draw';
import { heatColor, WHITE_HOT } from '../heat';
import { C, gearColor, isSelected, linkColor, type RenderContext, type Scene, segmentDistance, toScreen, type Vec, type View } from '../render';

/**
 * How a body has moved since it was drawn: its rotation and the map from drawn positions to
 * where they are now (a bar by its two ends, a gear by its centre and turn).
 */
export function bodyMotion(s: Scene, ref: DBodyRef): { turn: number; map: (p: Vec) => Vec } | null {
  const m = ref.kind === 'link' ? barMoved(s, ref.id) : gearMoved(s, ref);
  if (!m) return null;
  const { o0, o1, turn } = m;
  const [cs, sn] = [Math.cos(turn), Math.sin(turn)];
  return { turn, map: ([x, y]) => [o1[0] + (x - o0[0]) * cs - (y - o0[1]) * sn, o1[1] + (x - o0[0]) * sn + (y - o0[1]) * cs] };
}

/** A body's reference point as drawn (o0) and now (o1), and its turn since. */
type Moved = { o0: Vec; o1: Vec; turn: number };

const drawnJoint = (s: Scene, id: number) => s.design.points.find((q) => q.id === id);

/** A bar: from its end a, turned by the change in its direction. */
function barMoved(s: Scene, id: number): Moved | null {
  const l = s.design.links.find((x) => x.id === id);
  const [a, b] = l ? [drawnJoint(s, l.a), drawnJoint(s, l.b)] : [undefined, undefined];
  if (!l || !a || !b) return null;
  const [pa, pb] = [s.pos(l.a), s.pos(l.b)];
  return { o0: [a.x, a.y], o1: pa, turn: Math.atan2(pb[1] - pa[1], pb[0] - pa[0]) - Math.atan2(b.y - a.y, b.x - a.x) };
}

/** A gear, or its motor's housing: from its centre, turned as it has turned. */
function gearMoved(s: Scene, ref: DBodyRef): Moved | null {
  const g = s.design.gears.find((x) => x.id === ref.id);
  const c = g && drawnJoint(s, g.center);
  if (!g || !c) return null;
  return { o0: [c.x, c.y], o1: s.pos(g.center), turn: ref.kind === 'motor' ? (s.motorAngle?.(g.id) ?? 0) : s.gearAngle(g.id) };
}

/** A joint's rail: across the view for a ground rail, a dashed track on the body otherwise. */
export function drawRail(rc: RenderContext, ctx: CanvasRenderingContext2D, w: number, h: number, v: View, s: Scene, p: DPoint) {
  const r = railOf(p)!;
  const a = (r.angle * Math.PI) / 180;
  ctx.save();
  ctx.lineWidth = 2;
  ctx.setLineDash([10, 6]);
  if (r.on) bodyRail(rc, ctx, v, s, p, r.on, a);
  else if (p.slide?.range) groundRailWithStops(ctx, w, h, v, p, p.slide.range, a);
  else groundRail(ctx, w, h, v, p, a);
  ctx.restore();
}

type Range = NonNullable<NonNullable<DPoint['slide']>['range']>;

/** A ground rail with stops: the track between them (to the edge of the view where one is missing), and a stop bar at each end. */
function groundRailWithStops(ctx: CanvasRenderingContext2D, w: number, h: number, v: View, p: DPoint, range: Range, a: number) {
  const far = (w + h) / v.scale;
  const at = (t: number): Vec => toScreen(v, [p.x + Math.cos(a) * t, p.y + Math.sin(a) * t]);
  ctx.strokeStyle = C.ground;
  ctx.globalAlpha = 0.55;
  line(ctx, at(range.min ?? -far), at(range.max ?? far));
  ctx.globalAlpha = 1;
  ctx.setLineDash([]);
  for (const t of [range.min, range.max]) if (t !== null) drawStop(ctx, at(t), a, C.ground);
}

/** A ground rail without stops: through the drawn position, long enough to cross the view. */
function groundRail(ctx: CanvasRenderingContext2D, w: number, h: number, v: View, p: DPoint, a: number) {
  const [sx, sy] = toScreen(v, [p.x, p.y]);
  const L = w + h;
  const [dx, dy] = [Math.cos(a) * L, -Math.sin(a) * L];
  ctx.strokeStyle = C.ground;
  ctx.globalAlpha = 0.55;
  line(ctx, [sx - dx, sy - dy], [sx + dx, sy + dy]);
}

/** The colour of a body: its bar's, its gear's, or its motor housing's group's. */
function bodyColor(rc: RenderContext, on: DBodyRef): string {
  if (on.kind === 'link') return linkColor(rc, on.id);
  return on.kind === 'motor' ? (rc.groupColors.get(`motor:${on.id}`) ?? C.ink) : gearColor(rc, on.id);
}

/** A rail on a body: a track in the body's colour, moving with it, between its stops (or a short length either way). */
function bodyRail(rc: RenderContext, ctx: CanvasRenderingContext2D, v: View, s: Scene, p: DPoint, on: DBodyRef, a: number) {
  const m = bodyMotion(s, on);
  if (!m) return;
  const range = p.slide?.range;
  const half = railHalf(s, on);
  const along = (t: number) => toScreen(v, m.map([p.x + Math.cos(a) * t, p.y + Math.sin(a) * t]));
  const color = bodyColor(rc, on);
  ctx.strokeStyle = color;
  ctx.lineCap = 'round';
  line(ctx, along(range?.min ?? -half), along(range?.max ?? half));
  ctx.setLineDash([]);
  for (const t of [range?.min ?? null, range?.max ?? null]) if (t !== null) drawStop(ctx, along(t), a + m.turn, color);
}

/** How far a rail on a body runs either way without stops: past a gear's rim, or 0.25 m on a bar or housing. */
function railHalf(s: Scene, on: DBodyRef): number {
  return on.kind === 'gear' ? (s.design.gears.find((g) => g.id === on.id)?.radius ?? 0.1) * 1.4 : 0.25;
}

/** An end stop on a rail at angle `a` (world radians): a short thick bar across the rail. */
export function drawStop(ctx: CanvasRenderingContext2D, [x, y]: Vec, a: number, color: string) {
  const [nx, ny] = [Math.sin(a) * 9, Math.cos(a) * 9]; // across the rail, in screen space (y down)
  ctx.save();
  ctx.strokeStyle = color;
  ctx.lineWidth = 4;
  ctx.lineCap = 'round';
  line(ctx, [x - nx, y - ny], [x + nx, y + ny]);
  ctx.restore();
}

/** The rail being placed: a dashed accent line through the joint, with its angle and any ends chosen. */
export function drawRailPreview(ctx: CanvasRenderingContext2D, w: number, h: number, v: View, r: { at: Vec; angle: number; ends?: number[] }) {
  const [sx, sy] = toScreen(v, r.at);
  const a = (r.angle * Math.PI) / 180;
  const L = w + h;
  ctx.save();
  ctx.strokeStyle = C.accent;
  ctx.lineWidth = 2;
  ctx.setLineDash([8, 6]);
  line(ctx, [sx - Math.cos(a) * L, sy + Math.sin(a) * L], [sx + Math.cos(a) * L, sy - Math.sin(a) * L]);
  ctx.setLineDash([]);
  ctx.fillStyle = C.accent;
  ctx.font = '600 12px system-ui, sans-serif';
  ctx.fillText(`${(((r.angle % 180) + 180) % 180).toFixed(0)}°`, sx + 14, sy - 14);
  for (const t of r.ends ?? []) {
    const p = toScreen(v, [r.at[0] + Math.cos(a) * t, r.at[1] + Math.sin(a) * t]);
    drawStop(ctx, p, a, C.accent);
    ctx.fillText(`${t >= 0 ? '+' : ''}${t.toFixed(2)} m`, p[0] + 10, p[1] + 16);
  }
  ctx.restore();
}

export function drawJoint(rc: RenderContext, ctx: CanvasRenderingContext2D, v: View, s: Scene, p: DPoint) {
  const c = toScreen(v, s.pos(p.id));
  drawHolds(rc, ctx, v, s, p, c);
  const selected = isSelected(s, 'point', p.id);
  if (selected || (s.hover?.kind === 'point' && s.hover.id === p.id)) highlight(ctx, c, selected);
  const r = p.mass > 0 ? 6 + 4 * Math.sqrt(p.mass) : 5;
  dot(ctx, c, r, jointFill(s, p), jointUsed(s, p) ? '#1f2125' : C.muted);
  ctx.font = '600 12px system-ui, sans-serif';
  ctx.textAlign = 'left';
  ctx.textBaseline = 'bottom';
  ctx.fillStyle = C.ink;
  if (rc.labels) jointLabels(ctx, p, c, r);
}

/** What holds a joint, under it: the ground, a slider block along its rail (turned with the body the rail is on), a spoke to the bar it is pinned on. */
function drawHolds(rc: RenderContext, ctx: CanvasRenderingContext2D, v: View, s: Scene, p: DPoint, c: Vec) {
  if (p.kind === 'fixed') drawGround(ctx, c);
  const rail = railOf(p);
  if (rail) drawSlider(ctx, c, (rail.angle * Math.PI) / 180 + (rail.on ? (bodyMotion(s, rail.on)?.turn ?? 0) : 0));
  if (p.pin) drawPinSpoke(rc, ctx, v, s, c, p.pin.id);
}

/** Whether anything holds the joint: a bar, a spring, or a gear (as its centre or a pin on it). */
function jointUsed(s: Scene, p: DPoint): boolean {
  return [...s.design.links, ...s.design.springs].some((l) => l.a === p.id || l.b === p.id) || p.gear !== undefined || s.design.gears.some((g) => g.center === p.id);
}

/** A joint's colour: glowing with its heat, dark with a mass, else white. */
function jointFill(s: Scene, p: DPoint): string {
  const dT = s.heat?.joints.get(p.id) ?? 0;
  if (dT >= 0.05) return `rgb(${heatColor(dT / WHITE_HOT).join(',')})`;
  return p.mass > 0 ? '#2b2d31' : '#fff';
}

/** A selected (stronger) or hovered joint's halo. */
function highlight(ctx: CanvasRenderingContext2D, c: Vec, selected: boolean) {
  ctx.save();
  ctx.globalAlpha = selected ? 0.45 : 0.25;
  dot(ctx, c, 14, C.accent, C.accent, 0);
  ctx.restore();
}

/** A short spoke from a joint to the bar it is pinned on, in the bar's colour. */
function drawPinSpoke(rc: RenderContext, ctx: CanvasRenderingContext2D, v: View, s: Scene, c: Vec, bar: number) {
  const l = s.design.links.find((x) => x.id === bar);
  if (!l) return;
  const [a, b] = [toScreen(v, s.pos(l.a)), toScreen(v, s.pos(l.b))];
  const { s: t } = segmentDistance(c, a, b);
  const foot: Vec = [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
  ctx.save();
  ctx.strokeStyle = linkColor(rc, l.id);
  ctx.lineWidth = 4;
  ctx.lineCap = 'round';
  line(ctx, c, foot);
  ctx.restore();
  dot(ctx, c, 8, linkColor(rc, l.id), C.ink, 2);
}

/** The joint's name, and its mass if it has one. */
function jointLabels(ctx: CanvasRenderingContext2D, p: DPoint, c: Vec, r: number) {
  ctx.fillText(pointLabel(p.id), c[0] + r + 4, c[1] - r - 2);
  if (p.mass <= 0) return;
  ctx.font = '11px system-ui, sans-serif';
  ctx.textBaseline = 'top';
  ctx.fillStyle = C.muted;
  ctx.fillText(`${+p.mass.toFixed(2)} kg`, c[0] + r + 4, c[1] + r - 2);
}

export function drawGround(ctx: CanvasRenderingContext2D, [x, y]: Vec) {
  ctx.save();
  ctx.fillStyle = '#d9d9d2';
  ctx.strokeStyle = C.ground;
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(x, y);
  ctx.lineTo(x - 13, y + 20);
  ctx.lineTo(x + 13, y + 20);
  ctx.closePath();
  ctx.fill();
  ctx.stroke();
  line(ctx, [x - 20, y + 20], [x + 20, y + 20]);
  ctx.lineWidth = 1.5;
  for (let i = -18; i <= 14; i += 8) line(ctx, [x + i, y + 28], [x + i + 7, y + 21]);
  ctx.restore();
}

/** A slider block along a rail at `angle` (world radians). */
export function drawSlider(ctx: CanvasRenderingContext2D, [x, y]: Vec, angle: number) {
  ctx.save();
  ctx.fillStyle = '#e4e4dd';
  ctx.strokeStyle = C.ground;
  ctx.lineWidth = 2;
  ctx.translate(x, y);
  ctx.rotate(-angle); // the screen's y points down
  const [w, h] = [34, 18];
  ctx.beginPath();
  ctx.roundRect(-w / 2, -h / 2, w, h, 4);
  ctx.fill();
  ctx.stroke();
  ctx.restore();
}
