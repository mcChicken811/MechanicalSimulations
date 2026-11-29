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
import { bodyName, type DGear, gearLabel, gearName, pointLabel } from '../mechanics/model';
import { NumericSystem, Simulator } from '../mechanics/simulate';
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

  /** Start the simulation moving at the initial rates, made consistent with the constraints. */
  applyRates(s: Simulator) {
    if (!this.hasRates()) return;
    this.storedRates(s.sys.derivation).forEach((v, i) => (s.qd[i] = v));
    s.project();
  }

  /** A coordinate's name: its symbol (HTML) and what it measures. */
  coordName(c: Derivation['coords'][number], rate: boolean): { sym: string; what: string } {
    const base = ({ '\\theta': 'θ', '\\varphi': 'φ', '\\psi': 'ψ' } as Record<string, string>)[c.base] ?? c.base;
    const sym = `${base}${rate ? '\u0307' : ''}<sub>${c.sub}</sub>`;
    const id = Number(c.sym.replace(/^[a-z]+/, ''));
    const g = this.app.doc.design.gears.find((x) => x.id === id);
    const what = c.sym.startsWith('th')
      ? `angle of ${bodyName(this.app.doc.design, { kind: 'link', id })}`
      : c.sym.startsWith('ph')
        ? g?.propeller
          ? `yaw of ${gearName(this.app.doc.design, id)}`
          : `turn of ${gearName(this.app.doc.design, id)}`
        : c.sym.startsWith('sp')
          ? `spin of ${gearName(this.app.doc.design, id)}`
          : c.sym.startsWith('ms')
            ? `turn of motor M${gearLabel(id)}'s housing`
            : c.sym.startsWith('s')
              ? `travel of joint ${pointLabel(id)} along its rail`
              : `${c.kind} of joint ${pointLabel(id)}`;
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
    if (!sys || !this.app.deriver.derivation) {
      this.app.messages.notify(this.app.deriver.error ?? 'Nothing can move yet, so there is no initial state to set.');
      return;
    }
    const d = this.app.deriver.derivation;
    const ed = new PoseEditor(sys, d.coords.map((c) => c.initial), this.storedRates(d));
    const ks = ed.related(mp).filter((k) => !d.coords[k].sym.startsWith('ms'));
    // a propeller's spin moves no point in the plane, but its rate matters: offer it too
    if (mp.kind === 'gear') {
      const k = d.coords.findIndex((c) => c.sym === `sp${mp.gear}`);
      if (k >= 0 && !ks.includes(k)) ks.push(k);
    }
    if (!ks.length) {
      this.app.messages.notify('That part cannot move, so it has no initial state to set.');
      return;
    }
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
    this.menu.querySelectorAll<HTMLButtonElement>('[data-k]').forEach((b) =>
      b.addEventListener('click', () => {
        const k = Number(b.dataset.k);
        const rate = b.dataset.rate === '1';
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
      }),
    );
    this.menu.querySelector('.sm-clear')?.addEventListener('click', () => {
      this.menu.hidden = true;
      this.app.doc.pushUndo();
      delete this.app.doc.design.initialRates;
      this.app.sfx('delete');
      this.app.designChanged();
    });
    this.menu.querySelector('.sm-cancel')!.addEventListener('click', () => (this.menu.hidden = true));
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
      const sys = ed.sys;
      const d = sys.derivation;
      // slider ranges are measured from where the joint is drawn: shift them by its travel
      if (d.sliderStops.length) {
        const buf = new Float64Array(d.sliderStops.length * (sys.n + 1));
        sys.stops(ed.q, buf);
        d.sliderStops.forEach((st, k) => {
          const range = this.app.doc.design.points.find((p) => p.id === st.joint)?.slide?.range;
          const s = buf[k * (sys.n + 1)];
          if (!range) return;
          if (range.min !== null) range.min = +(range.min - s).toFixed(6);
          if (range.max !== null) range.max = +(range.max - s).toFixed(6);
        });
      }
      // a propeller's drawn blade line turns with its hub
      for (const g of this.app.doc.design.gears) if (g.propeller) g.propeller.angle = +(g.propeller.angle + (this.pose?.gearAngles.get(g.id) ?? 0)).toFixed(6);
      for (const [id, [x, y]] of this.pose?.positions ?? []) {
        const p = this.app.doc.design.points.find((pt) => pt.id === id);
        if (p) [p.x, p.y] = [+x.toFixed(6), +y.toFixed(6)];
      }
    }
    if (!rate) ed.projectRates(-1); // the stored rates, consistent with the new pose
    const rates: Record<string, number> = {};
    ed.sys.derivation.coords.forEach((c, i) => {
      if (Math.abs(ed.qd[i]) > 1e-9) rates[c.sym] = +ed.qd[i].toPrecision(8);
    });
    if (Object.keys(rates).length) this.app.doc.design.initialRates = rates;
    else delete this.app.doc.design.initialRates;
    this.pose = null;
    this.app.sfx('place');
    this.app.designChanged();
    this.app.refreshControls();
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
  arrows(): { from: Vec; to: Vec; color: string; width?: number }[] | null {
    const jointArrows = (ed: PoseEditor, color: string) => {
      const out: { from: Vec; to: Vec; color: string; width?: number }[] = [];
      for (const id of ed.sys.pointIndex.keys()) {
        const v = ed.velocity({ kind: 'point', id });
        const p = ed.point({ kind: 'point', id });
        if (v && p && Math.hypot(v[0], v[1]) > 1e-4) out.push({ from: p.r, to: [p.r[0] + v[0] * this.ARROW_T, p.r[1] + v[1] * this.ARROW_T], color, width: 1.8 });
      }
      return out;
    };
    if (this.active?.rate) {
      const p = this.active.ed.point(this.active.mp);
      const v = this.active.ed.velocity(this.active.mp);
      const own = p && v ? [{ from: p.r, to: [p.r[0] + v[0] * this.ARROW_T, p.r[1] + v[1] * this.ARROW_T] as Vec, color: '#e07b39', width: 2.6 }] : [];
      return [...jointArrows(this.active.ed, 'rgba(47,158,143,0.9)'), ...own];
    }
    if (this.active) {
      // the pull: from the clicked point to the cursor
      const p = this.active.ed.point(this.active.mp);
      return p ? [{ from: p.r, to: this.app.mouseWorld, color: '#d64545', width: 1.6 }] : null;
    }
    if (!this.hasRates() || !this.app.deriver.derivation) return null;
    const key = `${this.app.deriver.derivation.coords.length}:${JSON.stringify(this.app.doc.design.initialRates)}:${this.app.doc.design.points.length}`;
    if (this.icArrowCache?.key !== key || this.icSys?.of !== this.app.deriver.derivation) {
      const sys = this.editSystem();
      if (!sys) return null;
      const ed = new PoseEditor(sys, this.app.deriver.derivation.coords.map((c) => c.initial), this.storedRates(this.app.deriver.derivation));
      this.icArrowCache = { key, arrows: jointArrows(ed, 'rgba(47,158,143,0.75)') };
    }
    return this.icArrowCache.arrows;
  }
}
