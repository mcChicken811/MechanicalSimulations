/**
 * The inspector's section for a chip: what it is on, how often its program runs, and its wires
 * (each one's name, what it reaches, its length, and while running how stretched it is).
 *
 * @module
 */
import type { Inspector, InspectorApp } from './Inspector';
import { bodyName, chipLabel, gearLabel, pointLabel, wireName, type DWire } from '../../mechanics/model';
import { esc } from '../../ui/dom';

/** What a wire reaches, in words. */
export function wireTarget(app: InspectorApp, w: DWire): string {
  const d = app.doc.design;
  const t = w.to;
  if (t.kind === 'motor') return `drives motor M${gearLabel(t.gear)}`;
  if (t.kind === 'pid') return `sets the target of the PID controller on M${gearLabel(t.gear)}`;
  return `senses ${t.body.kind === 'point' ? `joint ${pointLabel(t.body.id)}` : bodyName(d, { kind: t.body.kind, id: t.body.id })}`;
}

/** How stretched a wire is now, in words: blank while editing. */
export function stretchText(app: InspectorApp, w: DWire): string {
  const r = app.wireStretch(w.id);
  if (r === Infinity) return 'snapped';
  return Number.isFinite(r) ? `${Math.round(r * 100)}% of its length` : '';
}

/** A chip: its body, its program's rate, its wires. */
export class ChipSection {
  constructor(
    private readonly app: InspectorApp,
    private readonly inspector: Inspector,
  ) {}

  /** Fill the inspector; false if there is nothing to show (the chip has gone). */
  render(id: number, disabled: string): boolean {
    const d = this.app.doc.design;
    const c = d.chips?.find((x) => x.id === id);
    if (!c) return false;
    const wires = (d.wires ?? []).filter((w) => w.chip === id);
    const on = c.on ? bodyName(d, c.on) : 'the ground';
    this.app.inspectorEl.innerHTML = `
      <h4>Chip ${chipLabel(id)} <span class="muted">(on ${esc(on)})</span></h4>
      <label class="field">Program rate (Hz)<input id="i-rate" type="number" min="1" max="1000" step="10" value="${c.rateHz}" ${disabled}></label>
      <div class="field"><span>Program</span><span class="muted">${c.program ? esc(c.program.kind) : 'none yet'}</span></div>
      <div class="field"><span>Wires</span><span>${wires.length ? '' : '<span class="muted">none</span> '}<button id="i-wire" ${disabled}>Run a wire…</button></span></div>
      ${wires
        .map((w) => {
          const st = stretchText(this.app, w);
          return `<div class="field"><span><button data-wire="${w.id}" title="Inspect this wire">${esc(wireName(d, w))}</button></span><span>${esc(wireTarget(this.app, w))} · ${w.length} m${st ? ` · ${st}` : ''} <button data-unwire="${w.id}" title="Delete this wire" ${disabled}>×</button></span></div>`;
        })
        .join('')}
      <p class="muted">Massless: it adds nothing to the equations of motion. Its wires carry commands to motors and PID controllers and readings from parts; one stretched past its length snaps for the rest of the run.</p>`;
    this.inspector.bindField('#i-rate', (v) => (c.rateHz = Math.min(1000, Math.max(1, Math.round(Number(v)) || c.rateHz))));
    this.app.inspectorEl.querySelectorAll<HTMLButtonElement>('[data-wire]').forEach((b) =>
      b.addEventListener('click', () => {
        this.app.selModel.current = { kind: 'wire', id: Number(b.dataset.wire) };
        this.inspector.render();
      }),
    );
    this.app.inspectorEl.querySelectorAll<HTMLButtonElement>('[data-unwire]').forEach((b) =>
      b.addEventListener('click', () => {
        this.app.doc.pushUndo();
        this.app.doc.design.wires = (this.app.doc.design.wires ?? []).filter((w) => w.id !== Number(b.dataset.unwire));
        this.app.sfx('delete');
        this.app.designChanged({ keepInspector: true });
      }),
    );
    this.app.inspectorEl.querySelector('#i-wire')?.addEventListener('click', () => this.app.startWiring(id));
    return true;
  }
}
