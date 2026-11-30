/**
 * The joint forces and every other load on the parts, at any recorded frame, by inverse dynamics
 * (mechanics/forces.ts), cached per frame; their names, the quantities they add to the inspector
 * and graphs, and the free-body diagram's arrows.
 *
 * @module
 */
import { type ForceItem, type ForceResult, jointForces, type LoadItem } from '../mechanics/forces';
import { bodyName, type DBodyRef, type Design, gearLabel, gearName, pointLabel, springLabel } from '../mechanics/model';
import type { FrictionSettings, Simulator } from '../mechanics/simulate';
import type { Measure } from '../ui/measure';
import type { Scene, Vec } from '../render/render';
import type { History } from './History';

/** How each kind of load is drawn and named: colour, symbol, name. */
export const LOAD_STYLE: Record<LoadItem['type'], { color: string; sym: string; name: string }> = {
  weight: { color: '#2f7a45', sym: 'W', name: 'weight' },
  drag: { color: '#3c9cc4', sym: 'F<sub>d</sub>', name: 'air drag' },
  friction: { color: '#c0392b', sym: 'F<sub>μ</sub>', name: 'friction' },
  contact: { color: '#a35a17', sym: 'F<sub>c</sub>', name: 'ground contact' },
  spring: { color: '#5b6b7d', sym: 'F<sub>k</sub>', name: 'spring' },
  motor: { color: '#3b6ea8', sym: 'τ', name: 'motor torque' },
  stop: { color: '#7a5c2e', sym: 'F<sub>s</sub>', name: 'end stop' },
  air: { color: '#2f9e8f', sym: 'F<sub>a</sub>', name: 'propeller air' },
  pull: { color: '#d64545', sym: 'F<sub>p</sub>', name: 'your pull' },
};

/** What the force analysis reads from the rest of the app. */
export interface ForceAnalysisApp {
  readonly design: Design;
  readonly friction: FrictionSettings;
  readonly history: History;
  readonly inspectSettings: boolean;
  readonly measureView: { kind: 'point' | 'link' | 'gear' | 'spring'; id: number; measures: Measure[]; sig: string } | null;
  readonly sim: Simulator | null;
}

/** A force's size and direction as two quantities, F(null) now and F(i) at recorded frame i. */
function sizeAndDirection(key: string, sym: string, name: string, F: (i: number | null) => Vec): Measure[] {
  const angle = (f: Vec) => (Math.atan2(f[1], f[0]) * 180) / Math.PI;
  return [
    { key: `${key}:mag`, sym: `|${sym}|`, name: `${name}: size`, unit: 'N', value: () => Math.hypot(...F(null)), atHistory: (i) => Math.hypot(...F(i)) },
    { key: `${key}:dir`, sym: `∠${sym}`, name: `${name}: direction`, unit: '°', angle: true, value: () => angle(F(null)), atHistory: (i) => angle(F(i)) },
  ];
}

/** The joints of a body: a bar's ends, or a gear's centre and the joints on it. */
function jointsOn(d: Design, r: DBodyRef): number[] {
  if (r.kind === 'link') {
    const l = d.links.find((x) => x.id === r.id);
    return l ? [l.a, l.b] : [];
  }
  const g = d.gears.find((x) => x.id === r.id);
  return g ? [g.center, ...d.points.filter((p) => p.gear === g.id).map((p) => p.id)] : [];
}

const FORCE_PREFIXES = ['ground@', 'rail@', 'brail:', 'pin:', 'mesh:', 'rack:', 'weld:', 'lock:'];

/** Joint forces and loads over the simulation's history. */
export class ForceAnalysis {
  readonly cache: Map<number, ForceResult> = new Map<number, ForceResult>();
  /** Arrows for the joint forces on the part being measured, scaled so the largest is about 70 px. */
  /** Whether the free-body diagram drawn this frame has the mouse pull in it (then the pull's own arrow is left out). */
  fbdHasPull: boolean = false;

  constructor(private readonly app: ForceAnalysisApp) {}

  /** The joint forces at history index i (cached). */
  at(i: number): ForceResult | null {
    if (!this.app.sim || i < 0 || i >= this.app.history.t.length) return null;
    let r = this.cache.get(i);
    if (!r) {
      r = jointForces(this.app.design, this.app.sim.sys, this.app.history.q[i], this.app.history.qd[i], this.app.history.qdd[i], this.app.history.loads[i], {
        gravity: this.gravity(),
        friction: this.app.friction.enabled ? { enabled: true, pin: this.app.friction.pin, rail: this.app.friction.rail } : null,
        damping: this.app.sim.damping,
      });
      if (this.cache.size > 4000) this.cache.clear();
      this.cache.set(i, r);
    }
    return r;
  }

  /** The gravity the simulation runs with (m/s², 0 when off). */
  gravity(): number {
    const gp = this.app.sim?.sys.derivation.params.find((p) => p.sym === 'g');
    return gp ? this.sys0(gp.sym) : 0;
  }

  /** A parameter's value in the running simulation. */
  sys0(sym: string) {
    const k = this.app.sim!.sys.derivation.params.findIndex((p) => p.sym === sym);
    return k >= 0 ? this.app.sim!.sys.params[k] : 0;
  }

  /** The joint forces now (the latest recorded frame). */
  now() {
    return this.at(this.app.history.t.length - 1);
  }

  /** A force's name and symbol: what it is and where (on a body, or on a joint for a joint). */
  forceName(it: ForceItem, onJoint: boolean): { sym: string; name: string } {
    const at = it.node !== undefined ? pointLabel(it.node) : '';
    const prefix = FORCE_PREFIXES.find((x) => it.key.startsWith(x));
    return prefix ? this.forceNames[prefix](it, at, onJoint) : { sym: 'F', name: it.label };
  }

  /** Each kind of force's symbol and name, by its key's prefix. */
  private readonly forceNames: Record<string, (it: ForceItem, at: string, onJoint: boolean) => { sym: string; name: string }> = {
    'ground@': (_it, at) => ({ sym: `R<sub>${at}</sub>`, name: `ground support at ${at}` }),
    'rail@': (it, at) => ({ sym: `N<sub>${at}</sub>`, name: `${it.label} at ${at}` }),
    'brail:': (_it, at) => ({ sym: `N<sub>${at}</sub>`, name: `slider ${at} pressing on its rail` }),
    'pin:': (it, at, onJoint) => ({ sym: `F<sub>${at}</sub>`, name: onJoint ? `from ${this.bodyLabel(it.body!)}` : `at joint ${at}` }),
    'mesh:': (it) => ({ sym: 'F<sub>t</sub>', name: `tooth force, ${it.label}` }),
    'rack:': (it) => ({ sym: 'F<sub>r</sub>', name: `tooth force, ${it.label}` }),
    'weld:': (it) => ({ sym: 'F<sub>w</sub>', name: `weld to ${this.weldedTo(it.key)}` }),
    'lock:': () => ({ sym: 'M<sub>h</sub>', name: 'held by the ground' }),
  };

  private bodyLabel(b: DBodyRef): string {
    if (b.kind === 'link') return bodyName(this.app.design, b);
    return b.kind === 'motor' ? `motor M${gearLabel(b.id)}` : gearName(this.app.design, b.id);
  }

  /** The body on the other side of a weld (its key `weld:<join>:a|b`), or "its group". */
  private weldedTo(key: string): string {
    const other = (this.app.design.joins ?? []).find((j) => `weld:${j.id}` === key.slice(0, key.lastIndexOf(':')));
    const ref = other && (key.endsWith(':a') ? other.b : other.a);
    return ref ? bodyName(this.app.design, ref) : 'its group';
  }

  /**
   * The joint forces on a part, as quantities: for a body, the force at each of its connections
   * (size and direction) and the couples of welds and locks; for a joint, the force each body puts
   * on it and its support's reaction.
   */
  forceMeasures(kind: 'point' | 'link' | 'gear' | 'spring', id: number): Measure[] {
    const now = kind === 'spring' ? null : this.now();
    if (!now) return [];
    const onJoint = kind === 'point';
    const mine = now.items.filter((it) => (onJoint ? it.node === id && (it.body === null || it.key.startsWith('pin:')) : it.body?.kind === kind && it.body.id === id));
    return mine.flatMap((it) => this.forceMeasure(it, onJoint, now));
  }

  /** One force's quantities: its size and direction (on a joint, the body's force back on it), and its couple if it has one. */
  private forceMeasure(it: ForceItem, onJoint: boolean, now: ForceResult): Measure[] {
    const key = it.key;
    const of = this.forceOf(key, onJoint);
    const { sym, name } = this.forceName(it, onJoint);
    const out: Measure[] = [];
    if (!this.coupleOnly(it, now)) out.push(...sizeAndDirection(`F:${key}`, sym, name, (i) => of(this.frame(i)).F));
    if (it.M !== undefined) out.push(this.coupleMeasure(key, key.startsWith('lock:') ? sym : 'M<sub>w</sub>', name));
    return out;
  }

  /** Whether a force carries only a couple: a lock's does, and so does a weld's whose bodies share a joint. */
  private coupleOnly(it: ForceItem, now: ForceResult): boolean {
    if (it.key.startsWith('lock:')) return true;
    return it.key.startsWith('weld:') && Math.hypot(...it.F) === 0 && it.M !== undefined && now.items.some((x) => x.key === it.key) && this.isSharedWeld(it.key);
  }

  /** The couple of the force `key`, as a quantity. */
  private coupleMeasure(key: string, sym: string, name: string): Measure {
    const of = this.forceOf(key, false);
    return { key: `F:${key}:M`, sym, name: `${name}: couple`, unit: 'N·m', value: () => of(this.now()).M, atHistory: (i) => of(this.at(i)).M };
  }

  /** The forces at recorded frame i, or (null) now. */
  private frame(i: number | null): ForceResult | null {
    return i === null ? this.now() : this.at(i);
  }

  /** The joint force `key` in a frame's forces, as it acts on a body (on a joint, a pin's the other way); not a number where there is none. */
  private forceOf(key: string, onJoint: boolean) {
    const sign = onJoint && key.startsWith('pin:') ? -1 : 1;
    return (r: ForceResult | null): { F: Vec; M: number } => {
      const x = r?.items.find((it) => it.key === key);
      return x ? { F: [sign * x.F[0], sign * x.F[1]], M: x.M ?? NaN } : { F: [NaN, NaN], M: NaN };
    };
  }

  /** The loads `key` on a part in a frame's forces, added up (none acting: zero). */
  private loadOf(key: string, kind: string, id: number) {
    return (r: ForceResult | null): { F: Vec; M: number } => {
      const out = { F: [0, 0] as Vec, M: 0 };
      for (const x of r ? this.loadsOn(r, kind, id) : []) if (x.key === key) [out.F, out.M] = [[out.F[0] + x.F[0], out.F[1] + x.F[1]], out.M + (x.M ?? 0)];
      return out;
    };
  }

  /** A force's or load's quantity at recorded frame i, by its key (`F:…` or `L:…`), whether it acts now or not; null if the key is not one. */
  byKey(kind: string, id: number, key: string): ((i: number) => number) | null {
    const m = /^([FL]):(.+):(mag|dir|M)$/.exec(key);
    if (!m) return null;
    const of = m[1] === 'F' ? this.forceOf(m[2], kind === 'point') : this.loadOf(m[2], kind, id);
    const value = { mag: ({ F }: { F: Vec }) => Math.hypot(...F), dir: ({ F }: { F: Vec }) => (Math.atan2(F[1], F[0]) * 180) / Math.PI, M: (x: { M: number }) => x.M }[m[3] as 'mag' | 'dir' | 'M'];
    return (i) => value(of(this.at(i)));
  }

  /** Whether a weld's bodies share a joint (it carries only a couple then). */
  isSharedWeld(key: string): boolean {
    const j = (this.app.design.joins ?? []).find((x) => key.startsWith(`weld:${x.id}:`));
    if (!j) return false;
    const a = jointsOn(this.app.design, j.a);
    return jointsOn(this.app.design, j.b).some((x) => a.includes(x));
  }

  /** The loads on the part being measured (on a joint: those acting on the joint itself). */
  loadsOn(r: ForceResult, kind: string, id: number) {
    return r.loads.filter((it) => (kind === 'point' ? it.body === null && it.node === id : it.body?.kind === kind && it.body.id === id));
  }

  /** A load's row name: its kind, and which one (a spring's id, a friction's joint). */
  loadName(it: LoadItem): string {
    const st = LOAD_STYLE[it.type];
    if (it.type === 'spring') return `spring ${springLabel(Number(it.key.split(':')[1]))}`;
    if (it.type === 'friction' && it.key.includes('@')) return `pin friction at ${pointLabel(Number(it.key.split('@')[1]))}`;
    return it.label || st.name;
  }

  /**
   * The known loads on a part, as quantities: one per kind (and per spring or friction joint),
   * several of a kind added up (two contact points: their total), size and direction, or the
   * couple for torques and pin friction.
   */
  loadMeasures(kind: 'point' | 'link' | 'gear' | 'spring', id: number): Measure[] {
    const now = kind === 'spring' ? null : this.now();
    if (!now) return [];
    const keys = [...new Map(this.loadsOn(now, kind, id).map((it) => [it.key, it])).values()];
    return keys.flatMap((it) => this.loadMeasure(it, kind, id));
  }

  /** One kind of load's quantities: its total's size and direction, or the couple for torques, pin friction and drag. */
  private loadMeasure(it: LoadItem, kind: string, id: number): Measure[] {
    const of = this.loadOf(it.key, kind, id);
    const at = (i: number | null) => of(this.frame(i));
    const st = LOAD_STYLE[it.type];
    const name = this.loadName(it);
    const couple = it.type === 'motor' || (it.type === 'friction' && it.key.includes('@'));
    const out = couple ? [] : sizeAndDirection(`L:${it.key}`, st.sym, name, (i) => at(i).F);
    if (couple || it.type === 'drag') out.push({ key: `L:${it.key}:M`, sym: it.type === 'motor' ? 'τ' : it.type === 'drag' ? 'M<sub>d</sub>' : 'M<sub>μ</sub>', name: `${name}: couple`, unit: 'N·m', value: () => at(null).M, atHistory: (i) => at(i).M });
    return out;
  }

  /** Which forces and loads act on the measured part now (the panel is rebuilt when this changes). */
  signature(kind: string, id: number): string {
    const now = this.now();
    if (!now || kind === 'spring') return '';
    return [...new Set(this.loadsOn(now, kind, id).map((it) => it.key))].sort().join(',');
  }

  arrowsNow(): Scene['forceArrows'] {
    this.fbdHasPull = false;
    if (!this.app.sim || !this.app.measureView || this.app.inspectSettings) return null;
    const { kind, id } = this.app.measureView;
    if (kind === 'spring') return null;
    const now = this.now();
    if (!now) return null;
    const onJoint = kind === 'point';
    const items = now.items
      .filter((it) => (onJoint ? it.node === id && (it.body === null || it.key.startsWith('pin:')) : it.body?.kind === kind && it.body.id === id))
      .map((it) => {
        const s = onJoint && it.key.startsWith('pin:') ? -1 : 1;
        const F: Vec = [s * it.F[0], s * it.F[1]];
        return { at: it.at, F, M: it.M, label: `${Math.hypot(...F).toFixed(2)} N` } as { at: Vec; F: Vec; M?: number; label: string; color?: string };
      });
    // and every other load on it, where it acts, in its own colour
    for (const it of this.loadsOn(now, kind, id)) {
      const st = LOAD_STYLE[it.type];
      if (it.type === 'pull') this.fbdHasPull = true;
      const short = st.sym.replace(/<sub>(.*?)<\/sub>/g, '$1').replace(/<[^>]+>/g, '');
      items.push({ at: it.at, F: it.F, M: it.M, label: `${short} ${Math.hypot(...it.F).toFixed(2)} N`, color: st.color });
    }
    const big = Math.max(1e-9, ...items.map((x) => Math.hypot(...x.F)));
    return { items, pxPerN: 70 / big };
  }
}
