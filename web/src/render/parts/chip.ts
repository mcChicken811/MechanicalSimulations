/**
 * Chips and their wires: a chip is a small dark board with its name and a status light; a wire is a
 * curve from it to what it drives or senses, sagging with its slack and drawn heavier as it nears
 * its length; a snapped wire is two short ends hanging from where it was.
 *
 * @module
 */
import { anchorAt, chipAnchor, type Pose, wireEndAnchor } from '../../mechanics/chips/anchors';
import { chipLabel, type DChip, type Design, type DWire } from '../../mechanics/model';
import { C, isSelected, type Scene, toScreen, type Vec, type View } from '../render';

export type { ChipStatus } from '../../mechanics/chips/ChipBank';

/** A chip's board on screen (px), centred on where it is fixed. */
export const CHIP_SIZE = { w: 24, h: 16 };

/** The pose the scene is drawn at, for placing anchors. */
export function scenePose(s: Scene): Pose {
  return { x: (id) => s.pos(id)[0], y: (id) => s.pos(id)[1], gearAngle: (id) => s.gearAngle(id), motorAngle: (id) => s.motorAngle?.(id) ?? 0 };
}

/** Where a chip is (world), or null if its body is gone. */
export function chipPlace(d: Design, c: DChip, pose: Pose): Vec | null {
  const an = chipAnchor(d, c);
  return an ? anchorAt(an, pose) : null;
}

/** Where a wire's ends are (world): at its chip, and at what it reaches; null if either is gone. */
export function wireEnds(d: Design, w: DWire, pose: Pose): [Vec, Vec] | null {
  const c = d.chips?.find((x) => x.id === w.chip);
  const a = c && chipAnchor(d, c);
  const b = wireEndAnchor(d, w);
  return a && b ? [anchorAt(a, pose), anchorAt(b, pose)] : null;
}

/**
 * The control point of a wire's curve (world): a quadratic curve hanging below the straight line by
 * the sag of a cable of its length, h = √(3/8 · D · slack) (a shallow parabola's length is
 * D + 8h²/3D), capped at 0.3 D + 4 cm so a long slack wire stays tidy. The curve's lowest point
 * is half the control point's drop.
 */
export function wireControl(a: Vec, b: Vec, length: number): Vec {
  const D = Math.hypot(b[0] - a[0], b[1] - a[1]);
  const slack = Math.max(0, length - D);
  const h = Math.min(Math.sqrt((3 / 8) * D * slack), 0.3 * D + 0.04);
  return [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2 - 2 * h];
}

/** Points along a wire's curve (world), for hit testing. */
export function wirePoints(a: Vec, b: Vec, length: number, n = 16): Vec[] {
  const c = wireControl(a, b, length);
  return Array.from({ length: n + 1 }, (_, i) => {
    const t = i / n;
    const [u, m, w] = [(1 - t) ** 2, 2 * t * (1 - t), t * t];
    return [u * a[0] + m * c[0] + w * b[0], u * a[1] + m * c[1] + w * b[1]] as Vec;
  });
}

/** Every wire, then every chip on top. */
export function drawChips(ctx: CanvasRenderingContext2D, v: View, s: Scene) {
  const d = s.design;
  if (!d.chips?.length) return;
  const pose = scenePose(s);
  for (const w of d.wires ?? []) drawWire(ctx, v, s, w, pose);
  for (const c of d.chips) drawChip(ctx, v, s, c, pose);
}

function drawWire(ctx: CanvasRenderingContext2D, v: View, s: Scene, w: DWire, pose: Pose) {
  const ends = wireEnds(s.design, w, pose);
  if (!ends) return;
  const [a, b] = ends.map((p) => toScreen(v, p));
  const stretch = s.wireStretch?.(w.id) ?? NaN;
  ctx.save();
  ctx.lineCap = 'round';
  if (stretch === Infinity) snappedEnds(ctx, a, b);
  else {
    const c = toScreen(v, wireControl(ends[0], ends[1], w.length));
    const selected = isSelected(s, 'wire', w.id) || isSelected(s, 'chip', w.chip);
    if (selected || (s.hover?.kind === 'wire' && s.hover.id === w.id)) wireHalo(ctx, a, c, b, selected);
    wireLine(ctx, a, c, b, Number.isFinite(stretch) ? Math.max(0, Math.min(1, (stretch - 0.8) / 0.2)) : 0);
  }
  ctx.restore();
}

/** A snapped wire: an end hanging from each side. */
function snappedEnds(ctx: CanvasRenderingContext2D, a: Vec, b: Vec) {
  ctx.strokeStyle = C.muted;
  ctx.lineWidth = 1.4;
  for (const p of [a, b]) {
    ctx.beginPath();
    ctx.moveTo(p[0], p[1]);
    ctx.quadraticCurveTo(p[0] + 4, p[1] + 8, p[0] + 1, p[1] + 16);
    ctx.stroke();
  }
}

function sag(ctx: CanvasRenderingContext2D, a: Vec, c: Vec, b: Vec) {
  ctx.beginPath();
  ctx.moveTo(a[0], a[1]);
  ctx.quadraticCurveTo(c[0], c[1], b[0], b[1]);
  ctx.stroke();
}

function wireHalo(ctx: CanvasRenderingContext2D, a: Vec, c: Vec, b: Vec, selected: boolean) {
  ctx.strokeStyle = C.accent;
  ctx.globalAlpha = selected ? 0.45 : 0.3;
  ctx.lineWidth = 7;
  sag(ctx, a, c, b);
  ctx.globalAlpha = 1;
}

/** The wire, heavier and redder as it nears its length (`near` 0 to 1, known only while running), with its plug at the far end. */
function wireLine(ctx: CanvasRenderingContext2D, a: Vec, c: Vec, b: Vec, near: number) {
  ctx.strokeStyle = near > 0 ? mix(C.ink, C.force, near) : C.ink;
  ctx.globalAlpha = 0.8;
  ctx.lineWidth = 1.3 + 1.7 * near;
  sag(ctx, a, c, b);
  ctx.globalAlpha = 1;
  ctx.fillStyle = ctx.strokeStyle;
  ctx.beginPath();
  ctx.arc(b[0], b[1], 2.6, 0, Math.PI * 2);
  ctx.fill();
}

/** A chip's status light: green running, red crashed, amber loading, grey idle. (A function: C is not there yet when this module loads.) */
function statusLight(status: string): string {
  return ({ running: '#3fbf5f', crashed: C.force, loading: '#e0a32e' } as Record<string, string>)[status] ?? '#777';
}

function drawChip(ctx: CanvasRenderingContext2D, v: View, s: Scene, c: DChip, pose: Pose) {
  const at = chipPlace(s.design, c, pose);
  if (!at) return;
  const [x, y] = toScreen(v, at);
  const { w, h } = CHIP_SIZE;
  const selected = isSelected(s, 'chip', c.id);
  ctx.save();
  ctx.translate(x, y);
  if (selected || (s.hover?.kind === 'chip' && s.hover.id === c.id)) {
    ctx.fillStyle = C.accent;
    ctx.globalAlpha = selected ? 0.4 : 0.25;
    ctx.beginPath();
    ctx.roundRect(-w / 2 - 6, -h / 2 - 6, w + 12, h + 12, 6);
    ctx.fill();
    ctx.globalAlpha = 1;
  }
  chipBody(ctx, w, h);
  ctx.fillStyle = '#fff';
  ctx.font = '700 8.5px system-ui, sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  if (s.labels !== false) ctx.fillText(chipLabel(c.id), 3, 0.5);
  ctx.fillStyle = statusLight(s.chipStatus?.(c.id) ?? 'idle');
  ctx.beginPath();
  ctx.arc(-w / 2 + 4.5, -h / 2 + 4.5, 2, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();
}

/** The chip's package: pins along its long sides, its dark body. */
function chipBody(ctx: CanvasRenderingContext2D, w: number, h: number) {
  ctx.strokeStyle = '#8c8f96';
  ctx.lineWidth = 1.4;
  for (let i = 0; i < 4; i++) {
    const px = -w / 2 + 4 + (i * (w - 8)) / 3;
    ctx.beginPath();
    ctx.moveTo(px, -h / 2 - 3);
    ctx.lineTo(px, h / 2 + 3);
    ctx.stroke();
  }
  ctx.fillStyle = '#26282d';
  ctx.strokeStyle = '#55585f';
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.roundRect(-w / 2, -h / 2, w, h, 3);
  ctx.fill();
  ctx.stroke();
}

/** Two #rrggbb colours mixed, t from 0 (a) to 1 (b). */
function mix(a: string, b: string, t: number): string {
  const ch = (h: string, i: number) => parseInt(h.slice(1 + 2 * i, 3 + 2 * i), 16);
  return `rgb(${[0, 1, 2].map((i) => Math.round(ch(a, i) + (ch(b, i) - ch(a, i)) * t)).join(',')})`;
}
