/**
 * The right-click search list's entries (the list itself is ui/palette.ts): everything in the side
 * panel as it is now (tools, Play, every setting and switch, sliders and number boxes, the
 * background, the integrator, the examples), and on a part its own entries, while editing and
 * while running.
 *
 * @module
 */
import type { BeamAnalysis } from '../app/BeamAnalysis';
import type { ForceAnalysis } from '../app/ForceAnalysis';
import type { PartSet } from '../mechanics/fragment';
import type { MaterialPoint, PoseEditor } from '../mechanics/initial';
import type { DDimension, Design } from '../mechanics/model';
import type { Simulator } from '../mechanics/simulate';
import type { MeshTarget, ToolName } from '../tools/types';
import { type Command, Palette } from '../ui/palette';
import { type Selection, toWorld, type Vec, type View } from '../render/render';
import { PartCommands } from './partCommands';
import { $ } from '../ui/dom';
import type { GraphPanels } from './graphs/GraphPanels';
import type { Follower } from '../app/Follower';
import { inSide } from './side/sideBlocks';
import type { CommandRegistry } from './CommandRegistry';

/** Set a side-panel control as if worked by hand: 'input' as it moves, 'change' when done. */
export const drive = (input: HTMLInputElement, v: string, done: boolean, events: ('input' | 'change')[]) => {
  input.value = v;
  for (const ev of events) if (ev === 'input' || done) input.dispatchEvent(new Event(ev, { bubbles: true }));
};

export const textOf = (el: Element | null) => (el?.textContent ?? '').replace(/\s+/g, ' ').trim();

/** Whether a control can be used now: not disabled, not inside something hidden. */
export const usable = (el: HTMLElement) => !(el as HTMLInputElement).disabled && !el.closest('[hidden]');

/** What the right-click list reads, changes and runs in the rest of the app. */
export interface CommandPaletteApp {
  readonly registry: CommandRegistry;
  readonly STORAGE_KEY: string;
  readonly beamAnalysis: BeamAnalysis;
  readonly canvas: HTMLCanvasElement;
  readonly deleteSelection: (sel: Selection | null) => void;
  readonly design: Design;
  readonly designChanged: (opts?: { keepInspector?: boolean; }) => void;
  readonly drawing: { kind: 'bar' | 'rack' | 'spring' | 'gear' | 'wheel' | 'propeller'; mesh: MeshTarget | null; fromId: number | null; from: Vec; to: Vec; toId: number | null; downAt: Vec; clickMode: boolean } | null;
  readonly duplicating: { frag: Design; centre: Vec; label?: string } | null;
  readonly follower: Follower;
  readonly forceAnalysis: ForceAnalysis;
  readonly g0: () => 0 | 9.81;
  readonly graphs: GraphPanels;
  readonly hitTest: (w: Vec) => Selection | null;
  readonly ic: { ed: PoseEditor; mp: MaterialPoint; k: number; rate: boolean; label: string; readout: string } | null;
  inspectSettings: boolean;
  multi: PartSet | null;
  panning: { last: Vec; start: Vec; right: boolean; moved: boolean } | null;
  readonly partTitle: (kind: string, id: number) => string;
  readonly persistable: () => Design;
  readonly pos: (id: number) => Vec;
  readonly pushUndo: () => void;
  readonly renderInspector: () => void;
  selection: Selection | null;
  readonly selectionExists: (s: Selection) => boolean;
  readonly setTool: (t: ToolName) => void;
  readonly sim: Simulator | null;
  readonly startDuplicate: () => boolean;
  readonly toggleDimension: (hit: { kind: DDimension["kind"]; id: number; }) => void;
  readonly tool: ToolName;
  readonly toolButtons: HTMLButtonElement[];
  readonly toolClick: (w: Vec, sp: Vec) => void;
  readonly view: View;
}

/** The part whose entries a hit on a lever or a PID controller gives: its gear. */
const ownPart = (hit: Selection): Selection => (hit.kind === 'lever' || hit.kind === 'pid' ? { kind: 'gear', id: hit.id } : hit);

/** Builds the right-click list's entries from the side panel and the part under the mouse, and opens it. */
export class CommandPalette {
  readonly palette: Palette;

  constructor(private readonly app: CommandPaletteApp) {
    this.palette = new Palette();
    // the list opens under the mouse: a right press on it works as on the drawing (drag: close it and pan; click: open it here)
    this.palette.el.addEventListener('contextmenu', (e) => e.preventDefault());
    this.palette.el.addEventListener('pointerdown', (e) => {
      if (e.button !== 2) return;
      e.preventDefault();
      const r = this.app.canvas.getBoundingClientRect();
      const sp: Vec = [e.clientX - r.left, e.clientY - r.top];
      this.app.canvas.setPointerCapture(e.pointerId); // its moves and release go to the drawing
      this.app.panning = { last: sp, start: sp, right: true, moved: false };
    });
  }

  /** The search list's entries, as the side panel is now (what is on, what can be used). */
  entries(): Command[] {
    const out: Command[] = [];
    for (const b of this.app.toolButtons) {
      if (!usable(b)) continue;
      const label = [...b.childNodes].filter((n) => n.nodeType === Node.TEXT_NODE).map((n) => n.textContent).join('').trim();
      out.push({ label, group: 'Tool', hint: textOf(b.querySelector('kbd')), keywords: b.title, on: b.dataset.tool === this.app.tool && !this.app.sim, run: () => b.click() });
    }
    for (const [id, hint] of [['#play', 'Space'], ['#step', ''], ['#reset', 'R']] as const) {
      const b = $<HTMLButtonElement>(id);
      if (usable(b)) out.push({ label: textOf(b), group: 'Simulation', hint: hint || undefined, keywords: b.title, run: () => b.click() });
    }
    // toggles
    document.querySelectorAll<HTMLLabelElement>(inSide('label.check')).forEach((l) => {
      const box = l.querySelector<HTMLInputElement>('input[type="checkbox"]');
      if (!box || !usable(box)) return;
      out.push({ label: textOf(l).replace(/[≥×]$/, '').trim(), group: l.closest('#beam-colour') ? 'Beam forces' : 'Setting', keywords: l.title || l.closest<HTMLElement>('[title]')?.title, on: box.checked, toggle: true, run: () => box.click() });
    });
    // the beam colour switches
    const segName: Record<string, string> = { 'beam-q': 'Beam colour', 'beam-mode': 'Beam colour mode', 'beam-scale-mode': 'Beam colour scale' };
    document.querySelectorAll<HTMLElement>(inSide('.seg')).forEach((seg) => {
      if (!usable(seg)) return;
      seg.querySelectorAll<HTMLButtonElement>('button').forEach((b) =>
        out.push({ label: `${segName[seg.id] ?? 'Option'}: ${textOf(b)}`, group: 'Beam forces', keywords: b.title, on: b.classList.contains('on'), toggle: true, run: () => b.click() }),
      );
    });
    // sliders and number boxes: worked right in the list, driving the side panel's own (its handlers do the rest)
    document.querySelectorAll<HTMLLabelElement>(inSide('label.slider')).forEach((l) => {
      const input = l.querySelector<HTMLInputElement>('input');
      if (!input || !usable(input)) return;
      const label = [...l.childNodes].filter((n) => n.nodeType === Node.TEXT_NODE).map((n) => n.textContent).join('').trim();
      const output = l.querySelector('output');
      out.push({
        label,
        group: l.closest('#friction-settings') ? 'Friction' : l.closest('#ground-settings') ? 'Ground' : 'Setting',
        keywords: 'slider',
        value: { type: 'range', min: input.min, max: input.max, step: input.step, get: () => input.value, set: (v, done) => drive(input, v, done, ['input', 'change']), shown: () => textOf(output) },
      });
    });
    out.push(...this.app.registry.all());
    return out;
  }

  /**
   * Open the search list at (x, y) (viewport px) for a right-click at screen point sp: on a part, its
   * own entries first (selecting it, so it shows which); elsewhere, everything.
   */
  open(x: number, y: number, sp: Vec) {
    const hit = this.hitAt(sp);
    const everything = () => this.palette.open(x, y, this.entries.bind(this));
    if (hit?.kind === 'chip' || hit?.kind === 'wire') {
      // a chip or a wire: selected, with the general list (its settings are in the inspector)
      this.selectOnly(hit);
      return everything();
    }
    const part = hit && ownPart(hit);
    if (!part || !this.app.selectionExists(part)) return everything();
    if (part.kind !== this.app.selection?.kind || part.id !== this.app.selection?.id) this.selectOnly(part);
    this.palette.open(x, y, this.entries.bind(this), { title: this.app.partTitle(part.kind, part.id).replace(/^./, (c) => c.toUpperCase()), items: () => (this.app.selectionExists(part) ? this.partCommands(part) : []) });
  }

  /** The part under screen point sp (none while setting the initial state, placing a copy or drawing). */
  private hitAt(sp: Vec): Selection | null {
    return this.app.ic || this.app.duplicating || this.app.drawing ? null : this.app.hitTest(toWorld(this.app.view, sp));
  }

  /** `s` selected alone, shown in the inspector. */
  private selectOnly(s: Selection) {
    this.app.selection = s;
    this.app.multi = null;
    this.app.renderInspector();
  }

  /** Where a part is, to click at with a tool: a joint, a bar's middle, a gear's centre, a spring's middle. */
  partAnchor(s: Selection): Vec {
    switch (s.kind) {
      case 'point':
        return this.app.pos(s.id);
      case 'link':
      case 'spring': {
        const x = (s.kind === 'link' ? this.app.design.links : this.app.design.springs).find((y) => y.id === s.id)!;
        const [a, b] = [this.app.pos(x.a), this.app.pos(x.b)];
        return [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
      }
      default:
        return this.app.pos(this.app.design.gears.find((g) => g.id === s.id)!.center);
    }
  }

  /**
   * A part's own entries in the search list. Editing: what the tools do to it (join, pin, motor,
   * lock, …), its numbers to set right there, its dimension, its initial motion, duplicate, delete.
   * Running: measuring it and graphing its quantities, and for a bar its internal forces (diagrams,
   * its E and I, the beam colouring).
   */
  partCommands(s: Selection): Command[] {
    return new PartCommands(this.app, s, this.app.partTitle(s.kind, s.id), () => this.partAnchor(s), () => this.entries()).all();
  }
}
