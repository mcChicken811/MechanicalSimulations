/**
 * The inspector's section for parts chosen together: what they are, and what can be done with them.
 *
 * @module
 */
import type { InspectorApp } from './Inspector';
import { type PartSet, partCount } from '../../mechanics/fragment';

/** Parts chosen together: what they are, and what can be done with them. */
export class GroupSection {
  constructor(private readonly app: InspectorApp) {}

  /** Fill the inspector; false if there is nothing to show (the part has gone). */
  render(group: PartSet): boolean {
    const n = partCount(group);
    const rows = (
      [
        ['Joints', group.points.size],
        ['Bars and racks', group.links.size],
        ['Springs', group.springs.size],
        ['Gears', group.gears.size],
      ] as const
    )
      .filter(([, k]) => k)
      .map(([name, k]) => `<div class="field"><span>${name}</span><span>${k}</span></div>`)
      .join('');
    this.app.inspectorEl.innerHTML = `
      <h4>${n} parts selected</h4>
      ${rows}
      <div class="field"><span></span> <span><button id="i-dup" title="Ctrl/⌘+D: the copy follows the cursor until you click to place it">Duplicate</button> <button id="i-copy">Copy</button> <button id="i-paste" ${this.app.selModel.clipboard ? '' : 'disabled'}>Paste</button> <button id="i-delete">Delete</button></span></div>
      <p class="muted">Drag any selected part to move them together. Ctrl/⌘+D duplicates them: the copy follows the cursor as an outline until you click to place it (Esc cancels). Ctrl/⌘+C copies them and Ctrl/⌘+V pastes a copy at the cursor, keeping the constraints among the copied parts (pins, rails, meshes, joins). Ctrl/⌘+X cuts, Delete removes, Esc deselects.</p>`;
    this.app.inspectorEl.querySelector('#i-copy')!.addEventListener('click', this.app.editor.copy.bind(this.app.editor));
    this.app.inspectorEl.querySelector('#i-dup')!.addEventListener('click', () => this.app.duplicator.start());
    this.app.inspectorEl.querySelector('#i-paste')!.addEventListener('click', this.app.editor.paste.bind(this.app.editor));
    this.app.inspectorEl.querySelector('#i-delete')!.addEventListener('click', () => this.app.editor.deleteParts(group));
    return true;
  }
}
