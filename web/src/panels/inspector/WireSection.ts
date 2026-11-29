/**
 * The inspector's section for a wire: its name among its chip's topics, what it reaches, its
 * length, and how far apart its ends are now.
 *
 * @module
 */
import { anchorAt, chipAnchor, wireEndAnchor } from '../../mechanics/chips/anchors';
import { chipLabel, wireName } from '../../mechanics/model';
import { esc } from '../../ui/dom';
import { stretchText, wireTarget } from './ChipSection';
import type { Inspector, InspectorApp } from './Inspector';

/** A ROS name: a letter, then letters, digits and underscores. */
const ROS_NAME = /^[a-z][a-z0-9_]*$/;

/** A wire: its name, its length, its ends. */
export class WireSection {
  constructor(
    private readonly app: InspectorApp,
    private readonly inspector: Inspector,
  ) {}

  /** Fill the inspector; false if there is nothing to show (the wire has gone). */
  render(id: number, disabled: string): boolean {
    const d = this.app.doc.design;
    const w = d.wires?.find((x) => x.id === id);
    const chip = w && d.chips?.find((c) => c.id === w.chip);
    if (!w || !chip) return false;
    const [a, b] = [chipAnchor(d, chip), wireEndAnchor(d, w)];
    const apart = a && b ? (([p, q]) => Math.hypot(q[0] - p[0], q[1] - p[1]))([anchorAt(a, this.app.locate.pose), anchorAt(b, this.app.locate.pose)]) : NaN;
    const st = stretchText(this.app, w);
    this.app.inspectorEl.innerHTML = `
      <h4>Wire ${esc(wireName(d, w))} <span class="muted">(chip ${chipLabel(chip.id)})</span></h4>
      <div class="field"><span>It</span><span>${esc(wireTarget(this.app, w))}</span></div>
      <label class="field">Name<input id="i-wname" type="text" value="${esc(wireName(d, w))}" spellcheck="false" ${disabled}></label>
      <label class="field">Length (m)<input id="i-wlen" type="number" min="0.01" step="0.5" value="${w.length}" ${disabled}></label>
      <div class="field"><span>Ends apart now</span><span>${Number.isFinite(apart) ? `${apart.toFixed(3)} m` : '—'}${st ? ` (${st})` : ''}</span></div>
      <div class="field"><span></span><span><button id="i-wchip">Chip ${chipLabel(chip.id)}</button> <button id="i-wdel" ${disabled}>Delete wire</button></span></div>
      <p class="muted">Its name is its topics' name in the chip's program (letters, digits and underscores). It snaps if the motion stretches it past its length; from then on nothing passes along it until Reset.</p>`;
    this.inspector.bindField('#i-wlen', (v) => (w.length = Math.max(0.01, Number(v) || w.length)));
    this.app.inspectorEl.querySelector<HTMLInputElement>('#i-wname')!.addEventListener('change', (e) => {
      const v = (e.target as HTMLInputElement).value.trim().toLowerCase();
      if (!ROS_NAME.test(v)) {
        this.app.messages.notify('A wire name starts with a letter, then letters, digits and underscores (as ROS topic names do).');
        this.inspector.render();
        return;
      }
      if ((d.wires ?? []).some((x) => x.chip === w.chip && x.id !== w.id && wireName(d, x) === v)) {
        this.app.messages.notify(`Chip ${chipLabel(chip.id)} already has a wire named ${v}.`);
        this.inspector.render();
        return;
      }
      this.app.doc.pushUndo();
      w.name = v;
      this.app.designChanged({ keepInspector: true });
    });
    this.app.inspectorEl.querySelector('#i-wchip')!.addEventListener('click', () => {
      this.app.selModel.current = { kind: 'chip', id: chip.id };
      this.inspector.render();
    });
    this.app.inspectorEl.querySelector('#i-wdel')?.addEventListener('click', () => this.app.editor.deletePart({ kind: 'wire', id }));
    return true;
  }
}
