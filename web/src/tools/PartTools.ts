import type { DesignDocument } from '../app/DesignDocument';
import type { SelectionModel } from '../app/SelectionModel';
import { chipDriving, chipLabel, chipSettingPid, gearLabel, LEVER_TARGET_SCALE, nextLeverColor, pidTarget, propellerMotor } from '../mechanics/model';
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

  motor(w: Vec) {
    const pid = this.app.locate.joint(w);
    const g = this.app.locate.propeller(w) ?? ((pid !== null && this.app.doc.design.gears.find((x) => x.center === pid)) || this.app.locate.gear(w));
    if (!g) return;
    this.app.doc.pushUndo();
    this.app.sfx(g.motor ? 'motorOff' : 'motorOn');
    if (g.motor) {
      delete g.motor;
      this.app.editor.removeOrphans();
    } else {
      // its housing starts mounted on the ground if the axle is; otherwise free, to be joined to something
      const fixed = this.app.doc.design.points.find((p) => p.id === g.center)?.kind === 'fixed';
      g.motor = g.propeller ? propellerMotor(fixed) : { torque: 1, noLoadRpm: 60, mass: 0.5, mounted: fixed };
      g.locked = false; // a motor needs its gear free to turn
    }
    this.app.selModel.current = { kind: 'gear', id: g.id };
    this.app.designChanged();
  }

  lever(w: Vec) {
    const pid = this.app.locate.joint(w);
    // on a PID controller (or the lever it has): the lever sets its target
    const onLever = this.app.locate.lever(w);
    const onPid = this.app.locate.pid(w) ?? (onLever?.motor?.pid ? onLever : null);
    if (onPid?.motor?.pid) {
      const pc = onPid.motor.pid;
      const chip = chipSettingPid(this.app.doc.design, onPid.id);
      if (chip) {
        this.app.messages.notify(`Chip ${chipLabel(chip.id)} sets this PID controller's target, so it takes no lever. Delete its wire first.`);
        return;
      }
      this.app.doc.pushUndo();
      this.app.sfx(pc.lever ? 'delete' : 'lever');
      if (pc.lever) {
        pc.offset = pidTarget(pc); // the target stays where the lever had it
        delete pc.lever;
        this.app.selModel.current = { kind: 'pid', id: onPid.id };
      } else {
        pc.lever = { color: nextLeverColor(this.app.doc.design), scale: LEVER_TARGET_SCALE[pc.sensor?.quantity ?? 'angle'], position: 0 };
        this.app.selModel.current = { kind: 'lever', id: onPid.id };
      }
      this.app.designChanged();
      return;
    }
    const g = onLever ?? this.app.locate.propeller(w) ?? this.app.locate.housing(w) ?? ((pid !== null && this.app.doc.design.gears.find((x) => x.center === pid)) || this.app.locate.gear(w));
    if (!g) return;
    const chip = chipDriving(this.app.doc.design, g.id);
    if (chip && !g.motor?.lever) {
      this.app.messages.notify(`Chip ${chipLabel(chip.id)} drives motor M${gearLabel(g.id)}, so it takes no lever. Delete its wire first.`);
      return;
    }
    this.app.doc.pushUndo();
    this.app.sfx(g.motor?.lever ? 'delete' : 'lever');
    if (g.motor?.lever) {
      delete g.motor.lever;
      this.app.selModel.current = { kind: 'gear', id: g.id };
    } else {
      if (g.motor?.pid) delete g.motor.pid; // a lever on the motor takes the PID controller's place
      // on a gear without a motor, the motor comes too; the lever starts at the centre
      const fixed = this.app.doc.design.points.find((p) => p.id === g.center)?.kind === 'fixed';
      g.motor ??= g.propeller ? propellerMotor(fixed) : { torque: 1, noLoadRpm: 60, mass: 0.5, mounted: fixed };
      g.locked = false;
      g.motor.lever = { color: nextLeverColor(this.app.doc.design), scale: +Math.max(0.1, Math.abs(g.motor.torque)).toFixed(2), position: 0 };
      this.app.selModel.current = { kind: 'lever', id: g.id };
    }
    this.app.designChanged();
  }

  pid(w: Vec) {
    const pid = this.app.locate.joint(w);
    const g = this.app.locate.pid(w) ?? this.app.locate.lever(w) ?? this.app.locate.propeller(w) ?? this.app.locate.housing(w) ?? ((pid !== null && this.app.doc.design.gears.find((x) => x.center === pid)) || this.app.locate.gear(w));
    if (!g) return;
    const chip = chipDriving(this.app.doc.design, g.id);
    if (chip && !g.motor?.pid) {
      this.app.messages.notify(`Chip ${chipLabel(chip.id)} drives motor M${gearLabel(g.id)}, so it takes no PID controller. Delete its wire first, or wire the chip to a controller.`);
      return;
    }
    this.app.doc.pushUndo();
    if (g.motor?.pid) {
      this.app.sfx('delete');
      delete g.motor.pid;
      this.app.selModel.current = { kind: 'gear', id: g.id };
      this.app.designChanged();
      return;
    }
    // the controller takes the lever's place; a gear without a motor gets one
    const fixed = this.app.doc.design.points.find((p) => p.id === g.center)?.kind === 'fixed';
    g.motor ??= g.propeller ? propellerMotor(fixed) : { torque: 1, noLoadRpm: 60, mass: 0.5, mounted: fixed };
    g.locked = false;
    delete g.motor.lever;
    g.motor.pid = { kp: 0, ki: 0, kd: 0, offset: 0, sensor: null, color: nextLeverColor(this.app.doc.design) };
    this.app.sfx('pid');
    this.app.selModel.current = { kind: 'pid', id: g.id };
    this.app.designChanged();
    this.app.startSensorPick(g.id);
  }

  lockGear(w: Vec) {
    const pid = this.app.locate.joint(w);
    const g = this.app.locate.propeller(w) ?? ((pid !== null && this.app.doc.design.gears.find((x) => x.center === pid)) || this.app.locate.gear(w));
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
