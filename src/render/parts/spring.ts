/**
 * Springs: a zigzag between their ends, dashed while a tension-only spring is slack.
 *
 * @module
 */
import { type DSpring, springLabel } from '../../mechanics/model';
import { line } from '../draw';
import { C, isSelected, type RenderContext, type Scene, toScreen, type Vec, type View } from '../render';

/** A coil spring drawn as a zigzag with straight leads at both ends. */
export function zigzag(ctx: CanvasRenderingContext2D, a: Vec, b: Vec, coils = 7, width = 9) {
  const dx = b[0] - a[0];
  const dy = b[1] - a[1];
  const len = Math.hypot(dx, dy);
  if (len < 1) return;
  const ux = dx / len;
  const uy = dy / len;
  const lead = Math.min(14, len * 0.15);
  const body = len - 2 * lead;
  ctx.beginPath();
  ctx.moveTo(a[0], a[1]);
  ctx.lineTo(a[0] + ux * lead, a[1] + uy * lead);
  const n = coils * 2;
  for (let i = 1; i < n; i++) {
    const t = lead + (body * i) / n;
    const side = i % 2 ? width : -width;
    ctx.lineTo(a[0] + ux * t - uy * side, a[1] + uy * t + ux * side);
  }
  ctx.lineTo(b[0] - ux * lead, b[1] - uy * lead);
  ctx.lineTo(b[0], b[1]);
  ctx.lineJoin = 'round';
  ctx.stroke();
}

export function drawSpring(rc: RenderContext, ctx: CanvasRenderingContext2D, v: View, s: Scene, sp: DSpring) {
  const a = toScreen(v, s.pos(sp.a));
  const b = toScreen(v, s.pos(sp.b));
  const selected = isSelected(s, 'spring', sp.id);
  const hovered = s.hover?.kind === 'spring' && s.hover.id === sp.id;
  ctx.save();
  if (selected || hovered) {
    ctx.strokeStyle = C.accent;
    ctx.globalAlpha = selected ? 0.45 : 0.25;
    ctx.lineWidth = 22;
    ctx.lineCap = 'round';
    line(ctx, a, b);
    ctx.globalAlpha = 1;
  }
  ctx.strokeStyle = C.spring;
  ctx.lineWidth = 2.2;
  const worldLen = Math.hypot(s.pos(sp.b)[0] - s.pos(sp.a)[0], s.pos(sp.b)[1] - s.pos(sp.a)[1]);
  if (sp.tensionOnly && worldLen < sp.rest) {
    // a slack cable: dashed and straight, as it pulls nothing
    ctx.lineWidth = 1.6;
    ctx.setLineDash([5, 4]);
    line(ctx, a, b);
    ctx.setLineDash([]);
  } else zigzag(ctx, a, b);
  const mx = (a[0] + b[0]) / 2;
  const my = (a[1] + b[1]) / 2;
  const len = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
  const nx = -(b[1] - a[1]) / len;
  const ny = (b[0] - a[0]) / len;
  ctx.font = 'italic 600 12px system-ui, sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillStyle = C.spring;
  if (rc.labels) ctx.fillText(`k${springLabel(sp.id)}`, mx + nx * 20, my + ny * 20);
  ctx.restore();
}
