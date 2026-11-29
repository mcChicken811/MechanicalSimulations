/**
 * Racks: a toothed bar, its teeth on the side chosen, in step with the gears meshing with it.
 *
 * @module
 */
import { type DLink, linkLabel, rackPitch } from '../../mechanics/model';
import { line } from '../draw';
import { C, isSelected, linkColor, type RenderContext, type Scene, toScreen, type Vec, type View } from '../render';

/** Where a rack lies: its start, direction e, left normal n, length and angle. */
export function rackFrame(a: Vec, b: Vec) {
  const L = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1e-9;
  const e: Vec = [(b[0] - a[0]) / L, (b[1] - a[1]) / L];
  return { a, e, n: [-e[1], e[0]] as Vec, L, angle: Math.atan2(e[1], e[0]) };
}

/** A gear centre c relative to a rack: ξ along it, and the side (±1) it is on. */
export function onRack(f: ReturnType<typeof rackFrame>, c: Vec) {
  const r: Vec = [c[0] - f.a[0], c[1] - f.a[1]];
  const h = r[0] * f.n[0] + r[1] * f.n[1];
  return { xi: r[0] * f.e[0] + r[1] * f.e[1], side: h >= 0 ? 1 : -1 };
}

/**
 * Outline of a rack from a to b (world), its pitch line on ab: teeth of pitch p on side `side`
 * centred at offset + k p from a, and the body on the other side. Leaves the path open for fill/stroke.
 */
export function rackShape(ctx: CanvasRenderingContext2D, v: View, a: Vec, b: Vec, side: number, p: number, offset: number) {
  const f = rackFrame(a, b);
  const m = p / Math.PI; // module
  const tip = side * m;
  const root = -side * 1.25 * m;
  const back = -side * (1.25 * m + Math.max(0.6 * m, 0.025)); // far edge of the body
  const world = (u: number, h: number) => toScreen(v, [a[0] + f.e[0] * u + f.n[0] * h, a[1] + f.e[1] * u + f.n[1] * h]);
  const profile: [number, number][] = [[-0.5, root], [-0.3, root], [-0.16, tip], [0.16, tip], [0.3, root]];
  const pts: Vec[] = [world(0, back), world(0, root)];
  const k0 = Math.floor(-offset / p) - 1;
  const k1 = Math.ceil((f.L - offset) / p) + 1;
  for (let k = k0; k <= k1; k++)
    for (const [frac, h] of profile) {
      const u = offset + (k + frac) * p;
      if (u > 0 && u < f.L) pts.push(world(u, h));
    }
  pts.push(world(f.L, root), world(f.L, back));
  ctx.beginPath();
  pts.forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y)));
  ctx.closePath();
}

/** A rack: a toothed bar. Its joints sit on the pitch line (dashed). */
export function drawRack(rc: RenderContext, ctx: CanvasRenderingContext2D, v: View, s: Scene, l: DLink, offset: number) {
  const A = s.pos(l.a);
  const B = s.pos(l.b);
  const side = l.rack ?? 1;
  const selected = isSelected(s, 'link', l.id);
  const hovered = s.hover?.kind === 'link' && s.hover.id === l.id;
  const color = linkColor(rc, l.id);
  ctx.save();
  ctx.lineJoin = 'round';
  rackShape(ctx, v, A, B, side, rackPitch(s.design, l.id), offset);
  if (selected || hovered) {
    ctx.strokeStyle = C.accent;
    ctx.globalAlpha = selected ? 0.45 : 0.25;
    ctx.lineWidth = 10;
    ctx.stroke();
    ctx.globalAlpha = 1;
  }
  ctx.fillStyle = color;
  ctx.globalAlpha = 0.35;
  ctx.fill();
  ctx.globalAlpha = 1;
  ctx.lineWidth = 1.5;
  ctx.strokeStyle = '#1f2125';
  ctx.stroke();
  const a = toScreen(v, A);
  const b = toScreen(v, B);
  ctx.strokeStyle = color;
  ctx.lineWidth = 1;
  ctx.setLineDash([3, 4]);
  line(ctx, a, b);
  ctx.setLineDash([]);
  // label on the body side
  const f = rackFrame(A, B);
  const m = rackPitch(s.design, l.id) / Math.PI;
  const off = -side * (1.25 * m + Math.max(0.6 * m, 0.025)) * v.scale - side * 12;
  const [mx, my] = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
  ctx.font = '600 12px system-ui, sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillStyle = C.ink;
  if (rc.labels) ctx.fillText(linkLabel(l.id), mx + f.n[0] * off, my - f.n[1] * off);
  ctx.restore();
}
