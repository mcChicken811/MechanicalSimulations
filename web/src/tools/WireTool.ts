/**
 * The Wire tool: click a chip, then what the wire goes to: a motor's housing (the chip drives the
 * motor), a PID controller's box (the chip sets its target), or a part to sense (a joint, bar,
 * rack, gear, wheel or propeller). A gear with a motor asks which is meant. The chip stays chosen,
 * so several wires can be run from it in a row; Esc lets it go.
 *
 * @module
 */
import type { DesignDocument } from '../app/DesignDocument';
import type { SelectionModel } from '../app/SelectionModel';
import type { Cue } from '../audio/sound';
import { anchorAt, chipAnchor, offsetOn, wireEndAnchor } from '../mechanics/chips/anchors';
import { bodyName, chipDriving, chipLabel, chipSettingPid, type DGear, type DSensor, type DWire, type DWireEnd, gearLabel, gearName, nextId, pointLabel, WIRE_LENGTH, wireName } from '../mechanics/model';
import type { Vec } from '../render/render';
import { esc } from '../ui/dom';
import type { Messages } from '../ui/messages';
import type { PartLocator } from './PartLocator';

/** What running wires needs from the rest of the app. */
export interface WireToolApp {
  readonly designChanged: (opts?: { keepInspector?: boolean }) => void;
  readonly doc: DesignDocument;
  readonly locate: PartLocator;
  readonly messages: Messages;
  readonly refreshControls: () => void;
  readonly selModel: SelectionModel;
  readonly sfx: (c: Cue) => void;
}

/** Running wires from chips. */
/** A wire's length told, if longer than usual (to reach). */
const longer = (wire: DWire) => (wire.length > WIRE_LENGTH ? ` (${wire.length} m long, to reach it)` : '');

export class WireTool {
  /** The chip the next wire starts from, once one has been clicked. */
  from: number | null = null;
  /** The menu asking what a click on a gear with a motor means. */
  readonly menu: HTMLDivElement;

  constructor(private readonly app: WireToolApp) {
    this.menu = document.createElement('div');
    this.menu.id = 'wire-menu';
    this.menu.className = 'panel';
    this.menu.hidden = true;
  }

  /** Let the chosen chip go, and close the menu. */
  cancel() {
    this.from = null;
    this.menu.hidden = true;
  }

  press(w: Vec, sp: Vec) {
    this.menu.hidden = true;
    const chip = this.app.locate.chip(w);
    if (chip && chip.id !== this.from) return this.chooseChip(chip.id);
    if (this.from === null || chip) return this.letGo(!!chip);
    const end = this.endAt(w);
    if (end) return this.connect(end);
    this.toGear(w, sp, this.from);
  }

  /** The chosen chip clicked again: let go; else no chip chosen yet: say to choose one. */
  private letGo(again: boolean) {
    if (again) this.cancel();
    else this.app.messages.notify('Click a chip first (place one with the Chip tool, H), then what its wire goes to.');
    this.app.refreshControls();
  }

  /** A wire from chip `from` to the gear or propeller at w: sensing it, or (with a motor) asked which. */
  private toGear(w: Vec, sp: Vec, from: number) {
    const g = this.app.locate.propeller(w) ?? this.app.locate.gear(w) ?? this.app.locate.housing(w);
    if (!g) return this.app.messages.notify(`Click what chip ${chipLabel(from)}'s wire goes to: a motor's housing, a PID controller, or a part to sense (Esc to stop).`);
    if (!g.motor) return this.connect(this.sensorEnd({ kind: 'gear', id: g.id }, w));
    this.askGear(g, w, sp);
  }

  private chooseChip(id: number) {
    this.from = id;
    this.app.selModel.current = { kind: 'chip', id };
    this.app.sfx('select');
    this.app.refreshControls();
  }

  /** The end at w that needs no question: a PID controller, a housing (off its gear), a joint, a bar where clicked. */
  private endAt(w: Vec): DWireEnd | null {
    const pc = this.app.locate.pid(w);
    if (pc) return { kind: 'pid', gear: pc.id };
    const housing = this.app.locate.housing(w);
    if (housing && !this.app.locate.gear(w)) return { kind: 'motor', gear: housing.id };
    const pt = this.app.locate.joint(w);
    if (pt !== null) return { kind: 'sensor', body: { kind: 'point', id: pt }, at: [0, 0] };
    const l = this.app.locate.link(w);
    return l ? this.sensorEnd({ kind: 'link', id: l.id }, w) : null;
  }

  /** A gear with a motor: drive the motor (or set its controller's target), or sense the gear? A menu beside the click. */
  private askGear(g: DGear, w: Vec, sp: Vec) {
    const drive: { label: string; end: DWireEnd } = g.motor!.pid ? { label: `Set the PID controller's target (M${gearLabel(g.id)})`, end: { kind: 'pid', gear: g.id } } : { label: `Drive motor M${gearLabel(g.id)}`, end: { kind: 'motor', gear: g.id } };
    const choices = [drive, { label: `Sense ${gearName(this.app.doc.design, g.id)}`, end: this.sensorEnd({ kind: 'gear', id: g.id }, w) }];
    this.menu.innerHTML = `<div class="sm-title">Wire from chip ${chipLabel(this.from!)} to:</div>${choices.map((c, i) => `<button data-i="${i}">${esc(c.label)}</button>`).join('')}<button class="sm-cancel">Cancel</button>`;
    this.menu.hidden = false;
    const r = this.menu.getBoundingClientRect();
    this.menu.style.left = `${Math.min(sp[0] + 12, window.innerWidth - r.width - 8)}px`;
    this.menu.style.top = `${Math.min(sp[1] + 12, window.innerHeight - r.height - 8)}px`;
    this.menu.querySelectorAll<HTMLButtonElement>('[data-i]').forEach((b) => b.addEventListener('click', () => this.connect(choices[Number(b.dataset.i)].end)));
    this.menu.querySelector('.sm-cancel')!.addEventListener('click', () => (this.menu.hidden = true));
  }

  /** A sensor end on a body, where it was clicked. */
  private sensorEnd(body: { kind: 'link' | 'gear'; id: number }, w: Vec): DWireEnd {
    const at = offsetOn(this.app.doc.design, body, w, this.app.locate.pose) ?? [0, 0];
    return { kind: 'sensor', body, at: [+at[0].toFixed(4), +at[1].toFixed(4)] };
  }

  /**
   * Run a wire from the chosen chip to `end`, keeping one driver per motor and per controller: a
   * motor with a PID controller is wired through the controller, and a chip's wire takes a lever's
   * place. The wire is long enough to reach with room to spare (5 m, or more if it is farther).
   */
  connect(end: DWireEnd) {
    this.menu.hidden = true;
    const d = this.app.doc.design;
    const from = this.from;
    if (from === null) return;
    const what = this.describe(end);
    const refused = this.refusal(end, from, what);
    if (refused !== null) return refused && this.app.messages.notify(refused);
    const wire = this.wireTo(from, end);
    if (!wire) return;
    this.app.doc.pushUndo();
    const replaced = end.kind === 'sensor' ? '' : this.takeLever(end);
    (d.wires ??= []).push(wire);
    this.app.sfx('wire');
    this.app.messages.notify(`Wired chip ${chipLabel(from)} to ${what} as ${wireName(d, wire)}${replaced ? `, in place of ${replaced}` : ''}${longer(wire)}.`);
    this.app.selModel.current = { kind: 'chip', id: from };
    this.app.designChanged();
  }

  /** A new wire from chip `from` to `end`, long enough to reach it (null if either end is not there). */
  private wireTo(from: number, end: DWireEnd): DWire | null {
    const d = this.app.doc.design;
    const chip = d.chips?.find((c) => c.id === from);
    const wire: DWire = { id: nextId(d.wires ?? []), chip: from, to: end, length: WIRE_LENGTH };
    const [a, b] = [chip && chipAnchor(d, chip), wireEndAnchor(d, wire)];
    if (!a || !b) return null;
    const [p, q] = [anchorAt(a, this.app.locate.pose), anchorAt(b, this.app.locate.pose)];
    const dist = Math.hypot(q[0] - p[0], q[1] - p[1]);
    if (dist * 1.25 > WIRE_LENGTH) wire.length = Math.ceil(dist * 12.5) / 10; // a quarter longer than the distance, to the next 10 cm
    return wire;
  }

  /**
   * Why a wire to `end` is refused (one driver per motor and per controller; a motor with a
   * controller is wired through it; a chip senses a part once): the words, '' for no words (no
   * motor), null if it is not refused.
   */
  private refusal(end: DWireEnd, from: number, what: string): string | null {
    return end.kind === 'sensor' ? this.sensedTwice(end, from, what) : this.driverRefusal(end);
  }

  /** A part the chip senses already: refused, saying so. */
  private sensedTwice(end: Extract<DWireEnd, { kind: 'sensor' }>, from: number, what: string): string | null {
    const same = (x: DWire) => x.chip === from && x.to.kind === 'sensor' && x.to.body.kind === end.body.kind && x.to.body.id === end.body.id;
    return (this.app.doc.design.wires ?? []).some(same) ? `Chip ${chipLabel(from)} already senses ${what}.` : null;
  }

  /** A motor or controller: refused if there is no motor (no words), a motor with a controller (wired through it), or one another chip drives already. */
  private driverRefusal(end: Exclude<DWireEnd, { kind: 'sensor' }>): string | null {
    const d = this.app.doc.design;
    const g = d.gears.find((x) => x.id === end.gear);
    if (!g?.motor) return '';
    const motor = end.kind === 'motor';
    if (motor && g.motor.pid) return `Motor M${gearLabel(g.id)} has a PID controller: wire the chip to the controller, to set its target.`;
    const other = motor ? chipDriving(d, g.id) : chipSettingPid(d, g.id);
    return other ? `Chip ${chipLabel(other.id)} already ${motor ? 'drives this motor' : "sets this controller's target"}.` : null;
  }

  /** A chip's wire takes a lever's place: the motor's (driving it) or its controller's (setting its target); what it replaced. */
  private takeLever(end: Exclude<DWireEnd, { kind: 'sensor' }>): string {
    const m = this.app.doc.design.gears.find((x) => x.id === end.gear)!.motor!;
    if (end.kind === 'motor' && m.lever) {
      delete m.lever;
      return `lever L${gearLabel(end.gear)}`;
    }
    if (end.kind === 'pid' && m.pid?.lever) {
      delete m.pid.lever;
      return "the controller's lever";
    }
    return '';
  }

  /** What a wire end is on, in words. */
  private describe(end: DWireEnd): string {
    const d = this.app.doc.design;
    if (end.kind === 'motor') return `motor M${gearLabel(end.gear)}`;
    if (end.kind === 'pid') return `the PID controller on motor M${gearLabel(end.gear)}`;
    const body: DSensor['body'] = end.body;
    return body.kind === 'point' ? `joint ${pointLabel(body.id)}` : bodyName(d, { kind: body.kind, id: body.id });
  }
}
