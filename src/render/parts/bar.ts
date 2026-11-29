/**
 * Bars: drawn straight, or bent by their deflection; coloured by an internal force (green,
 * yellow, red, or the drawing style's ink) when the beam colouring is on.
 *
 * @module
 */
import { type DLink, linkLabel } from '../../mechanics/model';
import { dot, strokePath } from '../draw';
import { inkStressColor, type InkStyleName } from '../inkstyle';
import { C, isSelected, linkColor, type RenderContext, type Scene, toScreen, type Vec, type View } from '../render';

/** A bar's line on screen: straight between its joints, or through its bent shape. */
export function barPath(rc: RenderContext, v: View, s: Scene, l: DLink): Vec[] {
  const [A, B] = [s.pos(l.a), s.pos(l.b)];
  const bend = rc.bends.get(l.id);
  if (!bend || bend.s.length < 2) return [toScreen(v, A), toScreen(v, B)];
  const len = Math.hypot(B[0] - A[0], B[1] - A[1]) || 1e-12;
  const n: Vec = [-(B[1] - A[1]) / len, (B[0] - A[0]) / len]; // left of a → b
  return bend.s.map((u, k) => toScreen(v, [A[0] + u * (B[0] - A[0]) + bend.w[k] * n[0], A[1] + u * (B[1] - A[1]) + bend.w[k] * n[1]]));
}

export function drawBar(rc: RenderContext, ctx: CanvasRenderingContext2D, v: View, s: Scene, l: DLink) {
  const a = toScreen(v, s.pos(l.a));
  const b = toScreen(v, s.pos(l.b));
  const path = barPath(rc, v, s, l);
  const selected = isSelected(s, 'link', l.id);
  const hovered = s.hover?.kind === 'link' && s.hover.id === l.id;
  ctx.save();
  ctx.lineCap = 'round';
  if (selected || hovered) {
    ctx.strokeStyle = C.accent;
    ctx.globalAlpha = selected ? 0.45 : 0.25;
    ctx.lineWidth = 22;
    strokePath(ctx, path);
    ctx.globalAlpha = 1;
  }
  // very light bars (under 5 g: ligaments, tendon anchors) are drawn thin
  const thin = l.mass < 0.005;
  ctx.lineJoin = 'round';
  ctx.strokeStyle = '#1f2125';
  ctx.lineWidth = thin ? 5.5 : 13;
  strokePath(ctx, path);
  ctx.strokeStyle = linkColor(rc, l.id);
  ctx.lineWidth = thin ? 3.5 : 10;
  strokePath(ctx, path);
  // label
  const mx = (a[0] + b[0]) / 2;
  const my = (a[1] + b[1]) / 2;
  const len = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
  const nx = -(b[1] - a[1]) / len;
  const ny = (b[0] - a[0]) / len;
  ctx.font = '600 12px system-ui, sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillStyle = C.ink;
  if (rc.labels) ctx.fillText(linkLabel(l.id), mx + nx * 18, my + ny * 18);
  ctx.restore();
}

/** The colour of a size from 0 to 1: green, through yellow, to red (in a drawing style: blue to white, or grey to black). */
export function stressColor(f: number, style: InkStyleName | null = null): string {
  if (style) return inkStressColor(f, style);
  const x = Math.min(1, Math.max(0, f));
  return `hsl(${Math.round(120 * (1 - x))}, 78%, ${Math.round(44 + 6 * Math.sin(Math.PI * x))}%)`;
}

/** A bar painted by the size of its internal force along it (over its own colour), and the place the diagram's cursor is at. */
export function drawBeamShade(rc: RenderContext, ctx: CanvasRenderingContext2D, v: View, s: Scene, bs: NonNullable<Scene['beamShades']>[number]) {
  const l = s.design.links.find((x) => x.id === bs.link);
  if (!l || bs.s.length < 2) return;
  const a = toScreen(v, s.pos(l.a));
  const b = toScreen(v, s.pos(l.b));
  const grad = ctx.createLinearGradient(a[0], a[1], b[0], b[1]);
  bs.s.forEach((x, k) => grad.addColorStop(Math.min(1, Math.max(0, x)), stressColor(bs.f[k], rc.ink)));
  const path = barPath(rc, v, s, l);
  ctx.save();
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.strokeStyle = '#1f2125';
  ctx.lineWidth = 13;
  strokePath(ctx, path);
  ctx.strokeStyle = grad;
  ctx.lineWidth = 10;
  strokePath(ctx, path);
  if (bs.marker !== null) {
    // on the bent line where it is bent: the point at that fraction along it
    const bend = rc.bends.get(l.id);
    let m: Vec = [a[0] + (b[0] - a[0]) * bs.marker, a[1] + (b[1] - a[1]) * bs.marker];
    if (bend && path.length === bend.s.length) {
      const k = Math.max(1, bend.s.findIndex((u) => u >= bs.marker!));
      const t = (bs.marker - bend.s[k - 1]) / (bend.s[k] - bend.s[k - 1] || 1);
      m = [path[k - 1][0] + t * (path[k][0] - path[k - 1][0]), path[k - 1][1] + t * (path[k][1] - path[k - 1][1])];
    }
    dot(ctx, m, 5, '#fff', C.accent, 2);
  }
  ctx.restore();
}
