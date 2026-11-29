import type { DesignDocument } from '../app/DesignDocument';
import type { SelectionModel } from '../app/SelectionModel';
import { chipDriving, chipLabel, chipSettingPid, type DGear, gearLabel, LEVER_TARGET_SCALE, nextLeverColor, pidTarget, propellerMotor } from '../mechanics/model';
import type { Messages } from '../ui/messages';
import type { Vec } from '../render/render';
import type { Cue } from '../audio/sound';
import type { ConstrainTool } from './ConstrainTool';
import type { PartEditor } from './PartEditor';
import type { PartLocator } from './PartLocator';

/**
 * The tools that act on one part with one click: Delete, Mass, Motor, Lever, PID controller,
 * Lock gear and Free joint. Each click is a whole edit (one undo step).
 *
 * @module
 */

/** What the one-click tools need from the rest of the app. */
export interface PartToolsApp {
  readonly editor: PartEditor;
  readonly locate: PartLocator;
  readonly designChanged: (opts?: { keepInspector?: boolean; }) => void;
  readonly doc: DesignDocument;
  readonly selModel: SelectionModel;
  readonly sfx: (c: Cue) => void;
  readonly startSensorPick: (gear: number) => void;
  readonly constrainTool: ConstrainTool;
  readonly messages: Messages;
}

/** The one-click tools, one method each. */
export class PartTools {
  constructor(private readonly app: PartToolsApp) {}

  delete(w: Vec) {
    this.app.editor.deletePart(this.app.locate.at(w));
  }

  mass(w: Vec) {
    this.app.editor.toggleMass(w);
  }

  /** The gear at w: a propeller, else the gear centred on the joint there, else one drawn there; `first` tried before all. */
  private gearAt(w: Vec, ...first: (DGear | null)[]): DGear | null {
    const pid = this.app.locate.joint(w);
    const onJoint = pid !== null ? this.app.doc.design.gears.find((x) => x.center === pid) : undefined;
    return first.find((g) => g) ?? this.app.locate.propeller(w) ?? (onJoint || this.app.locate.gear(w));
  }

  /** A gear's motor, made if it has none: its housing mounted on the ground if the axle is, else free to be joined to something. */
  private motorOn(g: DGear): NonNullable<DGear['motor']> {
    const fixed = this.app.doc.design.points.find((p) => p.id === g.center)?.kind === 'fixed';
    g.motor ??= g.propeller ? propellerMotor(fixed) : { torque: 1, noLoadRpm: 60, mass: 0.5, mounted: fixed };
    g.locked = false; // a motor needs its gear free to turn
    return g.motor;
  }

  motor(w: Vec) {
    const g = this.gearAt(w);
    if (!g) return;
    this.app.doc.pushUndo();
    this.app.sfx(g.motor ? 'motorOff' : 'motorOn');
    if (g.motor) {
      delete g.motor;
      this.app.editor.removeOrphans();
    } else this.motorOn(g);
    this.app.selModel.current = { kind: 'gear', id: g.id };
    this.app.designChanged();
  }

  lever(w: Vec) {
    // on a PID controller (or the lever it has): the lever sets its target
    const onLever = this.app.locate.lever(w);
    const onPid = this.app.locate.pid(w) ?? (onLever?.motor?.pid ? onLever : null);
    if (onPid?.motor?.pid) return this.pidLever(onPid, onPid.motor.pid);
    const g = this.gearAt(w, onLever, this.app.locate.propeller(w), this.app.locate.housing(w));
    if (g) this.motorLever(g);
  }

  /** A PID controller's lever added (setting its target) or taken off (the target staying where it had it); not if a chip sets it. */
  private pidLever(g: DGear, pc: NonNullable<NonNullable<DGear['motor']>['pid']>) {
    const chip = chipSettingPid(this.app.doc.design, g.id);
    if (chip) return this.app.messages.notify(`Chip ${chipLabel(chip.id)} sets this PID controller's target, so it takes no lever. Delete its wire first.`);
    this.app.doc.pushUndo();
    this.app.sfx(pc.lever ? 'delete' : 'lever');
    if (pc.lever) {
      pc.offset = pidTarget(pc);
      delete pc.lever;
      this.app.selModel.current = { kind: 'pid', id: g.id };
    } else {
      pc.lever = { color: nextLeverColor(this.app.doc.design), scale: LEVER_TARGET_SCALE[pc.sensor?.quantity ?? 'angle'], position: 0 };
      this.app.selModel.current = { kind: 'lever', id: g.id };
    }
    this.app.designChanged();
  }

  /** A motor's lever added (the motor too, on a gear without one; in place of a PID controller), or taken off; not if a chip drives it. */
  private motorLever(g: DGear) {
    const chip = chipDriving(this.app.doc.design, g.id);
    if (chip && !g.motor?.lever) return this.app.messages.notify(`Chip ${chipLabel(chip.id)} drives motor M${gearLabel(g.id)}, so it takes no lever. Delete its wire first.`);
    this.app.doc.pushUndo();
    this.app.sfx(g.motor?.lever ? 'delete' : 'lever');
    if (g.motor?.lever) {
      delete g.motor.lever;
      this.app.selModel.current = { kind: 'gear', id: g.id };
    } else {
      if (g.motor?.pid) delete g.motor.pid;
      const m = this.motorOn(g);
      m.lever = { color: nextLeverColor(this.app.doc.design), scale: +Math.max(0.1, Math.abs(m.torque)).toFixed(2), position: 0 }; // starting at the centre
      this.app.selModel.current = { kind: 'lever', id: g.id };
    }
    this.app.designChanged();
  }

  pid(w: Vec) {
    const g = this.gearAt(w, this.app.locate.pid(w), this.app.locate.lever(w), this.app.locate.propeller(w), this.app.locate.housing(w));
    if (!g) return;
    const chip = chipDriving(this.app.doc.design, g.id);
    if (chip && !g.motor?.pid) return this.app.messages.notify(`Chip ${chipLabel(chip.id)} drives motor M${gearLabel(g.id)}, so it takes no PID controller. Delete its wire first, or wire the chip to a controller.`);
    this.app.doc.pushUndo();
    if (g.motor?.pid) {
      this.app.sfx('delete');
      delete g.motor.pid;
      this.app.selModel.current = { kind: 'gear', id: g.id };
      this.app.designChanged();
      return;
    }
    // the controller takes the lever's place; a gear without a motor gets one
    const m = this.motorOn(g);
    delete m.lever;
    m.pid = { kp: 0, ki: 0, kd: 0, offset: 0, sensor: null, color: nextLeverColor(this.app.doc.design) };
    this.app.sfx('pid');
    this.app.selModel.current = { kind: 'pid', id: g.id };
    this.app.designChanged();
    this.app.startSensorPick(g.id);
  }

  lockGear(w: Vec) {
    const g = this.gearAt(w);
    if (!g) return;
    this.app.doc.pushUndo();
    g.locked = !g.locked;
    this.app.sfx(g.locked ? 'lock' : 'unlock');
    this.app.selModel.current = { kind: 'gear', id: g.id };
    this.app.designChanged();
  }

  free(w: Vec) {
    const pid = this.app.locate.joint(w);
    if (pid !== null) this.app.constrainTool.freeJoint(pid);
  }
}
