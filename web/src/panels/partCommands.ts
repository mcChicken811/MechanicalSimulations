/**
 * A part's own entries in the right-click list: editing, what the tools do to it, its numbers set
 * right there, its dimension, its initial motion, duplicate, delete; running, measuring it and
 * graphing its quantities, and for a bar its internal forces.
 *
 * @module
 */
import { BEAM_Q } from '../app/BeamAnalysis';
import type { BeamQ } from '../mechanics/beam';
import type { DDimension, DGear, DLink, DPoint, DSpring } from '../mechanics/model';
import type { ToolName } from '../tools/types';
import { measuresOf } from '../ui/measure';
import type { Command } from '../ui/palette';
import { type Selection, toScreen, type Vec } from '../render/render';
import type { CommandPaletteApp } from './CommandPalette';

type Kind = 'point' | 'link' | 'gear' | 'spring';

/** A quantity's symbol as plain text. */
const plain = (h: string) => h.replace(/<sub>(.*?)<\/sub>/g, '$1').replace(/<[^>]+>/g, '');

/** The entries of one part, `s`, named `name`; `anchor` is where a tool clicks on it, `entries` the general list. */
export class PartCommands {
  private readonly group: string;
  private readonly kind: Kind;

  constructor(
    private readonly app: CommandPaletteApp,
    private readonly s: Selection,
    private readonly name: string,
    private readonly anchor: () => Vec,
    private readonly entries: () => Command[],
  ) {
    this.group = name.replace(/^./, (c) => c.toUpperCase());
    this.kind = s.kind as Kind;
  }

  /** The entries, editing or running. */
  all(): Command[] {
    return [...(this.app.sim ? this.running() : this.editing()), ...this.following()];
  }

  /** A rigid body: whether the view follows it during a run. */
  private following(): Command[] {
    const { follower } = this.app;
    const body = follower.bodyOf(this.s);
    if (!body) return [];
    const on = follower.follows(body);
    return [this.entry('Follow it with the view', 'camera track rotate body frame', () => (on ? follower.stop() : follower.follow(body)), { on, toggle: true })];
  }

  /** The part selected alone, its quantities in the inspector. */
  private inspect = () => {
    this.app.selection = this.s;
    this.app.multi = null;
    this.app.inspectSettings = false;
    this.app.renderInspector();
  };

  /** An entry running `run`. */
  private entry(label: string, keywords: string, run: () => void, more: Partial<Command> = {}): Command {
    return { label, group: this.group, keywords, run, ...more };
  }

  /** Do what clicking it with tool t does; keep the tool when it needs more clicks (join, pin, a rail, initial state, a PID's sensor). */
  private withTool(t: ToolName, keep = false) {
    return () => {
      const prev = this.app.tool;
      const w = this.anchor();
      this.app.setTool(t);
      this.app.toolClick(w, toScreen(this.app.view, w));
      if (!keep && this.app.tool === t) this.app.setTool(prev);
    };
  }

  /** A number of the part's, set right in the list (one undo step; saved, and derived again unless `look` only). */
  private field(label: string, get: () => number, set: (v: number) => void, step: string, unit: string, look = false): Command {
    const changed = (x: number) => {
      this.app.pushUndo();
      set(x);
      if (look) {
        localStorage.setItem(this.app.STORAGE_KEY, JSON.stringify(this.app.persistable()));
        this.app.beamAnalysis.cache.clear();
      } else this.app.designChanged({ keepInspector: true });
    };
    return {
      label,
      group: this.group,
      value: {
        type: 'number',
        min: '0',
        max: '',
        step,
        unit,
        get: () => String(+get().toPrecision(6)),
        set: (v) => {
          const x = parseFloat(v);
          if (Number.isFinite(x)) changed(x);
        },
      },
    };
  }

  /** Its dimension shown or hidden. */
  private dimension(label: string): Command {
    const { s } = this;
    const shown = !!this.app.design.dimensions?.some((x) => x.kind === s.kind && x.id === s.id);
    return this.entry(shown ? `Hide its ${label}` : `Show its ${label}`, 'dimension', () => this.app.toggleDimension({ kind: this.kind as DDimension['kind'], id: s.id }), { on: shown, toggle: true });
  }

  /** A bar's stiffness for deflection, E and I (its own, else the analysis's). */
  private stiffness(l: DLink, what: string): Command[] {
    const d = this.app.beamAnalysis.deflect;
    return [
      this.field(`Young's modulus E (${what})`, () => (l.E ?? d.E) / 1e9, (v) => (l.E = v * 1e9), '1', 'GPa', true),
      this.field(`Second moment of area I (${what})`, () => (l.I ?? d.I) * 1e8, (v) => (l.I = v * 1e-8), '0.01', 'cm⁴', true),
    ];
  }

  /** Running: measure it, a bar's internal forces, graph each of its quantities. */
  private running(): Command[] {
    const { s, kind } = this;
    const forces = s.kind === 'link' && this.app.forceAnalysis.now() ? this.barForces(this.link()) : [];
    const fa = this.app.forceAnalysis;
    const measures = [...measuresOf(this.app.design, kind, s.id, this.app.g0()), ...fa.forceMeasures(kind, s.id), ...fa.loadMeasures(kind, s.id)];
    const graphs = measures.map((m) =>
      this.entry(`Graph ${plain(m.sym)}: ${m.name}`, 'graph plot over time', () => {
        this.inspect();
        this.app.graphs.open(kind, s.id, m);
      }),
    );
    return [this.entry(`Measure ${this.name}`, 'inspector quantities', this.inspect), ...forces, ...graphs];
  }

  /** A bar's internal forces while it runs: each diagram, its E and I (not a rack's), the beam colouring. */
  private barForces(l: DLink): Command[] {
    const diagrams = (['M', 'V', 'N', 'w'] as BeamQ[]).map((q) =>
      this.entry(`${BEAM_Q[q].name[0].toUpperCase()}${BEAM_Q[q].name.slice(1)} along it`, 'beam diagram internal force', () => {
        this.inspect();
        this.app.beamAnalysis.openDiagram(l.id, q);
      }),
    );
    return [...diagrams, ...(l.rack ? [] : this.stiffness(l, 'this bar')), ...this.entries().filter((c) => c.group === 'Beam forces')];
  }

  /** Editing: inspect it, what its kind has, its initial motion (not a spring's), duplicate, delete. */
  private editing(): Command[] {
    const { s } = this;
    const own = { link: () => this.bar(this.link()), point: () => this.joint(), gear: () => this.gear(), spring: () => this.spring() }[this.kind];
    const initial = s.kind === 'spring' ? [] : [this.entry('Set its initial motion…', 'initial state velocity', this.withTool('initial', true))];
    const duplicate = () => {
      this.app.selection = s;
      this.app.multi = null;
      this.app.startDuplicate();
    };
    return [
      this.entry(`Edit ${this.name} in the inspector`, 'select settings', this.inspect),
      ...(own?.() ?? []),
      ...initial,
      this.entry('Duplicate it', 'copy', duplicate, { hint: 'Ctrl D' }),
      this.entry(`Delete ${this.name}`, 'remove', () => this.app.deleteSelection(s)),
    ];
  }

  private link(): DLink {
    return this.app.design.links.find((x) => x.id === this.s.id)!;
  }

  /** A bar: join, its mass, its stiffness (not a rack's), rack or not, its length. */
  private bar(l: DLink): Command[] {
    const toggleRack = () => {
      this.app.pushUndo();
      if (l.rack) {
        delete l.rack;
        this.app.design.rackMeshes = this.app.design.rackMeshes.filter((m) => m.rack !== l.id);
      } else l.rack = 1;
      this.app.designChanged();
    };
    return [
      this.entry('Join it to another body…', 'weld rigid join bodies', this.withTool('join', true)),
      this.field('Mass', () => l.mass, (v) => (l.mass = Math.max(0.01, v)), '0.1', 'kg'),
      ...(l.rack ? [] : this.stiffness(l, 'for deflection')),
      { label: l.rack ? 'Make it a plain bar (no teeth)' : 'Make it a rack (toothed)', group: this.group, on: !!l.rack, toggle: true, run: toggleRack },
      this.dimension('length'),
    ];
  }

  /** A joint: pin, rail, free (if held), its mass, its place, its position's dimension. */
  private joint(): Command[] {
    const p: DPoint = this.app.design.points.find((x) => x.id === this.s.id)!;
    const constrained = p.kind !== 'free' || !!p.pin || !!p.slide || p.gear !== undefined;
    return [
      this.entry('Pin it (onto a body, or the ground)…', 'pin fix ground', this.withTool('pin', true)),
      this.entry('Put it on a rail…', 'slider rail slide', this.withTool('slider', true)),
      ...(constrained ? [this.entry('Make it free', 'free unpin', this.withTool('free'))] : []),
      this.entry(p.mass > 0 ? 'Remove its mass' : 'Hang a mass on it', 'mass weight', this.withTool('mass')),
      ...(p.mass > 0 ? [this.field('Point mass', () => p.mass, (v) => (p.mass = Math.max(0, v)), '0.1', 'kg')] : []),
      this.field('x', () => p.x, (v) => (p.x = v), '0.01', 'm'),
      this.field('y', () => p.y, (v) => (p.y = v), '0.01', 'm'),
      this.dimension('position'),
    ];
  }

  /** A gear: its motor, lock (not a propeller's), lever, PID controller, join, mass, its motor's numbers, its radius. */
  private gear(): Command[] {
    const g: DGear = this.app.design.gears.find((x) => x.id === this.s.id)!;
    const m = g.motor;
    return [
      this.entry(m ? 'Remove its motor' : 'Put a motor on it', 'motor drive torque', this.withTool('motor')),
      ...(g.propeller ? [] : [this.entry(g.locked ? 'Unlock it' : 'Lock it (no turning)', 'lock brake', this.withTool('lockGear'), { on: g.locked, toggle: true })]),
      this.entry(m?.lever ? 'Remove its lever' : 'Give its motor a lever', 'lever throttle control', this.withTool('lever')),
      this.entry(m?.pid ? 'Remove its PID controller' : 'Put a PID controller on it…', 'pid controller sensor', this.withTool('pid', !m?.pid)),
      this.entry('Join it to another body…', 'weld rigid join bodies', this.withTool('join', true)),
      this.field('Mass', () => g.mass, (v) => (g.mass = Math.max(0.001, v)), '0.1', 'kg'),
      ...(m ? this.motorFields(m) : []),
      this.dimension('radius'),
    ];
  }

  /** A motor's torque (unless a lever or controller sets it) and no-load speed. */
  private motorFields(m: NonNullable<DGear['motor']>): Command[] {
    const torque = m.lever || m.pid ? [] : [this.field('Motor torque', () => m.torque, (v) => (m.torque = v), '0.1', 'N·m')];
    return [...torque, this.field('Motor no-load speed (0: constant torque)', () => m.noLoadRpm, (v) => (m.noLoadRpm = Math.max(0, v)), '1', 'rpm')];
  }

  /** A spring: its stiffness and rest length, a cable or not, its length. */
  private spring(): Command[] {
    const sp: DSpring = this.app.design.springs.find((x) => x.id === this.s.id)!;
    const cable = () => {
      this.app.pushUndo();
      sp.tensionOnly = !sp.tensionOnly;
      this.app.designChanged({ keepInspector: true });
    };
    return [
      this.field('Stiffness k', () => sp.k, (v) => (sp.k = Math.max(0, v)), '1', 'N/m'),
      this.field('Rest length', () => sp.rest, (v) => (sp.rest = Math.max(0, v)), '0.01', 'm'),
      this.entry('Tension only (a cable)', 'cable rope slack', cable, { on: !!sp.tensionOnly, toggle: true }),
      this.dimension('length'),
    ];
  }
}
