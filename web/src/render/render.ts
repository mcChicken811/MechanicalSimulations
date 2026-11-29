/**
 * Draws the machine on the 2D canvas: parts, joints, dimensions, forces, previews and selections, through ui/inkstyle when a drawing style is on.
 *
 * @module
 */
import { inkColor, inkedContext, type InkStyle, type InkStyleName } from './inkstyle';
import { GEAR_MODULE, motorHousingRadius, rackPitch, railOf, type DBodyRef, type Design } from '../mechanics/model';
import type { PartSet } from '../mechanics/fragment';
import type { Heat } from '../mechanics/simulate';
import { line, arrowLine, dot, strokePath, polygon } from './draw';
import { drawDimensions } from './dimensions';
import { drawHeat } from './heat';
import { propellerFrame, propellerMotorBox, propellerHub, propellerBlade } from './parts/propeller';
import { drawRack, rackShape } from './parts/rack';
import type { ChipStatus } from '../mechanics/chips/ChipBank';
import { drawChips } from './parts/chip';
import { drawSensor } from './parts/controls';
import { toothPhases, drawHousing, drawGears } from './parts/gear';
import { drawBar, drawBeamShade, barPath } from './parts/bar';
import { drawSpring, zigzag } from './parts/spring';
import { drawRail, drawJoint, drawRailPreview } from './parts/joint';
import { drawGrid, drawGroundLine, drawTrail, drawGrab, drawBox, drawGhost, drawForceArrows } from './overlays';

export { gridStep } from './overlays';
export { stressColor } from './parts/bar';
export { drawWheel } from './parts/gear';
export { leverGeometry, pidGeometry, drawPid, drawLever, drawPadlock } from './parts/controls';
export { rackFrame, onRack } from './parts/rack';
export { WHITE_HOT, heatColor } from './heat';
export { dimNormal, dimensionAt } from './dimensions';

export interface View {
  scale: number; // pixels per metre
  ox: number; // screen position of the world origin
  oy: number;
}

export type Vec = [number, number];

export const toScreen = (v: View, [x, y]: Vec): Vec => [v.ox + x * v.scale, v.oy - y * v.scale];
export const toWorld = (v: View, [sx, sy]: Vec): Vec => [(sx - v.ox) / v.scale, (v.oy - sy) / v.scale];

export type Selection = { kind: 'point'; id: number } | { kind: 'link'; id: number } | { kind: 'spring'; id: number } | { kind: 'gear'; id: number } | { kind: 'lever'; id: number } | { kind: 'pid'; id: number } | { kind: 'chip'; id: number } | { kind: 'wire'; id: number }; // a lever's and a PID controller's id is its motor's gear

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
  /** A wire's distance over its length while running (Infinity once snapped); NaN or absent while editing. */
  wireStretch?: (id: number) => number;
  /** A chip's status light. */
  chipStatus?: (id: number) => ChipStatus;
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

const partsKey = { point: 'points', link: 'links', spring: 'springs', gear: 'gears', lever: 'gears', pid: 'gears', chip: null, wire: null } as const; // chips and wires go with their bodies, never chosen in a group
/** Whether a part is the selection or one of the parts chosen together. */
export function isSelected(s: Scene, kind: Selection['kind'], id: number): boolean {
  const key = partsKey[kind];
  return (s.selection?.kind === kind && s.selection.id === id) || (key !== null && !!s.multi?.[key].has(id));
}

/**
 * What a frame is drawn with, made from the scene by drawScene and passed down: whether labels
 * show, the drawing style (null: as it is), the colours of joined bodies (by `link:id` /
 * `gear:id`), and the bars drawn bent, by id.
 */
export interface RenderContext {
  labels: boolean;
  ink: InkStyleName | null;
  groupColors: Map<string, string>;
  bends: Map<number, NonNullable<Scene['bends']>[number]>;
}

/** The page the drawing is on, under any background. */
export const PAGE_COLOR = '#f6f6f3';

export const C = {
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
export const linkColor = (rc: RenderContext, id: number) => rc.groupColors.get(`link:${id}`) ?? barColor(id);
export const gearColor = (rc: RenderContext, id: number) => rc.groupColors.get(`gear:${id}`) ?? C.gear[id % C.gear.length];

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
  const rc: RenderContext = { labels: s.labels !== false, ink: s.ink?.style ?? null, groupColors: joinColors(s.design), bends: new Map((s.bends ?? []).map((b) => [b.link, b])) };
  if (s.clear) ctx.clearRect(0, 0, w, h);
  else {
    ctx.fillStyle = s.ink && !s.backdrop ? s.ink.paper : C.bg; // (a drawing in a style, with no background of its own: on its paper)
    ctx.fillRect(0, 0, w, h);
    s.backdrop?.(ctx, w, h, v);
  }
  drawGrid(ctx, w, h, v, !!s.grid, s.scaleBar ?? 'right');
  // the machine, its dimensions and labels: in the paper's style, if it has one
  const paper = ctx;
  if (s.ink) ctx = inkedContext(ctx, s.ink);
  if (s.ground) drawGroundLine(ctx, w, h, v, s.ground, s.groundSelected ?? null);

  for (const p of s.design.points) if (railOf(p)) drawRail(rc, ctx, w, h, v, s, p);

  const phases = toothPhases(s.design);
  for (const g of s.design.gears) if (g.motor && !g.propeller) drawHousing(rc, ctx, v, s, g); // under its gear (a propeller draws its own)
  drawGears(rc, ctx, v, s, phases.gears);
  for (const sp of s.design.springs) drawSpring(rc, ctx, v, s, sp);
  for (const l of s.design.links) {
    if (l.rack) drawRack(rc, ctx, v, s, l, phases.racks.get(l.id) ?? 0);
    else drawBar(rc, ctx, v, s, l);
  }
  for (const bs of s.beamShades ?? []) drawBeamShade(rc, ctx, v, s, bs);
  // in a drawing style, where colour no longer tells: the bodies joined with the one hovered, hatched
  if (rc.ink) hatchJoined(rc, paper, v, s, joinedWith(s.design, s.hover), phases.racks);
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
  if (s.heat) drawHeat(rc, ctx, v, s, s.heat);
  for (const p of s.design.points) drawJoint(rc, ctx, v, s, p);
  for (const g of s.design.gears) if (g.motor?.pid?.sensor) drawSensor(ctx, v, s, g); // on top: its light shows
  drawChips(ctx, v, s); // chips and their wires, over the machine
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
function hatchJoined(rc: RenderContext, ctx: CanvasRenderingContext2D, v: View, s: Scene, bodies: DBodyRef[], rackPhases: Map<number, number>) {
  if (!bodies.length || !rc.ink) return;
  const pattern = joinHatch(ctx, rc.ink);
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
        strokePath(ctx, barPath(rc, v, s, l));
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

/** Distance from point p to segment ab, and the segment parameter of the closest point. */
export function segmentDistance(p: Vec, a: Vec, b: Vec): { d: number; s: number } {
  const dx = b[0] - a[0];
  const dy = b[1] - a[1];
  const L2 = dx * dx + dy * dy;
  const s = L2 === 0 ? 0 : Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / L2));
  return { d: Math.hypot(p[0] - a[0] - s * dx, p[1] - a[1] - s * dy), s };
}
