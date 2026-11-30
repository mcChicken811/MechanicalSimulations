/**
 * The graph panels, on the drawing's layer of panels (`CanvasPanels`): several at once, each a
 * `GraphPanel`. A quantity clicked shows in the selected graph panel (in place of what it showed),
 * or in a new one, selected, if no graph panel is selected; shift-clicked, it joins the selected
 * graph panel's phase plot (with none selected: as clicked).
 *
 * They stay open after the run, showing its record (History, kept until the next run starts),
 * worked out with the mechanism that ran (`SimulationSession.record`). A panel is stamped deprecated
 * once the drawing is no longer that mechanism: a part it graphs was removed, or the design or the
 * simulation settings differ from those the run ended with. A new run, or bars breaking, finds its
 * quantities again in the mechanism as it is then; a new run closes a panel whose part is gone,
 * saying so. A project keeps the panels' places and quantities (`saved`, `restore`), and the run's
 * record beside them (`app/savedRun`).
 *
 * @module
 */
import type { BeamQ } from '../../mechanics/beam';
import type { Vec } from '../../render/render';
import type { FrictionSettings } from '../../mechanics/simulate';
import type { Measure } from '../../ui/measure';
import type { Cue } from '../../audio/sound';
import type { CanvasPanels } from '../canvas/CanvasPanels';
import { type Found, GRAPH_FILL_MS, GraphPanel, type GraphKind, type GraphPanelApp } from './GraphPanel';
import type { SavedGraph } from './savedGraphs';

/** What the graph panels read from the rest of the app. */
export interface GraphPanelsApp extends GraphPanelApp {
  readonly layer: CanvasPanels;
  readonly friction: FrictionSettings;
  /** The measurements shown (the inspector's, and those pinned), each with the element they are in. */
  readonly measureViews: () => { el: HTMLElement; view: { kind: GraphKind; id: number } }[];
  readonly sfx: (c: Cue) => void;
  readonly notify: (text: string) => void;
  /** A part's quantity in the mechanism the record is of; null if it has no such part or quantity. */
  readonly remeasure: (kind: GraphKind, id: number, key: string) => Found | null;
  /** Whether a part is in the drawing ('system': always). */
  readonly partExists: (kind: GraphKind, id: number) => boolean;
  /** What the record depends on, as text: the design the run ended with (as simulated, broken bars included) or the design now. */
  readonly designSignature: (which: 'run' | 'now') => string;
  /** What the record depends on in the settings (gravity, air drag, friction, the integrator), as text. */
  readonly settingsSignature: () => string;
}

/** The energy figures that are a record of the history: their symbol, name and the history's list. */
const ENERGY: Record<string, [string, string, 'e' | 'w' | 'wm' | 'wa']> = {
  E: ['E', 'total energy T + V', 'e'],
  W: ['W', 'heat (energy lost to friction and impacts)', 'w'],
  Wm: ['W<sub>m</sub>', 'motor work', 'wm'],
  Wa: ['W<sub>a</sub>', 'air work', 'wa'],
};

/** Where a new graph panel opens (screen px): left of the inspector, near the bottom, each one 28 px down and left of the last. */
function newCorner(count: number): Vec {
  const step = 28 * (count % 6);
  return [Math.max(16, innerWidth - 300 - 24 - 340 - 12 - step), Math.max(70, innerHeight - 230 - 60 - step)];
}

/** The graph panels. */
export class GraphPanels {
  private readonly panels: GraphPanel[] = [];
  /** What the record depended on when the run ended (the design, the settings), and the design now; null while a run goes or with no record. */
  private record: { design: string; settings: string; designNow?: string } | null = null;
  /** The design changed since its signature was last compared. */
  private designDirty = false;
  /** Whose turn it is to work values out: one panel a frame, as a force solve can take longer than the time there is. */
  private turn = 0;

  constructor(private readonly app: GraphPanelsApp) {
    app.history.onCleared(() => {
      for (const p of this.panels) p.recordCleared();
    });
    app.history.onTrimmed((drop) => {
      for (const p of this.panels) p.recordTrimmed(drop);
    });
  }

  /** The graph panels open. */
  get all(): readonly GraphPanel[] {
    return this.panels;
  }

  /** The graph panel selected (outlined), if the selected panel is one. */
  get selected(): GraphPanel | null {
    const s = this.app.layer.selected;
    return s instanceof GraphPanel ? s : null;
  }

  /** Show a quantity over time: in the selected graph panel, or in a new one (selected). */
  open(kind: GraphKind, id: number, m: Measure, at?: (i: number) => number) {
    const p = this.selected ?? this.create();
    p.show(kind, id, m, at);
    this.shown(p);
  }

  /** Add a quantity to the selected graph panel's phase plot (or take it out); with none selected, show it as `open` does. */
  addSeries(kind: GraphKind, id: number, m: Measure, at?: (i: number) => number) {
    const p = this.selected;
    if (!p) return this.open(kind, id, m, at);
    if (!p.addSeries(kind, id, m, at)) return this.close(p);
    this.shown(p);
  }

  /** Show a bar's internal force along it: in the selected graph panel, or in a new one. */
  openBeam(link: number, q: BeamQ, m: Measure) {
    const p = this.selected ?? this.create();
    p.showBeam(link, q, m);
    this.shown(p);
  }

  /** The graph panel whose bar is coloured by its diagram: the selected one if it shows a bar's, else the last opened that does. */
  beamPanel(): GraphPanel | null {
    if (this.selected?.current?.beam) return this.selected;
    return [...this.panels].reverse().find((p) => !!p.current?.beam) ?? null;
  }

  /** Close a graph panel. */
  close(p: GraphPanel) {
    const i = this.panels.indexOf(p);
    if (i < 0) return;
    this.panels.splice(i, 1);
    this.app.layer.remove(p);
    this.markGraphed();
  }

  /** Whether a quantity is in a graph. */
  isGraphed(kind: GraphKind, id: number, key: string): boolean {
    return this.panels.some((p) => p.isGraphed(kind, id, key));
  }

  /** Highlight the graphed quantities in the inspectors. */
  markGraphed() {
    for (const { el, view } of this.app.measureViews()) el.querySelectorAll<HTMLElement>('.m-row').forEach((b) => b.classList.toggle('on', this.isGraphed(view.kind, view.id, b.dataset.key!)));
  }

  /** A run started: its record replaces the last; each graph's quantities are worked out afresh, and a graph whose part is gone closes. */
  runStarted() {
    this.record = null;
    for (const p of [...this.panels]) {
      p.setStale(null);
      if (!this.goneFrom(p)) {
        p.remeasure(this.app.remeasure);
        continue;
      }
      this.app.notify(`Closed the graph of ${p.current ? this.app.partTitle(p.current.kind, p.current.id) : 'a part'}: it is no longer in the mechanism.`);
      this.close(p);
    }
  }

  /** The run goes on with another mechanism (bars broke, or a setting changed): the quantities found again in it. */
  rebuilt() {
    for (const p of this.panels) p.remeasure(this.app.remeasure);
  }

  /** The run ended: its record stays in the graphs, fitting the mechanism as the run left it. (Stopped while editing, there is none to note.) */
  runStopped() {
    if (this.record || !this.app.sim) return;
    this.record = { design: this.app.designSignature('run'), settings: this.app.settingsSignature() };
    this.designDirty = true;
  }

  /** The drawing changed: the graphs are checked against it at the next frame. */
  designChanged() {
    this.designDirty = true;
  }

  /** Bring every graph up to date and draw it (every frame), after checking that each still fits the mechanism. */
  update() {
    this.checkRecord();
    this.turn = (this.turn + 1) % Math.max(1, this.panels.length);
    this.panels.forEach((p, i) => p.update(i === this.turn ? GRAPH_FILL_MS : 0));
  }

  /** The graph panels as a project keeps them, back to front. */
  saved(): SavedGraph[] {
    return [...this.panels].sort((a, b) => Number(a.el.style.zIndex) - Number(b.el.style.zIndex)).map((p) => p.saved()).filter((g) => g !== null);
  }

  /** The settings the record's run ended with, if they have changed since; null if not (or it is still going). */
  settingsThen(): string | null {
    return this.record && this.record.settings !== this.app.settingsSignature() ? this.record.settings : null;
  }

  /** The graph panels of a project in place of those open, showing the project's run (`settingsThen`, as it was saved) if it has one, else waiting for a run; none selected. Those of parts neither the drawing nor the run has are left out. */
  restore(graphs: SavedGraph[], settingsThen: string | null) {
    for (const p of [...this.panels]) this.close(p);
    this.record = this.app.sim ? { design: this.app.designSignature('run'), settings: settingsThen ?? this.app.settingsSignature() } : null;
    this.designDirty = true;
    for (const g of graphs) if (g.series.every((s) => this.app.partExists(s.kind, s.id) || this.app.remeasure(s.kind, s.id, s.key))) this.create().restore(g);
    if (this.app.sim) this.rebuilt();
    this.app.layer.select(null);
    this.app.layer.place();
  }

  /**
   * Whether each graph's record still fits the mechanism: deprecated if a part it graphs is gone,
   * or the design or the settings differ from those the run ended with (the design compared only
   * after it changed; the settings, a few numbers, every frame).
   */
  private checkRecord() {
    if (!this.record || !this.panels.length) return;
    if (this.designDirty) {
      this.designDirty = false;
      this.record.designNow = this.app.designSignature('now');
    }
    const changed = this.record.designNow !== this.record.design ? 'the mechanism has changed since this run' : this.app.settingsSignature() !== this.record.settings ? 'the simulation settings have changed since this run' : null;
    for (const p of this.panels) p.setStale(this.goneFrom(p) ?? (changed && `Deprecated: ${changed}. Play to run it again.`));
  }

  /** Why a graph no longer fits: a part it graphs is gone; else null. */
  private goneFrom(p: GraphPanel): string | null {
    const gone = p.series().find((x) => !this.app.partExists(x.kind, x.id));
    return gone ? `Deprecated: ${this.app.partTitle(gone.kind, gone.id)} has been removed.` : null;
  }

  /** The energy figures on the status bar, each one a quantity to graph (over the recorded history). */
  energySeries(key: string): { m: Measure; at: (i: number) => number } | null {
    const h = () => this.app.history;
    const none = () => NaN;
    if (key === 'phi') {
      // tiny when all is well (round-off), so in scientific notation rather than to three decimals
      return { m: { key, sym: 'max|Φ|', name: 'largest constraint error', unit: '', value: none, fmt: (v: number) => (Number.isFinite(v) ? v.toExponential(2) : '–') }, at: (i) => h().phi[i] };
    }
    const make = (sym: string, name: string, at: (i: number) => number) => ({ m: { key, sym, name, unit: 'J', value: none }, at });
    // the budget named as the status bar shows it: only the terms this mechanism has
    if (key === 'budget') return make(this.budgetSym(), 'energy budget (constant if all is accounted for)', (i) => h().e[i] + h().w[i] - h().wm[i] - h().wa[i]);
    const e = Object.hasOwn(ENERGY, key) ? ENERGY[key] : null;
    return e && make(e[0], e[1], (i) => h()[e[2]][i]);
  }

  /** The energy budget's symbol: E, with the heat, motor work and air work this mechanism has. */
  private budgetSym(): string {
    const sim = this.app.sim;
    const d = sim?.sys.derivation;
    const heat = this.app.friction.enabled || (sim?.dissipated ?? 0) > 0;
    return `E${heat ? ' + W' : ''}${d?.motors.length ? ' − W<sub>m</sub>' : ''}${d?.propellers.length ? ' − W<sub>a</sub>' : ''}`;
  }

  /** A new graph panel, at its default size, in the drawing (selected). */
  private create(): GraphPanel {
    const p = new GraphPanel(this.app, this.app.toWorld(newCorner(this.panels.length)));
    p.onClose = () => this.close(p);
    this.panels.push(p);
    this.app.layer.add(p);
    return p;
  }

  /** A graph shown or changed: in front and selected, the inspector's highlights and a sound. */
  private shown(p: GraphPanel) {
    this.app.layer.activate(p);
    this.app.layer.place();
    this.markGraphed();
    this.app.sfx('select');
  }
}
