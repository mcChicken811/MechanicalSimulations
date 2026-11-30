/**
 * What is drawn over and under the parts: the grid and scale bar, the ground line, a selection
 * box, a joint's trail, a copy being placed, force arrows, and the pull while it runs.
 *
 * @module
 */
import { type Design } from '../mechanics/model';
import { arrowLine, dot, haloText, line } from './draw';
import { zigzag } from './parts/spring';
import { C, type Scene, toScreen, toWorld, type Vec, type View } from './render';

/** The outline of parts about to be placed: dashed bars, springs, gears and joints in the accent colour. */
export function drawGhost(ctx: CanvasRenderingContext2D, v: View, gh: { design: Design; dx: number; dy: number }) {
  const at = new Map(gh.design.points.map((p) => [p.id, toScreen(v, [p.x + gh.dx, p.y + gh.dy])]));
  const ends = (e: { a: number; b: number }) => [at.get(e.a), at.get(e.b)] as const;
  ctx.save();
  ctx.strokeStyle = C.accent;
  ctx.fillStyle = 'rgba(224,123,57,0.08)';
  ctx.lineCap = 'round';
  ctx.setLineDash([6, 5]);
  ctx.lineWidth = 1.6;
  for (const g of gh.design.gears) if (at.has(g.center)) ghostGear(ctx, at.get(g.center)!, g.radius * v.scale, g.propeller?.angle);
  ctx.lineWidth = 3;
  for (const [a, b] of gh.design.links.map(ends)) if (a && b) line(ctx, a, b);
  ctx.lineWidth = 1.5;
  for (const [a, b] of gh.design.springs.map(ends)) if (a && b) zigzag(ctx, a, b);
  ctx.setLineDash([]);
  ctx.globalAlpha = 0.9;
  for (const c of at.values()) {
    ctx.beginPath();
    ctx.arc(c[0], c[1], 4, 0, Math.PI * 2);
    ctx.fillStyle = '#fff';
    ctx.fill();
    ctx.lineWidth = 1.5;
    ctx.stroke();
  }
  ctx.restore();
}

/** A gear's or wheel's rim about to be placed, or a propeller's blade line (at `blades`, its drawn angle). */
function ghostGear(ctx: CanvasRenderingContext2D, c: Vec, R: number, blades: number | undefined) {
  if (blades !== undefined) {
    const [ex, ey] = [Math.cos(blades), -Math.sin(blades)];
    line(ctx, [c[0] - R * ex, c[1] - R * ey], [c[0] + R * ex, c[1] + R * ey]);
    return;
  }
  ctx.beginPath();
  ctx.arc(c[0], c[1], R, 0, Math.PI * 2);
  ctx.fill();
  ctx.stroke();
}

/**
 * The ground: its terrain line through the waypoints, level beyond the ends, shaded and hatched
 * below. When it is selected, the waypoints show as handles to drag up and down.
 */
export function drawGroundLine(ctx: CanvasRenderingContext2D, w: number, h: number, v: View, pts: [number, number][], sel: { waypoint: number | null } | null) {
  const [x0] = toWorld(v, [0, 0]);
  const [x1] = toWorld(v, [w, 0]);
  const path: Vec[] = [
    toScreen(v, [Math.min(x0, pts[0][0]) - 1, pts[0][1]]),
    ...pts.map((p) => toScreen(v, p)),
    toScreen(v, [Math.max(x1, pts[pts.length - 1][0]) + 1, pts[pts.length - 1][1]]),
  ];
  ctx.save();
  groundFace(ctx, path, Math.max(...path.map((p) => p[1])) + h, !!sel);
  // hatching under each segment
  ctx.lineWidth = 1;
  ctx.globalAlpha = 0.5;
  ctx.strokeStyle = C.ground;
  for (let i = 1; i < path.length; i++) hatchUnder(ctx, path[i - 1], path[i], w);
  ctx.globalAlpha = 1;
  if (sel) waypointHandles(ctx, v, pts, sel.waypoint);
  ctx.restore();
}

/** The ground's shading down to `bottom`, and its line (in the accent when selected). */
function groundFace(ctx: CanvasRenderingContext2D, path: Vec[], bottom: number, selected: boolean) {
  const trace = () => {
    ctx.beginPath();
    ctx.moveTo(path[0][0], path[0][1]);
    for (const p of path.slice(1)) ctx.lineTo(p[0], p[1]);
  };
  ctx.fillStyle = selected ? 'rgba(224,123,57,0.10)' : 'rgba(107,110,118,0.10)';
  trace();
  ctx.lineTo(path[path.length - 1][0], bottom);
  ctx.lineTo(path[0][0], bottom);
  ctx.closePath();
  ctx.fill();
  ctx.strokeStyle = selected ? C.accent : C.ground;
  ctx.lineWidth = selected ? 2.5 : 2;
  trace();
  ctx.stroke();
}

/** Short hatch strokes under a segment of the ground, 14 px apart, within the view (w px wide). */
function hatchUnder(ctx: CanvasRenderingContext2D, a: Vec, b: Vec, w: number) {
  const len = Math.hypot(b[0] - a[0], b[1] - a[1]);
  if (len < 1 || Math.max(a[0], b[0]) < -20 || Math.min(a[0], b[0]) > w + 20) return;
  const [ux, uy] = [(b[0] - a[0]) / len, (b[1] - a[1]) / len];
  for (let d = 0; d < len; d += 14) {
    const p: Vec = [a[0] + ux * d, a[1] + uy * d];
    if (p[0] >= -20 && p[0] <= w + 20) line(ctx, p, [p[0] - 8, p[1] + 10]);
  }
}

/** The waypoints as square handles, the selected one filled. */
function waypointHandles(ctx: CanvasRenderingContext2D, v: View, pts: [number, number][], selected: number | null) {
  pts.forEach((p, i) => {
    const [sx, sy] = toScreen(v, p);
    ctx.fillStyle = i === selected ? C.accent : '#fff';
    ctx.strokeStyle = C.accent;
    ctx.lineWidth = 2;
    ctx.fillRect(sx - 5, sy - 5, 10, 10);
    ctx.strokeRect(sx - 5, sy - 5, 10, 10);
  });
}

/** The selection box: a dashed rectangle with a light fill. */
export function drawBox(ctx: CanvasRenderingContext2D, v: View, b: { from: Vec; to: Vec }) {
  const [a, c] = [toScreen(v, b.from), toScreen(v, b.to)];
  ctx.save();
  ctx.fillStyle = 'rgba(224,123,57,0.08)';
  ctx.strokeStyle = C.accent;
  ctx.lineWidth = 1.2;
  ctx.setLineDash([5, 4]);
  ctx.fillRect(Math.min(a[0], c[0]), Math.min(a[1], c[1]), Math.abs(c[0] - a[0]), Math.abs(c[1] - a[1]));
  ctx.strokeRect(Math.min(a[0], c[0]) + 0.5, Math.min(a[1], c[1]) + 0.5, Math.abs(c[0] - a[0]), Math.abs(c[1] - a[1]));
  ctx.restore();
}

/** The selected joint's path; once it is long, its oldest part fades out. */
export function drawTrail(ctx: CanvasRenderingContext2D, v: View, t: NonNullable<Scene['trail']>) {
  const max = t.xs.length;
  const last = t.n - 1;
  const BANDS = 24;
  const per = Math.ceil(last / BANDS);
  const fadeLen = max / 4; // the oldest quarter of a full buffer fades out
  const [c, sn] = t.at ? [Math.cos(t.at.turn), Math.sin(t.at.turn)] : [1, 0];
  const place = (x: number, y: number): Vec => (t.at ? [t.at.x + x * c - y * sn, t.at.y + x * sn + y * c] : [x, y]);
  ctx.save();
  ctx.strokeStyle = C.accent;
  ctx.lineWidth = 2;
  ctx.lineJoin = 'round';
  for (let i0 = 0; i0 < last; i0 += per) {
    const i1 = Math.min(last, i0 + per);
    // fade by how soon a point is dropped from the buffer: short paths stay solid
    ctx.globalAlpha = 0.1 + 0.75 * Math.min(1, (i1 + max - t.n) / fadeLen);
    ctx.beginPath();
    for (let i = i0; i <= i1; i++) {
      const k = (t.start + i) % max;
      const [x, y] = toScreen(v, place(t.xs[k], t.ys[k]));
      if (i === i0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    }
    ctx.stroke();
  }
  ctx.restore();
}

/** The grid's spacing at this zoom (m): finer as you zoom in, down to millimetres for small parts such as a knee's ligaments. */
export function gridStep(v: View): number {
  return v.scale >= 12000 ? 0.001 : v.scale >= 1200 ? 0.01 : v.scale >= 120 ? 0.1 : v.scale >= 40 ? 0.5 : 1;
}

/** The grid (only in grid mode). */
export function drawGrid(ctx: CanvasRenderingContext2D, w: number, h: number, v: View, show: boolean) {
  ctx.lineWidth = 1;
  if (show) gridLines(ctx, w, h, v);
}

/** The grid's lines across the view: the axes, every tenth line (or every metre) darker. */
function gridLines(ctx: CanvasRenderingContext2D, w: number, h: number, v: View) {
  const step = gridStep(v);
  const major = (u: number) => (step >= 0.5 ? Math.abs(u - Math.round(u)) < 1e-9 : Math.abs(u / (step * 10) - Math.round(u / (step * 10))) < 1e-6);
  const color = (i: number, u: number) => (i === 0 ? C.axis : major(u) ? C.gridMajor : C.gridMinor);
  const [x0, y1] = toWorld(v, [0, 0]);
  const [x1, y0] = toWorld(v, [w, h]);
  for (let i = Math.floor(x0 / step); i <= Math.ceil(x1 / step); i++) {
    const sx = Math.round(v.ox + i * step * v.scale) + 0.5;
    ctx.strokeStyle = color(i, i * step);
    line(ctx, [sx, 0], [sx, h]);
  }
  for (let j = Math.floor(y0 / step); j <= Math.ceil(y1 / step); j++) {
    const sy = Math.round(v.oy - j * step * v.scale) + 0.5;
    ctx.strokeStyle = color(j, j * step);
    line(ctx, [0, sy], [w, sy]);
  }
}

/** The scale bar: the longest round length that fits in about 200 px (a third of a small drawing), bottom left or right. */
export function drawScaleBar(ctx: CanvasRenderingContext2D, w: number, h: number, v: View, side: 'right' | 'left') {
  ctx.fillStyle = C.muted;
  ctx.strokeStyle = C.muted;
  ctx.lineWidth = 2;
  const bar = [1, 0.5, 0.1, 0.05, 0.01, 0.005, 0.001].find((m) => m * v.scale <= Math.min(200, w / 3)) ?? 0.001;
  const len = v.scale * bar;
  const bx = side === 'left' ? 16 : w - 30 - len;
  line(ctx, [bx, h - 24], [bx + len, h - 24]);
  ctx.font = '11px system-ui, sans-serif';
  ctx.textAlign = 'center';
  ctx.fillText(bar >= 0.1 ? `${bar} m` : `${Math.round(bar * 1000)} mm`, bx + len / 2, h - 30);
}

/** Joint forces on a part: an arrow from where each acts, its size beside the tip; couples as a curled arrow. */
export function drawForceArrows(ctx: CanvasRenderingContext2D, v: View, fa: NonNullable<Scene['forceArrows']>) {
  ctx.save();
  ctx.font = '600 10.5px system-ui, sans-serif';
  for (const it of fa.items) {
    const col = it.color ?? '#8e3fb0';
    const p = toScreen(v, it.at);
    const mag = Math.hypot(it.F[0], it.F[1]);
    if (mag * fa.pxPerN > 3) {
      const tip: Vec = [p[0] + it.F[0] * fa.pxPerN, p[1] - it.F[1] * fa.pxPerN];
      arrowLine(ctx, p, tip, col, 2.2);
      const [ux, uy] = [(tip[0] - p[0]) / (mag * fa.pxPerN), (tip[1] - p[1]) / (mag * fa.pxPerN)];
      ctx.fillStyle = col;
      ctx.textAlign = ux >= 0 ? 'left' : 'right';
      ctx.textBaseline = uy >= 0 ? 'top' : 'bottom';
      haloText(ctx, it.label, tip[0] + ux * 4, tip[1] + uy * 4);
    }
    if (it.M && Math.abs(it.M) > 1e-6) {
      // a couple: three quarters of a circle, arrowhead the way it turns (anticlockwise for M > 0)
      const r = 13;
      const [a0, a1] = it.M > 0 ? [0.3, 0.3 + 1.5 * Math.PI] : [Math.PI - 0.3, Math.PI - 0.3 - 1.5 * Math.PI];
      ctx.strokeStyle = col;
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(p[0], p[1], r, -a0, -a1, it.M > 0);
      ctx.stroke();
      const e: Vec = [p[0] + r * Math.cos(-a1), p[1] + r * Math.sin(-a1)];
      const dir = it.M > 0 ? -1 : 1;
      const tan: Vec = [-Math.sin(-a1) * dir, Math.cos(-a1) * dir];
      arrowLine(ctx, [e[0] - tan[0] * 6, e[1] - tan[1] * 6], e, col, 2);
      ctx.fillStyle = col;
      ctx.textAlign = 'left';
      ctx.textBaseline = 'bottom';
      haloText(ctx, `${it.label.replace(/[\d.−-]+ N$/, '')}${it.M.toFixed(3)} N·m`, p[0] + r + 3, p[1] - r);
    }
  }
  ctx.restore();
}

export function drawGrab(ctx: CanvasRenderingContext2D, v: View, g: NonNullable<Scene['grab']>) {
  const a = toScreen(v, g.at);
  const b = toScreen(v, g.to);
  ctx.save();
  ctx.strokeStyle = C.force;
  ctx.globalAlpha = 0.5;
  ctx.lineWidth = 1.5;
  ctx.setLineDash([4, 4]);
  line(ctx, a, b);
  ctx.setLineDash([]);
  ctx.globalAlpha = 1;
  dot(ctx, b, 4, C.force, C.force, 0);

  // force arrow at the material point
  const mag = Math.hypot(g.force[0], g.force[1]);
  if (mag > 1e-6) {
    const len = Math.min(140, 18 + 10 * Math.sqrt(mag));
    const ux = g.force[0] / mag;
    const uy = -g.force[1] / mag;
    const tip: Vec = [a[0] + ux * len, a[1] + uy * len];
    ctx.strokeStyle = C.force;
    ctx.fillStyle = C.force;
    ctx.lineWidth = 3;
    line(ctx, a, tip);
    ctx.beginPath();
    ctx.moveTo(tip[0] + ux * 4, tip[1] + uy * 4);
    ctx.lineTo(tip[0] - ux * 10 - uy * 6, tip[1] - uy * 10 + ux * 6);
    ctx.lineTo(tip[0] - ux * 10 + uy * 6, tip[1] - uy * 10 - ux * 6);
    ctx.closePath();
    ctx.fill();
    ctx.font = '600 12px system-ui, sans-serif';
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.fillText(`${mag.toFixed(1)} N`, tip[0] + 10, tip[1]);
  }
  dot(ctx, a, 4, '#fff', C.force);
  ctx.restore();
}
