/**
 * The inspector's section for a gear or wheel (a propeller has its own section): its size, teeth, mass, motor, meshes and joins.
 *
 * @module
 */
import type { Inspector, InspectorApp } from './Inspector';
import { gearLabel, pointLabel, motorTorque, sameBody, linkLabel, type DGear, nextId } from '../../mechanics/model';
import { joinsOf } from '../../tools/PartEditor';

const label = (id: number) => `g${gearLabel(id)}`;

/** Who sets a motor's torque: its PID controller (up to a maximum), its lever, or the number given. */
export function motorTorqueHtml(m: NonNullable<DGear['motor']>, lab: string): string {
  if (m.pid) return `<div class="field"><span>Torque</span><span>set by its <button id="i-gopid" style="color:${m.pid.color}">PID controller</button></span></div><label class="field">Max torque (N·m)<input id="i-torque" type="number" step="0.1" value="${Math.abs(m.torque)}"></label>`;
  if (m.lever) return `<div class="field"><span>Torque</span><span>set by <button id="i-golever" style="color:${m.lever.color}">lever L${lab}</button>: ${motorTorque(m).toFixed(2)} N·m</span></div>`;
  return `<label class="field">Torque (N·m)<input id="i-torque" type="number" step="0.1" value="${m.torque}"></label>`;
}

/** A gear or wheel (a propeller has its own section): its size, teeth, mass, motor, meshes and joins. */
export class GearSection {
  constructor(
    private readonly app: InspectorApp,
    private readonly inspector: Inspector,
  ) {}

  /** Fill the inspector; false if there is nothing to show (the part has gone). */
  render(id: number, disabled: string): boolean {
    const g = this.app.doc.design.gears.find((x) => x.id === id);
    if (g?.propeller) this.inspector.renderPropeller(g, disabled);
    else if (g) this.renderGear(g, disabled);
    return !!g;
  }

  /** A gear or wheel: its HTML, then its controls bound. */
  private renderGear(g: DGear, disabled: string) {
    const wheel = !!g.wheel;
    const I = 0.5 * g.mass * g.radius * g.radius;
    this.app.inspectorEl.innerHTML = `
        <h4>${wheel ? `Wheel w${gearLabel(g.id)}` : `Gear ${label(g.id)}`} <span class="muted">(centre ${pointLabel(g.center)})</span></h4>
        <label class="field">Radius (m)<input id="i-r" type="number" min="0.03" step="0.01" value="${g.radius}" ${disabled}></label>
        ${wheel ? '' : `<label class="field">Teeth<input id="i-n" type="number" min="6" max="300" step="1" value="${g.teeth}" ${disabled}></label>`}
        <label class="field">Mass (kg)<input id="i-m" type="number" min="0.01" step="0.1" value="${g.mass}" ${disabled}></label>
        <label class="field">Locked<span><input id="i-lock" type="checkbox" ${g.locked ? 'checked' : ''} ${disabled}> ${wheel ? 'braked: does not turn' : 'does not turn'}</span></label>
        <label class="field">Motor<span><input id="i-motor" type="checkbox" ${g.motor ? 'checked' : ''} ${disabled}> drives it</span></label>
        ${g.motor ? this.motorHtml(g, g.motor, disabled) : ''}
        ${wheel ? '' : this.meshesHtml(g, disabled)}
        ${this.inspector.joinsHtml({ kind: 'gear', id: g.id }, disabled)}
        <p class="muted">${wheel ? 'A wheel: no teeth, so it meshes with nothing; it rolls on the ground, its tyre gripping with the ground friction. ' : ''}Uniform disk, I = ½mR² = ${I.toFixed(4)} kg·m². Bars drawn on it are pinned to it.</p>`;
    this.inspector.bindJoinControls({ kind: 'gear', id: g.id });
    this.inspector.bindField('#i-r', (v) => (g.radius = Math.max(0.03, Number(v) || 0.03)));
    if (!wheel) this.inspector.bindField('#i-n', (v) => (g.teeth = Math.min(300, Math.max(6, Math.round(Number(v) || 6)))));
    this.inspector.bindField('#i-m', (v) => (g.mass = Math.max(0.01, Number(v) || 0.01)));
    this.app.inspectorEl.querySelector<HTMLInputElement>('#i-lock')!.addEventListener('change', (e) => {
      this.app.doc.pushUndo();
      g.locked = (e.target as HTMLInputElement).checked;
      this.app.designChanged({ keepInspector: true });
    });
    this.bindMotor(g);
    this.bindMeshes(g);
  }

  /** Its motor: the torque, no-load speed, housing mass, the housing mounted or joined, and what it does. */
  private motorHtml(g: DGear, m: NonNullable<DGear['motor']>, disabled: string): string {
    const joined = joinsOf(this.app.doc.design).some((j) => sameBody(j.a, { kind: 'motor', id: g.id }) || sameBody(j.b, { kind: 'motor', id: g.id }));
    const reaction = joined ? 'Its housing is joined to other bodies, so they take the reaction.' : m.mounted !== false ? 'Its housing is mounted on the ground, which takes the reaction.' : 'Its housing is free, so it spins back the other way; join it to a frame to hold it.';
    const law = m.noLoadRpm > 0 ? `Torque τ − (|τ|/Ω)ω: ${m.torque} N·m at rest, falling to 0 at ${m.noLoadRpm} rpm turning the way it pushes, like a DC motor.` : 'A constant torque, whatever the speed.';
    return `${motorTorqueHtml(m, gearLabel(g.id))}
        <label class="field">No-load speed (rpm)<input id="i-rpm" type="number" min="0" step="10" value="${m.noLoadRpm}"></label>
        <label class="field">Housing mass (kg)<input id="i-hmass" type="number" min="0.01" step="0.1" value="${m.mass ?? 0.5}" ${disabled}></label>
        <label class="field">Housing<span><input id="i-mounted" type="checkbox" ${m.mounted !== false ? 'checked' : ''} ${disabled || joined ? 'disabled' : ''}> mounted on the ground</span></label>
        ${this.inspector.joinsHtml({ kind: 'motor', id: g.id }, disabled, 'm')}
        <p class="muted">The motor turns the gear by τ and its own housing back by −τ. ${reaction}</p>
        <p class="muted">${law} Positive turns the gear anticlockwise. You can change these while it runs.</p>`;
  }

  /** What it meshes with (each removable), and the gears and racks it could mesh with. */
  private meshesHtml(g: DGear, disabled: string): string {
    const d = this.app.doc.design;
    const meshed = d.meshes.filter((m) => m.a === g.id || m.b === g.id);
    const partner = (m: { a: number; b: number }) => (m.a === g.id ? m.b : m.a);
    const candidates = d.gears.filter((x) => x.id !== g.id && !x.wheel && !meshed.some((m) => partner(m) === x.id));
    const racked = d.rackMeshes.filter((m) => m.gear === g.id);
    const rackCandidates = d.links.filter((l) => l.rack && !racked.some((m) => m.rack === l.id));
    const current = [
      ...meshed.map((m) => `${label(partner(m))} <button data-unmesh="${m.id}" title="Remove this mesh" ${disabled}>×</button>`),
      ...racked.map((m) => `rack ${linkLabel(m.rack)} <button data-unrack="${m.id}" title="Remove this mesh" ${disabled}>×</button>`),
    ];
    const choices = [...candidates.map((x) => `<option value="g${x.id}">${label(x.id)}</option>`), ...rackCandidates.map((l) => `<option value="r${l.id}">rack ${linkLabel(l.id)}</option>`)];
    return `<div class="field"><span>Meshes with</span><span>${current.join(' ') || '<span class="muted">none</span>'}</span></div>
        ${choices.length ? `<label class="field">Add mesh<select id="i-mesh" ${disabled}><option value="">choose a gear or rack…</option>${choices.join('')}</select></label>` : ''}`;
  }

  /** The motor's controls: on or off, its numbers (which can change while it runs: only parameters change, so the state carries over), its housing, its lever or controller. */
  private bindMotor(g: DGear) {
    const el = this.app.inspectorEl;
    el.querySelector<HTMLInputElement>('#i-motor')!.addEventListener('change', (e) => this.motorSwitched(g, (e.target as HTMLInputElement).checked));
    const motorField = (sel: string, apply: (m: NonNullable<DGear['motor']>, v: number) => void) =>
      el.querySelector<HTMLInputElement>(sel)?.addEventListener('change', (e) => {
        const v = Number((e.target as HTMLInputElement).value);
        if (!g.motor || !Number.isFinite(v)) return;
        this.app.doc.pushUndo();
        apply(g.motor, v);
        this.app.designChanged();
        if (this.app.session.sim) this.app.session.rebuild();
      });
    motorField('#i-torque', (m, v) => (m.torque = v));
    motorField('#i-rpm', (m, v) => (m.noLoadRpm = Math.max(0, v)));
    motorField('#i-hmass', (m, v) => (m.mass = Math.max(0.01, v)));
    el.querySelector<HTMLInputElement>('#i-mounted')?.addEventListener('change', (e) => {
      if (!g.motor) return;
      this.app.doc.pushUndo();
      g.motor.mounted = (e.target as HTMLInputElement).checked;
      this.app.designChanged();
    });
    if (g.motor) this.inspector.bindJoinControls({ kind: 'motor', id: g.id }, 'm');
    for (const kind of ['lever', 'pid'] as const)
      el.querySelector(`#i-go${kind}`)?.addEventListener('click', () => {
        this.app.selModel.current = { kind, id: g.id };
        this.inspector.render();
      });
  }

  /** A motor put on (its housing mounted if the gear's centre is fixed; unlocked) or taken off, with joins to its housing. */
  private motorSwitched(g: DGear, on: boolean) {
    this.app.doc.pushUndo();
    this.app.sfx(on ? 'motorOn' : 'motorOff');
    if (on) {
      g.motor = { torque: 1, noLoadRpm: 60, mass: 0.5, mounted: this.app.doc.design.points.find((p) => p.id === g.center)?.kind === 'fixed' };
      g.locked = false;
    } else delete g.motor;
    this.app.editor.removeOrphans(); // joins to its housing go with it
    this.app.designChanged();
  }

  /** Meshes removed, and added with a gear or a rack. */
  private bindMeshes(g: DGear) {
    this.app.inspectorEl.querySelectorAll<HTMLButtonElement>('[data-unmesh]').forEach((b) =>
      b.addEventListener('click', () => {
        this.app.doc.pushUndo();
        this.app.doc.design.meshes = this.app.doc.design.meshes.filter((m) => m.id !== Number(b.dataset.unmesh));
        this.app.designChanged();
      }),
    );
    this.inspector.bindRackMeshButtons();
    this.app.inspectorEl.querySelector<HTMLSelectElement>('#i-mesh')?.addEventListener('change', (e) => this.meshWith(g, (e.target as HTMLSelectElement).value));
  }

  /** A mesh added with the gear (gN) or rack (rN) chosen. */
  private meshWith(g: DGear, v: string) {
    const d = this.app.doc.design;
    const id = Number(v.slice(1));
    const rack = v[0] === 'r' && d.links.find((l) => l.id === id && l.rack);
    if (rack) {
      this.app.doc.pushUndo();
      this.app.editor.addRackMesh(g.id, rack, this.app.editor.sideOfRack(rack, g));
    } else if (v[0] === 'g' && d.gears.some((x) => x.id === id)) {
      this.app.doc.pushUndo();
      d.meshes.push({ id: nextId(d.meshes), a: g.id, b: id });
    } else return;
    this.app.designChanged();
  }
}
