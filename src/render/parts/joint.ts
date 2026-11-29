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
  const at = (id: number) => s.design.points.find((q) => q.id === id);
  let o0: Vec;
  let o1: Vec;
  let turn: number;
  if (ref.kind === 'link') {
    const l = s.design.links.find((x) => x.id === ref.id);
    const [a, b] = l ? [at(l.a), at(l.b)] : [undefined, undefined];
    if (!l || !a || !b) return null;
    [o0, o1] = [[a.x, a.y], s.pos(l.a)];
    const [pa, pb] = [s.pos(l.a), s.pos(l.b)];
    turn = Math.atan2(pb[1] - pa[1], pb[0] - pa[0]) - Math.atan2(b.y - a.y, b.x - a.x);
  } else {
    const g = s.design.gears.find((x) => x.id === ref.id);
    const c = g && at(g.center);
    if (!g || !c) return null;
    [o0, o1] = [[c.x, c.y], s.pos(g.center)];
    turn = ref.kind === 'motor' ? (s.motorAngle?.(g.id) ?? 0) : s.gearAngle(g.id);
  }
  const [cs, sn] = [Math.cos(turn), Math.sin(turn)];
  return { turn, map: ([x, y]) => [o1[0] + (x - o0[0]) * cs - (y - o0[1]) * sn, o1[1] + (x - o0[0]) * sn + (y - o0[1]) * cs] };
}

/** A joint's rail: across the view for a ground rail, a dashed track on the body otherwise. */
export function drawRail(rc: RenderContext, ctx: CanvasRenderingContext2D, w: number, h: number, v: View, s: Scene, p: DPoint) {
  const r = railOf(p)!;
  const a = (r.angle * Math.PI) / 180;
  ctx.save();
  ctx.lineWidth = 2;
  ctx.setLineDash([10, 6]);
  const range = p.slide?.range;
  if (!r.on && range) {
    // a ground rail with stops: the track between them, and a stop bar at each end
    const far = (w + h) / v.scale;
    const [lo, hi] = [range.min ?? -far, range.max ?? far];
    const at = (t: number): Vec => toScreen(v, [p.x + Math.cos(a) * t, p.y + Math.sin(a) * t]);
    ctx.strokeStyle = C.ground;
    ctx.globalAlpha = 0.55;
    line(ctx, at(lo), at(hi));
    ctx.globalAlpha = 1;
    ctx.setLineDash([]);
    for (const t of [range.min, range.max]) if (t !== null) drawStop(ctx, at(t), a, C.ground);
  } else if (!r.on) {
    // through the drawn position, long enough to cross the view
    const [sx, sy] = toScreen(v, [p.x, p.y]);
    const L = w + h;
    const [dx, dy] = [Math.cos(a) * L, -Math.sin(a) * L];
    ctx.strokeStyle = C.ground;
    ctx.globalAlpha = 0.55;
    line(ctx, [sx - dx, sy - dy], [sx + dx, sy + dy]);
  } else {
    const m = bodyMotion(s, r.on);
    if (m) {
      const half = r.on.kind === 'gear' ? (s.design.gears.find((g) => g.id === r.on!.id)?.radius ?? 0.1) * 1.4 : 0.25;
      const [lo, hi] = [range?.min ?? -half, range?.max ?? half];
      const along = (t: number) => toScreen(v, m.map([p.x + Math.cos(a) * t, p.y + Math.sin(a) * t]));
      const color = r.on.kind === 'link' ? linkColor(rc, r.on.id) : r.on.kind === 'motor' ? (rc.groupColors.get(`motor:${r.on.id}`) ?? C.ink) : gearColor(rc, r.on.id);
      ctx.strokeStyle = color;
      ctx.lineCap = 'round';
      line(ctx, along(lo), along(hi));
      ctx.setLineDash([]);
      for (const t of [range?.min ?? null, range?.max ?? null]) if (t !== null) drawStop(ctx, along(t), a + m.turn, color);
    }
  }
  ctx.restore();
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
  const used =
    [...s.design.links, ...s.design.springs].some((l) => l.a === p.id || l.b === p.id) ||
    p.gear !== undefined ||
    s.design.gears.some((g) => g.center === p.id);
  const c = toScreen(v, s.pos(p.id));
  const selected = isSelected(s, 'point', p.id);
  const hovered = s.hover?.kind === 'point' && s.hover.id === p.id;

  if (p.kind === 'fixed') drawGround(ctx, c);
  const rail = railOf(p);
  if (rail) {
    // the slider block lies along the rail, turned with the body the rail is on
    const turn = rail.on ? (bodyMotion(s, rail.on)?.turn ?? 0) : 0;
    drawSlider(ctx, c, (rail.angle * Math.PI) / 180 + turn);
  }
  if (p.pin) {
    // a short spoke from the joint to the bar it is pinned on, in the bar's colour
    const l = s.design.links.find((x) => x.id === p.pin!.id);
    if (l) {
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
  }

  if (selected || hovered) {
    ctx.save();
    ctx.globalAlpha = selected ? 0.45 : 0.25;
    dot(ctx, c, 14, C.accent, C.accent, 0);
    ctx.restore();
  }
  const r = p.mass > 0 ? 6 + 4 * Math.sqrt(p.mass) : 5;
  const dT = s.heat?.joints.get(p.id) ?? 0;
  const fill = dT >= 0.05 ? `rgb(${heatColor(dT / WHITE_HOT).join(',')})` : p.mass > 0 ? '#2b2d31' : '#fff';
  dot(ctx, c, r, fill, used ? '#1f2125' : C.muted);

  ctx.font = '600 12px system-ui, sans-serif';
  ctx.textAlign = 'left';
  ctx.textBaseline = 'bottom';
  ctx.fillStyle = C.ink;
  if (!rc.labels) return;
  ctx.fillText(pointLabel(p.id), c[0] + r + 4, c[1] - r - 2);
  if (p.mass > 0) {
    ctx.font = '11px system-ui, sans-serif';
    ctx.textBaseline = 'top';
    ctx.fillStyle = C.muted;
    ctx.fillText(`${+p.mass.toFixed(2)} kg`, c[0] + r + 4, c[1] + r - 2);
  }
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
