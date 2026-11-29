/**
 * Gears and wheels: toothed disks in step with their meshes (teeth phased so they interlock),
 * wheels with a tyre and spokes, motors and their housings.
 *
 * @module
 */
import { type Design, gearLabel, leverOf, motorHousingRadius, rackPitch } from '../../mechanics/model';
import { onRack, rackFrame } from './rack';
import { drawPropeller } from './propeller';
import { line } from '../draw';
import { drawLever, drawPadlock, drawPid } from './controls';
import { C, gearColor, isSelected, type RenderContext, type Scene, toScreen, type Vec, type View } from '../render';

/**
 * Tooth phase of every gear, and tooth offset along every rack, in the design configuration,
 * chosen so that each meshing pair interlocks at its pitch point (a tooth of one in a gap of
 * the other). Meshes are visited breadth-first; the mesh constraints then keep them interlocked.
 *
 * A gear tooth at angle α from the direction of the contact point reaches the rack, as the gear
 * rolls, at ξ + s R α along it. A rack's teeth sit at offset + k p from its joint a.
 */
export function toothPhases(d: Design): { gears: Map<number, number>; racks: Map<number, number> } {
  const t = new ToothPhases(d);
  for (const g of d.gears) if (!t.phase.has(g.id) && d.points.some((p) => p.id === g.center)) t.spread({ kind: 'gear', id: g.id }, 0);
  for (const r of t.rackById.values()) if (!t.offset.has(r.id)) t.spread({ kind: 'rack', id: r.id }, 0);
  return { gears: t.phase, racks: t.offset };
}

type MeshNode = { kind: 'gear' | 'rack'; id: number };

/** The teeth phased mesh by mesh, breadth first from a gear or rack given its phase (or offset). */
class ToothPhases {
  readonly phase = new Map<number, number>();
  readonly offset = new Map<number, number>();
  readonly rackById: Map<number, Design['links'][number]>;
  private readonly gearById: Map<number, Design['gears'][number]>;
  private readonly queue: MeshNode[] = [];

  constructor(private readonly d: Design) {
    this.gearById = new Map(d.gears.map((g) => [g.id, g]));
    this.rackById = new Map(d.links.filter((l) => l.rack).map((l) => [l.id, l]));
  }

  private at(id: number): Vec {
    const p = this.d.points.find((q) => q.id === id)!;
    return [p.x, p.y];
  }

  /** Sets `root`'s phase (a gear's) or offset (a rack's), then everything meshed with it, breadth first. */
  spread(root: MeshNode, value: number): void {
    (root.kind === 'gear' ? this.phase : this.offset).set(root.id, value);
    this.queue.push(root);
    while (this.queue.length) {
      const node = this.queue.shift()!;
      if (node.kind === 'gear') this.fromGear(this.gearById.get(node.id)!);
      else this.fromRack(this.rackById.get(node.id)!);
    }
  }

  /** The gears and racks a phased gear meshes with, phased to interlock with it. */
  private fromGear(ga: Design['gears'][number]): void {
    for (const m of this.d.meshes) {
      const gb = this.gearById.get(m.a === ga.id ? m.b : m.b === ga.id ? m.a : -1);
      if (gb && !this.phase.has(gb.id)) this.gearToGear(ga, gb);
    }
    for (const m of this.d.rackMeshes) {
      const r = m.gear === ga.id ? this.rackById.get(m.rack) : undefined;
      if (r && !this.offset.has(r.id)) this.gearToRack(ga, r);
    }
  }

  /** Gear b's phase: a tooth of b in the gap of a at the contact line. */
  private gearToGear(ga: Design['gears'][number], gb: Design['gears'][number]): void {
    const [ca, cb] = [this.at(ga.center), this.at(gb.center)];
    const psi = Math.atan2(cb[1] - ca[1], cb[0] - ca[0]);
    const pa = (2 * Math.PI) / ga.teeth;
    const pb = (2 * Math.PI) / gb.teeth;
    const t = (psi - this.phase.get(ga.id)!) / pa;
    const f = t - Math.round(t); // where gear a's nearest tooth sits, in pitches from the contact line
    this.phase.set(gb.id, psi + Math.PI + pb / 2 - f * pb);
    this.queue.push({ kind: 'gear', id: gb.id });
  }

  /** A rack's offset: a gap of the rack where the gear's tooth meets it. */
  private gearToRack(ga: Design['gears'][number], r: Design['links'][number]): void {
    const f = rackFrame(this.at(r.a), this.at(r.b));
    const { xi, side } = onRack(f, this.at(ga.center));
    const alpha = this.phase.get(ga.id)! - f.angle + (side * Math.PI) / 2;
    this.offset.set(r.id, xi + side * ga.radius * alpha - rackPitch(this.d, r.id) / 2);
    this.queue.push({ kind: 'rack', id: r.id });
  }

  /** The gears on a phased rack, phased to meet its gaps. */
  private fromRack(r: Design['links'][number]): void {
    const f = rackFrame(this.at(r.a), this.at(r.b));
    for (const m of this.d.rackMeshes) {
      const g = m.rack === r.id ? this.gearById.get(m.gear) : undefined;
      if (!g || this.phase.has(g.id)) continue;
      const { xi, side } = onRack(f, this.at(g.center));
      const tooth = this.offset.get(r.id)! + rackPitch(this.d, r.id) / 2; // a gap of the rack
      this.phase.set(g.id, (tooth - xi) / (side * g.radius) + f.angle - (side * Math.PI) / 2);
      this.queue.push({ kind: 'gear', id: g.id });
    }
  }
}

export function drawGears(rc: RenderContext, ctx: CanvasRenderingContext2D, v: View, s: Scene, phases: Map<number, number>) {
  for (const g of s.design.gears) {
    if (!s.design.points.some((p) => p.id === g.center)) continue;
    const lit = isSelected(s, 'gear', g.id) || (s.hover?.kind === 'gear' && s.hover.id === g.id);
    if (g.propeller) drawPropeller(rc, ctx, v, s, g, gearColor(rc, g.id), lit);
    else drawToothed(rc, ctx, v, s, g, phases, lit);
  }
}

/** A gear or wheel: its disk, the spokes to the joints pinned on it, its name, padlock and motor arrow. */
function drawToothed(rc: RenderContext, ctx: CanvasRenderingContext2D, v: View, s: Scene, g: Design['gears'][number], phases: Map<number, number>, lit: boolean) {
  const c = s.pos(g.center);
  const sc = toScreen(v, c);
  const color = gearColor(rc, g.id);
  const angle = s.gearAngle(g.id);
  if (g.wheel) drawWheel(ctx, v, c, g.radius, angle, color, lit, g.locked);
  else drawGear(ctx, v, c, g.radius, g.teeth, phases.get(g.id)! + angle, color, lit, g.locked);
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
  if (rc.labels) ctx.fillText(`${g.wheel ? 'w' : 'g'}${gearLabel(g.id)}`, sc[0] - 14, sc[1] + 20);
  ctx.restore();
  if (g.locked) drawPadlock(ctx, [sc[0] - 20, sc[1] - 20]);
  if (g.motor) drawMotor(ctx, sc, Math.min(g.radius * v.scale * 0.6, 34), g.motor.torque);
}

/**
 * The torque arrow of a motor on its gear: a curved red arrow around the axle in the direction
 * of the torque (drawn in screen space, where y points down, so anticlockwise in the world is
 * anticlockwise here too). The motor's housing is drawn separately, under the gear.
 */
export function drawMotor(ctx: CanvasRenderingContext2D, [x, y]: Vec, r: number, torque: number) {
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
export function drawHousing(rc: RenderContext, ctx: CanvasRenderingContext2D, v: View, s: Scene, g: Design['gears'][number]) {
  const c = toScreen(v, s.pos(g.center));
  const r = Math.max(motorHousingRadius(g) * v.scale, 9);
  const joined = rc.groupColors.get(`motor:${g.id}`);
  const selected = isSelected(s, 'gear', g.id);
  ctx.save();
  ctx.translate(c[0], c[1]);
  ctx.rotate(-(s.motorAngle?.(g.id) ?? 0)); // the screen's y points down
  if (selected || (s.hover?.kind === 'gear' && s.hover.id === g.id)) housingHalo(ctx, r, selected);
  housingBody(ctx, r, joined ?? '#5d6068');
  ctx.restore();
  if (g.motor?.pid) drawPid(ctx, v, s, g);
  if (leverOf(g.motor)) drawLever(ctx, v, s, g);
  if (g.motor?.mounted !== false && !joined) mountingBase(ctx, v, s, g);
}

/** The housing's outline as drawn: from 0.9 r behind the axle to 2.6 r beyond it, 0.9 r either side. */
const housingBox = (r: number): [number, number, number] => [-r * 0.9, r * 2.6, r * 0.9];

function housingHalo(ctx: CanvasRenderingContext2D, r: number, selected: boolean) {
  const [x0, x1, hh] = housingBox(r);
  ctx.fillStyle = C.accent;
  ctx.globalAlpha = selected ? 0.35 : 0.2;
  ctx.beginPath();
  ctx.roundRect(x0 - 6, -hh - 6, x1 - x0 + 12, 2 * hh + 12, 8);
  ctx.fill();
  ctx.globalAlpha = 1;
}

/** The housing itself, with cooling fins and an "M" out beyond the gear's rim. */
function housingBody(ctx: CanvasRenderingContext2D, r: number, fill: string) {
  const [x0, x1, hh] = housingBox(r);
  ctx.fillStyle = fill;
  ctx.strokeStyle = C.ink;
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.roundRect(x0, -hh, x1 - x0, 2 * hh, Math.min(6, hh));
  ctx.fill();
  ctx.stroke();
  ctx.strokeStyle = 'rgba(255,255,255,0.35)';
  ctx.lineWidth = 1;
  for (let k = 1; k <= 3; k++) line(ctx, [r * (1.0 + 0.25 * k), -hh + 3], [r * (1.0 + 0.25 * k), hh - 3]);
  ctx.fillStyle = '#fff';
  ctx.font = `700 ${Math.round(Math.min(14, hh))}px system-ui, sans-serif`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText('M', r * 2.15, 0.5);
}

/** Mounted on the ground: a short hatched base under the housing's far end. */
function mountingBase(ctx: CanvasRenderingContext2D, v: View, s: Scene, g: Design['gears'][number]) {
  const end = toScreen(v, [s.pos(g.center)[0] + 2 * motorHousingRadius(g), s.pos(g.center)[1] - motorHousingRadius(g)]);
  ctx.save();
  ctx.strokeStyle = C.ground;
  ctx.lineWidth = 1.5;
  line(ctx, [end[0] - 10, end[1] + 2], [end[0] + 10, end[1] + 2]);
  for (let k = -8; k <= 8; k += 4) line(ctx, [end[0] + k, end[1] + 2], [end[0] + k - 4, end[1] + 7]);
  ctx.restore();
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

export function drawGear(ctx: CanvasRenderingContext2D, v: View, c: Vec, r: number, teeth: number, phase: number, color: string, highlight: boolean, locked = false) {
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
