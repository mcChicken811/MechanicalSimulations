/**
 * Friction heat: joints and gear teeth glowing from red to white as they warm.
 *
 * @module
 */
import { inkColor, parseColor } from './inkstyle';
import { onRack, rackFrame, type RenderContext, type Scene, toScreen, type Vec, type View } from './render';

/** Temperature rise (K) at which a joint glows white-hot. */
export const WHITE_HOT = 60;

/** Incandescence colour for t = ΔT / WHITE_HOT: dull red → red → orange → yellow → white. */
export function heatColor(t: number): [number, number, number] {
  const stops: [number, number, number, number][] = [
    [0, 110, 10, 0],
    [0.25, 200, 30, 0],
    [0.5, 255, 100, 0],
    [0.75, 255, 200, 50],
    [1, 255, 255, 235],
  ];
  const x = Math.min(Math.max(t, 0), 1);
  for (let i = 1; i < stops.length; i++) {
    if (x <= stops[i][0]) {
      const [a, b] = [stops[i - 1], stops[i]];
      const u = (x - a[0]) / (b[0] - a[0]);
      return [0, 1, 2].map((k) => Math.round(a[k + 1] + (b[k + 1] - a[k + 1]) * u)) as [number, number, number];
    }
  }
  return [255, 255, 235];
}

export function glow(rc: RenderContext, ctx: CanvasRenderingContext2D, [x, y]: Vec, dT: number) {
  if (dT < 0.05) return;
  const t = dT / WHITE_HOT;
  const alpha = Math.min(1, 0.3 + 0.7 * Math.sqrt(Math.min(t, 1)));
  const radius = 12 + 36 * Math.min(Math.sqrt(t), 1.4);
  // like hot metal: the core has the full colour, the halo is cooler (more orange), which also
  // keeps a white-hot joint visible on the light background
  // (in a drawing style: a glow of the ink itself)
  const ink = rc.ink && parseColor(inkColor(rc.ink));
  const rgba = (k: number, a: number) => (ink ? `rgba(${ink[0]},${ink[1]},${ink[2]},${a})` : `rgba(${heatColor(t * k).join(',')},${a})`);
  const grad = ctx.createRadialGradient(x, y, 0, x, y, radius);
  grad.addColorStop(0, rgba(1, alpha));
  grad.addColorStop(0.3, rgba(0.7, alpha * 0.8));
  grad.addColorStop(0.65, rgba(0.45, alpha * 0.35));
  grad.addColorStop(1, rgba(0.3, 0));
  ctx.fillStyle = grad;
  ctx.beginPath();
  ctx.arc(x, y, radius, 0, Math.PI * 2);
  ctx.fill();
}

/** Joints and gear meshes glow with the heat friction has put into them. */
export function drawHeat(rc: RenderContext, ctx: CanvasRenderingContext2D, v: View, s: Scene, heat: NonNullable<Scene['heat']>) {
  ctx.save();
  ctx.globalCompositeOperation = 'source-over';
  for (const [id, dT] of heat.joints) if (s.design.points.some((p) => p.id === id)) glow(rc, ctx, toScreen(v, s.pos(id)), dT);
  for (const [id, dT] of heat.meshes) {
    const at = meshPitchPoint(s, id);
    if (at) glow(rc, ctx, toScreen(v, at), dT);
  }
  for (const [id, dT] of heat.racks) {
    const at = rackPitchPoint(s, id);
    if (at) glow(rc, ctx, toScreen(v, at), dT);
  }
  ctx.restore();
}

/** Where two gears' teeth rub: their pitch point, on the line of centres; null if the mesh or a gear is gone. */
function meshPitchPoint(s: Scene, id: number): Vec | null {
  const m = s.design.meshes.find((x) => x.id === id);
  const ga = m && s.design.gears.find((g) => g.id === m.a);
  const gb = m && s.design.gears.find((g) => g.id === m.b);
  if (!ga || !gb) return null;
  const [ca, cb] = [s.pos(ga.center), s.pos(gb.center)];
  const t = ga.radius / (Math.hypot(cb[0] - ca[0], cb[1] - ca[1]) || 1);
  return [ca[0] + (cb[0] - ca[0]) * t, ca[1] + (cb[1] - ca[1]) * t];
}

/** Where a gear's teeth rub on a rack: the foot of the perpendicular from its centre; null if either is gone. */
function rackPitchPoint(s: Scene, id: number): Vec | null {
  const m = s.design.rackMeshes.find((x) => x.id === id);
  const g = m && s.design.gears.find((x) => x.id === m.gear);
  const r = m && s.design.links.find((x) => x.id === m.rack);
  if (!g || !r) return null;
  const f = rackFrame(s.pos(r.a), s.pos(r.b));
  const { xi } = onRack(f, s.pos(g.center));
  return [f.a[0] + f.e[0] * xi, f.a[1] + f.e[1] * xi];
}
