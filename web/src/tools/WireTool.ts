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
import { bodyName, chipDriving, chipLabel, chipSettingPid, type DSensor, type DWire, type DWireEnd, gearLabel, gearName, nextId, pointLabel, WIRE_LENGTH, wireName } from '../mechanics/model';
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
    const d = this.app.doc.design;
    const chip = this.app.locate.chip(w);
    if (chip && chip.id !== this.from) {
      this.from = chip.id;
      this.app.selModel.current = { kind: 'chip', id: chip.id };
      this.app.sfx('select');
      this.app.refreshControls();
      return;
    }
    if (this.from === null || chip) {
      if (chip) this.cancel(); // the chosen chip again: let it go
      else this.app.messages.notify('Click a chip first (place one with the Chip tool, H), then what its wire goes to.');
      this.app.refreshControls();
      return;
    }
    const pc = this.app.locate.pid(w);
    if (pc) return this.connect({ kind: 'pid', gear: pc.id });
    const housing = this.app.locate.housing(w);
    if (housing && !this.app.locate.gear(w)) return this.connect({ kind: 'motor', gear: housing.id });
    const pt = this.app.locate.joint(w);
    if (pt !== null) return this.connect({ kind: 'sensor', body: { kind: 'point', id: pt }, at: [0, 0] });
    const l = this.app.locate.link(w);
    if (l) return this.connect(this.sensorEnd({ kind: 'link', id: l.id }, w));
    const g = this.app.locate.propeller(w) ?? this.app.locate.gear(w) ?? housing;
    if (!g) {
      this.app.messages.notify(`Click what chip ${chipLabel(this.from)}'s wire goes to: a motor's housing, a PID controller, or a part to sense (Esc to stop).`);
      return;
    }
    if (!g.motor) return this.connect(this.sensorEnd({ kind: 'gear', id: g.id }, w));
    // a gear with a motor: drive the motor, set its controller's target, or sense the gear?
    const sense = this.sensorEnd({ kind: 'gear', id: g.id }, w);
    const choices: { label: string; end: DWireEnd }[] = [
      ...(g.motor.pid ? [{ label: `Set the PID controller's target (M${gearLabel(g.id)})`, end: { kind: 'pid', gear: g.id } as DWireEnd }] : [{ label: `Drive motor M${gearLabel(g.id)}`, end: { kind: 'motor', gear: g.id } as DWireEnd }]),
      { label: `Sense ${gearName(d, g.id)}`, end: sense },
    ];
    this.menu.innerHTML = `<div class="sm-title">Wire from chip ${chipLabel(this.from)} to:</div>${choices.map((c, i) => `<button data-i="${i}">${esc(c.label)}</button>`).join('')}<button class="sm-cancel">Cancel</button>`;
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
    if (end.kind !== 'sensor') {
      const g = d.gears.find((x) => x.id === end.gear);
      if (!g?.motor) return;
      if (end.kind === 'motor' && g.motor.pid) return this.app.messages.notify(`Motor M${gearLabel(g.id)} has a PID controller: wire the chip to the controller, to set its target.`);
      const other = end.kind === 'motor' ? chipDriving(d, g.id) : chipSettingPid(d, g.id);
      if (other) return this.app.messages.notify(`Chip ${chipLabel(other.id)} already ${end.kind === 'motor' ? 'drives this motor' : "sets this controller's target"}.`);
    } else if ((d.wires ?? []).some((x) => x.chip === from && x.to.kind === 'sensor' && x.to.body.kind === end.body.kind && x.to.body.id === end.body.id)) {
      return this.app.messages.notify(`Chip ${chipLabel(from)} already senses ${what}.`);
    }
    const chip = d.chips?.find((c) => c.id === from);
    const wire: DWire = { id: nextId(d.wires ?? []), chip: from, to: end, length: WIRE_LENGTH };
    const [a, b] = [chip && chipAnchor(d, chip), wireEndAnchor(d, wire)];
    if (!a || !b) return;
    this.app.doc.pushUndo();
    const [p, q] = [anchorAt(a, this.app.locate.pose), anchorAt(b, this.app.locate.pose)];
    const dist = Math.hypot(q[0] - p[0], q[1] - p[1]);
    if (dist * 1.25 > WIRE_LENGTH) wire.length = Math.ceil(dist * 12.5) / 10; // a quarter longer than the distance, to the next 10 cm
    let replaced = '';
    if (end.kind !== 'sensor') {
      const m = d.gears.find((x) => x.id === end.gear)!.motor!;
      if (end.kind === 'motor' && m.lever) {
        replaced = `lever L${gearLabel(end.gear)}`;
        delete m.lever;
      }
      if (end.kind === 'pid' && m.pid?.lever) {
        replaced = "the controller's lever";
        delete m.pid.lever;
      }
    }
    (d.wires ??= []).push(wire);
    this.app.sfx('wire');
    this.app.messages.notify(`Wired chip ${chipLabel(from)} to ${what} as ${wireName(d, wire)}${replaced ? `, in place of ${replaced}` : ''}${wire.length > WIRE_LENGTH ? ` (${wire.length} m long, to reach it)` : ''}.`);
    this.app.selModel.current = { kind: 'chip', id: from };
    this.app.designChanged();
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
