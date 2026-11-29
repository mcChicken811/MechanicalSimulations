/**
 * The inspector's section for a gear or wheel (a propeller has its own section): its size, teeth, mass, motor, meshes and joins.
 *
 * @module
 */
import type { Inspector, InspectorApp } from './Inspector';
import { gearLabel, pointLabel, motorTorque, sameBody, linkLabel, type DGear, nextId } from '../../mechanics/model';
import { joinsOf } from '../../tools/PartEditor';

/** A gear or wheel (a propeller has its own section): its size, teeth, mass, motor, meshes and joins. */
export class GearSection {
  constructor(
    private readonly app: InspectorApp,
    private readonly inspector: Inspector,
  ) {}

  /** Fill the inspector; false if there is nothing to show (the part has gone). */
  render(id: number, disabled: string): boolean {
    const g = this.app.doc.design.gears.find((x) => x.id === id);
    if (g?.propeller) {
      this.inspector.renderPropeller(g, disabled);
      return true;
    }
    if (g) {
      const label = (id: number) => `g${gearLabel(id)}`;
      const meshed = this.app.doc.design.meshes.filter((m) => m.a === g.id || m.b === g.id);
      const partner = (m: { a: number; b: number }) => (m.a === g.id ? m.b : m.a);
      const wheel = !!g.wheel;
      const candidates = wheel ? [] : this.app.doc.design.gears.filter((x) => x.id !== g.id && !x.wheel && !meshed.some((m) => partner(m) === x.id));
      const racked = this.app.doc.design.rackMeshes.filter((m) => m.gear === g.id);
      const rackCandidates = wheel ? [] : this.app.doc.design.links.filter((l) => l.rack && !racked.some((m) => m.rack === l.id));
      const I = 0.5 * g.mass * g.radius * g.radius;
      this.app.inspectorEl.innerHTML = `
        <h4>${wheel ? `Wheel w${gearLabel(g.id)}` : `Gear ${label(g.id)}`} <span class="muted">(centre ${pointLabel(g.center)})</span></h4>
        <label class="field">Radius (m)<input id="i-r" type="number" min="0.03" step="0.01" value="${g.radius}" ${disabled}></label>
        ${wheel ? '' : `<label class="field">Teeth<input id="i-n" type="number" min="6" max="300" step="1" value="${g.teeth}" ${disabled}></label>`}
        <label class="field">Mass (kg)<input id="i-m" type="number" min="0.01" step="0.1" value="${g.mass}" ${disabled}></label>
        <label class="field">Locked<span><input id="i-lock" type="checkbox" ${g.locked ? 'checked' : ''} ${disabled}> ${wheel ? 'braked: does not turn' : 'does not turn'}</span></label>
        <label class="field">Motor<span><input id="i-motor" type="checkbox" ${g.motor ? 'checked' : ''} ${disabled}> drives it</span></label>
        ${
          g.motor
            ? `${
                g.motor.pid
                  ? `<div class="field"><span>Torque</span><span>set by its <button id="i-gopid" style="color:${g.motor.pid.color}">PID controller</button></span></div><label class="field">Max torque (N·m)<input id="i-torque" type="number" step="0.1" value="${Math.abs(g.motor.torque)}"></label>`
                  : g.motor.lever
                  ? `<div class="field"><span>Torque</span><span>set by <button id="i-golever" style="color:${g.motor.lever.color}">lever L${gearLabel(g.id)}</button>: ${motorTorque(g.motor).toFixed(2)} N·m</span></div>`
                  : `<label class="field">Torque (N·m)<input id="i-torque" type="number" step="0.1" value="${g.motor.torque}"></label>`
              }
        <label class="field">No-load speed (rpm)<input id="i-rpm" type="number" min="0" step="10" value="${g.motor.noLoadRpm}"></label>
        <label class="field">Housing mass (kg)<input id="i-hmass" type="number" min="0.01" step="0.1" value="${g.motor.mass ?? 0.5}" ${disabled}></label>
        ${(() => {
          const joined = joinsOf(this.app.doc.design).some((j) => sameBody(j.a, { kind: 'motor', id: g.id }) || sameBody(j.b, { kind: 'motor', id: g.id }));
          return `<label class="field">Housing<span><input id="i-mounted" type="checkbox" ${g.motor.mounted !== false ? 'checked' : ''} ${disabled || joined ? 'disabled' : ''}> mounted on the ground</span></label>
        ${this.inspector.joinsHtml({ kind: 'motor', id: g.id }, disabled, 'm')}
        <p class="muted">The motor turns the gear by τ and its own housing back by −τ. ${joined ? 'Its housing is joined to other bodies, so they take the reaction.' : g.motor.mounted !== false ? 'Its housing is mounted on the ground, which takes the reaction.' : 'Its housing is free, so it spins back the other way; join it to a frame to hold it.'}</p>`;
        })()}
        <p class="muted">${g.motor.noLoadRpm > 0 ? `Torque τ − (|τ|/Ω)ω: ${g.motor.torque} N·m at rest, falling to 0 at ${g.motor.noLoadRpm} rpm turning the way it pushes, like a DC motor.` : 'A constant torque, whatever the speed.'} Positive turns the gear anticlockwise. You can change these while it runs.</p>`
            : ''
        }
        ${
          wheel
            ? ''
            : `<div class="field"><span>Meshes with</span><span>${
          [
            ...meshed.map((m) => `${label(partner(m))} <button data-unmesh="${m.id}" title="Remove this mesh" ${disabled}>×</button>`),
            ...racked.map((m) => `rack ${linkLabel(m.rack)} <button data-unrack="${m.id}" title="Remove this mesh" ${disabled}>×</button>`),
          ].join(' ') || '<span class="muted">none</span>'
        }</span></div>
        ${
          candidates.length + rackCandidates.length
            ? `<label class="field">Add mesh<select id="i-mesh" ${disabled}><option value="">choose a gear or rack…</option>${[
                ...candidates.map((x) => `<option value="g${x.id}">${label(x.id)}</option>`),
                ...rackCandidates.map((l) => `<option value="r${l.id}">rack ${linkLabel(l.id)}</option>`),
              ].join('')}</select></label>`
            : ''
        }`
        }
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
      this.app.inspectorEl.querySelector<HTMLInputElement>('#i-motor')!.addEventListener('change', (e) => {
        this.app.doc.pushUndo();
        this.app.sfx((e.target as HTMLInputElement).checked ? 'motorOn' : 'motorOff');
        if ((e.target as HTMLInputElement).checked) {
          g.motor = { torque: 1, noLoadRpm: 60, mass: 0.5, mounted: this.app.doc.design.points.find((p) => p.id === g.center)?.kind === 'fixed' };
          g.locked = false;
        } else delete g.motor;
        this.app.editor.removeOrphans(); // joins to its housing go with it
        this.app.designChanged();
      });
      // torque and speed can change while it runs: only parameters change, so the state carries over
      const motorField = (sel: string, apply: (m: NonNullable<DGear['motor']>, v: number) => void) =>
        this.app.inspectorEl.querySelector<HTMLInputElement>(sel)?.addEventListener('change', (e) => {
          const v = Number((e.target as HTMLInputElement).value);
          if (!g.motor || !Number.isFinite(v)) return true;
          this.app.doc.pushUndo();
          apply(g.motor, v);
          this.app.designChanged();
          if (this.app.session.sim) this.app.session.rebuild();
        });
      motorField('#i-torque', (m, v) => (m.torque = v));
      motorField('#i-rpm', (m, v) => (m.noLoadRpm = Math.max(0, v)));
      motorField('#i-hmass', (m, v) => (m.mass = Math.max(0.01, v)));
      this.app.inspectorEl.querySelector<HTMLInputElement>('#i-mounted')?.addEventListener('change', (e) => {
        if (!g.motor) return true;
        this.app.doc.pushUndo();
        g.motor.mounted = (e.target as HTMLInputElement).checked;
        this.app.designChanged();
      });
      if (g.motor) this.inspector.bindJoinControls({ kind: 'motor', id: g.id }, 'm');
      this.app.inspectorEl.querySelector('#i-golever')?.addEventListener('click', () => {
        this.app.selModel.current = { kind: 'lever', id: g.id };
        this.inspector.render();
      });
      this.app.inspectorEl.querySelector('#i-gopid')?.addEventListener('click', () => {
        this.app.selModel.current = { kind: 'pid', id: g.id };
        this.inspector.render();
      });
      this.app.inspectorEl.querySelectorAll<HTMLButtonElement>('[data-unmesh]').forEach((b) =>
        b.addEventListener('click', () => {
          this.app.doc.pushUndo();
          this.app.doc.design.meshes = this.app.doc.design.meshes.filter((m) => m.id !== Number(b.dataset.unmesh));
          this.app.designChanged();
        }),
      );
      this.inspector.bindRackMeshButtons();
      this.app.inspectorEl.querySelector<HTMLSelectElement>('#i-mesh')?.addEventListener('change', (e) => {
        const v = (e.target as HTMLSelectElement).value;
        const id = Number(v.slice(1));
        const rack = v[0] === 'r' && this.app.doc.design.links.find((l) => l.id === id && l.rack);
        if (rack) {
          this.app.doc.pushUndo();
          this.app.editor.addRackMesh(g.id, rack, this.app.editor.sideOfRack(rack, g));
        } else if (v[0] === 'g' && this.app.doc.design.gears.some((x) => x.id === id)) {
          this.app.doc.pushUndo();
          this.app.doc.design.meshes.push({ id: nextId(this.app.doc.design.meshes), a: g.id, b: id });
        } else return true;
        this.app.designChanged();
      });
      return true;
    }
    return false;
  }
}
