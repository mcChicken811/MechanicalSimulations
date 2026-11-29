/**
 * The inspector's section for a joint: its position and mass, and how it is held (pin, rail, ends of a rail).
 *
 * @module
 */
import type { Inspector, InspectorApp } from './Inspector';
import { railOf, gearName, bodyName, pointLabel, type Design, type DPoint } from '../../mechanics/model';

/** How a joint is held: pinned to the ground, on a gear or a body, on a rail, or free. */
function holding(d: Design, p: DPoint): string {
  if (p.kind === 'fixed') return 'pinned to the ground';
  if (p.gear !== undefined) return `pinned on ${gearName(d, p.gear)}`;
  if (p.pin) return `pinned on ${bodyName(d, p.pin)}`;
  const rail = railOf(p);
  if (rail) return `slides on a rail on ${rail.on ? bodyName(d, rail.on) : 'the ground'}`;
  return 'free';
}

/** A rail's stops: how far it travels each way, and the stops' restitution if there are any. */
function stopsHtml(p: DPoint, disabled: string): string {
  const range = p.slide?.range;
  return `<label class="field">Range from (m)<input id="i-rmin" type="number" step="0.05" max="0" placeholder="no stop" value="${range?.min ?? ''}" ${disabled}></label>
        <label class="field">Range to (m)<input id="i-rmax" type="number" step="0.05" min="0" placeholder="no stop" value="${range?.max ?? ''}" ${disabled}></label>
        ${range ? `<label class="field">Stop restitution<input id="i-rest-stop" type="number" min="0" max="1" step="0.05" value="${range.restitution}" ${disabled}></label>` : ''}
        <p class="muted">Travel along the rail from where the joint was drawn; past an end it hits a stop, as it would the ground. Leave blank for no stop.</p>`;
}

type StopKey = 'min' | 'max' | 'restitution';
type Stops = NonNullable<NonNullable<DPoint['slide']>['range']>;

/** One of a rail's stops set: an end (blank: none; the low end at or below 0, the high at or above), or their restitution (0…1, 0.2 if blank). */
export function setStop(range: Stops, key: StopKey, v: number | null) {
  if (key === 'restitution') range.restitution = Math.min(1, Math.max(0, v ?? 0.2));
  else if (v === null) range[key] = null;
  else if (Number.isFinite(v)) range[key] = key === 'min' ? Math.min(0, v) : Math.max(0, v);
}

/** A joint's rail stop set from a field's text (an ordinary rail from then on); no stops at either end: none. */
export function setStops(p: DPoint, key: StopKey, raw: string) {
  const r = railOf(p);
  if (!r) return;
  p.kind = 'free';
  p.slide = { ...r };
  const range = p.slide.range ?? { min: null, max: null, restitution: 0.2 };
  setStop(range, key, raw.trim() === '' ? null : Number(raw));
  if (range.min === null && range.max === null) delete p.slide.range;
  else p.slide.range = range;
}

/** A joint: its position and mass, and how it is held (pin, rail, ends of a rail). */
export class JointSection {
  constructor(
    private readonly app: InspectorApp,
    private readonly inspector: Inspector,
  ) {}

  /** Fill the inspector; false if there is nothing to show (the part has gone). */
  render(id: number, disabled: string): boolean {
    const p = this.app.doc.design.points.find((pt) => pt.id === id);
    if (!p) return false;
    const rail = railOf(p);
    const fold = (a: number) => +((((a % 180) + 180) % 180).toFixed(2));
    const what = holding(this.app.doc.design, p);
    this.app.inspectorEl.innerHTML = `
        <h4>Joint ${pointLabel(p.id)}</h4>
        <div class="field"><span>Constraint</span><span>${what}${what !== 'free' ? ` <button id="i-free" ${disabled}>Free</button>` : ''}</span></div>
        ${rail ? `<label class="field">Rail angle (°)<input id="i-rail" type="number" step="5" value="${fold(rail.angle)}" ${disabled}></label>` : ''}
        ${rail ? stopsHtml(p, disabled) : ''}
        ${what === 'free' ? '<p class="muted">Use <b>Pin</b> (F) to pin it to the ground or onto a body, or <b>Slider</b> (X) to put it on a rail.</p>' : ''}
        <label class="field">Point mass (kg)<input id="i-mass" type="number" min="0" step="0.1" value="${p.mass}" ${disabled}></label>
        <label class="field">x (m)<input id="i-x" type="number" step="0.1" value="${+p.x.toFixed(4)}" ${disabled}></label>
        <label class="field">y (m)<input id="i-y" type="number" step="0.1" value="${+p.y.toFixed(4)}" ${disabled}></label>
        `;
    this.app.inspectorEl.querySelector('#i-free')?.addEventListener('click', () => this.app.constrainTool.freeJoint(p.id));
    const setRange = (key: StopKey, v: string) => void setStops(p, key, v);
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
}
