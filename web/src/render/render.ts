/**
 * Draws the machine on the 2D canvas: parts, joints, dimensions, forces, previews and selections, through ui/inkstyle when a drawing style is on.
 *
 * @module
 */
import { inkColor, inkedContext, type InkStyle, type InkStyleName } from './inkstyle';
import { GEAR_MODULE, motorHousingRadius, rackPitch, railOf, type DBodyRef, type Design } from '../mechanics/model';
import type { PartSet } from '../mechanics/fragment';
import { UnionFind } from '../mechanics/UnionFind';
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
import { drawTurned } from './turned';
import { drawGrid, drawScaleBar, drawGroundLine, drawTrail, drawGrab, drawBox, drawGhost, drawForceArrows } from './overlays';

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
  /** How far the world is turned on the screen, anticlockwise (rad; absent or 0: upright). */
  rot?: number;
}

export type Vec = [number, number];

/** A vector turned anticlockwise by a. */
const turn = ([x, y]: Vec, a: number): Vec => [x * Math.cos(a) - y * Math.sin(a), x * Math.sin(a) + y * Math.cos(a)];

export function toScreen(v: View, p: Vec): Vec {
  const [x, y] = v.rot ? turn(p, v.rot) : p;
  return [v.ox + x * v.scale, v.oy - y * v.scale];
}
export function toWorld(v: View, [sx, sy]: Vec): Vec {
  const p: Vec = [(sx - v.ox) / v.scale, (v.oy - sy) / v.scale];
  return v.rot ? turn(p, -v.rot) : p;
}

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
  /** Recent path of the selected joint, a ring buffer of positions (oldest at `start`): in the world, or in a body's frame `at` (its origin and turn). */
  trail?: { xs: Float64Array; ys: Float64Array; start: number; n: number; at?: { x: number; y: number; turn: number } | null } | null;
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
  const sets = new UnionFind<string>();
  // a propeller's motor is its hub, so it shares the propeller's colour
  const key = (r: DBodyRef) => (r.kind === 'motor' && d.gears.some((g) => g.id === r.id && g.propeller) ? `gear:${r.id}` : `${r.kind}:${r.id}`);
  for (const j of d.joins ?? []) sets.union(key(j.a), key(j.b));
  const groups = new Map<string, DBodyRef[]>();
  for (const r of (d.joins ?? []).flatMap((j) => [j.a, j.b])) {
    const g = groups.get(sets.find(key(r))) ?? [];
    if (!g.some((x) => key(x) === key(r))) g.push(r);
    groups.set(sets.find(key(r)), g);
  }
  const out = new Map<string, string>();
  for (const members of groups.values()) {
    const color = groupColor(members);
    for (const m of members) out.set(key(m), color);
  }
  return out;
}

/** A group's colour: its lowest-numbered bar's, else its lowest-numbered gear's. */
function groupColor(members: DBodyRef[]): string {
  const bars = members.filter((m) => m.kind === 'link').map((m) => m.id);
  return bars.length ? barColor(Math.min(...bars)) : C.gear[Math.min(...members.map((m) => m.id)) % C.gear.length];
}

export function drawScene(ctx: CanvasRenderingContext2D, w: number, h: number, v: View, s: Scene) {
  const rc: RenderContext = { labels: s.labels !== false, ink: s.ink?.style ?? null, groupColors: joinColors(s.design), bends: new Map((s.bends ?? []).map((b) => [b.link, b])) };
  const bar = s.scaleBar ?? 'right';
  const paper = ctx;
  let inked = ctx;
  drawTurned(ctx, w, h, v, (aw, ah, av, level) => {
    drawPaper(ctx, aw, ah, av, s);
    drawGrid(ctx, aw, ah, av, !!s.grid);
    if (bar !== 'none') level(() => drawScaleBar(ctx, w, h, v, bar));
    // the machine, its dimensions and labels: in the paper's style, if it has one
    inked = s.ink ? inkedContext(ctx, s.ink) : ctx;
    drawMachine(rc, inked, paper, aw, ah, av, s);
    if (s.preview) drawPreview(inked, av, s.preview);
    drawOverlays(rc, inked, aw, ah, av, s);
  });
  if (s.cursorLabel) drawCursorLabel(inked, s.cursorLabel);
  s.overlay?.(paper, w, h, v);
}

/** The page: cleared (a background drawn behind, in WebGL), or painted with its background, or the style's paper. */
function drawPaper(ctx: CanvasRenderingContext2D, w: number, h: number, v: View, s: Scene) {
  if (s.clear) {
    ctx.clearRect(0, 0, w, h);
    return;
  }
  ctx.fillStyle = s.ink && !s.backdrop ? s.ink.paper : C.bg; // (a drawing in a style, with no background of its own: on its paper)
  ctx.fillRect(0, 0, w, h);
  s.backdrop?.(ctx, w, h, v);
}

/** The ground, rails, housings, gears, springs, bars and racks, and the bars' shading; the joined bodies hatched in a style. */
function drawMachine(rc: RenderContext, ctx: CanvasRenderingContext2D, paper: CanvasRenderingContext2D, w: number, h: number, v: View, s: Scene) {
  if (s.ground) drawGroundLine(ctx, w, h, v, s.ground, s.groundSelected ?? null);
  for (const p of s.design.points.filter((x) => railOf(x))) drawRail(rc, ctx, w, h, v, s, p);
  const phases = toothPhases(s.design);
  for (const g of s.design.gears.filter((x) => x.motor && !x.propeller)) drawHousing(rc, ctx, v, s, g); // under its gear (a propeller draws its own)
  drawGears(rc, ctx, v, s, phases.gears);
  for (const sp of s.design.springs) drawSpring(rc, ctx, v, s, sp);
  drawBarsAndRacks(rc, ctx, v, s, phases.racks);
  // in a drawing style, where colour no longer tells: the bodies joined with the one hovered, hatched
  if (rc.ink) hatchJoined(rc, paper, v, s, joinedWith(s.design, s.hover), phases.racks);
}

function drawBarsAndRacks(rc: RenderContext, ctx: CanvasRenderingContext2D, v: View, s: Scene, rackPhases: Map<number, number>) {
  for (const l of s.design.links) {
    if (l.rack) drawRack(rc, ctx, v, s, l, rackPhases.get(l.id) ?? 0);
    else drawBar(rc, ctx, v, s, l);
  }
  for (const bs of s.beamShades ?? []) drawBeamShade(rc, ctx, v, s, bs);
}

type Preview = NonNullable<Scene['preview']>;

/** How each kind of part being drawn shows, from a to b on the screen. */
const PREVIEWS: Record<Preview['kind'], (ctx: CanvasRenderingContext2D, v: View, p: Preview, a: Vec, b: Vec) => void> = {
  spring: (ctx, _v, _p, a, b) => {
    ctx.lineWidth = 2;
    zigzag(ctx, a, b);
  },
  propeller: (ctx, _v, _p, a, b) => {
    // the blade line through the centre, and the axis it will push along
    const [dx, dy] = [b[0] - a[0], b[1] - a[1]];
    ctx.lineWidth = 2;
    ctx.setLineDash([6, 5]);
    line(ctx, [a[0] - dx, a[1] - dy], b);
    ctx.setLineDash([]);
    const len = Math.hypot(dx, dy) || 1;
    arrowLine(ctx, a, [a[0] + (dy / len) * len * 0.5, a[1] - (dx / len) * len * 0.5], C.accent, 2);
  },
  gear: (ctx, _v, _p, a, b) => circlePreview(ctx, a, b),
  wheel: (ctx, _v, _p, a, b) => circlePreview(ctx, a, b),
  rack: (ctx, v, p) => {
    ctx.globalAlpha = 0.8;
    rackShape(ctx, v, p.from, p.to, p.side ?? 1, Math.PI * GEAR_MODULE, 0);
    ctx.lineWidth = 1.5;
    ctx.fillStyle = 'rgba(224,123,57,0.15)';
    ctx.fill();
    ctx.stroke();
  },
  bar: (ctx, _v, _p, a, b) => {
    ctx.lineWidth = 3;
    ctx.setLineDash([8, 6]);
    line(ctx, a, b);
  },
};

/** A gear's or wheel's rim being drawn: a dashed circle. */
function circlePreview(ctx: CanvasRenderingContext2D, a: Vec, b: Vec) {
  ctx.lineWidth = 2;
  ctx.setLineDash([5, 5]);
  ctx.beginPath();
  ctx.arc(a[0], a[1], Math.hypot(b[0] - a[0], b[1] - a[1]), 0, Math.PI * 2);
  ctx.stroke();
}

/** A part being drawn, with where it will mesh, and the end being dragged. */
function drawPreview(ctx: CanvasRenderingContext2D, v: View, p: Preview) {
  const [a, b] = [toScreen(v, p.from), toScreen(v, p.to)];
  ctx.save();
  ctx.strokeStyle = C.accent;
  PREVIEWS[p.kind](ctx, v, p, a, b);
  if (p.meshAt) dot(ctx, toScreen(v, p.meshAt), 4, C.accent, C.accent, 0); // where it meshes
  ctx.restore();
  dot(ctx, b, 5, '#fff', C.accent);
}

/** What is drawn over the machine, in order: each draws what the scene has of it. */
const OVERLAYS: ((rc: RenderContext, ctx: CanvasRenderingContext2D, w: number, h: number, v: View, s: Scene) => void)[] = [
  (_rc, ctx, _w, _h, v, s) => s.trail && drawTrail(ctx, v, s.trail),
  (rc, ctx, _w, _h, v, s) => s.heat && drawHeat(rc, ctx, v, s, s.heat),
  (rc, ctx, _w, _h, v, s) => s.design.points.forEach((p) => drawJoint(rc, ctx, v, s, p)),
  (_rc, ctx, _w, _h, v, s) => s.design.gears.filter((g) => g.motor?.pid?.sensor).forEach((g) => drawSensor(ctx, v, s, g)), // on top: its light shows
  (_rc, ctx, _w, _h, v, s) => drawChips(ctx, v, s), // chips and their wires, over the machine
  (_rc, ctx, _w, _h, v, s) => s.dimensionDigits != null && drawDimensions(ctx, v, s, s.dimensionDigits),
  (_rc, ctx, _w, _h, v, s) => s.grab && drawGrab(ctx, v, s.grab),
  (_rc, ctx, w, h, v, s) => s.railPreview && drawRailPreview(ctx, w, h, v, s.railPreview),
  (_rc, ctx, _w, _h, v, s) => s.box && drawBox(ctx, v, s.box),
  (_rc, ctx, _w, _h, v, s) => s.ghost && drawGhost(ctx, v, s.ghost),
  (_rc, ctx, _w, _h, v, s) => (s.arrows ?? []).forEach((a) => arrowLine(ctx, toScreen(v, a.from), toScreen(v, a.to), a.color, a.width ?? 2)),
  (_rc, ctx, _w, _h, v, s) => s.forceArrows && drawForceArrows(ctx, v, s.forceArrows),
];

/** Over the machine: the trail, heat, joints, sensors, chips, dimensions, the pull, previews of rails, the box, a ghost, arrows and forces. */
function drawOverlays(rc: RenderContext, ctx: CanvasRenderingContext2D, w: number, h: number, v: View, s: Scene) {
  for (const draw of OVERLAYS) draw(rc, ctx, w, h, v, s);
}

/** A small label beside the cursor, on a white tag. */
function drawCursorLabel(ctx: CanvasRenderingContext2D, label: NonNullable<Scene['cursorLabel']>) {
  const [x, y] = label.at;
  ctx.save();
  ctx.font = '600 12px system-ui, sans-serif';
  const w = ctx.measureText(label.text).width;
  ctx.fillStyle = 'rgba(255,255,255,0.92)';
  ctx.strokeStyle = C.accent;
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.roundRect(x + 14, y + 10, w + 12, 20, 5);
  ctx.fill();
  ctx.stroke();
  ctx.fillStyle = C.ink;
  ctx.textBaseline = 'middle';
  ctx.fillText(label.text, x + 20, y + 20);
  ctx.restore();
}

/**
 * The bodies joined into one with the hovered part (a bar or rack, a gear, a motor's housing, or
 * its lever or controller), it among them; none if it is joined to nothing.
 */
export function joinedWith(d: Design, h: Selection | null): DBodyRef[] {
  if (!h || h.kind === 'point' || h.kind === 'spring') return [];
  const key = (r: DBodyRef) => `${r.kind}:${r.id}`;
  const sets = new UnionFind<string>();
  // (a propeller's motor is its hub: one body with it)
  for (const g of d.gears) if (g.propeller && g.motor) sets.union(`motor:${g.id}`, `gear:${g.id}`);
  for (const j of d.joins ?? []) sets.union(key(j.a), key(j.b));
  // (a propeller's motor is not a body of its own, so it neither counts nor is listed)
  const all: DBodyRef[] = [...d.links.map((l) => ({ kind: 'link' as const, id: l.id })), ...d.gears.map((g) => ({ kind: 'gear' as const, id: g.id })), ...d.gears.filter((g) => g.motor && !g.propeller).map((g) => ({ kind: 'motor' as const, id: g.id }))];
  // a gear's hover is its gear's and its motor housing's both: each group shown only if joined to more
  const groups = hoveredBodies(h).map((k) => all.filter((r) => sets.same(key(r), k)));
  return groups.filter((g) => g.length > 1).flat().filter((r, i, arr) => arr.findIndex((x) => key(x) === key(r)) === i);
}

/** The bodies a hover stands for: a bar's; a gear's and its housing's; a lever's or controller's housing. */
function hoveredBodies(h: Selection): string[] {
  if (h.kind === 'link') return [`link:${h.id}`];
  return h.kind === 'gear' ? [`gear:${h.id}`, `motor:${h.id}`] : [`motor:${h.id}`];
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
  const pattern = bodies.length && rc.ink ? joinHatch(ctx, rc.ink) : null;
  if (!pattern) return;
  ctx.save();
  ctx.fillStyle = ctx.strokeStyle = pattern;
  ctx.lineCap = ctx.lineJoin = 'round';
  for (const r of bodies) {
    if (r.kind === 'link') hatchBar(rc, ctx, v, s, r.id, rackPhases);
    else hatchDisk(ctx, v, s, r);
  }
  ctx.restore();
}

/** A bar's outline, stroked wide; a rack's teeth, filled. */
function hatchBar(rc: RenderContext, ctx: CanvasRenderingContext2D, v: View, s: Scene, id: number, rackPhases: Map<number, number>) {
  const l = s.design.links.find((x) => x.id === id);
  if (!l) return;
  if (l.rack) {
    rackShape(ctx, v, s.pos(l.a), s.pos(l.b), l.rack, rackPitch(s.design, l.id), rackPhases.get(l.id) ?? 0);
    ctx.fill();
    return;
  }
  ctx.lineWidth = l.mass < 0.005 ? 4 : 10;
  strokePath(ctx, barPath(rc, v, s, l));
}

/** A gear's or wheel's disk, a propeller's outline, or a motor housing, filled. */
function hatchDisk(ctx: CanvasRenderingContext2D, v: View, s: Scene, r: DBodyRef) {
  const g = s.design.gears.find((x) => x.id === r.id);
  if (!g || !s.design.points.some((p) => p.id === g.center)) return;
  if (g.propeller) return hatchPropeller(ctx, v, s, g);
  const c = toScreen(v, s.pos(g.center));
  ctx.beginPath();
  if (r.kind === 'gear') ctx.arc(c[0], c[1], Math.max(4, g.radius * v.scale), 0, Math.PI * 2);
  else {
    // the housing, as drawHousing places it
    const rr = Math.max(motorHousingRadius(g) * v.scale, 9);
    ctx.save();
    ctx.translate(c[0], c[1]);
    ctx.rotate(-(s.motorAngle?.(g.id) ?? 0));
    ctx.roundRect(-rr * 0.9, -rr * 0.9, rr * 3.5, rr * 1.8, 6);
    ctx.restore(); // (the outline turned with it; the hatching still slopes on the screen)
  }
  ctx.fill();
}

/**
 * A propeller's outline as drawPropeller draws it: the motor's box, the hub and every blade (each
 * filled alone: blades wound opposite ways would cut holes in one another).
 */
function hatchPropeller(ctx: CanvasRenderingContext2D, v: View, s: Scene, g: Design['gears'][number]) {
  const f = propellerFrame(v, s, g);
  for (const pts of [...(g.motor ? [propellerMotorBox(f)] : []), propellerHub(f), ...f.blades.map((a) => propellerBlade(f, a))]) {
    polygon(ctx, pts);
    ctx.fill();
  }
}

/** Distance from point p to segment ab, and the segment parameter of the closest point. */
export function segmentDistance(p: Vec, a: Vec, b: Vec): { d: number; s: number } {
  const dx = b[0] - a[0];
  const dy = b[1] - a[1];
  const L2 = dx * dx + dy * dy;
  const s = L2 === 0 ? 0 : Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / L2));
  return { d: Math.hypot(p[0] - a[0] - s * dx, p[1] - a[1] - s * dy), s };
}
