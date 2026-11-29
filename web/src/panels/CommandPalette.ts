/**
 * The right-click search list's entries (the list itself is ui/palette.ts): everything in the side
 * panel as it is now (tools, Play, every setting and switch, sliders and number boxes, the
 * background, the integrator, the examples), and on a part its own entries, while editing and
 * while running.
 *
 * @module
 */
import { BEAM_Q, type BeamAnalysis } from '../app/BeamAnalysis';
import type { ForceAnalysis } from '../app/ForceAnalysis';
import type { BeamQ } from '../mechanics/beam';
import type { PartSet } from '../mechanics/fragment';
import type { MaterialPoint, PoseEditor } from '../mechanics/initial';
import type { DDimension, Design } from '../mechanics/model';
import type { Simulator } from '../mechanics/simulate';
import type { MeshTarget, ToolName } from '../tools/types';
import { measuresOf } from '../ui/measure';
import { type Command, Palette } from '../ui/palette';
import { type Selection, toScreen, toWorld, type Vec, type View } from '../render/render';
import { $ } from '../ui/dom';
import type { GraphPanel } from './graphs/GraphPanel';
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
  readonly forceAnalysis: ForceAnalysis;
  readonly g0: () => 0 | 9.81;
  readonly graphs: GraphPanel;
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

/** Builds the right-click list's entries from the side panel and the part under the mouse, and opens it. */
export class CommandPalette {
  readonly palette: Palette;
  readonly sidePanel: HTMLElement;

  constructor(private readonly app: CommandPaletteApp) {
    this.palette = new Palette();
    this.sidePanel = $<HTMLElement>('#toolbar');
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
    this.sidePanel.querySelectorAll<HTMLLabelElement>('label.check').forEach((l) => {
      const box = l.querySelector<HTMLInputElement>('input[type="checkbox"]');
      if (!box || !usable(box)) return;
      out.push({ label: textOf(l).replace(/[≥×]$/, '').trim(), group: l.closest('#beam-colour') ? 'Beam forces' : 'Setting', keywords: l.title || l.closest<HTMLElement>('[title]')?.title, on: box.checked, toggle: true, run: () => box.click() });
    });
    // the beam colour switches
    const segName: Record<string, string> = { 'beam-q': 'Beam colour', 'beam-mode': 'Beam colour mode', 'beam-scale-mode': 'Beam colour scale' };
    this.sidePanel.querySelectorAll<HTMLElement>('.seg').forEach((seg) => {
      if (!usable(seg)) return;
      seg.querySelectorAll<HTMLButtonElement>('button').forEach((b) =>
        out.push({ label: `${segName[seg.id] ?? 'Option'}: ${textOf(b)}`, group: 'Beam forces', keywords: b.title, on: b.classList.contains('on'), toggle: true, run: () => b.click() }),
      );
    });
    // sliders and number boxes: worked right in the list, driving the side panel's own (its handlers do the rest)
    this.sidePanel.querySelectorAll<HTMLLabelElement>('label.slider').forEach((l) => {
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
    const hit = this.app.ic || this.app.duplicating || this.app.drawing ? null : this.app.hitTest(toWorld(this.app.view, sp));
    if (!hit) {
      this.palette.open(x, y, this.entries.bind(this));
      return;
    }
    if (hit.kind === 'chip' || hit.kind === 'wire') {
      // a chip or a wire: selected, with the general list (its settings are in the inspector)
      this.app.selection = hit;
      this.app.multi = null;
      this.app.renderInspector();
      this.palette.open(x, y, this.entries.bind(this));
      return;
    }
    const part: Selection = hit.kind === 'lever' || hit.kind === 'pid' ? { kind: 'gear', id: hit.id } : hit;
    if (!this.app.selectionExists(part)) {
      this.palette.open(x, y, this.entries.bind(this));
      return;
    }
    if (part.kind !== this.app.selection?.kind || part.id !== this.app.selection?.id) {
      this.app.selection = part;
      this.app.multi = null;
      this.app.renderInspector();
    }
    this.palette.open(x, y, this.entries.bind(this), { title: this.app.partTitle(part.kind, part.id).replace(/^./, (c) => c.toUpperCase()), items: () => (this.app.selectionExists(part) ? this.partCommands(part) : []) });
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
    const out: Command[] = [];
    const name = this.app.partTitle(s.kind, s.id);
    const group = name.replace(/^./, (c) => c.toUpperCase());
    const plain = (h: string) => h.replace(/<sub>(.*?)<\/sub>/g, '$1').replace(/<[^>]+>/g, '');
    const kind = s.kind as 'point' | 'link' | 'gear' | 'spring';
    const inspect = () => {
      this.app.selection = s;
      this.app.multi = null;
      this.app.inspectSettings = false;
      this.app.renderInspector();
    };
    /** Do what clicking it with tool t does; keep the tool when it needs more clicks (join, pin, a rail, initial state, a PID's sensor). */
    const withTool = (t: ToolName, keep = false) => () => {
      const prev = this.app.tool;
      const w = this.partAnchor(s);
      this.app.setTool(t);
      this.app.toolClick(w, toScreen(this.app.view, w));
      if (!keep && this.app.tool === t) this.app.setTool(prev);
    };
    /** A number of the part's, set right in the list (one undo step; saved, and derived again unless `look` only). */
    const field = (label: string, get: () => number, set: (v: number) => void, step: string, unit: string, look = false): Command => ({
      label,
      group,
      value: {
        type: 'number',
        min: '0',
        max: '',
        step,
        unit,
        get: () => String(+get().toPrecision(6)),
        set: (v) => {
          const x = parseFloat(v);
          if (!Number.isFinite(x)) return;
          this.app.pushUndo();
          set(x);
          if (look) {
            localStorage.setItem(this.app.STORAGE_KEY, JSON.stringify(this.app.persistable()));
            this.app.beamAnalysis.cache.clear();
          } else this.app.designChanged({ keepInspector: true });
        },
      },
    });
    const dimension = (label: string): Command => {
      const shown = !!this.app.design.dimensions?.some((x) => x.kind === s.kind && x.id === s.id);
      return { label: shown ? `Hide its ${label}` : `Show its ${label}`, group, keywords: 'dimension', on: shown, toggle: true, run: () => this.app.toggleDimension({ kind: kind as DDimension['kind'], id: s.id }) };
    };
  
    if (this.app.sim) {
      // running: measure it, graph it, and a bar's internal forces
      out.push({ label: `Measure ${name}`, group, keywords: 'inspector quantities', run: inspect });
      if (s.kind === 'link' && this.app.forceAnalysis.now()) {
        const l = this.app.design.links.find((x) => x.id === s.id)!;
        for (const q of ['M', 'V', 'N', 'w'] as BeamQ[])
          out.push({ label: `${BEAM_Q[q].name[0].toUpperCase()}${BEAM_Q[q].name.slice(1)} along it`, group, keywords: 'beam diagram internal force', run: () => {
            inspect();
            this.app.beamAnalysis.openDiagram(s.id, q);
          } });
        if (!l.rack) {
          out.push(field("Young's modulus E (this bar)", () => (l.E ?? this.app.beamAnalysis.deflect.E) / 1e9, (v) => (l.E = v * 1e9), '1', 'GPa', true));
          out.push(field('Second moment of area I (this bar)', () => (l.I ?? this.app.beamAnalysis.deflect.I) * 1e8, (v) => (l.I = v * 1e-8), '0.01', 'cm⁴', true));
        }
        out.push(...this.entries().filter((c) => c.group === 'Beam forces'));
      }
      for (const m of [...measuresOf(this.app.design, kind, s.id, this.app.g0()), ...this.app.forceAnalysis.forceMeasures(kind, s.id), ...this.app.forceAnalysis.loadMeasures(kind, s.id)])
        out.push({ label: `Graph ${plain(m.sym)}: ${m.name}`, group, keywords: 'graph plot over time', run: () => {
          inspect();
          this.app.graphs.open(kind, s.id, m);
        } });
      return out;
    }
  
    // editing
    out.push({ label: `Edit ${name} in the inspector`, group, keywords: 'select settings', run: inspect });
    if (s.kind === 'link') {
      const l = this.app.design.links.find((x) => x.id === s.id)!;
      out.push({ label: 'Join it to another body…', group, keywords: 'weld rigid join bodies', run: withTool('join', true) });
      out.push(field('Mass', () => l.mass, (v) => (l.mass = Math.max(0.01, v)), '0.1', 'kg'));
      if (!l.rack) {
        out.push(field("Young's modulus E (for deflection)", () => (l.E ?? this.app.beamAnalysis.deflect.E) / 1e9, (v) => (l.E = v * 1e9), '1', 'GPa', true));
        out.push(field('Second moment of area I (for deflection)', () => (l.I ?? this.app.beamAnalysis.deflect.I) * 1e8, (v) => (l.I = v * 1e-8), '0.01', 'cm⁴', true));
      }
      out.push({
        label: l.rack ? 'Make it a plain bar (no teeth)' : 'Make it a rack (toothed)',
        group,
        on: !!l.rack,
        toggle: true,
        run: () => {
          this.app.pushUndo();
          if (l.rack) {
            delete l.rack;
            this.app.design.rackMeshes = this.app.design.rackMeshes.filter((m) => m.rack !== l.id);
          } else l.rack = 1;
          this.app.designChanged();
        },
      });
      out.push(dimension('length'));
    } else if (s.kind === 'point') {
      const p = this.app.design.points.find((x) => x.id === s.id)!;
      const constrained = p.kind !== 'free' || !!p.pin || !!p.slide || p.gear !== undefined;
      out.push({ label: 'Pin it (onto a body, or the ground)…', group, keywords: 'pin fix ground', run: withTool('pin', true) });
      out.push({ label: 'Put it on a rail…', group, keywords: 'slider rail slide', run: withTool('slider', true) });
      if (constrained) out.push({ label: 'Make it free', group, keywords: 'free unpin', run: withTool('free') });
      out.push({ label: p.mass > 0 ? 'Remove its mass' : 'Hang a mass on it', group, keywords: 'mass weight', run: withTool('mass') });
      if (p.mass > 0) out.push(field('Point mass', () => p.mass, (v) => (p.mass = Math.max(0, v)), '0.1', 'kg'));
      out.push(field('x', () => p.x, (v) => (p.x = v), '0.01', 'm'));
      out.push(field('y', () => p.y, (v) => (p.y = v), '0.01', 'm'));
      out.push(dimension('position'));
    } else if (s.kind === 'gear') {
      const g = this.app.design.gears.find((x) => x.id === s.id)!;
      out.push({ label: g.motor ? 'Remove its motor' : 'Put a motor on it', group, keywords: 'motor drive torque', run: withTool('motor') });
      if (!g.propeller) out.push({ label: g.locked ? 'Unlock it' : 'Lock it (no turning)', group, keywords: 'lock brake', on: g.locked, toggle: true, run: withTool('lockGear') });
      out.push({ label: g.motor?.lever ? 'Remove its lever' : 'Give its motor a lever', group, keywords: 'lever throttle control', run: withTool('lever') });
      out.push({ label: g.motor?.pid ? 'Remove its PID controller' : 'Put a PID controller on it…', group, keywords: 'pid controller sensor', run: withTool('pid', !g.motor?.pid) });
      out.push({ label: 'Join it to another body…', group, keywords: 'weld rigid join bodies', run: withTool('join', true) });
      out.push(field('Mass', () => g.mass, (v) => (g.mass = Math.max(0.001, v)), '0.1', 'kg'));
      if (g.motor && !g.motor.lever && !g.motor.pid) out.push(field('Motor torque', () => g.motor!.torque, (v) => (g.motor!.torque = v), '0.1', 'N·m'));
      if (g.motor) out.push(field('Motor no-load speed (0: constant torque)', () => g.motor!.noLoadRpm, (v) => (g.motor!.noLoadRpm = Math.max(0, v)), '1', 'rpm'));
      out.push(dimension('radius'));
    } else if (s.kind === 'spring') {
      const sp = this.app.design.springs.find((x) => x.id === s.id)!;
      out.push(field('Stiffness k', () => sp.k, (v) => (sp.k = Math.max(0, v)), '1', 'N/m'));
      out.push(field('Rest length', () => sp.rest, (v) => (sp.rest = Math.max(0, v)), '0.01', 'm'));
      out.push({ label: 'Tension only (a cable)', group, keywords: 'cable rope slack', on: !!sp.tensionOnly, toggle: true, run: () => {
        this.app.pushUndo();
        sp.tensionOnly = !sp.tensionOnly;
        this.app.designChanged({ keepInspector: true });
      } });
      out.push(dimension('length'));
    }
    if (s.kind !== 'spring') out.push({ label: 'Set its initial motion…', group, keywords: 'initial state velocity', run: withTool('initial', true) });
    out.push({ label: 'Duplicate it', group, keywords: 'copy', hint: 'Ctrl D', run: () => {
      this.app.selection = s;
      this.app.multi = null;
      this.app.startDuplicate();
    } });
    out.push({ label: `Delete ${name}`, group, keywords: 'remove', run: () => this.app.deleteSelection(s) });
    return out;
  }
}
