/**
 * The lever dock at the bottom right: one control per lever, side by side, each a vertical slot
 * with a handle in the lever's colour (up is forward, the middle zero). More than fit scroll
 * sideways, the cut-off edges fading out. A lever sets its motor's torque, or its PID controller's
 * target; moving one while it runs changes only that parameter, so the motion carries on.
 *
 * @module
 */
import type { Derivation } from '../mechanics/derive';
import type { PartSet } from '../mechanics/fragment';
import { type Design, type DGear, gearLabel, leverOf, motorTorque, pidTarget, type Quantity, QUANTITY_UNIT } from '../mechanics/model';
import type { Simulator } from '../mechanics/simulate';
import type { Selection } from '../render/render';
import type { Cue } from '../audio/sound';
import { $ } from '../ui/dom';

/** A quantity's value with its unit. */
export function fmtQ(v: number, q: Quantity | undefined): string {
  const unit = QUANTITY_UNIT[q ?? 'angle'];
  const digits = unit === 'm' || unit === 'm/s' ? 3 : unit === 'rpm' ? 0 : 1;
  return `${v.toFixed(digits)}${unit === '°' ? '°' : ` ${unit}`}`;
}

/** What the lever dock reads and changes in the rest of the app. */
export interface LeverDockApp {
  readonly derivation: Derivation | null;
  readonly design: Design;
  readonly inspectorEl: HTMLDivElement;
  multi: PartSet | null;
  readonly pushUndo: () => void;
  readonly renderInspector: () => void;
  readonly saveSoon: () => void;
  readonly scheduleDerive: () => void;
  selection: Selection | null;
  readonly sfx: (c: Cue) => void;
  readonly sim: Simulator | null;
}

/** The lever dock: builds the controls from the design's levers and handles dragging them. */
export class LeverDock {
  readonly el: HTMLDivElement;
  readonly scroll: HTMLDivElement;
  drag: { id: number; pointer: number } | null = null;

  constructor(private readonly app: LeverDockApp) {
    this.el = $<HTMLDivElement>('#levers');
    this.scroll = $<HTMLDivElement>('#levers .lever-scroll');
    this.scroll.addEventListener('scroll', this.updateFades.bind(this));
    window.addEventListener('resize', () => this.render());
    // a mouse wheel scrolls the dock sideways
    this.scroll.addEventListener(
      'wheel',
      (e) => {
        if (Math.abs(e.deltaY) <= Math.abs(e.deltaX)) return;
        this.scroll.scrollLeft += e.deltaY;
        e.preventDefault();
      },
      { passive: false },
    );
  }

  gears() {
    return this.app.design.gears.filter((g) => leverOf(g.motor) && this.app.design.points.some((p) => p.id === g.center)).sort((a, b) => a.id - b.id);
  }

  /** What a lever is giving now: its motor's torque, or its PID controller's target. */
  torqueText(g: DGear) {
    const pc = g.motor!.pid;
    if (pc?.lever) return `→ ${fmtQ(pidTarget(pc), pc.sensor?.quantity)}`;
    const t = motorTorque(g.motor!);
    return `${t > 0 ? '+' : ''}${t.toFixed(2)} N·m`;
  }

  settingText(g: DGear) {
    const { lever, owner } = leverOf(g.motor)!;
    const p = Math.round(lever.position * 100);
    if (owner === 'motor') return `${p > 0 ? '+' : ''}${p}% of ${lever.scale} N·m = ${this.torqueText(g)}`;
    const pc = g.motor!.pid!;
    const q = pc.sensor?.quantity;
    return `offset ${fmtQ(pc.offset, q)} ${p >= 0 ? '+' : '−'} ${Math.abs(p)}% of ${lever.scale} ${QUANTITY_UNIT[q ?? 'angle']}: target ${fmtQ(pidTarget(pc), q)}`;
  }

  /**
   * Move a lever, −1 … 1 (snapping to the centre close by). While running, only the motor's
   * torque parameter changes, so the motion carries on; the derivation's value is kept in step
   * for the next run, without deriving again.
   */
  setPosition(g: DGear, p: number) {
    const m = g.motor;
    const lv = leverOf(m);
    if (!m || !lv) return;
    const before = Math.round(lv.lever.position * 20);
    lv.lever.position = Math.abs(p) < 0.04 ? 0 : Math.max(-1, Math.min(1, +p.toFixed(3)));
    if (Math.round(lv.lever.position * 20) !== before) this.app.sfx('tick'); // a ratchet click every 5 %
    if (lv.owner === 'pid') this.app.sim?.tuneController(g.id, { target: pidTarget(m.pid!) }); // a new target for the controller
    else this.torqueSet(g, motorTorque(m));
    this.showPosition(g, lv.lever.position);
    this.app.saveSoon();
  }

  /** A motor's new torque: for the run (its parameter only, so the motion carries on), and in the derivation for the next. */
  private torqueSet(g: DGear, tau: number) {
    this.app.sim?.setMotorTorque(g.id, tau);
    const prm = this.app.derivation?.params.find((x) => x.sym === `tau${g.id}`);
    if (prm) prm.value = tau;
  }

  /** A lever's position shown on its card, and in the inspector if it is selected there. */
  private showPosition(g: DGear, p: number) {
    const card = this.scroll.querySelector<HTMLElement>(`[data-lever="${g.id}"]`);
    if (card) {
      card.style.setProperty('--p', String(p));
      card.querySelector('.lever-value')!.textContent = this.torqueText(g);
    }
    const shown = this.app.inspectorEl.querySelector('#i-lpos');
    if (shown && this.app.selection?.kind === 'lever' && this.app.selection.id === g.id) shown.textContent = this.settingText(g);
  }

  /** Fade out whichever ends of the dock are scrolled out of view. */
  updateFades() {
    const el = this.scroll;
    el.style.setProperty('--fl', el.scrollLeft > 1 ? '32px' : '0px');
    el.style.setProperty('--fr', el.scrollLeft + el.clientWidth < el.scrollWidth - 1 ? '32px' : '0px');
  }

  markSelected() {
    this.scroll.querySelectorAll<HTMLElement>('.lever').forEach((c) => c.classList.toggle('selected', this.app.selection?.kind === 'lever' && this.app.selection.id === Number(c.dataset.lever)));
  }

  render() {
    if (this.drag) {
      this.markSelected(); // rebuilding would drop the control being dragged
      return;
    }
    const gs = this.gears();
    this.el.hidden = !gs.length;
    this.scroll.innerHTML = gs
      .map((g) => {
        const { lever: lv, owner } = leverOf(g.motor)!;
        const lab = gearLabel(g.id);
        const unit = owner === 'pid' ? QUANTITY_UNIT[g.motor!.pid!.sensor?.quantity ?? 'angle'] : 'N·m';
        return `<div class="lever" data-lever="${g.id}" style="--c:${lv.color};--p:${lv.position}">
          <button class="lever-name" title="Lever L${lab} on ${owner === 'pid' ? 'the PID controller of motor' : 'motor'} M${lab}: click for its settings">L${lab}${owner === 'pid' ? '<small> PID</small>' : ''}</button>
          <div class="lever-track" title="${owner === 'pid' ? `Drag to set the controller's target: ±${lv.scale} ${unit} about its offset; double-click to centre` : `Drag up for forward (anticlockwise), down for reverse; double-click to centre. Full throw: ±${lv.scale} N·m`}">
            <div class="lever-zero"></div><div class="lever-handle"></div>
          </div>
          <div class="lever-value">${this.torqueText(g)}</div>
        </div>`;
      })
      .join('');
    this.markSelected();
    for (const card of this.scroll.querySelectorAll<HTMLElement>('.lever')) {
      const id = Number(card.dataset.lever);
      const gear = () => this.app.design.gears.find((x) => x.id === id);
      const track = card.querySelector<HTMLElement>('.lever-track')!;
      const fromPointer = (e: PointerEvent) => {
        const r = track.getBoundingClientRect();
        return 1 - (2 * (e.clientY - r.top - 6)) / (r.height - 12); // the slot runs 6 px in from each end
      };
      card.querySelector('.lever-name')!.addEventListener('click', () => {
        this.app.selection = { kind: 'lever', id };
        this.app.multi = null;
        this.app.renderInspector();
      });
      track.addEventListener('pointerdown', (e) => {
        const g = gear();
        if (!g || e.button !== 0) return;
        e.preventDefault();
        track.setPointerCapture(e.pointerId);
        if (!this.app.sim) this.app.pushUndo();
        this.drag = { id, pointer: e.pointerId };
        card.classList.add('dragging');
        this.setPosition(g, fromPointer(e));
        if (this.app.selection?.kind !== 'lever' || this.app.selection.id !== id) {
          this.app.selection = { kind: 'lever', id };
          this.app.multi = null;
          this.app.renderInspector();
        }
      });
      track.addEventListener('pointermove', (e) => {
        const g = gear();
        if (g && this.drag?.pointer === e.pointerId) this.setPosition(g, fromPointer(e));
      });
      const release = (e: PointerEvent) => {
        if (this.drag?.pointer !== e.pointerId) return;
        this.drag = null;
        card.classList.remove('dragging');
        if (!this.app.sim) this.app.scheduleDerive(); // refresh the parameters shown in the equations panel
      };
      track.addEventListener('pointerup', release);
      track.addEventListener('pointercancel', release);
      track.addEventListener('dblclick', () => {
        const g = gear();
        if (!g) return;
        if (!this.app.sim) this.app.pushUndo();
        this.setPosition(g, 0);
      });
    }
    // the status bar makes room for the dock
    document.documentElement.style.setProperty('--dock-w', gs.length ? `${this.el.offsetWidth + 12}px` : '0px');
    this.updateFades();
  }
}
