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
    if (it.key.startsWith('ground@')) return { sym: `R<sub>${at}</sub>`, name: `ground support at ${at}` };
    if (it.key.startsWith('rail@')) return { sym: `N<sub>${at}</sub>`, name: `${it.label} at ${at}` };
    if (it.key.startsWith('brail:')) return { sym: `N<sub>${at}</sub>`, name: `slider ${at} pressing on its rail` };
    if (it.key.startsWith('pin:')) {
      const b = it.body!;
      const bn = b.kind === 'link' ? bodyName(this.app.design, b) : b.kind === 'motor' ? `motor M${gearLabel(b.id)}` : gearName(this.app.design, b.id);
      return onJoint ? { sym: `F<sub>${at}</sub>`, name: `from ${bn}` } : { sym: `F<sub>${at}</sub>`, name: `at joint ${at}` };
    }
    if (it.key.startsWith('mesh:')) return { sym: 'F<sub>t</sub>', name: `tooth force, ${it.label}` };
    if (it.key.startsWith('rack:')) return { sym: 'F<sub>r</sub>', name: `tooth force, ${it.label}` };
    if (it.key.startsWith('weld:')) {
      const other = (this.app.design.joins ?? []).find((j) => `weld:${j.id}` === it.key.slice(0, it.key.lastIndexOf(':')));
      const ref = other && (it.key.endsWith(':a') ? other.b : other.a);
      return { sym: 'F<sub>w</sub>', name: `weld to ${ref ? bodyName(this.app.design, ref) : 'its group'}` };
    }
    if (it.key.startsWith('lock:')) return { sym: 'M<sub>h</sub>', name: 'held by the ground' };
    return { sym: 'F', name: it.label };
  }

  /**
   * The joint forces on a part, as quantities: for a body, the force at each of its connections
   * (size and direction) and the couples of welds and locks; for a joint, the force each body puts
   * on it and its support's reaction.
   */
  forceMeasures(kind: 'point' | 'link' | 'gear' | 'spring', id: number): Measure[] {
    if (kind === 'spring') return [];
    const now = this.now();
    if (!now) return [];
    const onJoint = kind === 'point';
    const mine = now.items.filter((it) => (onJoint ? it.node === id && (it.body === null || it.key.startsWith('pin:')) : it.body?.kind === kind && it.body.id === id));
    const out: Measure[] = [];
    for (const it of mine) {
      const key = it.key;
      const sign = onJoint && key.startsWith('pin:') ? -1 : 1; // on the joint: the body's force back on it
      const pick = (r: ForceResult | null) => r?.items.find((x) => x.key === key);
      const F = (r: ForceResult | null): [number, number] => {
        const x = pick(r);
        return x ? [sign * x.F[0], sign * x.F[1]] : [NaN, NaN];
      };
      const { sym, name } = this.forceName(it, onJoint);
      const hasForce = !key.startsWith('lock:') && !(key.startsWith('weld:') && Math.hypot(...it.F) === 0 && it.M !== undefined && pick(now) && this.isSharedWeld(key));
      if (hasForce) {
        out.push({ key: `F:${key}:mag`, sym: `|${sym}|`, name: `${name}: size`, unit: 'N', value: () => Math.hypot(...F(this.now())), atHistory: (i) => Math.hypot(...F(this.at(i))) });
        out.push({ key: `F:${key}:dir`, sym: `∠${sym}`, name: `${name}: direction`, unit: '°', angle: true, value: () => (Math.atan2(F(this.now())[1], F(this.now())[0]) * 180) / Math.PI, atHistory: (i) => (Math.atan2(F(this.at(i))[1], F(this.at(i))[0]) * 180) / Math.PI });
      }
      if (it.M !== undefined) {
        const M = (r: ForceResult | null) => pick(r)?.M ?? NaN;
        out.push({ key: `F:${key}:M`, sym: key.startsWith('lock:') ? sym : 'M<sub>w</sub>', name: `${name}: couple`, unit: 'N·m', value: () => M(this.now()), atHistory: (i) => M(this.at(i)) });
      }
    }
    return out;
  }

  /** Whether a weld's bodies share a joint (it carries only a couple then). */
  isSharedWeld(key: string): boolean {
    const j = (this.app.design.joins ?? []).find((x) => key.startsWith(`weld:${x.id}:`));
    if (!j) return false;
    const nodesOf = (r: DBodyRef) => {
      if (r.kind === 'link') {
        const l = this.app.design.links.find((x) => x.id === r.id);
        return l ? [l.a, l.b] : [];
      }
      const g = this.app.design.gears.find((x) => x.id === r.id);
      return g ? [g.center, ...this.app.design.points.filter((p) => p.gear === g.id).map((p) => p.id)] : [];
    };
    const a = nodesOf(j.a);
    return nodesOf(j.b).some((x) => a.includes(x));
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
    if (kind === 'spring') return [];
    const now = this.now();
    if (!now) return [];
    const keys = [...new Map(this.loadsOn(now, kind, id).map((it) => [it.key, it])).values()];
    const total = (r: ForceResult | null, key: string): { F: Vec; M: number; n: number } => {
      const out = { F: [0, 0] as Vec, M: 0, n: 0 };
      for (const it of r ? this.loadsOn(r, kind, id) : []) if (it.key === key) [out.F, out.M, out.n] = [[out.F[0] + it.F[0], out.F[1] + it.F[1]], out.M + (it.M ?? 0), out.n + 1];
      return out;
    };
    const out: Measure[] = [];
    for (const it of keys) {
      const st = LOAD_STYLE[it.type];
      const name = this.loadName(it);
      const couple = it.type === 'motor' || (it.type === 'friction' && it.key.includes('@'));
      if (!couple) {
        out.push({ key: `L:${it.key}:mag`, sym: `|${st.sym}|`, name: `${name}: size`, unit: 'N', value: () => Math.hypot(...total(this.now(), it.key).F), atHistory: (i) => Math.hypot(...total(this.at(i), it.key).F) });
        out.push({ key: `L:${it.key}:dir`, sym: `∠${st.sym}`, name: `${name}: direction`, unit: '°', angle: true, value: () => (Math.atan2(total(this.now(), it.key).F[1], total(this.now(), it.key).F[0]) * 180) / Math.PI, atHistory: (i) => (Math.atan2(total(this.at(i), it.key).F[1], total(this.at(i), it.key).F[0]) * 180) / Math.PI });
      }
      if (couple || it.type === 'drag')
        out.push({ key: `L:${it.key}:M`, sym: it.type === 'motor' ? 'τ' : it.type === 'drag' ? 'M<sub>d</sub>' : 'M<sub>μ</sub>', name: `${name}: couple`, unit: 'N·m', value: () => total(this.now(), it.key).M, atHistory: (i) => total(this.at(i), it.key).M });
    }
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
