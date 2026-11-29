/**
 * Dimensions on the drawing, as in CAD: a length as a dimension line with extension lines and
 * arrowheads, a radius as an arrow from the centre, a joint's position as a label; where each
 * is drawn (after dragging), and which one is under the mouse.
 *
 * @module
 */
import { type DDimension } from '../mechanics/model';
import { haloText, line } from './draw';
import { type Scene, toScreen, type Vec, type View } from './render';

export const DIM = '#1f6f8b';

/** A small open arrowhead at b, pointing away from a (screen). */
export function dimHead(ctx: CanvasRenderingContext2D, a: Vec, b: Vec) {
  const [dx, dy] = [b[0] - a[0], b[1] - a[1]];
  const L = Math.hypot(dx, dy) || 1;
  const [ux, uy] = [dx / L, dy / L];
  ctx.beginPath();
  ctx.moveTo(b[0] - 7 * ux - 3.5 * uy, b[1] - 7 * uy + 3.5 * ux);
  ctx.lineTo(b[0], b[1]);
  ctx.lineTo(b[0] - 7 * ux + 3.5 * uy, b[1] - 7 * uy - 3.5 * ux);
  ctx.stroke();
}

/** What dimension geometry needs from a scene. */
export type DimScene = Pick<Scene, 'design' | 'pos' | 'gearAngle'>;

/**
 * Where a dimension is drawn (screen): its lines, arrowheads, and text (anchor, rotation,
 * alignment) — shared by drawing and by picking it up to drag.
 */
export interface DimGeom {
  lines: [Vec, Vec][];
  faint: [Vec, Vec][];
  heads: [Vec, Vec][];
  dot?: Vec;
  text: { at: Vec; rot: number; align: CanvasTextAlign; base: CanvasTextBaseline; value: (digits: number) => string };
}

/**
 * The normal a bar's or spring's dimension line is offset along (world, unit): its upper side,
 * or its right side for an upright one. A dimension's `offset` is signed along it.
 */
export function dimNormal(pa: Vec, pb: Vec): Vec {
  const [dx, dy] = [pb[0] - pa[0], pb[1] - pa[1]];
  const L = Math.hypot(dx, dy) || 1;
  let [nx, ny] = [-dy / L, dx / L];
  if (ny < 0 || (ny === 0 && nx < 0)) [nx, ny] = [-nx, -ny];
  return [nx, ny];
}

/** A dimension line's default distance from its part: 20 px. */
export const DIM_OFFSET_PX = 20;

export function dimGeom(v: View, s: DimScene, d: DDimension): DimGeom | null {
  if (d.kind === 'point') return jointDim(v, s, d);
  if (d.kind === 'link' || d.kind === 'spring') return lengthDim(v, s, d);
  return radiusDim(v, s, d);
}

const hasJoint = (s: DimScene, id: number) => s.design.points.some((p) => p.id === id);

/** A length or radius in metres, to a number of decimals. */
const metres = (x: number, pre = '') => (digits: number) => `${pre}${x.toFixed(digits)} m`;

/** A joint's position: (x, y) beside it, or where it was dragged to with a faint leader. */
function jointDim(v: View, s: DimScene, d: DDimension): DimGeom | null {
  if (!hasJoint(s, d.id)) return null;
  const p = s.pos(d.id);
  const sp = toScreen(v, p);
  const at: Vec = d.dx !== undefined && d.dy !== undefined ? toScreen(v, [p[0] + d.dx, p[1] + d.dy]) : [sp[0] + 9, sp[1] + 8];
  const far = Math.hypot(at[0] - sp[0], at[1] - sp[1]) > 18;
  return { lines: [], faint: far ? [[sp, at]] : [], heads: [], text: { at, rot: 0, align: 'left', base: 'top', value: (digits) => `(${p[0].toFixed(digits)}, ${p[1].toFixed(digits)})` } };
}

/** A bar's or spring's length: a dimension line beside it, `offset` away, with extension lines and its value along it. */
function lengthDim(v: View, s: DimScene, d: DDimension): DimGeom | null {
  const seg = (d.kind === 'link' ? s.design.links : s.design.springs).find((x) => x.id === d.id);
  if (!seg || !hasJoint(s, seg.a) || !hasJoint(s, seg.b)) return null;
  const [pa, pb] = [s.pos(seg.a), s.pos(seg.b)];
  const [A, B] = [toScreen(v, pa), toScreen(v, pb)];
  if (Math.hypot(B[0] - A[0], B[1] - A[1]) < 4) return null;
  const nw = dimNormal(pa, pb);
  const [nx, ny] = [nw[0], -nw[1]]; // on screen
  const off = d.offset !== undefined ? d.offset * v.scale : DIM_OFFSET_PX;
  const sg = off >= 0 ? 1 : -1;
  const [a2, b2]: [Vec, Vec] = [[A[0] + nx * off, A[1] + ny * off], [B[0] + nx * off, B[1] + ny * off]];
  const ext = (P: Vec): [Vec, Vec] => [[P[0] + nx * sg * 5, P[1] + ny * sg * 5], [P[0] + nx * (off + sg * 4), P[1] + ny * (off + sg * 4)]];
  const len = Math.hypot(pb[0] - pa[0], pb[1] - pa[1]);
  return {
    lines: [[a2, b2]],
    faint: Math.abs(off) > 6 ? [ext(A), ext(B)] : [],
    heads: [[b2, a2], [a2, b2]],
    text: {
      at: [(a2[0] + b2[0]) / 2 + nx * sg * 2, (a2[1] + b2[1]) / 2 + ny * sg * 2],
      rot: upright(Math.atan2(B[1] - A[1], B[0] - A[0])),
      align: 'center',
      base: ny * sg <= 0 ? 'bottom' : 'top', // on the line's outer side (above it when the line is above the part)
      value: (digits) => `${d.kind === 'spring' ? 'ℓ ' : ''}${metres(len)(digits)}`,
    },
  };
}

/** An angle turned by half a turn if need be, so text along it reads upright. */
function upright(ang: number): number {
  if (ang > Math.PI / 2) return ang - Math.PI;
  return ang < -Math.PI / 2 ? ang + Math.PI : ang;
}

/** A gear's, wheel's or propeller's radius: an arrow from the centre to the rim, at the angle dragged to, with a leader out to the text. */
function radiusDim(v: View, s: DimScene, d: DDimension): DimGeom | null {
  const g = s.design.gears.find((x) => x.id === d.id);
  if (!g || !hasJoint(s, g.center)) return null;
  const c = s.pos(g.center);
  // the angle chosen by dragging, else along a propeller's blade line, else up and to the right
  const a = d.angle ?? (g.propeller ? g.propeller.angle + s.gearAngle(g.id) : Math.PI / 4);
  const C = toScreen(v, c);
  const E = toScreen(v, [c[0] + g.radius * Math.cos(a), c[1] + g.radius * Math.sin(a)]);
  const dist = Math.max(d.dist ?? g.radius, 0);
  const T = toScreen(v, [c[0] + Math.max(dist, g.radius) * Math.cos(a), c[1] + Math.max(dist, g.radius) * Math.sin(a)]);
  const [ux, uy] = [Math.cos(a), -Math.sin(a)];
  return {
    lines: [[C, E], ...(dist > g.radius ? ([[E, T]] as [Vec, Vec][]) : [])],
    faint: [],
    heads: [[C, E]],
    dot: C,
    text: { at: [T[0] + ux * 6, T[1] + uy * 6], rot: 0, align: ux >= 0 ? 'left' : 'right', base: 'middle', value: metres(g.radius, 'R ') },
  };
}

/**
 * The dimension whose line or text is under screen point sp (its index in design.dimensions),
 * so it can be picked up and dragged.
 */
export function dimensionAt(v: View, s: DimScene, sp: Vec, digits = 2): number | null {
  const ctx = document.createElement('canvas').getContext('2d')!;
  ctx.font = '600 11px system-ui, sans-serif';
  const list = s.design.dimensions ?? [];
  for (let k = list.length - 1; k >= 0; k--) {
    const g = dimGeom(v, s, list[k]);
    if (g && (g.lines.some(([a, b]) => segmentDistanceScreen(sp, a, b) < 6) || onText(g.text, ctx.measureText(g.text.value(digits)).width, sp))) return k;
  }
  return null;
}

/** Whether sp is on a dimension's text (`w` px wide), within 4 px, in the text's own turned frame. */
function onText(t: DimGeom['text'], w: number, sp: Vec): boolean {
  const [dx, dy] = [sp[0] - t.at[0], sp[1] - t.at[1]];
  const [u, vv] = [dx * Math.cos(t.rot) + dy * Math.sin(t.rot), -dx * Math.sin(t.rot) + dy * Math.cos(t.rot)];
  const [x0, x1] = TEXT_SPAN[t.align as 'center' | 'left' | 'right'](w);
  const [y0, y1] = TEXT_RISE[t.base as 'bottom' | 'top' | 'middle'];
  return u >= x0 - 4 && u <= x1 + 4 && vv >= y0 - 4 && vv <= y1 + 4;
}

/** A text's horizontal span from its anchor, by alignment; and its vertical (14 px tall), by baseline. */
const TEXT_SPAN = { center: (w: number) => [-w / 2, w / 2], left: (w: number) => [0, w], right: (w: number) => [-w, 0] };
const TEXT_RISE = { bottom: [-14, 0], top: [0, 14], middle: [-7, 7] };

export function segmentDistanceScreen(p: Vec, a: Vec, b: Vec): number {
  const [dx, dy] = [b[0] - a[0], b[1] - a[1]];
  const L2 = dx * dx + dy * dy || 1;
  const t = Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / L2));
  return Math.hypot(p[0] - a[0] - t * dx, p[1] - a[1] - t * dy);
}

/**
 * The dimensions chosen with the Dimension tool, live as the mechanism moves: a bar's or
 * spring's length as a dimension line beside it (extension lines, arrowheads, the value along
 * it), a gear's, wheel's or propeller's radius as an arrow from the centre to the rim, and a
 * joint's position as (x, y) beside it; each where it was dragged to.
 */
export function drawDimensions(ctx: CanvasRenderingContext2D, v: View, s: Scene, digits: number) {
  ctx.save();
  ctx.strokeStyle = DIM;
  ctx.fillStyle = DIM;
  ctx.font = '600 11px system-ui, sans-serif';
  ctx.lineWidth = 1.2;
  for (const d of s.design.dimensions ?? []) {
    const g = dimGeom(v, s, d);
    if (g) drawDimension(ctx, g, digits);
  }
  ctx.restore();
}

/** One dimension: its faint extension lines, its lines and arrowheads, the centre dot of a radius, and its value. */
function drawDimension(ctx: CanvasRenderingContext2D, g: DimGeom, digits: number) {
  ctx.globalAlpha = 0.6;
  for (const [a, b] of g.faint) line(ctx, a, b);
  ctx.globalAlpha = 1;
  for (const [a, b] of g.lines) line(ctx, a, b);
  for (const [a, b] of g.heads) dimHead(ctx, a, b);
  if (g.dot) {
    ctx.beginPath();
    ctx.arc(g.dot[0], g.dot[1], 2, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.save();
  ctx.translate(g.text.at[0], g.text.at[1]);
  ctx.rotate(g.text.rot);
  ctx.textAlign = g.text.align;
  ctx.textBaseline = g.text.base;
  haloText(ctx, g.text.value(digits), 0, g.text.base === 'bottom' ? -1 : g.text.base === 'top' ? 1 : 0);
  ctx.restore();
}
