/**
 * The inspector's section for a bar or rack: its mass, length, stiffness for deflection, teeth, meshes and joins.
 *
 * @module
 */
import type { Inspector, InspectorApp } from './Inspector';
import { linkLabel, pointLabel, linkLength, gearLabel, type DLink } from '../../mechanics/model';

/** A bar or rack: its mass, length, stiffness for deflection, teeth, meshes and joins. */
export class BarSection {
  constructor(
    private readonly app: InspectorApp,
    private readonly inspector: Inspector,
  ) {}

  /** Fill the inspector; false if there is nothing to show (the part has gone). */
  render(id: number, disabled: string): boolean {
    const l = this.app.doc.design.links.find((x) => x.id === id);
    if (!l) return false;
    this.app.inspectorEl.innerHTML = `
        <h4>${l.rack ? 'Rack' : 'Bar'} ${linkLabel(l.id)} <span class="muted">(${pointLabel(l.a)}–${pointLabel(l.b)})</span></h4>
        <label class="field">Mass (kg)<input id="i-mass" type="number" min="0.01" step="0.1" value="${l.mass}" ${disabled}></label>
        <div class="field"><span>Length</span><span>${linkLength(this.app.doc.design, l).toFixed(3)} m</span></div>
        ${l.rack ? '' : this.stiffnessHtml(l)}
        ${this.inspector.joinsHtml({ kind: 'link', id: l.id }, disabled)}
        <label class="field">Toothed<span><input id="i-rack" type="checkbox" ${l.rack ? 'checked' : ''} ${disabled}> rack</span></label>
        ${l.rack ? this.rackHtml(l, disabled) : '<p class="muted">Uniform rigid bar, I = mL²/12 about its centre.</p>'}`;
    this.inspector.bindField('#i-mass', (v) => (l.mass = Math.max(0.01, Number(v) || 0.01)));
    this.bindStiffness(l);
    this.bindRack(l);
    this.inspector.bindJoinControls({ kind: 'link', id: l.id });
    return true;
  }

  /** Its E and I for drawing how it bends (empty: the side panel's). */
  private stiffnessHtml(l: DLink): string {
    const { E, I } = this.app.beamAnalysis.deflect;
    return `<label class="field" title="Young's modulus, for drawing how it bends (Draw deflection); empty: the side panel's ${+(E / 1e9).toPrecision(6)} GPa">E (GPa)<input id="i-E" type="number" min="0" step="1" placeholder="${+(E / 1e9).toPrecision(6)}" value="${l.E !== undefined ? +(l.E / 1e9).toPrecision(6) : ''}"></label>
        <label class="field" title="Second moment of area of its section, for drawing how it bends; empty: the side panel's ${+(I * 1e8).toPrecision(6)} cm⁴">I (cm⁴)<input id="i-I" type="number" min="0" step="0.01" placeholder="${+(I * 1e8).toPrecision(6)}" value="${l.I !== undefined ? +(l.I * 1e8).toPrecision(6) : ''}"></label>`;
  }

  /** A rack's teeth side, what it meshes with (each removable), the gears it could mesh with. */
  private rackHtml(l: DLink, disabled: string): string {
    const d = this.app.doc.design;
    const meshed = d.rackMeshes.filter((m) => m.rack === l.id);
    const candidates = d.gears.filter((g) => !g.wheel && !meshed.some((m) => m.gear === g.id));
    const [a, b] = [pointLabel(l.a), pointLabel(l.b)];
    return `<label class="field">Teeth side<select id="i-side" ${disabled}><option value="1" ${l.rack === 1 ? 'selected' : ''}>left of ${a}→${b}</option><option value="-1" ${l.rack === -1 ? 'selected' : ''}>right of ${a}→${b}</option></select></label>
        <div class="field"><span>Meshes with</span><span>${
          meshed.map((m) => `g${gearLabel(m.gear)} <button data-unrack="${m.id}" title="Remove this mesh" ${disabled}>×</button>`).join(' ') || '<span class="muted">none</span>'
        }</span></div>
        ${candidates.length ? `<label class="field">Add mesh<select id="i-rmesh" ${disabled}><option value="">choose a gear…</option>${candidates.map((g) => `<option value="${g.id}">g${gearLabel(g.id)}</option>`).join('')}</select></label>` : ''}
        <p class="muted">A toothed bar, I = mL²/12. Its pitch line runs through ${a} and ${b}; a meshing gear rolls along it, turning rotation into sliding. Lock its joints on rails to make it slide.</p>`;
  }

  /** E and I only change how it is drawn bent: editable while it runs, no new equations. */
  private bindStiffness(l: DLink) {
    for (const [sel, key, unit] of [['#i-E', 'E', 1e9], ['#i-I', 'I', 1e-8]] as const)
      this.app.inspectorEl.querySelector<HTMLInputElement>(sel)?.addEventListener('change', (e) => {
        const v = parseFloat((e.target as HTMLInputElement).value);
        this.app.doc.pushUndo();
        if (Number.isFinite(v) && v > 0) l[key] = v * unit;
        else delete l[key];
        this.app.doc.save();
        this.app.beamAnalysis.cache.clear();
      });
  }

  /** Toothed or not (its meshes going with its teeth), the side, meshes removed and added. */
  private bindRack(l: DLink) {
    this.app.inspectorEl.querySelector<HTMLInputElement>('#i-rack')!.addEventListener('change', (e) => {
      this.app.doc.pushUndo();
      if ((e.target as HTMLInputElement).checked) l.rack = 1;
      else {
        delete l.rack;
        this.app.doc.design.rackMeshes = this.app.doc.design.rackMeshes.filter((m) => m.rack !== l.id);
      }
      this.app.designChanged();
    });
    this.inspector.bindField('#i-side', (v) => (l.rack = v === '-1' ? -1 : 1));
    this.inspector.bindRackMeshButtons();
    this.app.inspectorEl.querySelector<HTMLSelectElement>('#i-rmesh')?.addEventListener('change', (e) => {
      const g = this.app.doc.design.gears.find((x) => x.id === Number((e.target as HTMLSelectElement).value));
      if (!g) return;
      this.app.doc.pushUndo();
      this.app.editor.addRackMesh(g.id, l, this.app.editor.sideOfRack(l, g));
      this.app.designChanged();
    });
  }
}
