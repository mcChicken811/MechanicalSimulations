/**
 * The inspector's section for a spring: its stiffness and rest length, and whether it pulls only.
 *
 * @module
 */
import type { Inspector, InspectorApp } from './Inspector';
import { linkLength, springLabel, pointLabel } from '../../mechanics/model';

/** A spring: its stiffness and rest length, and whether it pulls only. */
export class SpringSection {
  constructor(
    private readonly app: InspectorApp,
    private readonly inspector: Inspector,
  ) {}

  /** Fill the inspector; false if there is nothing to show (the part has gone). */
  render(id: number, disabled: string): boolean {
    const sp = this.app.doc.design.springs.find((x) => x.id === id);
    if (sp) {
      const now = this.app.session.sim ? Math.hypot(this.app.locate.pos(sp.b)[0] - this.app.locate.pos(sp.a)[0], this.app.locate.pos(sp.b)[1] - this.app.locate.pos(sp.a)[1]) : linkLength(this.app.doc.design, sp);
      this.app.inspectorEl.innerHTML = `
        <h4>Spring k${springLabel(sp.id)} <span class="muted">(${pointLabel(sp.a)}–${pointLabel(sp.b)})</span></h4>
        <label class="field">Stiffness (N/m)<input id="i-k" type="number" min="0" step="5" value="${sp.k}"></label>
        <label class="field">Rest length (m)<input id="i-rest" type="number" min="0" step="0.05" value="${sp.rest}"></label>
        <div class="field"><span>Length now</span><span>${now.toFixed(3)} m <button id="i-rest-now" title="Set the rest length to the current length" ${disabled}>Use</button></span></div>
        <label class="field">Tension only<span><input id="i-tension" type="checkbox" ${sp.tensionOnly ? 'checked' : ''}> slack when short</span></label>
        <p class="muted">Massless, no constraint. Adds V = ½k(ℓ − ℓ₀)²${sp.tensionOnly ? ' only while stretched (ℓ > ℓ₀), like a cable, ligament or tendon; drawn dashed while slack' : ''}.</p>`;
      const apply = (fn: () => void) => {
        this.app.doc.pushUndo();
        fn();
        this.app.designChanged({ keepInspector: true });
        if (this.app.session.sim) this.app.session.rebuild(); // parameters only: the coordinates and the current state carry over
      };
      this.app.inspectorEl.querySelector<HTMLInputElement>('#i-k')!.addEventListener('change', (e) =>
        apply(() => (sp.k = Math.max(0, Number((e.target as HTMLInputElement).value) || 0))),
      );
      this.app.inspectorEl.querySelector<HTMLInputElement>('#i-rest')!.addEventListener('change', (e) =>
        apply(() => (sp.rest = Math.max(0, Number((e.target as HTMLInputElement).value) || 0))),
      );
      this.app.inspectorEl.querySelector<HTMLInputElement>('#i-tension')!.addEventListener('change', (e) => {
        apply(() => {
          if ((e.target as HTMLInputElement).checked) sp.tensionOnly = true;
          else delete sp.tensionOnly;
        });
        this.inspector.render();
      });
      this.app.inspectorEl.querySelector<HTMLButtonElement>('#i-rest-now')!.addEventListener('click', () => {
        apply(() => (sp.rest = +linkLength(this.app.doc.design, sp).toFixed(4)));
        this.inspector.render();
      });
      return true;
    }
    return false;
  }
}
