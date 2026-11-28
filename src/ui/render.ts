/**
 * Draws the machine on the 2D canvas: parts, joints, dimensions, forces, previews and selections, through ui/inkstyle when a drawing style is on.
 *
 * @module
 */
import { inkColor, inkedContext, inkStressColor, parseColor, type InkStyle, type InkStyleName } from './inkstyle';
import { gearLabel, GEAR_MODULE, leverOf, type DDimension, type DPid, linkLabel, motorHousingRadius, pointLabel, rackPitch, railOf, springLabel, type DBodyRef, type Design, type DLink, type DPoint, type DSpring } from '../mechanics/model';
import type { PartSet } from '../mechanics/fragment';
import type { Heat } from '../mechanics/simulate';

export interface View {
  scale: number; // pixels per metre
  ox: number; // screen position of the world origin
  oy: number;
}

export type Vec = [number, number];

export const toScreen = (v: View, [x, y]: Vec): Vec => [v.ox + x * v.scale, v.oy - y * v.scale];
export const toWorld = (v: View, [sx, sy]: Vec): Vec => [(sx - v.ox) / v.scale, (v.oy - sy) / v.scale];

export type Selection = { kind: 'point'; id: number } | { kind: 'link'; id: number } | { kind: 'spring'; id: number } | { kind: 'gear'; id: number } | { kind: 'lever'; id: number } | { kind: 'pid'; id: number }; // a lever's and a PID controller's id is its motor's gear

export interface Scene {
  design: Design;
  pos: (id: number) => Vec;
  selection: Selection | null;
  hover: Selection | null;
  /** A part being drawn; `meshAt` marks where it will mesh, `side` is a rack's tooth side. */
  preview: { from: Vec; to: Vec; kind: 'bar' | 'spring' | 'gear' | 'wheel' | 'propeller' | 'rack'; meshAt?: Vec | null; side?: 1 | -1 } | null;
  /** Current rotation of a gear (0 while editing). */
  gearAngle: (id: number) => number;
  /** Current turn of the housing of the motor on a gear, since the drawing (0 while editing). */
  motorAngle?: (id: number) => number;
  /** Spin φ of a propeller's blades (0 while editing). */
  spinAngle?: (id: number) => number;
  /** Spin rate φ̇ of a propeller's blades (rad/s), for its blur. */
  spinRate?: (id: number) => number;
  /** A propeller's thrust along its axis (N) while running, for its arrow. */
  thrust?: (id: number) => number | undefined;
  /** Temperature rise (K) of joints and gear meshes from friction, while simulating. */
  heat?: Heat | null;
  grab: { at: Vec; to: Vec; force: Vec } | null;
  simulating: boolean;
  /** Draw the names of joints, bars, racks, springs and gears, and mass tags (default true). */
  labels?: boolean;
  /** Parts chosen together (box selection, a paste), highlighted like the selection. */
  multi?: PartSet | null;
  /** The selection box being dragged, in world coordinates. */
  box?: { from: Vec; to: Vec } | null;
  /**
   * Joint forces on the selected part (while measuring): each force drawn from where it acts,
   * pxPerN pixels per newton, with its size; a couple as a curled arrow.
   */
  forceArrows?: { items: { at: Vec; F: Vec; M?: number; label: string; color?: string }[]; pxPerN: number } | null;
  /**
   * A bar coloured by the size of an internal force along it (while its diagram is shown): at
   * fractions `s` of the way from its end A to B, sizes `f` from 0 (green) through yellow to 1
   * (red); `marker` marks the place under the mouse in the diagram.
   */
  beamShades?: { link: number; s: number[]; f: number[]; marker: number | null }[] | null;
  /** Bars drawn bent: at fractions `s` of the way from joint a to b, offsets `w` (m, already enlarged) to the left of a → b. */
  bends?: { link: number; s: number[]; w: number[] }[] | null;
  /** Arrows in the world (initial velocities): from, to, colour. */
  arrows?: { from: Vec; to: Vec; color: string; width?: number }[] | null;
  /** Dimensions to show, to this many decimals (null: hidden). */
  dimensionDigits?: number | null;
  /** Grid mode (Alt / Option held): the grid is drawn, and moves and drawing snap to it. */
  grid?: boolean;
  /** A small label beside the cursor (screen position). */
  cursorLabel?: { at: Vec; text: string } | null;
  /** Parts being duplicated, drawn as an outline shifted by (dx, dy) to where a click will place them. */
  ghost?: { design: Design; dx: number; dy: number } | null;
  /** A rail being placed with the Slider tool: through `at`, at `angle` degrees, with the ends chosen so far (m along it). */
  railPreview?: { at: Vec; angle: number; ends?: number[] } | null;
  /** The ground's terrain waypoints, if there is a ground. */
  ground?: [number, number][] | null;
  /** The ground is selected: its waypoints show as handles, `waypoint` the selected one. */
  groundSelected?: { waypoint: number | null } | null;
  /** Drawn over everything, last (the background editor's outlines and handles). */
  overlay?: ((ctx: CanvasRenderingContext2D, w: number, h: number, v: View) => void) | null;
  /** A background drawn over the plain paper, before anything else (ui/background.ts). */
  backdrop?: ((ctx: CanvasRenderingContext2D, w: number, h: number, v: View) => void) | null;
  /** The page and background are drawn behind this canvas (WebGL): start from a clear canvas, not the page. */
  clear?: boolean;
  /** Where the scale bar goes: bottom right (the default), bottom left, or none. */
  scaleBar?: 'right' | 'left' | 'none';
  /** Recent path of the selected joint, a ring buffer of world positions (oldest at `start`). */
  trail?: { xs: Float64Array; ys: Float64Array; start: number; n: number } | null;
  /**
   * The machine drawn in the style of its paper (ui/inkstyle.ts): as a blueprint or in pencil,
   * every part, dimension and label (the background, grid and scale bar as they are).
   */
  ink?: InkStyle | null;
}

const partsKey = { point: 'points', link: 'links', spring: 'springs', gear: 'gears', lever: 'gears', pid: 'gears' } as const;
/** Whether a part is the selection or one of the parts chosen together. */
function isSelected(s: Scene, kind: Selection['kind'], id: number): boolean {
  return (s.selection?.kind === kind && s.selection.id === id) || !!s.multi?.[partsKey[kind]].has(id);
}

/** Set from the scene at the start of every frame. */
let showLabels = true;
/** The style the machine is drawn in this frame (null: as it is). */
let inkName: InkStyleName | null = null;

/** The page the drawing is on, under any background. */
export const PAGE_COLOR = '#f6f6f3';

const C = {
  bg: PAGE_COLOR,
  gridMinor: '#ebebe6',
  gridMajor: '#dcdcd5',
  axis: '#c9c9c0',
  ink: '#2b2d31',
  muted: '#7b7e86',
  ground: '#6b6e76',
  accent: '#e07b39',
  force: '#d64545',
  spring: '#5b6b7d',
  angle: '#6a4fb3',
  gear: ['#c99a3b', '#8f9aa6', '#7fa36b', '#b07aa1', '#5f97b8'],
  bars: ['#3b6ea8', '#4c8f6a', '#8a5aa8', '#b0763a', '#3a8f99', '#a8475a'],
};

export function barColor(id: number): string {
  return C.bars[id % C.bars.length];
}

/** Colours of joined bodies, by `link:id` / `gear:id`; set from the scene every frame. */
let groupColors = new Map<string, string>();
const linkColor = (id: number) => groupColors.get(`link:${id}`) ?? barColor(id);
const gearColor = (id: number) => groupColors.get(`gear:${id}`) ?? C.gear[id % C.gear.length];

/**
 * Bodies joined into one, directly or through others, share one colour: that of the group's
 * lowest-numbered bar, or of its lowest-numbered gear if it has no bars.
 */
function joinColors(d: Design): Map<string, string> {
  const parent = new Map<string, string>();
  const find = (k: string): string => {
    const p = parent.get(k) ?? k;
    if (p === k) return k;
    const root = find(p);
    parent.set(k, root);
    return root;
  };
  // a propeller's motor is its hub, so it shares the propeller's colour
  const key = (r: DBodyRef) => (r.kind === 'motor' && d.gears.some((g) => g.id === r.id && g.propeller) ? `gear:${r.id}` : `${r.kind}:${r.id}`);
  for (const j of d.joins ?? []) parent.set(find(key(j.a)), find(key(j.b)));
  const groups = new Map<string, DBodyRef[]>();
  for (const j of d.joins ?? [])
    for (const r of [j.a, j.b]) {
      const g = groups.get(find(key(r))) ?? [];
      if (!g.some((x) => key(x) === key(r))) g.push(r);
      groups.set(find(key(r)), g);
    }
  const out = new Map<string, string>();
  for (const members of groups.values()) {
    const bars = members.filter((m) => m.kind === 'link').map((m) => m.id);
    const color = bars.length ? barColor(Math.min(...bars)) : C.gear[Math.min(...members.map((m) => m.id)) % C.gear.length];
    for (const m of members) out.set(key(m), color);
  }
  return out;
}

export function drawScene(ctx: CanvasRenderingContext2D, w: number, h: number, v: View, s: Scene) {
  showLabels = s.labels !== false;
  groupColors = joinColors(s.design);
  bendOf = new Map((s.bends ?? []).map((b) => [b.link, b]));
  if (s.clear) ctx.clearRect(0, 0, w, h);
  else {
    ctx.fillStyle = s.ink && !s.backdrop ? s.ink.paper : C.bg; // (a drawing in a style, with no background of its own: on its paper)
    ctx.fillRect(0, 0, w, h);
    s.backdrop?.(ctx, w, h, v);
  }
  drawGrid(ctx, w, h, v, !!s.grid, s.scaleBar ?? 'right');
  // the machine, its dimensions and labels: in the paper's style, if it has one
  const paper = ctx;
  inkName = s.ink?.style ?? null;
  if (s.ink) ctx = inkedContext(ctx, s.ink);
  if (s.ground) drawGroundLine(ctx, w, h, v, s.ground, s.groundSelected ?? null);

  for (const p of s.design.points) if (railOf(p)) drawRail(ctx, w, h, v, s, p);

  const phases = toothPhases(s.design);
  for (const g of s.design.gears) if (g.motor && !g.propeller) drawHousing(ctx, v, s, g); // under its gear (a propeller draws its own)
  drawGears(ctx, v, s, phases.gears);
  for (const sp of s.design.springs) drawSpring(ctx, v, s, sp);
  for (const l of s.design.links) {
    if (l.rack) drawRack(ctx, v, s, l, phases.racks.get(l.id) ?? 0);
    else drawBar(ctx, v, s, l);
  }
  for (const bs of s.beamShades ?? []) drawBeamShade(ctx, v, s, bs);
  // in a drawing style, where colour no longer tells: the bodies joined with the one hovered, hatched
  if (inkName) hatchJoined(paper, v, s, joinedWith(s.design, s.hover), phases.racks);
  if (s.preview) {
    const a = toScreen(v, s.preview.from);
    const b = toScreen(v, s.preview.to);
    ctx.save();
    ctx.strokeStyle = C.accent;
    if (s.preview.kind === 'spring') {
      ctx.lineWidth = 2;
      zigzag(ctx, a, b);
    } else if (s.preview.kind === 'propeller') {
      // the blade line through the centre, and the axis it will push along
      const [dx, dy] = [b[0] - a[0], b[1] - a[1]];
      ctx.lineWidth = 2;
      ctx.setLineDash([6, 5]);
      line(ctx, [a[0] - dx, a[1] - dy], b);
      ctx.setLineDash([]);
      const len = Math.hypot(dx, dy) || 1;
      arrowLine(ctx, a, [a[0] + (dy / len) * len * 0.5, a[1] - (dx / len) * len * 0.5], C.accent, 2);
    } else if (s.preview.kind === 'gear' || s.preview.kind === 'wheel') {
      ctx.lineWidth = 2;
      ctx.setLineDash([5, 5]);
      ctx.beginPath();
      ctx.arc(a[0], a[1], Math.hypot(b[0] - a[0], b[1] - a[1]), 0, Math.PI * 2);
      ctx.stroke();
    } else if (s.preview.kind === 'rack') {
      ctx.globalAlpha = 0.8;
      rackShape(ctx, v, s.preview.from, s.preview.to, s.preview.side ?? 1, Math.PI * GEAR_MODULE, 0);
      ctx.lineWidth = 1.5;
      ctx.fillStyle = 'rgba(224,123,57,0.15)';
      ctx.fill();
      ctx.stroke();
    } else {
      ctx.lineWidth = 3;
      ctx.setLineDash([8, 6]);
      line(ctx, a, b);
    }
    if (s.preview.meshAt) dot(ctx, toScreen(v, s.preview.meshAt), 4, C.accent, C.accent, 0); // where it meshes
    ctx.restore();
    dot(ctx, b, 5, '#fff', C.accent);
  }
  if (s.trail) drawTrail(ctx, v, s.trail);
  if (s.heat) drawHeat(ctx, v, s, s.heat);
  for (const p of s.design.points) drawJoint(ctx, v, s, p);
  for (const g of s.design.gears) if (g.motor?.pid?.sensor) drawSensor(ctx, v, s, g); // on top: its light shows
  if (s.dimensionDigits != null) drawDimensions(ctx, v, s, s.dimensionDigits);
  if (s.grab) drawGrab(ctx, v, s.grab);
  if (s.railPreview) drawRailPreview(ctx, w, h, v, s.railPreview);
  if (s.box) drawBox(ctx, v, s.box);
  if (s.ghost) drawGhost(ctx, v, s.ghost);
  for (const a of s.arrows ?? []) arrowLine(ctx, toScreen(v, a.from), toScreen(v, a.to), a.color, a.width ?? 2);
  if (s.forceArrows) drawForceArrows(ctx, v, s.forceArrows);
  if (s.cursorLabel) {
    const [x, y] = s.cursorLabel.at;
    ctx.save();
    ctx.font = '600 12px system-ui, sans-serif';
    const w = ctx.measureText(s.cursorLabel.text).width;
    ctx.fillStyle = 'rgba(255,255,255,0.92)';
    ctx.strokeStyle = C.accent;
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.roundRect(x + 14, y + 10, w + 12, 20, 5);
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = C.ink;
    ctx.textBaseline = 'middle';
    ctx.fillText(s.cursorLabel.text, x + 20, y + 20);
    ctx.restore();
  }
  s.overlay?.(paper, w, h, v);
}

/**
 * The bodies joined into one with the hovered part (a bar or rack, a gear, a motor's housing, or
 * its lever or controller), it among them; none if it is joined to nothing.
 */
export function joinedWith(d: Design, h: Selection | null): DBodyRef[] {
  if (!h || h.kind === 'point' || h.kind === 'spring') return [];
  const key = (r: DBodyRef) => `${r.kind}:${r.id}`;
  const parent = new Map<string, string>();
  const find = (k: string): string => {
    const p = parent.get(k) ?? k;
    if (p === k) return k;
    const root = find(p);
    parent.set(k, root);
    return root;
  };
  // (a propeller's motor is its hub: one body with it)
  for (const g of d.gears) if (g.propeller && g.motor) parent.set(find(`motor:${g.id}`), find(`gear:${g.id}`));
  for (const j of d.joins ?? []) parent.set(find(key(j.a)), find(key(j.b)));
  // (a propeller's motor is not a body of its own, so it neither counts nor is listed)
  const all: DBodyRef[] = [...d.links.map((l) => ({ kind: 'link' as const, id: l.id })), ...d.gears.map((g) => ({ kind: 'gear' as const, id: g.id })), ...d.gears.filter((g) => g.motor && !g.propeller).map((g) => ({ kind: 'motor' as const, id: g.id }))];
  // a gear's hover is its gear's and its motor housing's both: each group shown only if joined to more
  const groups = (h.kind === 'link' ? [`link:${h.id}`] : h.kind === 'gear' ? [`gear:${h.id}`, `motor:${h.id}`] : [`motor:${h.id}`]).map((k) => all.filter((r) => find(key(r)) === find(k)));
  return groups.filter((g) => g.length > 1).flat().filter((r, i, arr) => arr.findIndex((x) => key(x) === key(r)) === i);
}

/** Lines sloping from top left to bottom right, in the style's ink: the hatching of joined bodies. */
const joinHatches = new Map<string, CanvasPattern | null>();
function joinHatch(ctx: CanvasRenderingContext2D, style: InkStyleName): CanvasPattern | null {
  if (joinHatches.has(style)) return joinHatches.get(style)!;
  const cv = document.createElement('canvas');
  cv.width = cv.height = 8;
  const c = cv.getContext('2d')!;
  c.strokeStyle = inkColor(style);
  c.lineWidth = 1.4;
  c.beginPath();
  for (const k of [-8, 0, 8]) (c.moveTo(k, 0), c.lineTo(k + 8, 8));
  c.stroke();
  const p = ctx.createPattern(cv, 'repeat');
  joinHatches.set(style, p);
  return p;
}

/** Hatch bodies (bars and racks, gears, wheels, propellers with their motors, motor housings) over where they are drawn. */
function hatchJoined(ctx: CanvasRenderingContext2D, v: View, s: Scene, bodies: DBodyRef[], rackPhases: Map<number, number>) {
  if (!bodies.length || !inkName) return;
  const pattern = joinHatch(ctx, inkName);
  if (!pattern) return;
  ctx.save();
  ctx.fillStyle = ctx.strokeStyle = pattern;
  ctx.lineCap = ctx.lineJoin = 'round';
  for (const r of bodies) {
    if (r.kind === 'link') {
      const l = s.design.links.find((x) => x.id === r.id);
      if (!l) continue;
      if (l.rack) {
        rackShape(ctx, v, s.pos(l.a), s.pos(l.b), l.rack, rackPitch(s.design, l.id), rackPhases.get(l.id) ?? 0);
        ctx.fill();
      } else {
        ctx.lineWidth = l.mass < 0.005 ? 4 : 10;
        strokePath(ctx, barPath(v, s, l));
      }
      continue;
    }
    const g = s.design.gears.find((x) => x.id === r.id);
    if (!g || !s.design.points.some((p) => p.id === g.center)) continue;
    if (g.propeller) {
      // its outline as drawPropeller draws it: the motor's box, the hub and every blade
      // (each filled alone: blades wound opposite ways would cut holes in one another)
      const f = propellerFrame(v, s, g);
      for (const pts of [...(g.motor ? [propellerMotorBox(f)] : []), propellerHub(f), ...f.blades.map((a) => propellerBlade(f, a))]) {
        polygon(ctx, pts);
        ctx.fill();
      }
      continue;
    }
    const c = toScreen(v, s.pos(g.center));
    ctx.beginPath();
    if (r.kind === 'gear') ctx.arc(c[0], c[1], Math.max(4, g.radius * v.scale), 0, Math.PI * 2);
    else {
      // the housing, as drawHousing places it
      const rr = Math.max(motorHousingRadius(g) * v.scale, 9);
      const turn = s.motorAngle?.(g.id) ?? 0;
      ctx.save();
      ctx.translate(c[0], c[1]);
      ctx.rotate(-turn);
      ctx.roundRect(-rr * 0.9, -rr * 0.9, rr * 3.5, rr * 1.8, 6);
      ctx.restore(); // (the outline turned with it; the hatching still slopes on the screen)
    }
    ctx.fill();
  }
  ctx.restore();
}

/** The outline of parts about to be placed: dashed bars, springs, gears and joints in the accent colour. */
function drawGhost(ctx: CanvasRenderingContext2D, v: View, gh: { design: Design; dx: number; dy: number }) {
  const at = new Map(gh.design.points.map((p) => [p.id, toScreen(v, [p.x + gh.dx, p.y + gh.dy])]));
  ctx.save();
  ctx.strokeStyle = C.accent;
  ctx.fillStyle = 'rgba(224,123,57,0.08)';
  ctx.lineCap = 'round';
  ctx.setLineDash([6, 5]);
  ctx.lineWidth = 1.6;
  for (const g of gh.design.gears) {
    const c = at.get(g.center);
    if (!c) continue;
    const R = g.radius * v.scale;
    if (g.propeller) {
      const [ex, ey] = [Math.cos(g.propeller.angle), -Math.sin(g.propeller.angle)];
      line(ctx, [c[0] - R * ex, c[1] - R * ey], [c[0] + R * ex, c[1] + R * ey]);
      continue;
    }
    ctx.beginPath();
    ctx.arc(c[0], c[1], R, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
  }
  ctx.lineWidth = 3;
  for (const l of gh.design.links) {
    const [a, b] = [at.get(l.a), at.get(l.b)];
    if (a && b) line(ctx, a, b);
  }
  ctx.lineWidth = 1.5;
  for (const sp of gh.design.springs) {
    const [a, b] = [at.get(sp.a), at.get(sp.b)];
    if (a && b) zigzag(ctx, a, b);
  }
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


/** The ground: a line across the view, rising at its slope, shaded and hatched below. */
/**
 * The ground: its terrain line through the waypoints, level beyond the ends, shaded and hatched
 * below. When it is selected, the waypoints show as handles to drag up and down.
 */
function drawGroundLine(ctx: CanvasRenderingContext2D, w: number, h: number, v: View, pts: [number, number][], sel: { waypoint: number | null } | null) {
  const [x0] = toWorld(v, [0, 0]);
  const [x1] = toWorld(v, [w, 0]);
  const path: Vec[] = [
    toScreen(v, [Math.min(x0, pts[0][0]) - 1, pts[0][1]]),
    ...pts.map((p) => toScreen(v, p)),
    toScreen(v, [Math.max(x1, pts[pts.length - 1][0]) + 1, pts[pts.length - 1][1]]),
  ];
  const bottom = Math.max(...path.map((p) => p[1])) + h;
  ctx.save();
  ctx.fillStyle = sel ? 'rgba(224,123,57,0.10)' : 'rgba(107,110,118,0.10)';
  ctx.beginPath();
  ctx.moveTo(path[0][0], path[0][1]);
  for (const p of path.slice(1)) ctx.lineTo(p[0], p[1]);
  ctx.lineTo(path[path.length - 1][0], bottom);
  ctx.lineTo(path[0][0], bottom);
  ctx.closePath();
  ctx.fill();
  ctx.strokeStyle = sel ? C.accent : C.ground;
  ctx.lineWidth = sel ? 2.5 : 2;
  ctx.beginPath();
  ctx.moveTo(path[0][0], path[0][1]);
  for (const p of path.slice(1)) ctx.lineTo(p[0], p[1]);
  ctx.stroke();
  // hatching under each segment
  ctx.lineWidth = 1;
  ctx.globalAlpha = 0.5;
  ctx.strokeStyle = C.ground;
  for (let i = 1; i < path.length; i++) {
    const [a, b] = [path[i - 1], path[i]];
    const len = Math.hypot(b[0] - a[0], b[1] - a[1]);
    if (len < 1 || Math.max(a[0], b[0]) < -20 || Math.min(a[0], b[0]) > w + 20) continue;
    const [ux, uy] = [(b[0] - a[0]) / len, (b[1] - a[1]) / len];
    for (let d = 0; d < len; d += 14) {
      const p: Vec = [a[0] + ux * d, a[1] + uy * d];
      if (p[0] < -20 || p[0] > w + 20) continue;
      line(ctx, p, [p[0] - 8, p[1] + 10]);
    }
  }
  ctx.globalAlpha = 1;
  if (sel)
    pts.forEach((p, i) => {
      const [sx, sy] = toScreen(v, p);
      ctx.fillStyle = i === sel.waypoint ? C.accent : '#fff';
      ctx.strokeStyle = C.accent;
      ctx.lineWidth = 2;
      ctx.fillRect(sx - 5, sy - 5, 10, 10);
      ctx.strokeRect(sx - 5, sy - 5, 10, 10);
    });
  ctx.restore();
}

/** The selection box: a dashed rectangle with a light fill. */
function drawBox(ctx: CanvasRenderingContext2D, v: View, b: { from: Vec; to: Vec }) {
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
function drawTrail(ctx: CanvasRenderingContext2D, v: View, t: NonNullable<Scene['trail']>) {
  const max = t.xs.length;
  const last = t.n - 1;
  const BANDS = 24;
  const per = Math.ceil(last / BANDS);
  const fadeLen = max / 4; // the oldest quarter of a full buffer fades out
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
      const x = v.ox + t.xs[k] * v.scale;
      const y = v.oy - t.ys[k] * v.scale;
      if (i === i0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    }
    ctx.stroke();
  }
  ctx.restore();
}

function line(ctx: CanvasRenderingContext2D, a: Vec, b: Vec) {
  ctx.beginPath();
  ctx.moveTo(a[0], a[1]);
  ctx.lineTo(b[0], b[1]);
  ctx.stroke();
}

function dot(ctx: CanvasRenderingContext2D, [x, y]: Vec, r: number, fill: string, stroke: string, width = 2) {
  ctx.beginPath();
  ctx.arc(x, y, r, 0, Math.PI * 2);
  ctx.fillStyle = fill;
  ctx.fill();
  ctx.lineWidth = width;
  ctx.strokeStyle = stroke;
  ctx.stroke();
}

/** The grid's spacing at this zoom (m): finer as you zoom in, down to millimetres for small parts such as a knee's ligaments. */
export function gridStep(v: View): number {
  return v.scale >= 12000 ? 0.001 : v.scale >= 1200 ? 0.01 : v.scale >= 120 ? 0.1 : v.scale >= 40 ? 0.5 : 1;
}

/** The grid (only in grid mode) and, always, the scale bar. */
function drawGrid(ctx: CanvasRenderingContext2D, w: number, h: number, v: View, show: boolean, scaleBar: 'right' | 'left' | 'none' = 'right') {
  const step = gridStep(v);
  const major = (u: number) => Math.abs(u / (step * 10) - Math.round(u / (step * 10))) < 1e-6;
  const [x0, y1] = toWorld(v, [0, 0]);
  const [x1, y0] = toWorld(v, [w, h]);
  ctx.lineWidth = 1;
  for (let i = Math.floor(x0 / step); show && i <= Math.ceil(x1 / step); i++) {
    const x = i * step;
    const sx = Math.round(v.ox + x * v.scale) + 0.5;
    ctx.strokeStyle = i === 0 ? C.axis : (step >= 0.5 ? Math.abs(x - Math.round(x)) < 1e-9 : major(x)) ? C.gridMajor : C.gridMinor;
    line(ctx, [sx, 0], [sx, h]);
  }
  for (let j = Math.floor(y0 / step); show && j <= Math.ceil(y1 / step); j++) {
    const y = j * step;
    const sy = Math.round(v.oy - y * v.scale) + 0.5;
    ctx.strokeStyle = j === 0 ? C.axis : (step >= 0.5 ? Math.abs(y - Math.round(y)) < 1e-9 : major(y)) ? C.gridMajor : C.gridMinor;
    line(ctx, [0, sy], [w, sy]);
  }
  // scale bar
  if (scaleBar === 'none') return;
  ctx.fillStyle = C.muted;
  ctx.strokeStyle = C.muted;
  ctx.lineWidth = 2;
  // the longest round length that fits in about 200 px (a third of a small drawing)
  const bar = [1, 0.5, 0.1, 0.05, 0.01, 0.005, 0.001].find((m) => m * v.scale <= Math.min(200, w / 3)) ?? 0.001;
  const len = v.scale * bar;
  const bx = scaleBar === 'left' ? 16 : w - 30 - len;
  line(ctx, [bx, h - 24], [bx + len, h - 24]);
  ctx.font = '11px system-ui, sans-serif';
  ctx.textAlign = 'center';
  ctx.fillText(bar >= 0.1 ? `${bar} m` : `${Math.round(bar * 1000)} mm`, bx + len / 2, h - 30);
}

/**
 * How a body has moved since it was drawn: its rotation and the map from drawn positions to
 * where they are now (a bar by its two ends, a gear by its centre and turn).
 */
function bodyMotion(s: Scene, ref: DBodyRef): { turn: number; map: (p: Vec) => Vec } | null {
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
function drawRail(ctx: CanvasRenderingContext2D, w: number, h: number, v: View, s: Scene, p: DPoint) {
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
      const color = r.on.kind === 'link' ? linkColor(r.on.id) : r.on.kind === 'motor' ? (groupColors.get(`motor:${r.on.id}`) ?? C.ink) : gearColor(r.on.id);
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
function drawStop(ctx: CanvasRenderingContext2D, [x, y]: Vec, a: number, color: string) {
  const [nx, ny] = [Math.sin(a) * 9, Math.cos(a) * 9]; // across the rail, in screen space (y down)
  ctx.save();
  ctx.strokeStyle = color;
  ctx.lineWidth = 4;
  ctx.lineCap = 'round';
  line(ctx, [x - nx, y - ny], [x + nx, y + ny]);
  ctx.restore();
}

/** The rail being placed: a dashed accent line through the joint, with its angle and any ends chosen. */
function drawRailPreview(ctx: CanvasRenderingContext2D, w: number, h: number, v: View, r: { at: Vec; angle: number; ends?: number[] }) {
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

/** Bars drawn bent this frame, by id (set from the scene). */
let bendOf = new Map<number, NonNullable<Scene['bends']>[number]>();

/** A bar's line on screen: straight between its joints, or through its bent shape. */
function barPath(v: View, s: Scene, l: DLink): Vec[] {
  const [A, B] = [s.pos(l.a), s.pos(l.b)];
  const bend = bendOf.get(l.id);
  if (!bend || bend.s.length < 2) return [toScreen(v, A), toScreen(v, B)];
  const len = Math.hypot(B[0] - A[0], B[1] - A[1]) || 1e-12;
  const n: Vec = [-(B[1] - A[1]) / len, (B[0] - A[0]) / len]; // left of a → b
  return bend.s.map((u, k) => toScreen(v, [A[0] + u * (B[0] - A[0]) + bend.w[k] * n[0], A[1] + u * (B[1] - A[1]) + bend.w[k] * n[1]]));
}

function strokePath(ctx: CanvasRenderingContext2D, pts: Vec[]) {
  ctx.beginPath();
  pts.forEach((p, k) => (k ? ctx.lineTo(p[0], p[1]) : ctx.moveTo(p[0], p[1])));
  ctx.stroke();
}

function drawBar(ctx: CanvasRenderingContext2D, v: View, s: Scene, l: DLink) {
  const a = toScreen(v, s.pos(l.a));
  const b = toScreen(v, s.pos(l.b));
  const path = barPath(v, s, l);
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
  ctx.strokeStyle = linkColor(l.id);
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
  if (showLabels) ctx.fillText(linkLabel(l.id), mx + nx * 18, my + ny * 18);
  ctx.restore();
}

/** The colour of a size from 0 to 1: green, through yellow, to red (in a drawing style: blue to white, or grey to black). */
export function stressColor(f: number, style: InkStyleName | null = null): string {
  if (style) return inkStressColor(f, style);
  const x = Math.min(1, Math.max(0, f));
  return `hsl(${Math.round(120 * (1 - x))}, 78%, ${Math.round(44 + 6 * Math.sin(Math.PI * x))}%)`;
}

/** A bar painted by the size of its internal force along it (over its own colour), and the place the diagram's cursor is at. */
function drawBeamShade(ctx: CanvasRenderingContext2D, v: View, s: Scene, bs: NonNullable<Scene['beamShades']>[number]) {
  const l = s.design.links.find((x) => x.id === bs.link);
  if (!l || bs.s.length < 2) return;
  const a = toScreen(v, s.pos(l.a));
  const b = toScreen(v, s.pos(l.b));
  const grad = ctx.createLinearGradient(a[0], a[1], b[0], b[1]);
  bs.s.forEach((x, k) => grad.addColorStop(Math.min(1, Math.max(0, x)), stressColor(bs.f[k], inkName)));
  const path = barPath(v, s, l);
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
    const bend = bendOf.get(l.id);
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

/** A coil spring drawn as a zigzag with straight leads at both ends. */
function zigzag(ctx: CanvasRenderingContext2D, a: Vec, b: Vec, coils = 7, width = 9) {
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

/** Where a rack lies: its start, direction e, left normal n, length and angle. */
function rackFrame(a: Vec, b: Vec) {
  const L = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1e-9;
  const e: Vec = [(b[0] - a[0]) / L, (b[1] - a[1]) / L];
  return { a, e, n: [-e[1], e[0]] as Vec, L, angle: Math.atan2(e[1], e[0]) };
}

/** A gear centre c relative to a rack: ξ along it, and the side (±1) it is on. */
function onRack(f: ReturnType<typeof rackFrame>, c: Vec) {
  const r: Vec = [c[0] - f.a[0], c[1] - f.a[1]];
  const h = r[0] * f.n[0] + r[1] * f.n[1];
  return { xi: r[0] * f.e[0] + r[1] * f.e[1], side: h >= 0 ? 1 : -1 };
}

/**
 * Tooth phase of every gear, and tooth offset along every rack, in the design configuration,
 * chosen so that each meshing pair interlocks at its pitch point (a tooth of one in a gap of
 * the other). Meshes are visited breadth-first; the mesh constraints then keep them interlocked.
 *
 * A gear tooth at angle α from the direction of the contact point reaches the rack, as the gear
 * rolls, at ξ + s R α along it. A rack's teeth sit at offset + k p from its joint a.
 */
function toothPhases(d: Design): { gears: Map<number, number>; racks: Map<number, number> } {
  const phase = new Map<number, number>();
  const offset = new Map<number, number>();
  const at = (id: number): Vec => {
    const p = d.points.find((q) => q.id === id)!;
    return [p.x, p.y];
  };
  const gearById = new Map(d.gears.map((g) => [g.id, g]));
  const rackById = new Map(d.links.filter((l) => l.rack).map((l) => [l.id, l]));
  type Node = { kind: 'gear' | 'rack'; id: number };
  const visit = (root: Node) => {
    const queue = [root];
    while (queue.length) {
      const node = queue.shift()!;
      if (node.kind === 'gear') {
        const ga = gearById.get(node.id)!;
        for (const m of d.meshes) {
          const gb = gearById.get(m.a === ga.id ? m.b : m.b === ga.id ? m.a : -1);
          if (!gb || phase.has(gb.id)) continue;
          const [ca, cb] = [at(ga.center), at(gb.center)];
          const psi = Math.atan2(cb[1] - ca[1], cb[0] - ca[0]);
          const pa = (2 * Math.PI) / ga.teeth;
          const pb = (2 * Math.PI) / gb.teeth;
          const t = (psi - phase.get(ga.id)!) / pa;
          const f = t - Math.round(t); // where gear a's nearest tooth sits, in pitches from the contact line
          phase.set(gb.id, psi + Math.PI + pb / 2 - f * pb);
          queue.push({ kind: 'gear', id: gb.id });
        }
        for (const m of d.rackMeshes) {
          const r = m.gear === ga.id ? rackById.get(m.rack) : undefined;
          if (!r || offset.has(r.id)) continue;
          const f = rackFrame(at(r.a), at(r.b));
          const { xi, side } = onRack(f, at(ga.center));
          const alpha = phase.get(ga.id)! - f.angle + (side * Math.PI) / 2;
          offset.set(r.id, xi + side * ga.radius * alpha - rackPitch(d, r.id) / 2); // a rack gap meets the tooth
          queue.push({ kind: 'rack', id: r.id });
        }
      } else {
        const r = rackById.get(node.id)!;
        const f = rackFrame(at(r.a), at(r.b));
        for (const m of d.rackMeshes) {
          const g = m.rack === r.id ? gearById.get(m.gear) : undefined;
          if (!g || phase.has(g.id)) continue;
          const { xi, side } = onRack(f, at(g.center));
          const tooth = offset.get(r.id)! + rackPitch(d, r.id) / 2; // a gap of the rack
          phase.set(g.id, (tooth - xi) / (side * g.radius) + f.angle - (side * Math.PI) / 2);
          queue.push({ kind: 'gear', id: g.id });
        }
      }
    }
  };
  for (const g of d.gears) if (!phase.has(g.id) && d.points.some((p) => p.id === g.center)) (phase.set(g.id, 0), visit({ kind: 'gear', id: g.id }));
  for (const r of rackById.values()) if (!offset.has(r.id)) (offset.set(r.id, 0), visit({ kind: 'rack', id: r.id }));
  return { gears: phase, racks: offset };
}

/**
 * Outline of a rack from a to b (world), its pitch line on ab: teeth of pitch p on side `side`
 * centred at offset + k p from a, and the body on the other side. Leaves the path open for fill/stroke.
 */
function rackShape(ctx: CanvasRenderingContext2D, v: View, a: Vec, b: Vec, side: number, p: number, offset: number) {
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
function drawRack(ctx: CanvasRenderingContext2D, v: View, s: Scene, l: DLink, offset: number) {
  const A = s.pos(l.a);
  const B = s.pos(l.b);
  const side = l.rack ?? 1;
  const selected = isSelected(s, 'link', l.id);
  const hovered = s.hover?.kind === 'link' && s.hover.id === l.id;
  const color = linkColor(l.id);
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
  if (showLabels) ctx.fillText(linkLabel(l.id), mx + f.n[0] * off, my - f.n[1] * off);
  ctx.restore();
}

function drawGears(ctx: CanvasRenderingContext2D, v: View, s: Scene, phases: Map<number, number>) {
  for (const g of s.design.gears) {
    if (!s.design.points.some((p) => p.id === g.center)) continue;
    const c = s.pos(g.center);
    const sc = toScreen(v, c);
    const color = gearColor(g.id);
    const selected = isSelected(s, 'gear', g.id);
    const hovered = s.hover?.kind === 'gear' && s.hover.id === g.id;
    const angle = s.gearAngle(g.id);
    if (g.propeller) {
      drawPropeller(ctx, v, s, g, color, selected || hovered);
      continue;
    }
    if (g.wheel) drawWheel(ctx, v, c, g.radius, angle, color, selected || hovered, g.locked);
    else drawGear(ctx, v, c, g.radius, g.teeth, phases.get(g.id)! + angle, color, selected || hovered, g.locked);
    // spokes to the joints pinned on this gear show that they turn with it
    ctx.save();
    ctx.strokeStyle = color;
    ctx.lineWidth = 3;
    ctx.lineCap = 'round';
    for (const p of s.design.points) if (p.gear === g.id && p.id !== g.center) line(ctx, sc, toScreen(v, s.pos(p.id)));
    ctx.font = 'italic 600 12px system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = color;
    if (showLabels) ctx.fillText(`${g.wheel ? 'w' : 'g'}${gearLabel(g.id)}`, sc[0] - 14, sc[1] + 20);
    ctx.restore();
    if (g.locked) drawPadlock(ctx, [sc[0] - 20, sc[1] - 20]);
    if (g.motor) drawMotor(ctx, sc, Math.min(g.radius * v.scale * 0.6, 34), g.motor.torque);
  }
}

/**
 * The torque arrow of a motor on its gear: a curved red arrow around the axle in the direction
 * of the torque (drawn in screen space, where y points down, so anticlockwise in the world is
 * anticlockwise here too). The motor's housing is drawn separately, under the gear.
 */
function drawMotor(ctx: CanvasRenderingContext2D, [x, y]: Vec, r: number, torque: number) {
  if (torque === 0) return;
  r = Math.max(r, 14);
  const ccw = torque > 0; // world anticlockwise = screen anticlockwise (both flip together)
  const [a0, a1] = ccw ? [0.35 * Math.PI, -1.15 * Math.PI] : [0.65 * Math.PI, 2.15 * Math.PI];
  ctx.save();
  ctx.strokeStyle = C.force;
  ctx.fillStyle = C.force;
  ctx.lineWidth = 2.5;
  ctx.beginPath();
  ctx.arc(x, y, r, a0, a1, ccw);
  ctx.stroke();
  // arrowhead at the end of the arc, pointing along it
  const [ex, ey] = [x + r * Math.cos(a1), y + r * Math.sin(a1)];
  const dir = ccw ? -1 : 1; // direction of travel along the arc in screen angle
  const [tx, ty] = [-Math.sin(a1) * dir, Math.cos(a1) * dir];
  const [nx, ny] = [-ty, tx];
  ctx.beginPath();
  ctx.moveTo(ex + tx * 7, ey + ty * 7);
  ctx.lineTo(ex - tx * 3 + nx * 5, ey - ty * 3 + ny * 5);
  ctx.lineTo(ex - tx * 3 - nx * 5, ey - ty * 3 - ny * 5);
  ctx.closePath();
  ctx.fill();
  ctx.restore();
}

/**
 * A motor's housing: a rounded box from the axle out to one side (to the right as drawn),
 * turning with the housing, with an "M" on it. In its group's colour when joined to other bodies,
 * dark grey otherwise, and hatched underneath when mounted on the ground.
 */
function drawHousing(ctx: CanvasRenderingContext2D, v: View, s: Scene, g: Design['gears'][number]) {
  const c = toScreen(v, s.pos(g.center));
  const turn = s.motorAngle?.(g.id) ?? 0;
  const r = Math.max(motorHousingRadius(g) * v.scale, 9);
  const joined = groupColors.get(`motor:${g.id}`);
  const selected = isSelected(s, 'gear', g.id);
  const hovered = s.hover?.kind === 'gear' && s.hover.id === g.id;
  ctx.save();
  ctx.translate(c[0], c[1]);
  ctx.rotate(-turn); // the screen's y points down
  const [x0, x1, hh] = [-r * 0.9, r * 2.6, r * 0.9];
  if (selected || hovered) {
    ctx.fillStyle = C.accent;
    ctx.globalAlpha = selected ? 0.35 : 0.2;
    ctx.beginPath();
    ctx.roundRect(x0 - 6, -hh - 6, x1 - x0 + 12, 2 * hh + 12, 8);
    ctx.fill();
    ctx.globalAlpha = 1;
  }
  ctx.fillStyle = joined ?? '#5d6068';
  ctx.strokeStyle = C.ink;
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.roundRect(x0, -hh, x1 - x0, 2 * hh, Math.min(6, hh));
  ctx.fill();
  ctx.stroke();
  // cooling fins and the end cap
  ctx.strokeStyle = 'rgba(255,255,255,0.35)';
  ctx.lineWidth = 1;
  for (let k = 1; k <= 3; k++) line(ctx, [r * (1.0 + 0.25 * k), -hh + 3], [r * (1.0 + 0.25 * k), hh - 3]);
  ctx.fillStyle = '#fff';
  ctx.font = `700 ${Math.round(Math.min(14, hh))}px system-ui, sans-serif`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText('M', r * 2.15, 0.5); // out beyond the gear's rim
  ctx.restore();
  if (g.motor?.pid) drawPid(ctx, v, s, g);
  if (leverOf(g.motor)) drawLever(ctx, v, s, g);
  if (g.motor?.mounted !== false && !joined) {
    // mounted on the ground: a short hatched base under the far end
    const end = toScreen(v, [s.pos(g.center)[0] + 2 * motorHousingRadius(g), s.pos(g.center)[1] - motorHousingRadius(g)]);
    ctx.save();
    ctx.strokeStyle = C.ground;
    ctx.lineWidth = 1.5;
    line(ctx, [end[0] - 10, end[1] + 2], [end[0] + 10, end[1] + 2]);
    for (let k = -8; k <= 8; k += 4) line(ctx, [end[0] + k, end[1] + 2], [end[0] + k - 4, end[1] + 7]);
    ctx.restore();
  }
}

/**
 * Where the lever on a motor's housing is drawn (screen): its pivot on top of the housing's far
 * end, the knob, and the knob's radius. It tilts with its position, up to 34° either way
 * (forward leans away from the axle), and turns with the housing.
 */
export function leverGeometry(v: View, centre: Vec, turn: number, g: Design['gears'][number]): { base: Vec; knob: Vec; radius: number } {
  if (g.motor?.pid?.lever) {
    // on the PID controller's outer side, sticking out sideways and leaning up for a higher target
    const P = pidGeometry(v, centre, turn, g);
    const t = g.motor.pid.lever.position * 0.6;
    const local: [Vec, Vec] = [[P.side * P.w * 0.5, 0], [P.side * (P.w * 0.5 + 20 * Math.cos(t)), -20 * Math.sin(t)]];
    const [cs, sn] = [Math.cos(P.rot), Math.sin(P.rot)];
    const [base, knob] = local.map(([x, y]): Vec => [P.c[0] + x * cs - y * sn, P.c[1] + x * sn + y * cs]);
    return { base, knob, radius: 6 };
  }
  if (g.propeller) {
    // on the side of the propeller's motor, leaning towards the blades for forward
    const th = g.propeller.angle + turn;
    const [e, n] = [[Math.cos(th), Math.sin(th)], [-Math.sin(th), Math.cos(th)]];
    const R = g.radius;
    const base = toScreen(v, [centre[0] + 0.13 * R * e[0] - 0.32 * R * n[0], centre[1] + 0.13 * R * e[1] - 0.32 * R * n[1]]);
    const t = (g.motor?.lever?.position ?? 0) * 0.6;
    const [dx, dy] = [Math.cos(t) * e[0] + Math.sin(t) * n[0], Math.cos(t) * e[1] + Math.sin(t) * n[1]];
    const len = Math.max(0.4 * R * v.scale, 18);
    return { base, knob: [base[0] + len * dx, base[1] - len * dy], radius: Math.min(Math.max(0.1 * R * v.scale, 6), 12) };
  }
  const c = toScreen(v, centre);
  const r = Math.max(motorHousingRadius(g) * v.scale, 9);
  const len = Math.max(r * 1.1, 18);
  const tilt = (g.motor?.lever?.position ?? 0) * 0.6;
  // in the housing's frame (screen axes: y down), then turned by −turn like the housing
  const local: [Vec, Vec] = [[r * 2.15, -r * 0.9], [r * 2.15 + len * Math.sin(tilt), -r * 0.9 - len * Math.cos(tilt)]];
  const [cs, sn] = [Math.cos(-turn), Math.sin(-turn)];
  const [base, knob] = local.map(([x, y]): Vec => [c[0] + x * cs - y * sn, c[1] + x * sn + y * cs]);
  return { base, knob, radius: Math.min(Math.max(r * 0.28, 6), 14) };
}

/**
 * Where a motor's PID controller is drawn (screen): a small box under the far end of a gear's
 * motor housing (beside a propeller's motor), its centre, size, turn (screen radians) and the
 * side its lever sticks out of.
 */
export function pidGeometry(v: View, centre: Vec, turn: number, g: Design['gears'][number]): { c: Vec; w: number; h: number; rot: number; side: 1 | -1 } {
  const [w, h] = [30, 15];
  if (g.propeller) {
    const th = g.propeller.angle + turn;
    const [e, n] = [[Math.cos(th), Math.sin(th)], [-Math.sin(th), Math.cos(th)]];
    const R = g.radius;
    const at = toScreen(v, [centre[0] - 0.13 * R * e[0] - 0.32 * R * n[0], centre[1] - 0.13 * R * e[1] - 0.32 * R * n[1]]);
    const [ex, ey] = [e[0], -e[1]]; // e on screen
    return { c: [at[0] - (w / 2 + 3) * ex, at[1] - (w / 2 + 3) * ey], w, h, rot: Math.atan2(ey, ex), side: -1 };
  }
  const c = toScreen(v, centre);
  const r = Math.max(motorHousingRadius(g) * v.scale, 9);
  const [x, y] = [r * 2.15, r * 0.9 + h / 2 + 3];
  const [cs, sn] = [Math.cos(-turn), Math.sin(-turn)];
  return { c: [c[0] + x * cs - y * sn, c[1] + x * sn + y * cs], w, h, rot: -turn, side: 1 };
}

/** The motor's turn the PID box and its lever ride on: the housing's, or a propeller's hub. */
const motorTurn = (s: Scene, g: Design['gears'][number]) => (g.propeller ? s.gearAngle(g.id) : (s.motorAngle?.(g.id) ?? 0));

/** A PID controller: a dark box with its name and a light in its colour. */
function drawPid(ctx: CanvasRenderingContext2D, v: View, s: Scene, g: Design['gears'][number]) {
  const pid = g.motor!.pid!;
  const P = pidGeometry(v, s.pos(g.center), motorTurn(s, g), g);
  const selected = isSelected(s, 'pid', g.id);
  const hovered = s.hover?.kind === 'pid' && s.hover.id === g.id;
  ctx.save();
  ctx.translate(P.c[0], P.c[1]);
  ctx.rotate(P.rot);
  if (selected || hovered) {
    ctx.fillStyle = C.accent;
    ctx.globalAlpha = selected ? 0.4 : 0.25;
    ctx.beginPath();
    ctx.roundRect(-P.w / 2 - 5, -P.h / 2 - 5, P.w + 10, P.h + 10, 7);
    ctx.fill();
    ctx.globalAlpha = 1;
  }
  ctx.fillStyle = '#26282d';
  ctx.strokeStyle = pid.color;
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.roundRect(-P.w / 2, -P.h / 2, P.w, P.h, 4);
  ctx.fill();
  ctx.stroke();
  ctx.fillStyle = '#fff';
  ctx.font = '700 8.5px system-ui, sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText('PID', 3, 0.5);
  ctx.fillStyle = pid.sensor ? pid.color : '#777';
  ctx.beginPath();
  ctx.arc(-P.w / 2 + 5, 0, 2.2, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();
}

/** Where a sensor sits (world): on its joint, at its bar's middle, or at its gear's centre. */
function sensorAt(s: Scene, sensor: NonNullable<DPid['sensor']>): Vec | null {
  const { kind, id } = sensor.body;
  const has = (pid: number) => s.design.points.some((p) => p.id === pid);
  if (kind === 'point') return has(id) ? s.pos(id) : null;
  if (kind === 'link') {
    const l = s.design.links.find((x) => x.id === id);
    if (!l || !has(l.a) || !has(l.b)) return null;
    const [a, b] = [s.pos(l.a), s.pos(l.b)];
    return [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
  }
  const g = s.design.gears.find((x) => x.id === id);
  return g && has(g.center) ? s.pos(g.center) : null;
}

const QUANTITY_MARK: Record<string, string> = { x: 'x', y: 'y', angle: 'θ', vx: 'ẋ', vy: 'ẏ', omega: 'θ̇', spin: 'rpm' };

/** A sensor: a little box with a flashing light in its controller's colour, wired to the controller. */
function drawSensor(ctx: CanvasRenderingContext2D, v: View, s: Scene, g: Design['gears'][number]) {
  const pid = g.motor!.pid!;
  const at = sensorAt(s, pid.sensor!);
  if (!at) return;
  const sc = toScreen(v, at);
  const p: Vec = [sc[0] + 11, sc[1] - 11]; // beside the joint or centre, not on it
  const P = pidGeometry(v, s.pos(g.center), motorTurn(s, g), g);
  ctx.save();
  ctx.strokeStyle = pid.color;
  ctx.globalAlpha = 0.45;
  ctx.lineWidth = 1.2;
  ctx.setLineDash([4, 4]);
  line(ctx, p, P.c);
  ctx.setLineDash([]);
  ctx.globalAlpha = 1;
  ctx.fillStyle = '#26282d';
  ctx.strokeStyle = '#fff';
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.roundRect(p[0] - 7, p[1] - 7, 14, 14, 3);
  ctx.fill();
  ctx.stroke();
  // the light flashes twice a second
  const on = (performance.now() / 1000) % 0.5 < 0.18;
  ctx.fillStyle = pid.color;
  ctx.globalAlpha = on ? 1 : 0.3;
  if (on) {
    ctx.shadowColor = pid.color;
    ctx.shadowBlur = 10;
  }
  ctx.beginPath();
  ctx.arc(p[0], p[1], 3.6, 0, Math.PI * 2);
  ctx.fill();
  ctx.shadowBlur = 0;
  ctx.globalAlpha = 1;
  ctx.font = 'italic 600 11px system-ui, sans-serif';
  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';
  ctx.fillStyle = pid.color;
  ctx.fillText(QUANTITY_MARK[pid.sensor!.quantity], p[0] + 10, p[1]);
  ctx.restore();
}

function drawLever(ctx: CanvasRenderingContext2D, v: View, s: Scene, g: Design['gears'][number]) {
  const lever = leverOf(g.motor)!.lever;
  const { base, knob, radius } = leverGeometry(v, s.pos(g.center), motorTurn(s, g), g);
  const selected = isSelected(s, 'lever', g.id);
  const hovered = s.hover?.kind === 'lever' && s.hover.id === g.id;
  ctx.save();
  ctx.lineCap = 'round';
  ctx.strokeStyle = C.ink;
  ctx.lineWidth = Math.max(2.5, radius * 0.45);
  line(ctx, base, knob);
  ctx.fillStyle = C.ink; // the pivot
  ctx.beginPath();
  ctx.arc(base[0], base[1], Math.max(3, radius * 0.5), 0, Math.PI * 2);
  ctx.fill();
  if (selected || hovered) {
    ctx.fillStyle = C.accent;
    ctx.globalAlpha = selected ? 0.4 : 0.25;
    ctx.beginPath();
    ctx.arc(knob[0], knob[1], radius + 6, 0, Math.PI * 2);
    ctx.fill();
    ctx.globalAlpha = 1;
  }
  ctx.fillStyle = lever.color;
  ctx.strokeStyle = '#fff';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.arc(knob[0], knob[1], radius, 0, Math.PI * 2);
  ctx.fill();
  ctx.stroke();
  ctx.restore();
}

/** Small padlock marking a gear that is locked against turning. */
function drawPadlock(ctx: CanvasRenderingContext2D, [x, y]: Vec) {
  ctx.save();
  ctx.strokeStyle = C.ink;
  ctx.fillStyle = C.ink;
  ctx.lineWidth = 1.8;
  ctx.beginPath();
  ctx.arc(x, y - 3, 3.6, Math.PI, 0);
  ctx.lineTo(x + 3.6, y);
  ctx.moveTo(x - 3.6, y);
  ctx.lineTo(x - 3.6, y - 3);
  ctx.stroke();
  ctx.beginPath();
  ctx.roundRect(x - 5.5, y, 11, 8, 1.5);
  ctx.fill();
  ctx.restore();
}

const DIM = '#1f6f8b';

/** Text with a white halo, so it reads over anything. */
function haloText(ctx: CanvasRenderingContext2D, text: string, x: number, y: number) {
  ctx.lineWidth = 3.5;
  ctx.strokeStyle = 'rgba(255,255,255,0.92)';
  ctx.lineJoin = 'round';
  ctx.strokeText(text, x, y);
  ctx.fillText(text, x, y);
}

/** A small open arrowhead at b, pointing away from a (screen). */
function dimHead(ctx: CanvasRenderingContext2D, a: Vec, b: Vec) {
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
type DimScene = Pick<Scene, 'design' | 'pos' | 'gearAngle'>;

/**
 * Where a dimension is drawn (screen): its lines, arrowheads, and text (anchor, rotation,
 * alignment) — shared by drawing and by picking it up to drag.
 */
interface DimGeom {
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
const DIM_OFFSET_PX = 20;

function dimGeom(v: View, s: DimScene, d: DDimension): DimGeom | null {
  const has = (id: number) => s.design.points.some((p) => p.id === id);
  const m = (x: number, pre = '') => (digits: number) => `${pre}${x.toFixed(digits)} m`;
  if (d.kind === 'point') {
    if (!has(d.id)) return null;
    const p = s.pos(d.id);
    const sp = toScreen(v, p);
    const at: Vec = d.dx !== undefined && d.dy !== undefined ? toScreen(v, [p[0] + d.dx, p[1] + d.dy]) : [sp[0] + 9, sp[1] + 8];
    const far = Math.hypot(at[0] - sp[0], at[1] - sp[1]) > 18;
    return {
      lines: [],
      faint: far ? [[sp, at]] : [],
      heads: [],
      text: { at, rot: 0, align: 'left', base: 'top', value: (digits) => `(${p[0].toFixed(digits)}, ${p[1].toFixed(digits)})` },
    };
  }
  if (d.kind === 'link' || d.kind === 'spring') {
    const seg = (d.kind === 'link' ? s.design.links : s.design.springs).find((x) => x.id === d.id);
    if (!seg || !has(seg.a) || !has(seg.b)) return null;
    const [pa, pb] = [s.pos(seg.a), s.pos(seg.b)];
    const [A, B] = [toScreen(v, pa), toScreen(v, pb)];
    if (Math.hypot(B[0] - A[0], B[1] - A[1]) < 4) return null;
    const nw = dimNormal(pa, pb);
    const [nx, ny] = [nw[0], -nw[1]]; // on screen
    const off = d.offset !== undefined ? d.offset * v.scale : DIM_OFFSET_PX;
    const sg = off >= 0 ? 1 : -1;
    const [a2, b2]: [Vec, Vec] = [[A[0] + nx * off, A[1] + ny * off], [B[0] + nx * off, B[1] + ny * off]];
    const ext = (P: Vec): [Vec, Vec] => [[P[0] + nx * sg * 5, P[1] + ny * sg * 5], [P[0] + nx * (off + sg * 4), P[1] + ny * (off + sg * 4)]];
    let ang = Math.atan2(B[1] - A[1], B[0] - A[0]);
    if (ang > Math.PI / 2) ang -= Math.PI; // keep the text upright
    else if (ang < -Math.PI / 2) ang += Math.PI;
    // the text sits on the line's outer side (above it when the line is above the part)
    const textUp = ny * sg <= 0;
    const len = Math.hypot(pb[0] - pa[0], pb[1] - pa[1]);
    return {
      lines: [[a2, b2]],
      faint: Math.abs(off) > 6 ? [ext(A), ext(B)] : [],
      heads: [[b2, a2], [a2, b2]],
      text: {
        at: [(a2[0] + b2[0]) / 2 + nx * sg * 2, (a2[1] + b2[1]) / 2 + ny * sg * 2],
        rot: ang,
        align: 'center',
        base: textUp ? 'bottom' : 'top',
        value: (digits) => `${d.kind === 'spring' ? 'ℓ ' : ''}${m(len)(digits)}`,
      },
    };
  }
  const g = s.design.gears.find((x) => x.id === d.id);
  if (!g || !has(g.center)) return null;
  const c = s.pos(g.center);
  // the angle chosen by dragging, else along a propeller's blade line, else up and to the right
  const a = d.angle ?? (g.propeller ? g.propeller.angle + s.gearAngle(g.id) : Math.PI / 4);
  const C = toScreen(v, c);
  const E = toScreen(v, [c[0] + g.radius * Math.cos(a), c[1] + g.radius * Math.sin(a)]);
  const dist = Math.max(d.dist ?? g.radius, 0);
  const T = toScreen(v, [c[0] + Math.max(dist, g.radius) * Math.cos(a), c[1] + Math.max(dist, g.radius) * Math.sin(a)]);
  const [ux, uy] = [Math.cos(a), -Math.sin(a)];
  return {
    lines: [[C, E], ...(dist > g.radius ? ([[E, T]] as [Vec, Vec][]) : [])], // a leader out to the text
    faint: [],
    heads: [[C, E]],
    dot: C,
    text: { at: [T[0] + ux * 6, T[1] + uy * 6], rot: 0, align: ux >= 0 ? 'left' : 'right', base: 'middle', value: m(g.radius, 'R ') },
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
    if (!g) continue;
    if (g.lines.some(([a, b]) => segmentDistanceScreen(sp, a, b) < 6)) return k;
    // the text's box, in its own turned frame
    const w = ctx.measureText(g.text.value(digits)).width;
    const [dx, dy] = [sp[0] - g.text.at[0], sp[1] - g.text.at[1]];
    const [u, vv] = [dx * Math.cos(g.text.rot) + dy * Math.sin(g.text.rot), -dx * Math.sin(g.text.rot) + dy * Math.cos(g.text.rot)];
    const [x0, x1] = g.text.align === 'center' ? [-w / 2, w / 2] : g.text.align === 'left' ? [0, w] : [-w, 0];
    const [y0, y1] = g.text.base === 'bottom' ? [-14, 0] : g.text.base === 'top' ? [0, 14] : [-7, 7];
    if (u >= x0 - 4 && u <= x1 + 4 && vv >= y0 - 4 && vv <= y1 + 4) return k;
  }
  return null;
}

function segmentDistanceScreen(p: Vec, a: Vec, b: Vec): number {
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
function drawDimensions(ctx: CanvasRenderingContext2D, v: View, s: Scene, digits: number) {
  ctx.save();
  ctx.strokeStyle = DIM;
  ctx.fillStyle = DIM;
  ctx.font = '600 11px system-ui, sans-serif';
  ctx.lineWidth = 1.2;
  for (const d of s.design.dimensions ?? []) {
    const g = dimGeom(v, s, d);
    if (!g) continue;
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
  ctx.restore();
}

/** Joint forces on a part: an arrow from where each acts, its size beside the tip; couples as a curled arrow. */
function drawForceArrows(ctx: CanvasRenderingContext2D, v: View, fa: NonNullable<Scene['forceArrows']>) {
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

/** A line with an arrowhead at its end (screen coordinates). */
function arrowLine(ctx: CanvasRenderingContext2D, a: Vec, b: Vec, color: string, width: number) {
  const [dx, dy] = [b[0] - a[0], b[1] - a[1]];
  const len = Math.hypot(dx, dy);
  if (len < 2) return;
  const [ux, uy] = [dx / len, dy / len];
  const head = Math.min(9, len * 0.5);
  ctx.save();
  ctx.strokeStyle = color;
  ctx.fillStyle = color;
  ctx.lineWidth = width;
  ctx.lineCap = 'round';
  line(ctx, a, [b[0] - ux * head * 0.6, b[1] - uy * head * 0.6]);
  ctx.beginPath();
  ctx.moveTo(b[0], b[1]);
  ctx.lineTo(b[0] - ux * head - uy * head * 0.5, b[1] - uy * head + ux * head * 0.5);
  ctx.lineTo(b[0] - ux * head + uy * head * 0.5, b[1] - uy * head - ux * head * 0.5);
  ctx.closePath();
  ctx.fill();
  ctx.restore();
}

/** Where a propeller is: `at(u, w)` is on screen the point u along its blade line e and w along its axis n (m). */
interface PropellerFrame {
  c: Vec;
  R: number;
  e: Vec;
  n: Vec;
  at: (u: number, w: number) => Vec;
  /** Each blade's spin angle a, those behind the plane (sin a < 0) first. */
  blades: number[];
  hand: 1 | -1;
}

function propellerFrame(v: View, s: Scene, g: Design['gears'][number]): PropellerFrame {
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
const propellerMotorBox = ({ at, R }: PropellerFrame): Vec[] => [at(-0.13 * R, -0.1 * R), at(0.13 * R, -0.1 * R), at(0.13 * R, -0.5 * R), at(-0.13 * R, -0.5 * R)];

/** The hub: a spinner along the axis. */
const propellerHub = ({ at, R }: PropellerFrame): Vec[] => [at(-0.09 * R, -0.08 * R), at(0.09 * R, -0.08 * R), at(0.06 * R, 0.1 * R), at(0, 0.15 * R), at(-0.06 * R, 0.1 * R)];

/** The blade at spin angle a: from 0.1 R to the tip, its chord pitched β = 20° to the disk. */
function propellerBlade({ at, R, hand }: PropellerFrame, a: number): Vec[] {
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

/** A closed path through the points (begun anew). */
function polygon(ctx: CanvasRenderingContext2D, pts: Vec[]) {
  ctx.beginPath();
  pts.forEach((p, i) => (i ? ctx.lineTo(p[0], p[1]) : ctx.moveTo(p[0], p[1])));
  ctx.closePath();
}

/**
 * A propeller, projected onto the plane. Its spin axis n lies in the plane, square to the blade
 * line e; blade k, at spin angle a = φ + 2πk/N, points along cos a e + sin a z, so it shows as a
 * blade foreshortened to cos a of its length, and its chord (pitched 20° to the disk) as
 * −cos β sin a e + sin β n. Blades behind the plane (sin a < 0) are drawn first, paler. Below
 * the hub sits its motor, if it has one; an arrow along the axis shows the thrust while running
 * (which way it will push while editing).
 */
function drawPropeller(ctx: CanvasRenderingContext2D, v: View, s: Scene, g: Design['gears'][number], color: string, highlight: boolean) {
  const f = propellerFrame(v, s, g);
  const { c, R, n, at, blades, hand } = f;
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
  // motor under the hub
  if (g.motor) {
    const joined = groupColors.get(`gear:${g.id}`);
    polygon(ctx, propellerMotorBox(f));
    ctx.fillStyle = joined ?? '#5d6068';
    ctx.fill();
    ctx.strokeStyle = C.ink;
    ctx.lineWidth = 1.2;
    ctx.stroke();
    if (g.motor.mounted !== false && !joined) {
      const [a1, a2] = [at(-0.2 * R, -0.5 * R), at(0.2 * R, -0.5 * R)];
      ctx.strokeStyle = C.ground;
      line(ctx, a1, a2);
    }
  }
  const blade = (a: number) => {
    const sa = Math.sin(a);
    polygon(ctx, propellerBlade(f, a));
    ctx.fillStyle = color;
    ctx.globalAlpha = sa < 0 ? 0.35 : 0.85;
    ctx.fill();
    ctx.globalAlpha = sa < 0 ? 0.5 : 1;
    ctx.strokeStyle = C.ink;
    ctx.lineWidth = 1;
    ctx.stroke();
    ctx.globalAlpha = 1;
  };
  // spinning fast, the blades blur into a band along the disk
  const rate = Math.abs(s.spinRate?.(g.id) ?? 0);
  if (rate > 15) {
    const band = [at(-R, 0.09 * R), at(R, 0.09 * R), at(R, -0.09 * R), at(-R, -0.09 * R)];
    ctx.beginPath();
    band.forEach((p, i) => (i ? ctx.lineTo(p[0], p[1]) : ctx.moveTo(p[0], p[1])));
    ctx.closePath();
    ctx.fillStyle = color;
    ctx.globalAlpha = 0.25 * Math.min(1, rate / 120);
    ctx.fill();
    ctx.globalAlpha = 1;
  }
  for (const a of blades) if (Math.sin(a) < 0) blade(a);
  polygon(ctx, propellerHub(f));
  ctx.fillStyle = C.ink;
  ctx.fill();
  for (const a of blades) if (Math.sin(a) >= 0) blade(a);
  // thrust arrow: its size while running, the way it pushes for forward spin while editing
  const T = s.thrust?.(g.id);
  const sc = toScreen(v, c);
  const tip = (len: number): Vec => [sc[0] + len * n[0], sc[1] - len * n[1]];
  if (T === undefined) {
    ctx.globalAlpha = 0.55;
    arrowLine(ctx, toScreen(v, [c[0] + 0.18 * R * hand * n[0], c[1] + 0.18 * R * hand * n[1]]), tip(hand * Math.max(0.5 * R * v.scale, 22)), C.muted, 1.5);
    ctx.globalAlpha = 1;
  } else if (Math.abs(T) > 1e-3) {
    const len = Math.sign(T) * Math.min(14 * Math.sqrt(Math.abs(T)) + 6, 160);
    arrowLine(ctx, toScreen(v, [c[0] + 0.18 * R * Math.sign(T) * n[0], c[1] + 0.18 * R * Math.sign(T) * n[1]]), tip(len + Math.sign(T) * 0.18 * R * v.scale), C.force, 2.5);
  }
  ctx.font = 'italic 600 12px system-ui, sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillStyle = color;
  if (showLabels) {
    const lp = at(R + 0.08, 0);
    ctx.fillText(`P${gearLabel(g.id)}`, lp[0] + 8, lp[1] + 10);
  }
  ctx.restore();
  if (g.motor?.pid) drawPid(ctx, v, s, g);
  if (leverOf(g.motor)) drawLever(ctx, v, s, g);
  if (g.locked) drawPadlock(ctx, [sc[0] - 16, sc[1] - 16]);
}

/** A wheel: a dark tyre round a tinted disk, with spokes that turn with it. */
export function drawWheel(ctx: CanvasRenderingContext2D, v: View, c: Vec, r: number, phase: number, color: string, highlight: boolean, locked = false) {
  const [x, y] = toScreen(v, c);
  const R = r * v.scale;
  if (R < 2) return;
  const tyre = Math.max(2, Math.min(R * 0.16, 14));
  ctx.save();
  ctx.beginPath();
  ctx.arc(x, y, R - tyre, 0, Math.PI * 2);
  ctx.fillStyle = color;
  ctx.globalAlpha = locked ? 0.45 : 0.22;
  ctx.fill();
  ctx.globalAlpha = 1;
  // the tyre, its outer edge on the rolling radius
  ctx.beginPath();
  ctx.arc(x, y, R - tyre / 2, 0, Math.PI * 2);
  ctx.lineWidth = tyre;
  ctx.strokeStyle = C.ink;
  ctx.stroke();
  if (highlight) {
    ctx.beginPath();
    ctx.arc(x, y, R + 1.5, 0, Math.PI * 2);
    ctx.lineWidth = 2.5;
    ctx.strokeStyle = C.accent;
    ctx.stroke();
  }
  // spokes (screen y points down, so world angle φ is screen angle −φ) and the hub
  ctx.strokeStyle = color;
  ctx.lineWidth = Math.max(1.5, Math.min(R * 0.05, 3));
  ctx.lineCap = 'round';
  const hub = Math.max(3, R * 0.14);
  for (let k = 0; k < 5; k++) {
    const ang = -(phase + (k * 2 * Math.PI) / 5);
    line(ctx, [x + hub * Math.cos(ang), y + hub * Math.sin(ang)], [x + (R - tyre) * Math.cos(ang), y + (R - tyre) * Math.sin(ang)]);
  }
  ctx.beginPath();
  ctx.arc(x, y, hub, 0, Math.PI * 2);
  ctx.fillStyle = color;
  ctx.fill();
  // a white mark on the tyre makes the rolling visible
  ctx.strokeStyle = '#fff';
  ctx.lineWidth = Math.max(1.5, tyre * 0.35);
  line(ctx, [x + (R - tyre * 0.85) * Math.cos(-phase), y + (R - tyre * 0.85) * Math.sin(-phase)], [x + (R - tyre * 0.15) * Math.cos(-phase), y + (R - tyre * 0.15) * Math.sin(-phase)]);
  ctx.restore();
}

function drawGear(ctx: CanvasRenderingContext2D, v: View, c: Vec, r: number, teeth: number, phase: number, color: string, highlight: boolean, locked = false) {
  const [x, y] = toScreen(v, c);
  const R = r * v.scale;
  if (R < 2) return;
  const module = (2 * R) / teeth; // pitch diameter / teeth
  const tip = R + module;
  const root = Math.max(R - 1.25 * module, R * 0.3);
  const pitch = (2 * Math.PI) / teeth;
  ctx.save();
  ctx.beginPath();
  // Outline in increasing world angle; screen y points down, so world angle φ is screen angle −φ.
  const profile: [number, number][] = [[root, -0.5], [root, -0.3], [tip, -0.16], [tip, 0.16], [root, 0.3]];
  for (let k = 0; k < teeth; k++) {
    for (const [rr, frac] of profile) {
      const ang = -(phase + (k + frac) * pitch);
      const px = x + rr * Math.cos(ang);
      const py = y + rr * Math.sin(ang);
      if (k === 0 && frac === -0.5) ctx.moveTo(px, py);
      else ctx.lineTo(px, py);
    }
  }
  ctx.closePath();
  ctx.fillStyle = color;
  ctx.globalAlpha = locked ? 0.45 : 0.28;
  ctx.fill();
  ctx.globalAlpha = 1;
  ctx.lineWidth = highlight ? 2.5 : 1.3;
  ctx.strokeStyle = highlight ? C.accent : color;
  ctx.stroke();
  // pitch circle and a spoke showing the gear's rotation
  ctx.setLineDash([3, 4]);
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.arc(x, y, R, 0, Math.PI * 2);
  ctx.stroke();
  ctx.setLineDash([]);
  ctx.lineWidth = 2;
  // a short tick near the rim makes the rotation visible
  line(ctx, [x + root * 0.55 * Math.cos(-phase), y + root * 0.55 * Math.sin(-phase)], [x + root * 0.85 * Math.cos(-phase), y + root * 0.85 * Math.sin(-phase)]);
  ctx.restore();
}

function drawSpring(ctx: CanvasRenderingContext2D, v: View, s: Scene, sp: DSpring) {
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
  if (showLabels) ctx.fillText(`k${springLabel(sp.id)}`, mx + nx * 20, my + ny * 20);
  ctx.restore();
}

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

function glow(ctx: CanvasRenderingContext2D, [x, y]: Vec, dT: number) {
  if (dT < 0.05) return;
  const t = dT / WHITE_HOT;
  const alpha = Math.min(1, 0.3 + 0.7 * Math.sqrt(Math.min(t, 1)));
  const radius = 12 + 36 * Math.min(Math.sqrt(t), 1.4);
  // like hot metal: the core has the full colour, the halo is cooler (more orange), which also
  // keeps a white-hot joint visible on the light background
  // (in a drawing style: a glow of the ink itself)
  const ink = inkName && parseColor(inkColor(inkName));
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
function drawHeat(ctx: CanvasRenderingContext2D, v: View, s: Scene, heat: NonNullable<Scene['heat']>) {
  ctx.save();
  ctx.globalCompositeOperation = 'source-over';
  for (const [id, dT] of heat.joints) if (s.design.points.some((p) => p.id === id)) glow(ctx, toScreen(v, s.pos(id)), dT);
  for (const [id, dT] of heat.meshes) {
    const m = s.design.meshes.find((x) => x.id === id);
    const ga = m && s.design.gears.find((g) => g.id === m.a);
    const gb = m && s.design.gears.find((g) => g.id === m.b);
    if (!ga || !gb) continue;
    const ca = s.pos(ga.center);
    const cb = s.pos(gb.center);
    const d = Math.hypot(cb[0] - ca[0], cb[1] - ca[1]) || 1;
    const t = ga.radius / d; // the pitch point, where the teeth rub
    glow(ctx, toScreen(v, [ca[0] + (cb[0] - ca[0]) * t, ca[1] + (cb[1] - ca[1]) * t]), dT);
  }
  for (const [id, dT] of heat.racks) {
    const m = s.design.rackMeshes.find((x) => x.id === id);
    const g = m && s.design.gears.find((x) => x.id === m.gear);
    const r = m && s.design.links.find((x) => x.id === m.rack);
    if (!g || !r) continue;
    const f = rackFrame(s.pos(r.a), s.pos(r.b));
    const { xi } = onRack(f, s.pos(g.center)); // the pitch point is the foot of the perpendicular
    glow(ctx, toScreen(v, [f.a[0] + f.e[0] * xi, f.a[1] + f.e[1] * xi]), dT);
  }
  ctx.restore();
}

function drawJoint(ctx: CanvasRenderingContext2D, v: View, s: Scene, p: DPoint) {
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
      ctx.strokeStyle = linkColor(l.id);
      ctx.lineWidth = 4;
      ctx.lineCap = 'round';
      line(ctx, c, foot);
      ctx.restore();
      dot(ctx, c, 8, linkColor(l.id), C.ink, 2);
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
  if (!showLabels) return;
  ctx.fillText(pointLabel(p.id), c[0] + r + 4, c[1] - r - 2);
  if (p.mass > 0) {
    ctx.font = '11px system-ui, sans-serif';
    ctx.textBaseline = 'top';
    ctx.fillStyle = C.muted;
    ctx.fillText(`${+p.mass.toFixed(2)} kg`, c[0] + r + 4, c[1] + r - 2);
  }
}

function drawGround(ctx: CanvasRenderingContext2D, [x, y]: Vec) {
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
function drawSlider(ctx: CanvasRenderingContext2D, [x, y]: Vec, angle: number) {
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

function drawGrab(ctx: CanvasRenderingContext2D, v: View, g: NonNullable<Scene['grab']>) {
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

/** Distance from point p to segment ab, and the segment parameter of the closest point. */
export function segmentDistance(p: Vec, a: Vec, b: Vec): { d: number; s: number } {
  const dx = b[0] - a[0];
  const dy = b[1] - a[1];
  const L2 = dx * dx + dy * dy;
  const s = L2 === 0 ? 0 : Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / L2));
  return { d: Math.hypot(p[0] - a[0] - s * dx, p[1] - a[1] - s * dy), s };
}
