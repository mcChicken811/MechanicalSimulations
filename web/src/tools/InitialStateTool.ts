/**
 * The Initial state tool: click a part, pick one of its coordinates or rates from the list beside
 * the mouse, and move the mouse to set it. A coordinate is pulled by a spring through the
 * equations of motion (mechanics/initial.ts), the others following as the constraints let
 * them; a click settles the new pose into the drawing. Rates are kept with the design and
 * used when Play starts.
 *
 * @module
 */
import type { Deriver } from '../app/Deriver';
import type { DesignDocument } from '../app/DesignDocument';
import type { Derivation } from '../mechanics/derive';
import { type MaterialPoint, PoseEditor } from '../mechanics/initial';
import { bodyName, type Design, type DGear, gearLabel, gearName, pointLabel } from '../mechanics/model';
import { NumericSystem } from '../mechanics/simulate';
import type { Messages } from '../ui/messages';
import type { Vec } from '../render/render';
import type { Cue } from '../audio/sound';

/** What the Initial state tool needs from the rest of the app. */
export interface InitialStateToolApp {
  readonly deriver: Deriver;
  readonly designChanged: (opts?: { keepInspector?: boolean; }) => void;
  readonly doc: DesignDocument;
  readonly esc: (t: string) => string;
  readonly gearAt: (w: Vec) => DGear | null;
  readonly linkAt: (w: Vec) => { id: number; s: number; } | null;
  readonly messages: Messages;
  readonly mouseWorld: Vec;
  readonly pointAt: (w: Vec, exclude?: number | null, onlyActive?: boolean) => number | null;
  readonly pos: (id: number) => Vec;
  readonly propellerAt: (w: Vec) => DGear | null;
  readonly refreshControls: () => void;
  readonly sfx: (c: Cue) => void;
}

type Arrow = { from: Vec; to: Vec; color: string; width?: number };

/** Every moving joint's velocity, as the motion over T seconds. */
function jointArrows(ed: PoseEditor, color: string, T: number): Arrow[] {
  const out: Arrow[] = [];
  for (const id of ed.sys.pointIndex.keys()) {
    const v = ed.velocity({ kind: 'point', id });
    const p = ed.point({ kind: 'point', id });
    if (v && p && Math.hypot(v[0], v[1]) > 1e-4) out.push({ from: p.r, to: [p.r[0] + v[0] * T, p.r[1] + v[1] * T], color, width: 1.8 });
  }
  return out;
}

/** What a coordinate measures, by its symbol's prefix (checked in this order: 's' last, after 'sp'). */
const COORD_WHAT: Record<string, (d: Design, id: number) => string> = {
  th: (d, id) => `angle of ${bodyName(d, { kind: 'link', id })}`,
  ph: (d, id) => `${d.gears.find((x) => x.id === id)?.propeller ? 'yaw' : 'turn'} of ${gearName(d, id)}`,
  sp: (d, id) => `spin of ${gearName(d, id)}`,
  ms: (_d, id) => `turn of motor M${gearLabel(id)}'s housing`,
  s: (_d, id) => `travel of joint ${pointLabel(id)} along its rail`,
};
const COORD_PREFIXES = Object.keys(COORD_WHAT);

/** The Initial state tool: the coordinate being set, its menu, and the rates kept with the design. */
export class InitialStateTool {
  /** A coordinate being set: the editor, the point that follows the mouse, which coordinate, and whether its rate. */
  active: { ed: PoseEditor; mp: MaterialPoint; k: number; rate: boolean; label: string; readout: string } | null = null;
  /** The pose shown while setting a position: joint positions, gear and housing turns. */
  pose: { positions: Map<number, Vec>; gearAngles: Map<number, number>; motorAngles: Map<number, number> } | null = null;
  mouseScreen: Vec;
  readonly menu: HTMLDivElement;
  /** Arrows show a velocity as the motion over this long (s). */
  readonly ARROW_T: number = 0.5;
  icSys: { of: Derivation; sys: NumericSystem } | null = null;
  icArrowCache: { key: string; arrows: { from: Vec; to: Vec; color: string; width?: number }[] } | null = null;

  constructor(private readonly app: InitialStateToolApp) {
    this.mouseScreen = [0, 0];
    this.menu = document.createElement('div');
    this.menu.id = 'ic-menu';
    this.menu.className = 'panel';
    this.menu.hidden = true;
    document.body.append(this.menu);
  }

  /** A numeric system for the current derivation, built once per derivation. */
  editSystem(): NumericSystem | null {
    if (!this.app.deriver.derivation || !this.app.deriver.derivation.coords.length) return null;
    if (this.icSys?.of !== this.app.deriver.derivation) this.icSys = { of: this.app.deriver.derivation, sys: new NumericSystem(this.app.deriver.derivation) };
    return this.icSys.sys;
  }

  /** The stored initial rates, in coordinate order. */
  storedRates(d: Derivation): number[] {
    return d.coords.map((c) => this.app.doc.design.initialRates?.[c.sym] ?? 0);
  }

  hasRates() {
    return Object.values(this.app.doc.design.initialRates ?? {}).some((v) => Math.abs(v) > 1e-12);
  }

  /** A coordinate's name: its symbol (HTML) and what it measures. */
  coordName(c: Derivation['coords'][number], rate: boolean): { sym: string; what: string } {
    const base = ({ '\\theta': 'θ', '\\varphi': 'φ', '\\psi': 'ψ' } as Record<string, string>)[c.base] ?? c.base;
    const sym = `${base}${rate ? '\u0307' : ''}<sub>${c.sub}</sub>`;
    const id = Number(c.sym.replace(/^[a-z]+/, ''));
    const d = this.app.doc.design;
    const prefix = COORD_PREFIXES.find((x) => c.sym.startsWith(x));
    const what = prefix ? COORD_WHAT[prefix](d, id) : `${c.kind} of joint ${pointLabel(id)}`;
    return { sym, what: rate ? `rate of the ${what}` : what };
  }

  /** A coordinate's value (or rate) in display units. */
  coordValue(c: Derivation['coords'][number], v: number, rate: boolean): string {
    if (c.kind === 'angle') {
      if (rate && c.sym.startsWith('sp')) return `${((v * 60) / (2 * Math.PI)).toFixed(0)} rpm`;
      return `${((v * 180) / Math.PI).toFixed(1)}°${rate ? '/s' : ''}`;
    }
    return `${v.toFixed(3)} m${rate ? '/s' : ''}`;
  }

  /** The point of the part under w that will follow the mouse. */
  materialPointAt(w: Vec): MaterialPoint | null {
    const pt = this.app.pointAt(w);
    if (pt !== null) return { kind: 'point', id: pt };
    const l = this.app.linkAt(w);
    if (l) {
      const link = this.app.doc.design.links.find((x) => x.id === l.id)!;
      return { kind: 'bar', a: link.a, b: link.b, s: l.s };
    }
    const g = this.app.propellerAt(w) ?? this.app.gearAt(w);
    if (!g) return null;
    const c = this.app.pos(g.center);
    let [u, v] = [w[0] - c[0], w[1] - c[1]];
    if (Math.hypot(u, v) < 0.3 * g.radius) {
      // near the centre: a point out on the rim (on a propeller's blade line), so turning moves it
      const a = g.propeller?.angle ?? 0;
      [u, v] = [0.8 * g.radius * Math.cos(a), 0.8 * g.radius * Math.sin(a)];
    }
    return { kind: 'gear', gear: g.id, center: g.center, u, v };
  }

  /** The Initial state tool's click: the part's coordinates and rates, in a menu beside the mouse. */
  pick(w: Vec, sp: Vec) {
    const mp = this.materialPointAt(w);
    if (!mp) return;
    this.app.deriver.now(); // up to date with the drawing
    const sys = this.editSystem();
    const d = this.app.deriver.derivation;
    if (!sys || !d) return this.app.messages.notify(this.app.deriver.error ?? 'Nothing can move yet, so there is no initial state to set.');
    const ed = new PoseEditor(sys, d.coords.map((c) => c.initial), this.storedRates(d));
    const ks = this.coordsOf(ed, mp, d);
    if (!ks.length) return this.app.messages.notify('That part cannot move, so it has no initial state to set.');
    this.showMenu(ed, d, ks, sp);
    this.menu.querySelectorAll<HTMLButtonElement>('[data-k]').forEach((b) => b.addEventListener('click', () => this.choose(ed, mp, d, Number(b.dataset.k), b.dataset.rate === '1')));
    this.menu.querySelector('.sm-clear')?.addEventListener('click', () => this.clearRates());
    this.menu.querySelector('.sm-cancel')!.addEventListener('click', () => (this.menu.hidden = true));
  }

  /** The coordinates a point moves with (not a housing's own), and a propeller's spin, whose rate matters though it moves no point in the plane. */
  private coordsOf(ed: PoseEditor, mp: MaterialPoint, d: Derivation): number[] {
    const ks = ed.related(mp).filter((k) => !d.coords[k].sym.startsWith('ms'));
    const spin = mp.kind === 'gear' ? d.coords.findIndex((c) => c.sym === `sp${mp.gear}`) : -1;
    if (spin >= 0 && !ks.includes(spin)) ks.push(spin);
    return ks;
  }

  /** The menu of coordinates and rates to set, beside the click (kept on screen). */
  private showMenu(ed: PoseEditor, d: Derivation, ks: number[], sp: Vec) {
    const row = (k: number, rate: boolean) => {
      const c = d.coords[k];
      const { sym, what } = this.coordName(c, rate);
      return `<button data-k="${k}" data-rate="${rate ? 1 : 0}"><b>${sym}</b> ${this.app.esc(what)}<span>${this.coordValue(c, rate ? ed.qd[k] : ed.q[k], rate)}</span></button>`;
    };
    this.menu.innerHTML = `<div class="sm-title">Set the initial state of:</div>
      ${ks.filter((k) => !d.coords[k].sym.startsWith('sp')).map((k) => row(k, false)).join('')}
      <div class="sm-sep">or its velocity:</div>
      ${ks.map((k) => row(k, true)).join('')}
      ${this.hasRates() ? '<button class="sm-clear">Clear all initial velocities</button>' : ''}
      <button class="sm-cancel">Cancel</button>`;
    this.menu.hidden = false;
    const r = this.menu.getBoundingClientRect();
    this.menu.style.left = `${Math.min(sp[0] + 12, window.innerWidth - r.width - 8)}px`;
    this.menu.style.top = `${Math.min(sp[1] + 12, window.innerHeight - r.height - 8)}px`;
  }

  /** A coordinate chosen: its rate follows the mouse, or its position is pulled towards it. */
  private choose(ed: PoseEditor, mp: MaterialPoint, d: Derivation, k: number, rate: boolean) {
    const { sym } = this.coordName(d.coords[k], rate);
    this.menu.hidden = true;
    this.active = { ed, mp, k, rate, label: sym.replace(/<\/?sub>/g, ''), readout: '' };
    this.app.sfx('select');
    if (rate) this.chase(this.app.mouseWorld);
    else {
      ed.startDrag(k, mp);
      this.showPose(ed);
    }
    this.app.refreshControls();
  }

  private clearRates() {
    this.menu.hidden = true;
    this.app.doc.pushUndo();
    delete this.app.doc.design.initialRates;
    this.app.sfx('delete');
    this.app.designChanged();
  }

  /** Setting a rate: it follows the mouse directly. */
  chase(w: Vec) {
    if (!this.active?.rate) return;
    const { ed, mp, k } = this.active;
    this.active.readout = `${this.active.label} = ${this.coordValue(ed.sys.derivation.coords[k], ed.chaseRate(k, mp, w, this.ARROW_T), true)}`;
  }

  /**
   * Setting a position, every frame: the clicked point is pulled towards the cursor through the
   * equations of motion (the chosen coordinate and those tied to it move, the rest held).
   */
  step(dt: number) {
    if (!this.active || this.active.rate) return;
    const { ed, k } = this.active;
    if (!ed.dragStep(this.app.mouseWorld, dt)) {
      this.app.messages.notify('The mechanism locked up there; settle it or press Esc.');
      return;
    }
    this.active.readout = `${this.active.label} = ${this.coordValue(ed.sys.derivation.coords[k], ed.q[k], false)}`;
    this.showPose(ed);
  }

  /** Show the editor's pose: joint positions, gear and housing turns. */
  showPose(ed: PoseEditor) {
    const n = ed.sys.pointIndex.size;
    const p = new Float64Array(2 * n);
    ed.sys.positions(ed.q, p);
    const ga = new Float64Array(ed.sys.gearIds.length);
    ed.sys.gearAngles(ed.q, ga);
    const ma = new Float64Array(ed.sys.derivation.motorAngles.length);
    ed.sys.motorAngles(ed.q, ma);
    this.pose = {
      positions: new Map([...ed.sys.pointIndex].map(([id, i]) => [id, [p[2 * i], p[2 * i + 1]] as Vec])),
      gearAngles: new Map(ed.sys.gearIds.map((id, i) => [id, ga[i]])),
      motorAngles: new Map(ed.sys.derivation.motorAngles.map((m, i) => [m.id, ma[i]])),
    };
  }

  /**
   * Settle: a new pose becomes the drawing (every bar keeping its length, so the geometry is the
   * same), and the rates are stored for the next run.
   */
  settle() {
    if (!this.active) return;
    const { ed, rate } = this.active;
    this.active = null;
    this.app.doc.pushUndo();
    if (!rate) {
      this.adoptPose(ed);
      ed.projectRates(-1); // the stored rates, consistent with the new pose
    }
    this.storeRates(ed);
    this.pose = null;
    this.app.sfx('place');
    this.app.designChanged();
    this.app.refreshControls();
  }

  /** The pose set becomes the drawing: slider ranges shifted by each joint's travel, propellers' blade lines turned with their hubs, the joints moved. */
  private adoptPose(ed: PoseEditor) {
    this.shiftStops(ed);
    for (const g of this.app.doc.design.gears) if (g.propeller) g.propeller.angle = +(g.propeller.angle + (this.pose?.gearAngles.get(g.id) ?? 0)).toFixed(6);
    for (const [id, [x, y]] of this.pose?.positions ?? []) {
      const p = this.app.doc.design.points.find((pt) => pt.id === id);
      if (p) [p.x, p.y] = [+x.toFixed(6), +y.toFixed(6)];
    }
  }

  /** Slider ranges are measured from where the joint is drawn: shifted by its travel. */
  private shiftStops(ed: PoseEditor) {
    const sys = ed.sys;
    const stops = sys.derivation.sliderStops;
    if (!stops.length) return;
    const buf = new Float64Array(stops.length * (sys.n + 1));
    sys.stops(ed.q, buf);
    stops.forEach((st, k) => {
      const range = this.app.doc.design.points.find((p) => p.id === st.joint)?.slide?.range;
      const s = buf[k * (sys.n + 1)];
      if (range?.min != null) range.min = +(range.min - s).toFixed(6);
      if (range?.max != null) range.max = +(range.max - s).toFixed(6);
    });
  }

  /** The rates set (those not zero), kept with the design for the next run. */
  private storeRates(ed: PoseEditor) {
    const rates: Record<string, number> = {};
    ed.sys.derivation.coords.forEach((c, i) => {
      if (Math.abs(ed.qd[i]) > 1e-9) rates[c.sym] = +ed.qd[i].toPrecision(8);
    });
    if (Object.keys(rates).length) this.app.doc.design.initialRates = rates;
    else delete this.app.doc.design.initialRates;
  }

  cancel() {
    this.active = null;
    this.pose = null;
    this.menu.hidden = true;
    this.app.refreshControls();
  }

  /**
   * Velocity arrows: while setting a rate, the dragged point's (to the mouse) and every joint's;
   * otherwise, if initial velocities are set, every moving joint's, fainter.
   */
  arrows(): Arrow[] | null {
    if (this.active?.rate) return this.rateArrows(this.active);
    if (this.active) {
      // the pull: from the clicked point to the cursor
      const p = this.active.ed.point(this.active.mp);
      return p ? [{ from: p.r, to: this.app.mouseWorld, color: '#d64545', width: 1.6 }] : null;
    }
    return this.hasRates() && this.app.deriver.derivation ? this.storedArrows(this.app.deriver.derivation) : null;
  }

  /** Setting a rate: every joint's velocity, and the dragged point's on top. */
  private rateArrows(a: NonNullable<InitialStateTool['active']>): Arrow[] {
    const p = a.ed.point(a.mp);
    const v = a.ed.velocity(a.mp);
    const own = p && v ? [{ from: p.r, to: [p.r[0] + v[0] * this.ARROW_T, p.r[1] + v[1] * this.ARROW_T] as Vec, color: '#e07b39', width: 2.6 }] : [];
    return [...jointArrows(a.ed, 'rgba(47,158,143,0.9)', this.ARROW_T), ...own];
  }

  /** The initial velocities set, as every moving joint's arrow (kept until the rates or the design change). */
  private storedArrows(d: Derivation): Arrow[] | null {
    const key = `${d.coords.length}:${JSON.stringify(this.app.doc.design.initialRates)}:${this.app.doc.design.points.length}`;
    if (this.icArrowCache?.key !== key || this.icSys?.of !== d) {
      const sys = this.editSystem();
      if (!sys) return null;
      const ed = new PoseEditor(sys, d.coords.map((c) => c.initial), this.storedRates(d));
      this.icArrowCache = { key, arrows: jointArrows(ed, 'rgba(47,158,143,0.75)', this.ARROW_T) };
    }
    return this.icArrowCache.arrows;
  }
}
