/**
 * The derivation's parameters: every mass, length, radius and constant of the mechanism as a
 * symbol with its value, defined once each, in the order the equations meet them.
 *
 * @module
 */
import { defineSymbol, Poly } from '../../cas/poly';
import { gearLabel, linkLabel, motorHousingRadius, pointLabel, type DPoint } from '../model';
import type { Parameter } from '../derive';
import type { Topology } from './Topology';

export class Parameters {
  readonly list: Parameter[] = [];
  readonly linkMass = new Map<number, Poly>();
  readonly linkLen = new Map<number, Poly>();
  readonly pointMass = new Map<number, Poly>();
  readonly gearMass = new Map<number, Poly>();
  readonly gearRadius = new Map<number, Poly>();
  readonly gearTeeth = new Map<number, Poly>();
  /** Motor housings' mass and moment of inertia (a disk of the housing's radius), by gear id. */
  readonly housingMass = new Map<number, Poly>();
  readonly housingInertia = new Map<number, Poly>();
  /** Gravity, or null when it is off. */
  readonly g: Poly | null;

  constructor(
    private readonly top: Topology,
    gravity: number,
  ) {
    for (const l of top.links) {
      const [a, b] = [top.pointById.get(l.a)!, top.pointById.get(l.b)!];
      const lab = linkLabel(l.id);
      this.linkMass.set(l.id, this.param(`m${l.id}`, `m_{${lab}}`, Math.max(l.mass, 1e-6), 'kg'));
      this.linkLen.set(l.id, this.param(`L${l.id}`, `L_{${lab}}`, Math.hypot(b.x - a.x, b.y - a.y), 'm'));
    }
    for (const p of top.active) if (p.mass > 0) this.pointMass.set(p.id, this.param(`mp${p.id}`, `m_{${pointLabel(p.id)}}`, p.mass, 'kg'));
    this.g = gravity !== 0 ? this.param('g', 'g', gravity, 'm/s²') : null;
    for (const gr of top.gears) {
      if (!gr.motor || gr.propeller) continue; // a propeller's motor is part of its hub
      const lab = gearLabel(gr.id);
      const m = Math.max(gr.motor.mass ?? 0.5, 1e-6);
      this.housingMass.set(gr.id, this.param(`mm${gr.id}`, `m_{\\mathrm{M}${lab}}`, m, 'kg'));
      this.housingInertia.set(gr.id, this.param(`Im${gr.id}`, `I_{\\mathrm{M}${lab}}`, 0.5 * m * motorHousingRadius(gr) ** 2, 'kg·m²'));
    }
    for (const gr of top.gears) {
      const lab = gearLabel(gr.id);
      this.gearMass.set(gr.id, this.param(`mg${gr.id}`, `m_{\\mathrm{g}${lab}}`, Math.max(gr.mass, 1e-6), 'kg'));
      this.gearRadius.set(gr.id, this.param(`R${gr.id}`, `R_{${lab}}`, gr.radius, 'm'));
      this.gearTeeth.set(gr.id, this.param(`N${gr.id}`, `N_{${lab}}`, gr.teeth, 'teeth'));
    }
  }

  /** The parameter `sym` (defined the first time) as a symbol. */
  param(sym: string, latex: string, value: number, unit: string): Poly {
    defineSymbol(sym, latex, 'param');
    if (!this.list.some((q) => q.sym === sym)) this.list.push({ sym, latex, value, unit });
    return Poly.sym(sym);
  }

  /** A constant of a join or attachment: zero when it is, else a parameter. */
  constant(sym: string, latex: string, value: number, unit: string): Poly {
    return Math.abs(value) < 1e-12 ? Poly.zero : this.param(sym, latex, value, unit);
  }

  anchorX(p: DPoint): Poly {
    return this.param(`X${p.id}`, `X_{${pointLabel(p.id)}}`, p.x, 'm');
  }

  anchorY(p: DPoint): Poly {
    return this.param(`Y${p.id}`, `Y_{${pointLabel(p.id)}}`, p.y, 'm');
  }

  /** Offset (u, v) of a joint from its gear's centre, in the gear's frame at φ = 0. */
  pinOffset(gid: number, pid: number): [Poly, Poly] {
    const c = this.top.pointById.get(this.top.gearById.get(gid)!.center)!;
    if (pid === c.id) return [Poly.zero, Poly.zero];
    const p = this.top.pointById.get(pid)!;
    const lab = pointLabel(pid);
    return [this.param(`u${pid}`, `u_{${lab}}`, p.x - c.x, 'm'), this.param(`v${pid}`, `v_{${lab}}`, p.y - c.y, 'm')];
  }
}
