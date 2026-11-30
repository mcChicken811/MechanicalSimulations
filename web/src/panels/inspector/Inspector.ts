/**
 * The inspector, at the bottom right: the selected part's settings while editing (a section per
 * kind of part; ./*Section.ts), a lever's, a PID controller's or a propeller's, the parts chosen
 * together, the ground; and while it runs, the part's measurements, live, each one a button for
 * its graph.
 *
 * @module
 */
import type { ChipSession } from '../../app/ChipSession';
import type { BeamAnalysis } from '../../app/BeamAnalysis';
import { bodyExists, type DesignDocument } from '../../app/DesignDocument';
import type { ForceAnalysis } from '../../app/ForceAnalysis';
import type { SelectionModel } from '../../app/SelectionModel';
import type { SimulationSession } from '../../app/SimulationSession';
import type { Cue } from '../../audio/sound';
import type { BeamQ } from '../../mechanics/beam';
import { partCount } from '../../mechanics/fragment';
import { bodyName, type DBodyRef, type DGear, type DLink, type DPid, gearLabel, gearName, LEVER_TARGET_SCALE, leverOf, nextLeverColor, pidTarget, pointLabel, propellerAero, propellerMotor, QUANTITY_UNIT, quantityName, sameBody, springLabel } from '../../mechanics/model';
import type { FrictionSettings } from '../../mechanics/simulate';
import type { ConstrainTool } from '../../tools/ConstrainTool';
import type { DuplicatePlacement } from '../../tools/DuplicatePlacement';
import type { GroundEditor } from '../../tools/GroundEditor';
import { joinsOf, type PartEditor } from '../../tools/PartEditor';
import type { PartLocator } from '../../tools/PartLocator';
import type { PidControllers } from '../../tools/PidControllers';
import type { AutoHide } from '../../ui/autohide';
import { esc } from '../../ui/dom';
import { engineering, type Measure, measuresOf, StateAt } from '../../ui/measure';
import type { LeverDock } from '../LeverDock';
import type { Selection } from '../../render/render';
import { pinButton, PIN_AWAY, PIN_TITLE } from '../canvas/pinIcon';
import type { GraphPanels } from '../graphs/GraphPanels';
import type { BackgroundBlock } from '../side/BackgroundBlock';
import { BarSection } from './BarSection';
import { ChipSection } from './ChipSection';
import { GearSection, motorTorqueHtml } from './GearSection';
import { GroundSection } from './GroundSection';
import { GroupSection } from './GroupSection';
import { JointSection } from './JointSection';
import type { PinnedInspectors } from './PinnedInspectors';
import { SpringSection } from './SpringSection';
import { WireSection } from './WireSection';
import type { Messages } from '../../ui/messages';

/** What the inspector reads and changes in the rest of the app. */
export interface InspectorApp {
  readonly beamAnalysis: BeamAnalysis;
  readonly bgBlock: BackgroundBlock;
  readonly constrainTool: ConstrainTool;
  /** `pinned`: changed in a pinned inspector. */
  readonly designChanged: (opts?: { keepInspector?: boolean; pinned?: boolean }) => void;
  readonly doc: DesignDocument;
  readonly duplicator: DuplicatePlacement;
  readonly editor: PartEditor;
  readonly forceAnalysis: ForceAnalysis;
  readonly friction: FrictionSettings;
  readonly graphs: GraphPanels;
  readonly groundEd: GroundEditor;
  readonly inspectorEl: HTMLDivElement;
  readonly levers: LeverDock;
  readonly locate: PartLocator;
  readonly messages: Messages;
  readonly pids: PidControllers;
  /** The inspectors pinned on the drawing (null in one of those). */
  readonly pins: PinnedInspectors | null;
  readonly selModel: SelectionModel;
  readonly session: SimulationSession;
  readonly settings: { gravity: boolean; labels: boolean; follow: boolean; damping: number; stiffness: number; speed: number; };
  readonly sfx: (c: Cue) => void;
  /** Ask for a policy's files and put it on a chip. */
  readonly loadPolicyFiles: (chip: number) => Promise<void>;
  /** Start running a wire from a chip (the Wire tool, with the chip chosen). */
  readonly startWiring: (chip: number) => void;
  /** A wire's stretch while running (Infinity once snapped; NaN while editing). */
  readonly wireStretch: (id: number) => number;
  /** The chips of the run: consoles, and which programs are trusted. */
  readonly chips: ChipSession;
  /** Open a chip's program in the program panel. */
  readonly editProgram: (chip: number) => void;
}

/** A propeller's motor: its torque (set by hand, a lever or a PID controller), no-load speed, mass and hub. */
function propellerMotorHtml(m: NonNullable<DGear['motor']>, lab: string, disabled: string, joined: boolean): string {
  const torque = motorTorqueHtml(m, lab);
  return `${torque}
          <label class="field">No-load speed (rpm)<input id="i-rpm" type="number" min="0" step="100" value="${m.noLoadRpm}"></label>
          <label class="field">Motor mass (kg)<input id="i-hmass" type="number" min="0.001" step="0.05" value="${m.mass ?? 0.5}" ${disabled}></label>
          <label class="field">Hub<span><input id="i-mounted" type="checkbox" ${m.mounted !== false ? 'checked' : ''} ${disabled || joined ? 'disabled' : ''}> mounted on the ground</span></label>`;
}

/** What carries a propeller: with a motor, its hub (joined, mounted or free); without, it is a free body. */
function propellerHub(m: DGear['motor'], joined: boolean): string {
  if (!m) return 'Without a motor it is a free body (x, y, θ, φ); join it to carry it on another body. ';
  return `The motor spins the blades against the hub it is part of; ${joined ? 'joined, the hub is carried by the bodies it is joined to' : m.mounted !== false ? 'the hub is mounted on the ground' : 'the hub is free'}. `;
}

/** The inspector: which section shows, and the measurements while it runs. */
export class Inspector {
  /** A chip's console changed: show it, if the chip is inspected. */
  chipConsoleChanged(chip: number) {
    this.sections.chip.refreshConsole(chip);
  }

  /** A chip's ROS graph changed (or the run ended): redraw it if its inspector is open. */
  chipGraphChanged(chip: number) {
    if (!this.app.session.sim) this.render();
    else this.sections.chip.refreshGraph(chip);
  }

  /** The inspector's sliding away (set up below; it comes back when the part it shows changes). */
  panel: AutoHide | undefined;
  inspectedFor: string = '';
  /** Whether the inspector shows a selected part's settings rather than its measurements, while running. */
  inspectSettings: boolean = false;
  inspectedKey: string = '';
  /** The measurements shown now, to update every frame. */
  measureView: { kind: 'point' | 'link' | 'gear' | 'spring'; id: number; measures: Measure[]; sig: string } | null = null;

  /** The sections, by what is inspected. */
  private readonly sections: { ground: GroundSection; group: GroupSection; joint: JointSection; bar: BarSection; spring: SpringSection; gear: GearSection; chip: ChipSection; wire: WireSection };

  constructor(private readonly app: InspectorApp) {
    this.sections = {
    ground: new GroundSection(this.app, this),
    group: new GroupSection(this.app),
    joint: new JointSection(this.app, this),
    bar: new BarSection(this.app, this),
    spring: new SpringSection(this.app, this),
    gear: new GearSection(this.app, this),
    chip: new ChipSection(this.app, this),
    wire: new WireSection(this.app, this),
    };
  }

  /** Inspector rows listing a body's joins, with a picker to join it to another body. */
  joinsHtml(ref: DBodyRef, disabled: string, tag = ''): string {
    const mine = joinsOf(this.app.doc.design).filter((j) => sameBody(j.a, ref) || sameBody(j.b, ref));
    const other = (j: { a: DBodyRef; b: DBodyRef }) => (sameBody(j.a, ref) ? j.b : j.a);
    const choices: DBodyRef[] = [
      ...this.app.doc.design.links.map((l): DBodyRef => ({ kind: 'link', id: l.id })),
      ...this.app.doc.design.gears.map((g): DBodyRef => ({ kind: 'gear', id: g.id })),
      ...this.app.doc.design.gears.filter((g) => g.motor && !g.propeller).map((g): DBodyRef => ({ kind: 'motor', id: g.id })), // a propeller's motor is the propeller
    ].filter((x) => !sameBody(x, ref) && !this.app.editor.findJoin(ref, x) && !(x.id === ref.id && x.kind !== 'link' && ref.kind !== 'link')); // a motor and its own gear: that would lock it
    return `
      <div class="field"><span>One body with</span><span>${
        mine.map((j) => `${bodyName(this.app.doc.design, other(j))} <button data-unjoin${tag}="${j.id}" title="Separate these bodies" ${disabled}>×</button>`).join('<br>') || '<span class="muted">none</span>'
      }</span></div>
      ${choices.length ? `<label class="field">Join to<select id="i-join${tag}" ${disabled}><option value="">choose a body…</option>${choices.map((x) => `<option value="${x.kind}:${x.id}">${bodyName(this.app.doc.design, x)}</option>`).join('')}</select></label>` : ''}`;
  }

  bindJoinControls(ref: DBodyRef, tag = '') {
    this.app.inspectorEl.querySelectorAll<HTMLButtonElement>(`[data-unjoin${tag}]`).forEach((b) =>
      b.addEventListener('click', () => {
        this.app.doc.pushUndo();
        this.app.doc.design.joins = joinsOf(this.app.doc.design).filter((j) => j.id !== Number(b.getAttribute(`data-unjoin${tag}`)));
        this.app.designChanged();
      }),
    );
    this.app.inspectorEl.querySelector<HTMLSelectElement>(`#i-join${tag}`)?.addEventListener('change', (e) => {
      const [kind, id] = (e.target as HTMLSelectElement).value.split(':');
      const target: DBodyRef = { kind: kind === 'gear' || kind === 'motor' ? kind : 'link', id: Number(id) };
      if (id !== undefined && bodyExists(this.app.doc.design, target)) this.app.editor.toggleJoin(ref, target);
    });
  }

  /** The inspector for a PID controller: its sensor, target, gains and limit, and what it is doing. */
  renderPid(g: DGear, pc: DPid, disabled: string) {
    const lab = gearLabel(g.id);
    const q = pc.sensor?.quantity;
    const unit = QUANTITY_UNIT[q ?? 'angle'];
    const num = (id: string, label: string, value: number, title: string, dis = '') =>
      `<label class="field" title="${title}"><span>${label}</span><input id="${id}" type="number" step="any" value="${+value.toPrecision(5)}" ${dis}></label>`;
    this.app.inspectorEl.innerHTML = `
      <h4><span style="color:${pc.color}">●</span> PID controller <span class="muted">(motor M${lab} on ${gearName(this.app.doc.design, g.id)})</span></h4>
      <div class="field"><span>Sensor</span><span>${
        pc.sensor ? `${esc(quantityName(pc.sensor.quantity, pc.sensor.body, this.app.doc.design))} of ${pc.sensor.body.kind === 'point' ? `joint ${pointLabel(pc.sensor.body.id)}` : esc(bodyName(this.app.doc.design, pc.sensor.body as DBodyRef))}` : '<span class="muted">none</span>'
      } <button id="i-psensor" ${disabled}>${pc.sensor ? 'Change…' : 'Choose…'}</button></span></div>
      ${num('i-poff', `Target offset (${unit})`, pc.offset, 'The target with the lever centred, or without a lever')}
      ${
        pc.lever
          ? `<div class="field"><span>Target lever</span><span><button id="i-golever" style="color:${pc.lever.color}">lever L${lab}</button> ±${pc.lever.scale} ${unit}</span></div>`
          : `<div class="field"><span></span><span><button id="i-paddlever" ${disabled}>Add a lever for the target</button></span></div>`
      }
      ${num('i-kp', `K<sub>p</sub> (N·m per ${unit})`, pc.kp, 'Proportional gain')}
      ${num('i-ki', `K<sub>i</sub> (N·m per ${unit}·s)`, pc.ki, 'Integral gain: removes the steady error a constant load leaves')}
      ${num('i-kd', `K<sub>d</sub> (N·m·s per ${unit})`, pc.kd, 'Derivative gain: damps, acting on the rate of the measurement')}
      ${num('i-pmax', 'Max torque (N·m)', Math.abs(g.motor!.torque), "The motor's torque limit; the output stays within ±this")}
      <label class="field" title="Which way the controller pushes. Auto checks how the motor moves the quantity when it starts, and switches off if it cannot; Forward and Reverse override that."><span>Pushing direction</span><select id="i-pdir">
        <option value="auto" ${(pc.direction ?? 'auto') === 'auto' ? 'selected' : ''}>Auto${this.app.pids.detectedText(g)}</option>
        <option value="forward" ${pc.direction === 'forward' ? 'selected' : ''}>Forward: + torque raises it</option>
        <option value="reverse" ${pc.direction === 'reverse' ? 'selected' : ''}>Reverse: + torque lowers it</option>
      </select></label>
      <label class="field">Colour<input id="i-pcolor" type="color" value="${pc.color}"></label>
      <div class="field"><span>Now</span><span id="i-plive">${this.app.pids.liveText(g)}</span></div>
      <div class="field"><span></span><span><button id="i-premove" ${disabled}>Remove controller</button></span></div>
      <p class="muted">Torque u = s (K<sub>p</sub> e + K<sub>i</sub> ∫e dt − K<sub>d</sub> dy/dt), e = target − y, kept within ±max torque; the integral pauses while the output is at its limit, and the derivative acts on the measurement, so moving the target gives no kick. s = ±1 is the pushing direction: on Auto, the way the motor moves the quantity, found when it starts (off if it cannot move it there, as at a dead point); Forward and Reverse fix it. Gains, target, limit and direction can be changed while it runs.</p>`;
    const bindNum = (sel: string, apply: (v: number) => void, live?: () => void) =>
      this.app.inspectorEl.querySelector<HTMLInputElement>(sel)!.addEventListener('change', (e) => {
        const v = Number((e.target as HTMLInputElement).value);
        if (!Number.isFinite(v)) return;
        this.app.doc.pushUndo();
        apply(v);
        this.app.designChanged({ keepInspector: true });
        live?.();
        this.app.levers.render();
      });
    const tune = () => this.app.session.sim?.tuneController(g.id, { kp: pc.kp, ki: pc.ki, kd: pc.kd, target: pidTarget(pc) });
    bindNum('#i-poff', (v) => (pc.offset = v), tune);
    bindNum('#i-kp', (v) => (pc.kp = v), tune);
    bindNum('#i-ki', (v) => (pc.ki = v), tune);
    bindNum('#i-kd', (v) => (pc.kd = v), tune);
    bindNum(
      '#i-pmax',
      (v) => (g.motor!.torque = Math.max(1e-3, Math.abs(v))),
      () => this.app.session.sim && this.app.session.rebuild(), // b = max / Ω changes as well
    );
    this.app.inspectorEl.querySelector<HTMLSelectElement>('#i-pdir')!.addEventListener('change', (e) => {
      this.app.doc.pushUndo();
      pc.direction = (e.target as HTMLSelectElement).value as DPid['direction'];
      this.app.session.sim?.tuneController(g.id, { direction: pc.direction });
      this.app.designChanged({ keepInspector: true });
      const live = this.app.inspectorEl.querySelector('#i-plive');
      if (live) live.textContent = this.app.pids.liveText(g);
    });
    this.app.inspectorEl.querySelector<HTMLInputElement>('#i-pcolor')!.addEventListener('input', (e) => {
      pc.color = (e.target as HTMLInputElement).value;
      this.app.inspectorEl.querySelector<HTMLElement>('h4 span')!.style.color = pc.color;
      this.app.doc.saveSoon();
    });
    this.app.inspectorEl.querySelector('#i-psensor')!.addEventListener('click', () => this.app.pids.startPick(g.id));
    this.app.inspectorEl.querySelector('#i-golever')?.addEventListener('click', () => {
      this.app.selModel.current = { kind: 'lever', id: g.id };
      this.render();
    });
    this.app.inspectorEl.querySelector('#i-paddlever')?.addEventListener('click', () => {
      this.app.doc.pushUndo();
      pc.lever = { color: nextLeverColor(this.app.doc.design), scale: LEVER_TARGET_SCALE[q ?? 'angle'], position: 0 };
      this.app.sfx('lever');
      this.app.designChanged();
    });
    this.app.inspectorEl.querySelector('#i-premove')!.addEventListener('click', () => this.app.editor.deletePart({ kind: 'pid', id: g.id }));
  }

  /** The inspector for a propeller: its shape, mass, aerodynamics, motor and joins. */
  renderPropeller(g: DGear, disabled: string) {
    const P = g.propeller!;
    const lab = gearLabel(g.id);
    const aero = propellerAero(P);
    const m = g.motor;
    const joined = joinsOf(this.app.doc.design).some((j) => [j.a, j.b].some((r) => r.kind !== 'link' && r.id === g.id));
    const num = (id: string, label: string, value: number, step: string, title = '', dis = disabled) =>
      `<label class="field" ${title ? `title="${title}"` : ''}><span>${label}</span><input id="${id}" type="number" step="${step}" value="${+value.toPrecision(4)}" ${dis}></label>`;
    this.app.inspectorEl.innerHTML = `
      <h4>Propeller P${lab} <span class="muted">(centre ${pointLabel(g.center)})</span></h4>
      ${num('i-r', 'Radius (m)', g.radius, '0.01')}
      <label class="field">Blades<input id="i-pb" type="number" min="2" max="6" step="1" value="${P.blades}" ${disabled}></label>
      ${num('i-m', 'Mass (kg)', g.mass, '0.01')}
      <label class="field">Blade line (°)<input id="i-pa" type="number" step="5" value="${+((P.angle * 180) / Math.PI).toFixed(2)}" ${disabled}></label>
      <label class="field">Pitch<span><input id="i-ph" type="checkbox" ${aero.hand < 0 ? 'checked' : ''} ${disabled}> reversed (forward spin pushes the other way)</span></label>
      <label class="field">Braked<span><input id="i-lock" type="checkbox" ${g.locked ? 'checked' : ''} ${disabled}> blades do not spin</span></label>
      <details><summary class="muted">Aerodynamics (C<sub>T</sub> ${aero.ct}, C<sub>Q</sub> ${aero.cq}, ρ ${aero.rho})</summary>
        ${num('i-ct', 'C<sub>T</sub>', aero.ct, '0.01', 'Static thrust coefficient: T = ρ D⁴ C_T n²')}
        ${num('i-cq', 'C<sub>Q</sub>', aero.cq, '0.001', 'Torque coefficient: Q = ρ D⁵ C_Q n² (power coefficient C_P = 2π C_Q)')}
        ${num('i-j0', 'J<sub>0</sub>', aero.j0, '0.05', 'Advance ratio V/(nD) at which the thrust falls to zero (about pitch / diameter)')}
        ${num('i-ch', 'C<sub>H</sub>', aero.ch, '0.01', 'Rotor drag (H-force) coefficient: H = −ρ D³ C_H |n| v, across the axis')}
        ${num('i-rho', 'Air ρ (kg/m³)', aero.rho, '0.05')}
      </details>
      <label class="field">Motor<span><input id="i-motor" type="checkbox" ${m ? 'checked' : ''} ${disabled}> spins it</span></label>
      ${m ? propellerMotorHtml(m, lab, disabled, joined) : ''}
      ${this.joinsHtml({ kind: 'gear', id: g.id }, disabled)}
      <p class="muted">Its blades spin by φ about an axis in the plane, square to the blade line, and push along it (the arrow). It touches nothing. ${propellerHub(m, joined)}Air: thrust ρD⁴C<sub>T</sub>n² (less as it moves along its axis), torque ρD⁵C<sub>Q</sub>n² against the spin, and rotor drag across the axis.</p>`;
    this.bindJoinControls({ kind: 'gear', id: g.id });
    this.bindField('#i-r', (v) => (g.radius = Math.max(0.03, Number(v) || 0.03)));
    this.bindField('#i-pb', (v) => (P.blades = Math.min(6, Math.max(2, Math.round(Number(v) || 2)))));
    this.bindField('#i-m', (v) => (g.mass = Math.max(0.001, Number(v) || 0.001)));
    this.bindField('#i-pa', (v) => (P.angle = (((Number(v) || 0) * Math.PI) / 180)));
    const coeff = (sel: string, key: 'ct' | 'cq' | 'j0' | 'ch' | 'rho', min: number) =>
      this.bindField(sel, (v) => {
        const x = Number(v);
        if (Number.isFinite(x)) P[key] = Math.max(min, x);
      });
    coeff('#i-ct', 'ct', 0);
    coeff('#i-cq', 'cq', 0);
    coeff('#i-j0', 'j0', 0.05);
    coeff('#i-ch', 'ch', 0);
    coeff('#i-rho', 'rho', 0);
    this.app.inspectorEl.querySelector<HTMLInputElement>('#i-ph')!.addEventListener('change', (e) => {
      this.app.doc.pushUndo();
      P.hand = (e.target as HTMLInputElement).checked ? -1 : 1;
      this.app.designChanged({ keepInspector: true });
    });
    this.app.inspectorEl.querySelector<HTMLInputElement>('#i-lock')!.addEventListener('change', (e) => {
      this.app.doc.pushUndo();
      g.locked = (e.target as HTMLInputElement).checked;
      this.app.designChanged({ keepInspector: true });
    });
    this.app.inspectorEl.querySelector<HTMLInputElement>('#i-motor')!.addEventListener('change', (e) => {
      this.app.doc.pushUndo();
      this.app.sfx((e.target as HTMLInputElement).checked ? 'motorOn' : 'motorOff');
      if ((e.target as HTMLInputElement).checked) {
        g.motor = propellerMotor(this.app.doc.design.points.find((p) => p.id === g.center)?.kind === 'fixed');
        g.locked = false;
      } else delete g.motor;
      this.app.designChanged();
    });
    const motorField = (sel: string, apply: (mm: NonNullable<DGear['motor']>, v: number) => void) =>
      this.app.inspectorEl.querySelector<HTMLInputElement>(sel)?.addEventListener('change', (e) => {
        const v = Number((e.target as HTMLInputElement).value);
        if (!g.motor || !Number.isFinite(v)) return;
        this.app.doc.pushUndo();
        apply(g.motor, v);
        this.app.designChanged();
        if (this.app.session.sim) this.app.session.rebuild();
      });
    motorField('#i-torque', (mm, v) => (mm.torque = v));
    motorField('#i-rpm', (mm, v) => (mm.noLoadRpm = Math.max(0, v)));
    motorField('#i-hmass', (mm, v) => (mm.mass = Math.max(0.001, v)));
    this.app.inspectorEl.querySelector<HTMLInputElement>('#i-mounted')?.addEventListener('change', (e) => {
      if (!g.motor) return;
      this.app.doc.pushUndo();
      g.motor.mounted = (e.target as HTMLInputElement).checked;
      this.app.designChanged();
    });
    this.app.inspectorEl.querySelector('#i-golever')?.addEventListener('click', () => {
      this.app.selModel.current = { kind: 'lever', id: g.id };
      this.render();
    });
    this.app.inspectorEl.querySelector('#i-gopid')?.addEventListener('click', () => {
      this.app.selModel.current = { kind: 'pid', id: g.id };
      this.render();
    });
  }

  /** The inspector for a lever: its colour and scale, where it is set, and removing it. */
  renderLever(g: DGear, lever: NonNullable<NonNullable<DGear['motor']>['lever']>, disabled: string) {
    const lab = gearLabel(g.id);
    const m = g.motor!;
    if (m.pid?.lever === lever) {
      // a lever setting a PID controller's target
      const q = m.pid.sensor?.quantity ?? 'angle';
      this.app.inspectorEl.innerHTML = `
      <h4><span style="color:${lever.color}">●</span> Lever L${lab} <span class="muted">(target of the PID controller on motor M${lab})</span></h4>
      <label class="field">Colour<input id="i-lcolor" type="color" value="${lever.color}"></label>
      <label class="field"><span>Scale (${QUANTITY_UNIT[q]})</span><input id="i-lscale" type="number" min="0" step="any" value="${lever.scale}" title="How far full throw moves the target from its offset"></label>
      <div class="field"><span>Setting</span><span id="i-lpos">${this.app.levers.settingText(g)}</span></div>
      <div class="field"><span></span><span><button id="i-lzero">Centre it</button> <button id="i-gopid">Controller…</button> <button id="i-lremove" ${disabled}>Remove lever</button></span></div>
      <p class="muted">Drag its control at the bottom right to move the controller's target: the offset (set on the controller) plus the lever's position × scale. It works while it runs.</p>`;
      this.app.inspectorEl.querySelector('#i-gopid')!.addEventListener('click', () => {
        this.app.selModel.current = { kind: 'pid', id: g.id };
        this.render();
      });
    } else
    this.app.inspectorEl.innerHTML = `
      <h4><span style="color:${lever.color}">●</span> Lever L${lab} <span class="muted">(motor M${lab} on ${gearName(this.app.doc.design, g.id)})</span></h4>
      <label class="field">Colour<input id="i-lcolor" type="color" value="${lever.color}"></label>
      <label class="field">Scale (N·m)<input id="i-lscale" type="number" min="0.01" step="0.1" value="${lever.scale}" title="Torque at full throw"></label>
      <div class="field"><span>Setting</span><span id="i-lpos">${this.app.levers.settingText(g)}</span></div>
      <div class="field"><span></span><span><button id="i-lzero">Centre it</button> <button id="i-lremove" ${disabled}>Remove lever</button></span></div>
      <p class="muted">Drag its control at the bottom right: up for forward (anticlockwise), down for reverse; double-click it to centre. The scale is the torque at full throw, ±${lever.scale} N·m. ${
        m.noLoadRpm > 0
          ? `The top speed follows the lever too, up to ${m.noLoadRpm} rpm at full throw, and at the centre the motor brakes, as in a DC motor whose voltage the lever sets: τ = position × scale − (scale/Ω) ω.`
          : 'With no no-load speed set, the torque is the same at any speed.'
      } You can work it, and change its scale and colour, while it runs.</p>`;
    this.app.inspectorEl.querySelector<HTMLInputElement>('#i-lcolor')!.addEventListener('input', (e) => {
      lever.color = (e.target as HTMLInputElement).value;
      this.app.levers.render();
      this.app.inspectorEl.querySelector<HTMLElement>('h4 span')!.style.color = lever.color;
      this.app.doc.saveSoon();
    });
    this.app.inspectorEl.querySelector<HTMLInputElement>('#i-lscale')!.addEventListener('change', (e) => {
      const v = Number((e.target as HTMLInputElement).value);
      if (!Number.isFinite(v) || v <= 0) return;
      this.app.doc.pushUndo();
      lever.scale = v;
      this.app.designChanged({ keepInspector: true });
      if (m.pid?.lever === lever) this.app.session.sim?.tuneController(g.id, { target: pidTarget(m.pid) });
      else if (this.app.session.sim) this.app.session.rebuild(); // b = scale / Ω changes as well
      this.app.inspectorEl.querySelector('#i-lpos')!.textContent = this.app.levers.settingText(g);
      this.app.levers.render();
    });
    this.app.inspectorEl.querySelector('#i-lzero')!.addEventListener('click', () => {
      if (!this.app.session.sim) this.app.doc.pushUndo();
      this.app.levers.setPosition(g, 0);
    });
    this.app.inspectorEl.querySelector('#i-lremove')!.addEventListener('click', () => this.app.editor.deletePart({ kind: 'lever', id: g.id }));
  }

  render() {
    this.comeOut();
    this.measureView = null;
    const sel = this.app.selModel.current;
    if (sel && this.app.pins?.shown(sel)) this.renderPinned(sel);
    else this.renderPart();
    this.offerPin();
  }

  /** The selected part is pinned on the drawing: where it is. */
  private renderPinned(sel: Selection) {
    this.app.levers.render();
    this.app.inspectorEl.innerHTML = `
      <h4>Inspector</h4>
      <p class="muted">The selected part's inspector is pinned on the drawing. <button id="i-showpin">Show it</button></p>
      <p class="muted">Select another part to inspect it here; close the pinned one (×) to have it back.</p>`;
    this.app.inspectorEl.querySelector('#i-showpin')!.addEventListener('click', () => this.app.pins!.show(sel));
  }

  /** A pin beside the selected part's title, to pin its inspector on the drawing (not to be pressed while it is pinned, but away). */
  private offerPin() {
    const sel = this.app.selModel.current;
    const title = this.app.inspectorEl.querySelector('h4');
    if (!this.app.pins || !sel || !title || this.app.pins.shown(sel) || title.querySelector('.pin')) return;
    const away = this.app.pins.has(sel);
    title.insertAdjacentHTML('beforeend', pinButton(away ? PIN_AWAY : PIN_TITLE, away));
    title.querySelector('.pin')!.addEventListener('click', () => this.app.pins!.pin(sel, this.app.inspectorEl.getBoundingClientRect()));
  }

  /** The part selected: its measurements while it runs, else its settings. */
  private renderPart() {
    const part = this.measured();
    if (!part) return this.renderPanel();
    const key = `${part.kind}:${part.id}`;
    if (key !== this.inspectedKey) this.inspectSettings = false; // a new part: its measurements first
    this.inspectedKey = key;
    if (!this.inspectSettings) {
      this.app.levers.render();
      this.renderMeasure(part.kind, part.id);
      return;
    }
    this.renderPanel();
    this.app.inspectorEl.insertAdjacentHTML('afterbegin', '<div class="field"><span></span><span><button id="m-back">← Measurements</button></span></div>');
    this.app.inspectorEl.querySelector('#m-back')!.addEventListener('click', () => {
      this.inspectSettings = false;
      this.render();
    });
  }

  /** A different part (or parts) to inspect: the inspector comes out to show it. */
  private comeOut() {
    const { current, multi } = this.app.selModel;
    const showing = `${current?.kind}:${current?.id}|${multi ? partCount(multi) : 0}|${this.app.groundEd.selected ? 'ground' : ''}|${this.inspectSettings}`;
    if (showing === this.inspectedFor) return;
    this.inspectedFor = showing;
    this.panel?.show();
  }

  /** The part to measure: one selected while it runs that has quantities (a joint, bar, gear or spring). */
  private measured(): { kind: 'point' | 'link' | 'gear' | 'spring'; id: number } | null {
    const c = this.app.selModel.current;
    if (!this.app.session.sim || !c) return null;
    return c.kind === 'point' || c.kind === 'link' || c.kind === 'gear' || c.kind === 'spring' ? { kind: c.kind, id: c.id } : null;
  }

  partTitle(kind: string, id: number) {
    return kind === 'system' ? 'the whole mechanism' : kind === 'point' ? `joint ${pointLabel(id)}` : kind === 'spring' ? `spring ${springLabel(id)}` : kind === 'gear' ? gearName(this.app.doc.design, id) : bodyName(this.app.doc.design, { kind: 'link', id });
  }

  g0() {
    return (this.app.settings.gravity ? 9.81 : 0);
  }

  /** The inspector while it runs: the selected part's physical quantities, each one a button for its graph. */
  renderMeasure(kind: 'point' | 'link' | 'gear' | 'spring', id: number) {
    const forces = [...this.app.forceAnalysis.forceMeasures(kind, id), ...this.app.forceAnalysis.loadMeasures(kind, id)];
    const measures = [...measuresOf(this.app.doc.design, kind, id, this.g0()), ...forces];
    const now = this.app.forceAnalysis.now();
    const beams = kind === 'link' && now ? this.app.beamAnalysis.measures(id) : [];
    this.measureView = { kind, id, measures: [...measures, ...beams], sig: this.app.forceAnalysis.signature(kind, id) };
    const title = this.partTitle(kind, id);
    const link = kind === 'link' ? this.app.doc.design.links.find((l) => l.id === id) : undefined;
    const row = (m: Measure, beam: boolean) =>
      `<button class="m-row${beam ? ' m-beam' : ''}${this.app.graphs.isGraphed(kind, id, m.key) ? ' on' : ''}" data-key="${m.key}" title="${esc(m.name)}: ${beam ? 'click to show it along the bar, and colour the bar by its size' : 'click to graph it over time; shift-click to add it to a phase plot'}"><span class="m-sym">${m.sym}</span><span class="m-name">${esc(m.name)}</span><span class="m-val" id="m-${m.key}">–</span><span class="m-unit">${m.unit}</span></button>`;
    this.app.inspectorEl.innerHTML = `
      <h4>${esc(title[0].toUpperCase() + title.slice(1))} <span class="muted">measured</span></h4>
      <div class="m-list">${measures.map((m) => row(m, false)).join('')}</div>
      ${beams.length && link ? this.beamNote(link, beams.map((m) => row(m, true)).join('')) : ''}
      ${forces.length && now ? this.forcesNote(now) : ''}
      <p class="muted">Click a quantity to graph it over time; shift-click others (here, or on other parts) for a phase plot. ${this.app.session.running ? 'Pause to pick another part.' : 'Click another part to measure it, or empty space to let go.'} <button id="m-settings">Settings…</button></p>`;
    this.app.inspectorEl.querySelectorAll<HTMLButtonElement>('.m-row').forEach((b) => b.addEventListener('click', (e) => this.measureClicked(b, e.shiftKey, kind, id, measures)));
    this.app.inspectorEl.querySelector('#m-settings')!.addEventListener('click', () => {
      this.inspectSettings = true;
      this.render();
    });
    this.offerPin(); // (drawn again as loads come and go)
    this.updateMeasures();
  }

  /** A bar's internal forces: their rows, and what they mean (drawn in the page's style). */
  private beamNote(link: DLink, rows: string): string {
    const shades = ({ blueprint: 'blue to white', sketch: 'light grey to black' } as Record<string, string>)[this.app.bgBlock.uiInk ?? ''] ?? 'green, yellow, red';
    const { E, I } = this.app.beamAnalysis.deflect;
    return `<h5 class="m-head">Internal forces along it</h5>
      <div class="m-list">${rows}</div>
      <p class="muted m-note">Click one for its diagram along the bar, from ${esc(pointLabel(link.a))} to ${esc(pointLabel(link.b))}, with the bar coloured by its size (${shades} at the largest so far). N &gt; 0 pulls the bar apart; V and M by the beam convention with ${esc(pointLabel(link.a))} on the left (M &gt; 0 sags). Its weight, drag and inertia are spread along it. Its deflection w is from EI w″ = M, zero at its joints, with E = ${+((link.E ?? E) / 1e9).toPrecision(4)} GPa and I = ${+((link.I ?? I) * 1e8).toPrecision(4)} cm⁴ (set in its settings or the side panel).</p>`;
  }

  /** What the forces on a part are and how they were found; over-constrained, and gear friction left out, if so. */
  private forcesNote(now: NonNullable<ReturnType<ForceAnalysis['now']>>): string {
    const redundant = now.indeterminate ? ' <b>Redundant supports:</b> the mechanism is over-constrained, so how the load splits between them is not fixed by a rigid model; this is the even (minimum-norm) split.' : '';
    const gearFriction = this.app.friction.enabled && this.app.doc.design.meshes.length ? ' Gear-mesh friction is left out of the forces.' : '';
    return `<p class="muted m-note">Forces on it, drawn where they act: joint forces (purple) by inverse dynamics, Newton–Euler for every body, and its loads in their own colours (weight green, drag blue, friction red, contact brown, springs grey, motor blue, your pull red); model residual ${now.residual.toExponential(1)}.${redundant}${gearFriction}</p>`;
  }

  /** A quantity clicked: a bar's internal force shown along it (never part of a phase plot); else graphed, or added to a phase plot (shift). */
  private measureClicked(b: HTMLButtonElement, shift: boolean, kind: 'point' | 'link' | 'gear' | 'spring', id: number, measures: Measure[]) {
    if (b.classList.contains('m-beam')) return this.app.beamAnalysis.openDiagram(id, b.dataset.key!.slice(2) as BeamQ);
    const m = measures.find((x) => x.key === b.dataset.key)!;
    if (shift) this.app.graphs.addSeries(kind, id, m);
    else this.app.graphs.open(kind, id, m);
  }

  /** What changes by itself in a controller's or a lever's panel: what it is doing, where it is set. */
  live() {
    const sel = this.app.selModel.current;
    if (sel?.kind !== 'pid' && sel?.kind !== 'lever') return;
    const g = this.app.doc.design.gears.find((x) => x.id === sel.id);
    const put = (id: string, text: string) => {
      const el = this.app.inspectorEl.querySelector(id);
      if (el && el.textContent !== text) el.textContent = text;
    };
    if (sel.kind === 'pid' && g?.motor?.pid) put('#i-plive', this.app.pids.liveText(g));
    if (sel.kind === 'lever' && leverOf(g?.motor)) put('#i-lpos', this.app.levers.settingText(g!));
  }

  /** Refresh the measurements shown (every frame while running). */
  updateMeasures() {
    if (!this.app.session.sim || !this.measureView) return;
    if (this.app.forceAnalysis.signature(this.measureView.kind, this.measureView.id) !== this.measureView.sig) {
      // a load came or went (a wheel landed, the pull let go): list what acts now
      this.renderMeasure(this.measureView.kind, this.measureView.id);
      return;
    }
    const s = new StateAt(this.app.session.sim.sys, this.app.session.sim.q, this.app.session.sim.qd);
    for (const m of this.measureView.measures) this.showValue(m, s);
  }

  /** A quantity's value now in its row (its own format, else engineering units), written only if it changed. */
  private showValue(m: Measure, s: StateAt) {
    const el = this.app.inspectorEl.querySelector(`#${CSS.escape(`m-${m.key}`)}`);
    const unitEl = el?.nextElementSibling;
    if (!el || !unitEl) return;
    const v = m.value(s);
    const { num, unit } = m.fmt ? { num: m.fmt(v), unit: m.unit } : engineering(v, m.unit);
    if (el.textContent !== num) el.textContent = num;
    if (unitEl.textContent !== unit) unitEl.textContent = unit;
  }

  renderPanel() {
    const disabled = this.app.session.sim ? 'disabled' : '';
    this.app.levers.render();
    if (this.controllerPanel(disabled) || this.editingPanel()) return;
    const sel = this.app.selModel.current;
    if (sel && this.partSections[sel.kind]?.(sel.id, disabled)) return;
    this.app.inspectorEl.innerHTML = `
      <h4>Inspector</h4>
      <p class="muted">Select a joint, bar, rack, spring or gear to edit it. Press <b>Play</b> to derive Lagrange's equations and integrate them with RK4. While it runs, drag any part to pull it. Right-click for a search list of every tool, setting and example; right-drag pans, the wheel zooms.</p>`;
  }

  /** Each kind of part's section: shown if the part is there (true). */
  private readonly partSections: Partial<Record<Selection['kind'], (id: number, disabled: string) => boolean>> = {
    point: (id, d) => this.sections.joint.render(id, d),
    link: (id, d) => this.sections.bar.render(id, d),
    spring: (id, d) => this.sections.spring.render(id, d),
    gear: (id, d) => this.sections.gear.render(id, d),
    chip: (id, d) => this.sections.chip.render(id, d),
    wire: (id, d) => this.sections.wire.render(id, d),
  };

  /** A lever or a PID controller selected: its panel, if it is still there (else nothing selected). */
  private controllerPanel(disabled: string): boolean {
    const sel = this.app.selModel.current;
    if (sel?.kind !== 'lever' && sel?.kind !== 'pid') return false;
    const g = this.app.doc.design.gears.find((x) => x.id === sel.id);
    const lever = sel.kind === 'lever' ? leverOf(g?.motor)?.lever : undefined;
    if (g && lever) this.renderLever(g, lever, disabled);
    else if (sel.kind === 'pid' && g?.motor?.pid) this.renderPid(g, g.motor.pid, disabled);
    else this.app.selModel.current = null;
    return this.app.selModel.current !== null;
  }

  /** Editing with no part selected: the ground's panel if it is selected, else a group's. */
  private editingPanel(): boolean {
    if (this.app.session.sim || this.app.selModel.current) return false;
    if (this.app.groundEd.selected && this.app.doc.design.ground && this.sections.ground.render()) return true;
    const group = this.app.editor.liveGroup();
    return !!group && this.sections.group.render(group);
  }

  bindRackMeshButtons() {
    this.app.inspectorEl.querySelectorAll<HTMLButtonElement>('[data-unrack]').forEach((b) =>
      b.addEventListener('click', () => {
        this.app.doc.pushUndo();
        this.app.doc.design.rackMeshes = this.app.doc.design.rackMeshes.filter((m) => m.id !== Number(b.dataset.unrack));
        this.app.designChanged();
      }),
    );
  }

  bindField(sel: string, apply: (v: string) => void) {
    const el = this.app.inspectorEl.querySelector<HTMLInputElement | HTMLSelectElement>(sel);
    el?.addEventListener('change', () => {
      this.app.doc.pushUndo();
      apply(el.value);
      this.app.designChanged({ keepInspector: sel !== '#i-kind' });
    });
  }
}
