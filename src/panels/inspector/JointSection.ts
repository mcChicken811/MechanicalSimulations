/**
 * The inspector's section for a joint: its position and mass, and how it is held (pin, rail, ends of a rail).
 *
 * @module
 */
import type { Inspector, InspectorApp } from './Inspector';
import { railOf, gearName, bodyName, pointLabel } from '../../mechanics/model';

/** A joint: its position and mass, and how it is held (pin, rail, ends of a rail). */
export class JointSection {
  constructor(
    private readonly app: InspectorApp,
    private readonly inspector: Inspector,
  ) {}

  /** Fill the inspector; false if there is nothing to show (the part has gone). */
  render(id: number, disabled: string): boolean {
    const p = this.app.doc.design.points.find((pt) => pt.id === id);
    if (p) {
      const rail = railOf(p);
      const fold = (a: number) => +((((a % 180) + 180) % 180).toFixed(2));
      const what =
        p.kind === 'fixed'
          ? 'pinned to the ground'
          : p.gear !== undefined
            ? `pinned on ${gearName(this.app.doc.design, p.gear)}`
            : p.pin
              ? `pinned on ${bodyName(this.app.doc.design, p.pin)}`
              : rail
                ? `slides on a rail on ${rail.on ? bodyName(this.app.doc.design, rail.on) : 'the ground'}`
                : 'free';
      this.app.inspectorEl.innerHTML = `
        <h4>Joint ${pointLabel(p.id)}</h4>
        <div class="field"><span>Constraint</span><span>${what}${what !== 'free' ? ` <button id="i-free" ${disabled}>Free</button>` : ''}</span></div>
        ${rail ? `<label class="field">Rail angle (°)<input id="i-rail" type="number" step="5" value="${fold(rail.angle)}" ${disabled}></label>` : ''}
        ${
          rail
            ? `<label class="field">Range from (m)<input id="i-rmin" type="number" step="0.05" max="0" placeholder="no stop" value="${p.slide?.range?.min ?? ''}" ${disabled}></label>
        <label class="field">Range to (m)<input id="i-rmax" type="number" step="0.05" min="0" placeholder="no stop" value="${p.slide?.range?.max ?? ''}" ${disabled}></label>
        ${p.slide?.range ? `<label class="field">Stop restitution<input id="i-rest-stop" type="number" min="0" max="1" step="0.05" value="${p.slide.range.restitution}" ${disabled}></label>` : ''}
        <p class="muted">Travel along the rail from where the joint was drawn; past an end it hits a stop, as it would the ground. Leave blank for no stop.</p>`
            : ''
        }
        ${what === 'free' ? '<p class="muted">Use <b>Pin</b> (F) to pin it to the ground or onto a body, or <b>Slider</b> (X) to put it on a rail.</p>' : ''}
        <label class="field">Point mass (kg)<input id="i-mass" type="number" min="0" step="0.1" value="${p.mass}" ${disabled}></label>
        <label class="field">x (m)<input id="i-x" type="number" step="0.1" value="${+p.x.toFixed(4)}" ${disabled}></label>
        <label class="field">y (m)<input id="i-y" type="number" step="0.1" value="${+p.y.toFixed(4)}" ${disabled}></label>
        `;
      this.app.inspectorEl.querySelector('#i-free')?.addEventListener('click', () => this.app.constrainTool.freeJoint(p.id));
      const setRange = (key: 'min' | 'max' | 'restitution', raw: string) => {
        const r = railOf(p);
        if (!r) return true;
        p.kind = 'free';
        p.slide = { ...r };
        const range = p.slide.range ?? { min: null, max: null, restitution: 0.2 };
        const v = raw.trim() === '' ? null : Number(raw);
        if (key === 'restitution') range.restitution = Math.min(1, Math.max(0, v ?? 0.2));
        else if (v === null || Number.isFinite(v)) range[key] = v === null ? null : key === 'min' ? Math.min(0, v) : Math.max(0, v);
        if (range.min === null && range.max === null) delete p.slide.range;
        else p.slide.range = range;
      };
      this.inspector.bindField('#i-rmin', (v) => setRange('min', v));
      this.inspector.bindField('#i-rmax', (v) => setRange('max', v));
      this.inspector.bindField('#i-rest-stop', (v) => setRange('restitution', v));
      this.inspector.bindField('#i-rail', (v) => {
        const r = railOf(p);
        if (!r || !Number.isFinite(Number(v))) return true;
        p.kind = 'free'; // a lockX / lockY rail becomes an ordinary ground rail at the new angle
        p.slide = { ...r, angle: Number(v) };
      });
      this.inspector.bindField('#i-mass', (v) => (p.mass = Math.max(0, Number(v) || 0)));
      this.inspector.bindField('#i-x', (v) => (p.x = Number(v) || 0));
      this.inspector.bindField('#i-y', (v) => (p.y = Number(v) || 0));
      return true;
    }
    return false;
  }
}
