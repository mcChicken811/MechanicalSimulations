/**
 * PID controllers on motors: choosing what a controller measures (a part, then a quantity from
 * the menu beside it), the controller specifications the simulator runs, and the live text the
 * inspector shows (measurement, target, error, torque).
 *
 * @module
 */
import type { DesignDocument } from '../app/DesignDocument';
import type { SelectionModel } from '../app/SelectionModel';
import type { SimulationSession } from '../app/SimulationSession';
import type { Cue } from '../audio/sound';
import { bodyName, type DBodyRef, defaultGains, type DGear, type DSensor, LEVER_TARGET_SCALE, measurable, pidTarget, pointLabel, type Quantity, QUANTITY_UNIT, quantityName } from '../mechanics/model';
import type { ControllerSpec } from '../mechanics/simulate';
import { fmtQ } from '../panels/LeverDock';
import type { SideBar } from '../panels/side/SideBar';
import type { Vec } from '../render/render';
import { esc } from '../ui/dom';
import type { Messages } from '../ui/messages';
import type { PartLocator } from './PartLocator';
import type { ToolController } from './ToolController';

/** What PID controllers need from the rest of the app. */
export interface PidControllersApp {
  readonly designChanged: (opts?: { keepInspector?: boolean; }) => void;
  readonly doc: DesignDocument;
  readonly locate: PartLocator;
  readonly messages: Messages;
  readonly selModel: SelectionModel;
  readonly session: SimulationSession;
  readonly sfx: (c: Cue) => void;
  readonly sideBar: SideBar;
  readonly toolCtl: ToolController;
}

/** PID controllers: picking their sensors and specifying them for the simulator. */
export class PidControllers {
  /** A PID controller waiting for the body its sensor goes on. */
  picking: { gear: number } | null = null;
  readonly sensorMenu: HTMLDivElement;

  constructor(private readonly app: PidControllersApp) {
    this.sensorMenu = document.createElement('div');
  }

  startPick(gear: number) {
    this.picking = { gear };
    this.sensorMenu.hidden = true;
    this.app.sideBar.refreshControls();
  }

  cancelPick() {
    this.picking = null;
    this.sensorMenu.hidden = true;
    this.app.sideBar.refreshControls();
  }

  /** A quantity's value in the drawing (display units): where things were drawn, at rest. */
  drawnValue(body: DSensor['body'], q: Quantity): number {
    if (q === 'vx' || q === 'vy' || q === 'omega' || q === 'spin') return 0;
    const P = (id: number) => this.app.doc.design.points.find((p) => p.id === id);
    if (body.kind === 'point') {
      const p = P(body.id);
      return p ? (q === 'x' ? p.x : p.y) : 0;
    }
    if (body.kind === 'link') {
      const l = this.app.doc.design.links.find((x) => x.id === body.id);
      const [a, b] = l ? [P(l.a), P(l.b)] : [undefined, undefined];
      if (!a || !b) return 0;
      if (q === 'angle') return (Math.atan2(b.y - a.y, b.x - a.x) * 180) / Math.PI;
      return q === 'x' ? (a.x + b.x) / 2 : (a.y + b.y) / 2;
    }
    const g = this.app.doc.design.gears.find((x) => x.id === body.id);
    const c = g && P(g.center);
    if (!g || !c) return 0;
    if (q === 'angle') return g.propeller ? (g.propeller.angle * 180) / Math.PI : 0;
    return q === 'x' ? c.x : c.y;
  }

  /** The PID controller picking a sensor: the body under w, then a menu of what it can measure there. */
  pickAt(w: Vec, sp: Vec) {
    if (!this.picking) return;
    const pt = this.app.locate.joint(w);
    const l = pt === null ? this.app.locate.link(w) : null;
    const g = pt === null && !l ? (this.app.locate.propeller(w) ?? this.app.locate.gear(w)) : null;
    const body: DSensor['body'] | null = pt !== null ? { kind: 'point', id: pt } : l ? { kind: 'link', id: l.id } : g ? { kind: 'gear', id: g.id } : null;
    if (!body) {
      this.app.messages.notify('Click a joint, bar, rack, gear, wheel or propeller for the sensor (Esc to leave it without one).');
      return;
    }
    const what = body.kind === 'point' ? `joint ${pointLabel(body.id)}` : bodyName(this.app.doc.design, body as DBodyRef);
    const gear = this.picking.gear;
    this.sensorMenu.innerHTML = `<div class="sm-title">Measure on ${esc(what)}:</div>${measurable(this.app.doc.design, body)
      .map((q) => `<button data-q="${q}">${esc(quantityName(q, body, this.app.doc.design))}<span>${q === 'angle' || q === 'x' || q === 'y' ? fmtQ(this.drawnValue(body, q), q) : QUANTITY_UNIT[q]}</span></button>`)
      .join('')}<button class="sm-cancel">Cancel</button>`;
    this.sensorMenu.hidden = false;
    // beside the click, kept on screen
    const r = this.sensorMenu.getBoundingClientRect();
    this.sensorMenu.style.left = `${Math.min(sp[0] + 12, window.innerWidth - r.width - 8)}px`;
    this.sensorMenu.style.top = `${Math.min(sp[1] + 12, window.innerHeight - r.height - 8)}px`;
    this.sensorMenu.querySelectorAll<HTMLButtonElement>('[data-q]').forEach((b) => b.addEventListener('click', () => this.setSensor(gear, body, b.dataset.q as Quantity)));
    this.sensorMenu.querySelector('.sm-cancel')!.addEventListener('click', () => (this.sensorMenu.hidden = true)); // pick another body, or Esc
  }

  /**
   * Put the sensor on: the controller's target starts at the quantity's value as drawn (so it
   * holds the machine where it is), with gains suited to the quantity and the motor's torque.
   */
  setSensor(gear: number, body: DSensor['body'], q: Quantity) {
    const g = this.app.doc.design.gears.find((x) => x.id === gear);
    const pc = g?.motor?.pid;
    this.cancelPick();
    if (!g || !pc) return;
    this.app.doc.pushUndo();
    const fresh = !pc.sensor || pc.sensor.quantity !== q;
    pc.sensor = { body: { ...body }, quantity: q };
    if (fresh) {
      pc.offset = +this.drawnValue(body, q).toFixed(4);
      Object.assign(pc, defaultGains(q, g.motor!.torque));
      if (pc.lever) pc.lever.scale = LEVER_TARGET_SCALE[q];
    }
    this.app.sfx('sensor');
    this.app.selModel.current = { kind: 'pid', id: gear };
    this.app.toolCtl.setTool('select');
    this.app.designChanged();
  }

  /** The PID controllers, as the simulator takes them. */
  specs(): ControllerSpec[] {
    return this.app.doc.design.gears.flatMap((g): ControllerSpec[] => {
      const pc = g.motor?.pid;
      if (!pc?.sensor) return [];
      const { body, quantity } = pc.sensor;
      let sensor: ControllerSpec['sensor'];
      if (body.kind === 'point') sensor = { quantity, point: body.id };
      else if (body.kind === 'link') {
        const l = this.app.doc.design.links.find((x) => x.id === body.id);
        if (!l) return [];
        sensor = { quantity, a: l.a, b: l.b };
      } else {
        const sg = this.app.doc.design.gears.find((x) => x.id === body.id);
        if (!sg) return [];
        sensor = { quantity, gear: sg.id, center: sg.center, angle0: sg.propeller?.angle ?? 0 };
      }
      return [{ motor: g.id, sensor, kp: pc.kp, ki: pc.ki, kd: pc.kd, max: Math.abs(g.motor!.torque), target: pidTarget(pc), direction: pc.direction ?? 'auto' }];
    });
  }

  /** The controller's live line in the inspector: what it measures, aims at and puts out. */
  liveText(g: DGear): string {
    const pc = g.motor!.pid!;
    const q = pc.sensor?.quantity;
    if (!pc.sensor) return 'no sensor yet';
    const c = this.app.session.sim?.controllers.find((x) => x.motor === g.id);
    if (!c) return `${fmtQ(this.drawnValue(pc.sensor.body, pc.sensor.quantity), q)} as drawn; target ${fmtQ(pidTarget(pc), q)}`;
    if (c.sign === 0) return 'off: its motor cannot move this quantity here (choose Forward or Reverse to drive it anyway)';
    return `${fmtQ(c.y, q)} → ${fmtQ(c.target, q)} (error ${fmtQ(c.e, q)}); torque ${c.u.toFixed(3)} N·m${Math.abs(c.u) >= Math.abs(c.max) - 1e-9 ? ' (at its limit)' : ''}`;
  }

  /** What the automatic check found, for the direction menu (only known while it runs). */
  detectedText(g: DGear): string {
    const c = this.app.session.sim?.controllers.find((x) => x.motor === g.id);
    if (!c) return ' (checked when it starts)';
    return c.detected > 0 ? ' (found: forward)' : c.detected < 0 ? ' (found: reverse)' : ' (found: cannot move it, off)';
  }
}
