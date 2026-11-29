/**
 * The inspector's section for the ground: its waypoints, restitution and friction.
 *
 * @module
 */
import type { Inspector, InspectorApp } from './Inspector';

/** The ground: its waypoints, restitution and friction. */
export class GroundSection {
  constructor(
    private readonly app: InspectorApp,
    private readonly inspector: Inspector,
  ) {}

  /** Fill the inspector; false if there is nothing to show (the part has gone). */
  render(): boolean {
    const g = this.app.doc.design.ground;
    const selected = this.app.groundEd.selected;
    if (!g || !selected) return false;
    const i = selected.waypoint !== null && selected.waypoint < g.points.length ? selected.waypoint : null;
    this.app.inspectorEl.innerHTML = `
      <h4>Ground</h4>
      <div class="field"><span>Waypoints</span><span>${g.points.length}</span></div>
      ${
        i !== null
          ? `<label class="field">Waypoint ${i + 1}: x (m)<input id="i-gx" type="number" step="0.05" value="${g.points[i][0]}"></label>
      <label class="field">Height (m)<input id="i-gy" type="number" step="0.01" value="${g.points[i][1]}"></label>
      <div class="field"><span></span><span><button id="i-gdel" ${g.points.length <= 2 ? 'disabled' : ''}>Remove waypoint</button></span></div>`
          : ''
      }
      <p class="muted">Drag a waypoint up or down. It stops where the ground would touch the machine, and the ground drops under anything you move below it. Double-click the ground to add a waypoint; Delete removes the selected one. Restitution and friction are in the settings on the left.</p>`;
    if (i !== null) {
      const commit = () => {
        this.app.groundEd.changed();
        this.inspector.render();
      };
      this.app.inspectorEl.querySelector<HTMLInputElement>('#i-gx')!.addEventListener('change', (e) => {
        const v = Number((e.target as HTMLInputElement).value);
        if (!Number.isFinite(v)) return true;
        this.app.doc.pushUndo();
        // stays between its neighbours, so the waypoints keep their order
        const lo = i > 0 ? g.points[i - 1][0] + 1e-3 : -Infinity;
        const hi = i < g.points.length - 1 ? g.points[i + 1][0] - 1e-3 : Infinity;
        g.points[i][0] = Math.min(hi, Math.max(lo, v));
        this.app.groundEd.keepGroundUnder();
        commit();
      });
      this.app.inspectorEl.querySelector<HTMLInputElement>('#i-gy')!.addEventListener('change', (e) => {
        const v = Number((e.target as HTMLInputElement).value);
        if (!Number.isFinite(v)) return true;
        this.app.doc.pushUndo();
        this.app.groundEd.setWaypointHeight(i, v);
        commit();
      });
      this.app.inspectorEl.querySelector<HTMLButtonElement>('#i-gdel')!.addEventListener('click', () => {
        if (g.points.length <= 2) return true;
        this.app.doc.pushUndo();
        g.points.splice(i, 1);
        this.app.groundEd.selected = { waypoint: null };
        commit();
      });
    }
    return true;
  }
}
