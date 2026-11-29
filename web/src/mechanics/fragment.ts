/**
 * Groups of parts: selecting them, copying them out of a design, and pasting them back in.
 * A copied fragment keeps every constraint among its own parts (ground pins and rails, joints
 * pinned on its gears, gear and rack meshes, joined bodies); constraints to
 * parts that were not copied are left behind. Chips go with the body they sit on (a chip on the
 * ground is never copied), and wires with their chip when their far end is copied too.
 *
 * @module
 */
import { cloneChip, cloneGear, cloneWire, nextId, nextLeverColor, type DBodyRef, type Design, type DGear, type DWire } from './model';

/** A set of parts of a design, by id. */
export interface PartSet {
  points: Set<number>;
  links: Set<number>;
  springs: Set<number>;
  gears: Set<number>;
}

export const emptyParts = (): PartSet => ({ points: new Set(), links: new Set(), springs: new Set(), gears: new Set() });

export const partCount = (s: PartSet) => s.points.size + s.links.size + s.springs.size + s.gears.size;

/** Every part of the design. */
export function allParts(d: Design): PartSet {
  return {
    points: new Set(d.points.map((p) => p.id)),
    links: new Set(d.links.map((l) => l.id)),
    springs: new Set(d.springs.map((s) => s.id)),
    gears: new Set(d.gears.map((g) => g.id)),
  };
}

/**
 * The parts inside a rectangle: joints inside it, bars, racks and springs with both ends
 * inside, and gears whose centre is inside (with the joints pinned on them).
 */
export function partsInBox(d: Design, [x0, y0]: [number, number], [x1, y1]: [number, number]): PartSet {
  const [lx, hx, ly, hy] = [Math.min(x0, x1), Math.max(x0, x1), Math.min(y0, y1), Math.max(y0, y1)];
  const s = emptyParts();
  for (const p of d.points) if (p.x >= lx && p.x <= hx && p.y >= ly && p.y <= hy) s.points.add(p.id);
  const bothEnds = (e: { a: number; b: number }) => s.points.has(e.a) && s.points.has(e.b);
  d.links.filter(bothEnds).forEach((l) => s.links.add(l.id));
  d.springs.filter(bothEnds).forEach((sp) => s.springs.add(sp.id));
  d.gears.filter((g) => s.points.has(g.center)).forEach((g) => s.gears.add(g.id));
  return closeParts(d, s);
}

/**
 * Add what the chosen parts cannot exist without: the end joints of bars and springs, and the
 * centre and pinned joints of gears.
 */
export function closeParts(d: Design, s: PartSet): PartSet {
  const out: PartSet = { points: new Set(s.points), links: new Set(s.links), springs: new Set(s.springs), gears: new Set(s.gears) };
  const addEnds = (e: { a: number; b: number }) => out.points.add(e.a).add(e.b);
  d.links.filter((l) => out.links.has(l.id)).forEach(addEnds);
  d.springs.filter((sp) => out.springs.has(sp.id)).forEach(addEnds);
  d.gears.filter((g) => out.gears.has(g.id)).forEach((g) => out.points.add(g.center));
  d.points.filter((p) => p.gear !== undefined && out.gears.has(p.gear)).forEach((p) => out.points.add(p.id));
  return out;
}

/** Whether a sensed part (a joint, bar or gear) is in the set. */
const hasPart = (s: PartSet, b: { kind: 'point' | 'link' | 'gear'; id: number }) => (b.kind === 'point' ? s.points : b.kind === 'link' ? s.links : s.gears).has(b.id);

const hasBody = (s: PartSet, r: DBodyRef) => (r.kind === 'link' ? s.links.has(r.id) : s.gears.has(r.id)); // a motor goes with its gear

/** A copy of the chosen parts and the constraints among them, as a design of its own. */
export function extractParts(d: Design, chosen: PartSet): Design {
  const s = closeParts(d, chosen);
  return {
    points: d.points
      .filter((p) => s.points.has(p.id))
      .map((p) => {
        const q = { ...p, ...(p.slide ? { slide: { ...p.slide, on: p.slide.on ? { ...p.slide.on } : null } } : {}), ...(p.pin ? { pin: { ...p.pin } } : {}) };
        if (q.gear !== undefined && !s.gears.has(q.gear)) delete q.gear; // its gear stays behind
        if (q.pin && !hasBody(s, q.pin)) delete q.pin; // so does the bar it was pinned on
        if (q.slide?.on && !hasBody(s, q.slide.on)) delete q.slide; // and a rail on a body left behind
        return q;
      }),
    links: d.links.filter((l) => s.links.has(l.id)).map((l) => ({ ...l })),
    springs: d.springs.filter((sp) => s.springs.has(sp.id)).map((sp) => ({ ...sp })),
    gears: d.gears
      .filter((g) => s.gears.has(g.id))
      .map((g) => {
        const c = cloneGear(g);
        // a PID controller's sensor on a part left behind goes too
        const sn = c.motor?.pid?.sensor;
        if (sn && !hasPart(s, sn.body)) c.motor!.pid!.sensor = null;
        return c;
      }),
    meshes: d.meshes.filter((m) => s.gears.has(m.a) && s.gears.has(m.b)).map((m) => ({ ...m })),
    rackMeshes: d.rackMeshes.filter((m) => s.gears.has(m.gear) && s.links.has(m.rack)).map((m) => ({ ...m })),
    joins: (d.joins ?? []).filter((j) => hasBody(s, j.a) && hasBody(s, j.b)).map((j) => ({ id: j.id, a: { ...j.a }, b: { ...j.b } })),
    dimensions: (d.dimensions ?? []).filter((x) => s[({ point: 'points', link: 'links', spring: 'springs', gear: 'gears' } as const)[x.kind]].has(x.id)).map((x) => ({ ...x })),
    ...chipsOf(d, s),
  };
}

/** The chips on copied bodies, and their wires whose far end is copied too. */
function chipsOf(d: Design, s: PartSet): Pick<Design, 'chips' | 'wires'> {
  const chips = (d.chips ?? []).filter((c) => c.on && hasBody(s, c.on));
  if (!chips.length) return {};
  const ids = new Set(chips.map((c) => c.id));
  const endCopied = (w: DWire) => (w.to.kind === 'sensor' ? hasPart(s, w.to.body) : s.gears.has(w.to.gear));
  return { chips: chips.map(cloneChip), wires: (d.wires ?? []).filter((w) => ids.has(w.chip) && endCopied(w)).map(cloneWire) };
}

/** Centre of a fragment's bounding box. */
export function fragmentCentre(f: Design): [number, number] {
  if (!f.points.length) return [0, 0];
  const xs = f.points.map((p) => p.x);
  const ys = f.points.map((p) => p.y);
  return [(Math.min(...xs) + Math.max(...xs)) / 2, (Math.min(...ys) + Math.max(...ys)) / 2];
}

/** Fresh ids for items, after those of `existing`. */
function renumber<T extends { id: number }>(items: readonly T[], existing: readonly { id: number }[]): Map<number, number> {
  let next = nextId(existing);
  return new Map(items.map((it) => [it.id, next++]));
}

/** A fragment pasted into a design: every part's new id, and each kind of part added with its references renumbered. */
class Paste {
  readonly P: Map<number, number>;
  readonly L: Map<number, number>;
  readonly S: Map<number, number>;
  readonly G: Map<number, number>;

  /** The fragment, its optional lists filled in. */
  private readonly f: Required<Pick<Design, 'joins' | 'dimensions' | 'chips' | 'wires'>> & Design;

  constructor(
    private readonly d: Design,
    fragment: Design,
  ) {
    const f = (this.f = { ...fragment, joins: fragment.joins ?? [], dimensions: fragment.dimensions ?? [], chips: fragment.chips ?? [], wires: fragment.wires ?? [] });
    [this.P, this.L, this.S, this.G] = [renumber(f.points, d.points), renumber(f.links, d.links), renumber(f.springs, d.springs), renumber(f.gears, d.gears)];
  }

  /** A body's new reference (a motor goes with its gear). */
  body(r: DBodyRef): DBodyRef {
    return { kind: r.kind, id: (r.kind === 'link' ? this.L : this.G).get(r.id)! };
  }

  /** A part's new id, by its kind; undefined if it was not pasted. */
  part(kind: 'point' | 'link' | 'spring' | 'gear', id: number): number | undefined {
    return { point: this.P, link: this.L, spring: this.S, gear: this.G }[kind].get(id);
  }

  points(dx: number, dy: number): void {
    for (const p of this.f.points) {
      const q = { ...p, id: this.P.get(p.id)!, x: p.x + dx, y: p.y + dy };
      if (p.gear !== undefined) q.gear = this.G.get(p.gear)!;
      if (p.pin) q.pin = this.body(p.pin);
      if (p.slide) q.slide = { angle: p.slide.angle, on: p.slide.on ? this.body(p.slide.on) : null, ...(p.slide.range ? { range: { ...p.slide.range } } : {}) }; // its end stops too
      this.d.points.push(q);
    }
  }

  barsAndSprings(): void {
    const { P, L, S } = this;
    for (const l of this.f.links) this.d.links.push({ ...l, id: L.get(l.id)!, a: P.get(l.a)!, b: P.get(l.b)! });
    for (const sp of this.f.springs) this.d.springs.push({ ...sp, id: S.get(sp.id)!, a: P.get(sp.a)!, b: P.get(sp.b)! });
  }

  gears(): void {
    for (const g of this.f.gears) {
      const c = { ...cloneGear(g), id: this.G.get(g.id)!, center: this.P.get(g.center)! };
      if (c.motor?.lever) c.motor.lever.color = nextLeverColor(this.d); // its own colour, to tell the controls apart
      if (c.motor?.pid) this.pid(c, c.motor.pid);
      this.d.gears.push(c);
    }
  }

  /** A pasted PID controller: colours of its own, and its sensor on the pasted copy of its part (none if that was left behind). */
  private pid(c: DGear, pc: NonNullable<NonNullable<DGear['motor']>['pid']>): void {
    pc.color = nextLeverColor(this.d);
    if (pc.lever) pc.lever.color = nextLeverColor({ ...this.d, gears: [...this.d.gears, c] });
    if (!pc.sensor) return;
    const to = this.part(pc.sensor.body.kind, pc.sensor.body.id);
    if (to === undefined) pc.sensor = null;
    else pc.sensor.body.id = to; // measures the pasted copy
  }

  /** Gear and rack meshes among the pasted gears and racks. */
  meshes(): void {
    const { d, f, G, L } = this;
    const M = renumber(f.meshes, d.meshes);
    for (const m of f.meshes) d.meshes.push({ id: M.get(m.id)!, a: G.get(m.a)!, b: G.get(m.b)! });
    const RM = renumber(f.rackMeshes, d.rackMeshes);
    for (const m of f.rackMeshes) d.rackMeshes.push({ id: RM.get(m.id)!, gear: G.get(m.gear)!, rack: L.get(m.rack)! });
  }

  /** Joins and dimensions among the pasted parts (the lists made only when there are some). */
  joinsAndDimensions(): void {
    const { d, f } = this;
    const J = renumber(f.joins, d.joins ?? []);
    for (const j of f.joins) (d.joins ??= []).push({ id: J.get(j.id)!, a: this.body(j.a), b: this.body(j.b) });
    for (const x of f.dimensions) (d.dimensions ??= []).push({ ...x, id: this.part(x.kind, x.id)! }); // where it was dragged to, too
  }

  /** Chips on the pasted bodies, wired to the pasted copies (a copied motor is driven by its copied chip). */
  chips(): void {
    const { d, f } = this;
    const [C, W] = [renumber(f.chips, d.chips ?? []), renumber(f.wires, d.wires ?? [])];
    for (const c of f.chips) (d.chips ??= []).push({ ...cloneChip(c), id: C.get(c.id)!, on: c.on ? this.body(c.on) : null });
    for (const w of f.wires) (d.wires ??= []).push({ ...this.rewired(w), id: W.get(w.id)!, chip: C.get(w.chip)! });
  }

  /** A copy of a wire reaching the pasted copy of its part. */
  private rewired(w: DWire): DWire {
    const x = cloneWire(w);
    if (x.to.kind === 'sensor') x.to.body.id = this.part(x.to.body.kind, x.to.body.id)!;
    else x.to.gear = this.G.get(x.to.gear)!;
    return x;
  }
}

/**
 * Add a copy of a fragment to the design, shifted by (dx, dy), with fresh ids so it never
 * clashes with existing parts. Returns the new parts.
 */
export function pasteParts(d: Design, f: Design, dx: number, dy: number): PartSet {
  const paste = new Paste(d, f);
  paste.points(dx, dy);
  paste.barsAndSprings();
  paste.gears();
  paste.meshes();
  paste.joinsAndDimensions();
  paste.chips();
  return { points: new Set(paste.P.values()), links: new Set(paste.L.values()), springs: new Set(paste.S.values()), gears: new Set(paste.G.values()) };
}
