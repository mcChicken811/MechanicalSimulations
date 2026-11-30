/**
 * A bar's internal forces along it (axial force, shear, bending moment) and its deflection, from
 * the joint forces at the latest frame (mechanics/beam.ts); bars drawn bent by it; every bar
 * coloured by one internal force (the side panel's Beam forces as colour), with its controls.
 *
 * @module
 */
import { barDiagram, type BeamQ, type BeamView, deflection, peak } from '../mechanics/beam';
import type { Design, DLink } from '../mechanics/model';
import type { Simulator } from '../mechanics/simulate';
import type { GraphPanels } from '../panels/graphs/GraphPanels';
import type { GraphState } from '../panels/graphs/GraphPanel';
import type { Measure } from '../ui/measure';
import { presets } from '../ui/presets';
import type { Scene } from '../render/render';
import type { Cue } from '../audio/sound';
import type { ForceAnalysis } from './ForceAnalysis';
import type { History } from './History';
import type { RunRecord } from './savedRun';
import { $ } from '../ui/dom';
import type { Command } from '../ui/palette';
import { drive, textOf, usable } from '../panels/CommandPalette';

// ---- a bar's internal forces: axial force, shear and bending moment along it (mechanics/beam.ts) ----
export const BEAM_Q: Record<BeamQ, { sym: string; name: string; unit: string }> = {
  N: { sym: 'N', name: 'axial force (+ tension)', unit: 'N' },
  V: { sym: 'V', name: 'shear force', unit: 'N' },
  M: { sym: 'M', name: 'bending moment', unit: 'N·m' },
  w: { sym: 'w', name: 'deflection (+ to the left of A→B)', unit: 'mm' },
};

// ---- bars drawn bent: Euler–Bernoulli deflection, with E and I set by the user ----
export const DEFLECT_KEY = 'linkage-lab:deflection';

// ---- every bar coloured by an internal force (the side panel's Beam forces as colour) ----
/**
 * Which force colours the bars (off, or V, N, M), how ('max': each bar one colour for its largest
 * size; 'dist': along each bar), and what is red, on one scale for all bars: 'now', the largest
 * across the bars at this moment; 'run', the largest any bar has reached in this run; 'set', a
 * value of the user's (kept for each force, N or N·m).
 */
export interface BeamColour {
  q: 'off' | BeamQ;
  mode: 'max' | 'dist';
  scale: 'now' | 'run' | 'set';
  fixed: Partial<Record<BeamQ, number>>;
}

export const BEAM_COLOUR_KEY = 'linkage-lab:beam-colour';

/** What the beam analysis reads from the rest of the app. */
export interface BeamAnalysisApp {
  readonly design: Design;
  readonly forceAnalysis: ForceAnalysis;
  readonly graphs: GraphPanels;
  readonly history: History;
  readonly inspectorMeasure: (kind: "point" | "link" | "gear" | "spring", id: number) => void;
  readonly measureView: { kind: 'point' | 'link' | 'gear' | 'spring'; id: number; measures: Measure[]; sig: string } | null;
  readonly sfx: (c: Cue) => void;
  readonly sim: Simulator | null;
  /** What History's frames are of: the run, or the last one. */
  readonly record: RunRecord | null;
}

/** How bars are drawn bent, as last chosen: whether, how many times larger, and the beams' E (Pa) and I (m⁴). */
function savedDeflection(): { on: boolean; scale: number; E: number; I: number } {
  const out = { on: false, scale: 100, E: 200e9, I: 1e-8 };
  try {
    const v = JSON.parse(localStorage.getItem(DEFLECT_KEY) ?? '');
    if (typeof v.on === 'boolean') out.on = v.on;
    for (const k of ['scale', 'E', 'I'] as const) if (Number.isFinite(v[k]) && v[k] > 0) out[k] = v[k];
  } catch {
    /* the defaults */
  }
  return out;
}

/** How bars are coloured by their internal forces, as last chosen; else not at all. */
function savedColour(): BeamColour {
  const out: BeamColour = { q: 'off', mode: 'max', scale: 'now', fixed: {} };
  try {
    const v = JSON.parse(localStorage.getItem(BEAM_COLOUR_KEY) ?? '');
    if (['off', 'N', 'V', 'M'].includes(v.q)) out.q = v.q;
    if (['max', 'dist'].includes(v.mode)) out.mode = v.mode;
    if (['now', 'run', 'set'].includes(v.scale)) out.scale = v.scale;
    for (const k of ['N', 'V', 'M'] as BeamQ[]) if (Number.isFinite(v.fixed?.[k]) && v.fixed[k] > 0) out.fixed[k] = v.fixed[k];
  } catch {
    /* the defaults */
  }
  return out;
}

/** Internal forces, deflection and the beam colouring, now and as the side panel sets them. */
export class BeamAnalysis {
  readonly cache: Map<number, { t: number; d: BeamView | null; }>;
  /** Drawing deflection: on, how many times larger, and the default E (Pa) and I (m⁴) of bars without their own. */
  readonly deflect: { on: boolean; scale: number; E: number; I: number };
  readonly colour: BeamColour;
  /** The largest size any bar has reached in this run: red with the 'run' scale. */
  colourPeak: number = 0;
  /** The size drawn red in the last frame (to start a set scale from). */
  colourScale: number = 0;
  readonly qBox: HTMLElement;
  readonly modeBox: HTMLElement;
  readonly scaleBox: HTMLElement;
  readonly legend: HTMLElement;
  readonly scaleInput: HTMLInputElement;

  constructor(private readonly app: BeamAnalysisApp) {
    this.cache = new Map<number, { t: number; d: BeamView | null }>();
    this.deflect = savedDeflection();
    {
      const box = $<HTMLInputElement>('#deflect');
      const scale = $<HTMLInputElement>('#deflect-scale');
      const E = $<HTMLInputElement>('#beam-E');
      const I = $<HTMLInputElement>('#beam-I');
      box.checked = this.deflect.on;
      scale.value = String(this.deflect.scale);
      E.value = String(+(this.deflect.E / 1e9).toPrecision(6));
      I.value = String(+(this.deflect.I * 1e8).toPrecision(6));
      const save = () => {
        localStorage.setItem(DEFLECT_KEY, JSON.stringify(this.deflect));
        this.cache.clear(); // the deflections change (the forces do not)
      };
      box.addEventListener('change', () => {
        this.deflect.on = box.checked;
        save();
      });
      const num = (el: HTMLInputElement, apply: (v: number) => void) =>
        el.addEventListener('change', () => {
          const v = parseFloat(el.value);
          if (Number.isFinite(v) && v > 0) apply(v);
          save();
          if (this.app.measureView) this.app.inspectorMeasure(this.app.measureView.kind, this.app.measureView.id);
        });
      num(scale, (v) => (this.deflect.scale = v));
      num(E, (v) => (this.deflect.E = v * 1e9)); // GPa
      num(I, (v) => (this.deflect.I = v * 1e-8)); // cm⁴
    }
    this.colour = savedColour();
    this.qBox = $<HTMLElement>('#beam-q');
    this.modeBox = $<HTMLElement>('#beam-mode');
    this.scaleBox = $<HTMLElement>('#beam-scale-mode');
    this.legend = $<HTMLElement>('#beam-legend');
    this.scaleInput = $<HTMLInputElement>('#beam-scale');
    for (const [box, field] of [[this.qBox, 'q'], [this.modeBox, 'mode'], [this.scaleBox, 'scale']] as const)
      box.addEventListener('click', (e) => {
        const b = (e.target as HTMLElement).closest<HTMLButtonElement>('button[data-v]');
        if (b) this.chooseColour(field, b.dataset.v!);
      });
    this.scaleInput.addEventListener('change', () => this.setColourScale(parseFloat(this.scaleInput.value)));
    this.showColour();
  }

  /** A choice of the bars' colouring: which force, how (its peak or along the bar), and on what scale. */
  private chooseColour(field: 'q' | 'mode' | 'scale', v: string) {
    (this.colour as unknown as Record<string, string>)[field] = v;
    if (field === 'q') this.colourPeak = 0; // another force: its own scale
    // a set scale starts from what is red now, the first time for each force
    const q = this.colour.q;
    if (field !== 'q' && this.colour.scale === 'set' && q !== 'off' && this.colour.fixed[q] === undefined && this.colourScale > 0) this.colour.fixed[q] = +this.colourScale.toPrecision(3);
    this.saveColour();
    this.showColour();
    this.app.sfx('select');
  }

  /** The size that shows red, set by hand for the force shown. */
  private setColourScale(v: number) {
    if (this.colour.q === 'off' || !Number.isFinite(v) || v <= 0) return;
    this.colour.fixed[this.colour.q] = v;
    this.saveColour();
  }

  /** Bar `link`'s internal forces and deflection now (the latest recorded frame), cached for the frame. */
  now(link: number): BeamView | null {
    const t = this.app.history.t.length ? this.app.history.t[this.app.history.t.length - 1] : NaN;
    const c = this.cache.get(link);
    if (c && c.t === t) return c.d;
    const r = this.app.forceAnalysis.now();
    const rec = this.app.record;
    const l = rec?.design.links.find((x) => x.id === link);
    const d0 = r && rec && l ? barDiagram(r, link, { gravity: this.app.forceAnalysis.gravity(), damping: rec.sim.damping }) : null;
    const d = d0 && l ? { ...d0, w: deflection(d0, this.stiffnessOf(l)).map((v) => v * 1000) } : null;
    this.cache.set(link, { t, d });
    return d;
  }

  /** A bar's bending stiffness EI (N·m²): its own E and I, or the defaults. */
  stiffnessOf(l: DLink) {
    return (l.E ?? this.deflect.E) * (l.I ?? this.deflect.I);
  }

  /** Every bar bent by its deflection (drawn `scale` times larger) while it runs; racks stay straight. */
  bendsNow(): Scene['bends'] {
    if (!this.deflect.on || !this.app.sim || !this.app.history.t.length) return null;
    const out: NonNullable<Scene['bends']> = [];
    for (const l of this.app.design.links) {
      if (l.rack) continue;
      const d = this.now(l.id);
      if (d) out.push({ link: l.id, s: d.s.map((x) => x / d.L), w: d.w.map((v) => (v / 1000) * this.deflect.scale) });
    }
    return out;
  }

  /** The internal forces as rows of the inspector: each one's largest value along the bar (with its sign). */
  measures(link: number): Measure[] {
    return (['N', 'V', 'M', 'w'] as BeamQ[]).map((q) => ({
      key: `B:${q}`,
      sym: BEAM_Q[q].sym,
      name: `${BEAM_Q[q].name}: largest along it`,
      unit: BEAM_Q[q].unit,
      value: () => {
        const d = this.now(link);
        return d ? peak(d[q]).v : NaN;
      },
    }));
  }

  /** Show a bar's diagram in a graph panel (the selected one, in place of what it shows, or a new one: no phase plots with it). */
  openDiagram(link: number, q: BeamQ) {
    this.app.graphs.openBeam(link, q, this.measures(link).find((x) => x.key === `B:${q}`)!);
  }

  /** The size that is red on a graph's bar: the largest seen since the diagram opened, or the value axis's reach if set by hand. */
  redAt(g: GraphState): number {
    const [lo, hi] = g.view.yAuto ? [g.beam!.lo, g.beam!.hi] : [g.view.lo, g.view.hi];
    return Math.max(Math.abs(lo), Math.abs(hi), 1e-9);
  }

  /** The bar shown in the graph panel coloured by the size of its diagram, green (none) through yellow to red. */
  shadeNow(): NonNullable<Scene['beamShades']>[number] | null {
    const g = this.app.graphs.beamPanel()?.current;
    const bm = g?.beam;
    if (!this.app.sim || !g || !bm) return null;
    const d = this.now(bm.link);
    if (!d) return null;
    const scale = this.redAt(g);
    return { link: bm.link, s: d.s.map((x) => x / d.L), f: d[bm.q].map((v) => (Number.isFinite(v) ? Math.min(1, Math.abs(v) / scale) : 0)), marker: bm.hoverS === null ? null : bm.hoverS / d.L };
  }

  saveColour() {
    return localStorage.setItem(BEAM_COLOUR_KEY, JSON.stringify(this.colour));
  }

  showColour() {
    const off = this.colour.q === 'off';
    const set = this.colour.scale === 'set';
    for (const [box, v] of [[this.qBox, this.colour.q], [this.modeBox, this.colour.mode], [this.scaleBox, this.colour.scale]] as const)
      box.querySelectorAll<HTMLButtonElement>('button').forEach((b) => b.classList.toggle('on', b.dataset.v === v));
    this.modeBox.hidden = this.scaleBox.hidden = this.legend.hidden = off;
    this.scaleInput.hidden = !set;
    this.legend.querySelector<HTMLElement>('.bl-unit')!.hidden = !set;
    this.legend.querySelector<HTMLElement>('.bl-hi')!.hidden = set;
    const q = this.colour.q;
    if (q !== 'off') {
      this.legend.querySelector('.bl-unit')!.textContent = q === 'M' ? 'N·m' : 'N';
      if (set && document.activeElement !== this.scaleInput) this.scaleInput.value = String(this.colour.fixed[q] ?? 1);
    }
  }

  /** Turn on the beam analysis an example asks for: its colouring, and deflection drawn (side panel and saved). */
  showAnalysis(a: NonNullable<(typeof presets)[number]['analysis']>) {
    Object.assign(this.colour, { q: a.colour, mode: a.mode, scale: a.scale });
    this.colourPeak = 0;
    this.saveColour();
    this.showColour();
    if (a.deflect) {
      this.deflect.on = true;
      this.deflect.scale = a.deflect;
      $<HTMLInputElement>('#deflect').checked = true;
      $<HTMLInputElement>('#deflect-scale').value = String(a.deflect);
      localStorage.setItem(DEFLECT_KEY, JSON.stringify(this.deflect));
    }
  }

  /**
   * The bars' colours: every bar by the chosen force while it runs, and the bar whose diagram is in
   * the graph panel by that diagram (on its scale). Updates the side panel's scale as well.
   */
  shadesNow(): Scene['beamShades'] {
    const out: NonNullable<Scene['beamShades']> = [];
    const shown = this.shadeNow();
    const q = this.colour.q;
    const unit = q === 'M' ? 'N·m' : 'N';
    if (q !== 'off' && this.app.sim && this.app.history.t.length) {
      const ds = this.app.design.links.filter((l) => l.id !== shown?.link).map((l) => ({ link: l.id, d: this.now(l.id) }));
      const peaks = ds.map(({ d }) => (d ? Math.abs(peak(d[q]).v) : 0)).map((v) => (Number.isFinite(v) ? v : 0));
      const frameMax = Math.max(0, ...peaks);
      this.colourPeak = Math.max(this.colourPeak, frameMax);
      const red = Math.max(this.colour.scale === 'set' ? (this.colour.fixed[q] ?? 1) : this.colour.scale === 'run' ? this.colourPeak : frameMax, 1e-9);
      this.colourScale = red;
      ds.forEach(({ link, d }, k) => {
        if (!d) return;
        if (this.colour.mode === 'max') {
          const f = Math.min(1, peaks[k] / red);
          out.push({ link, s: [0, 1], f: [f, f], marker: null });
        } else {
          // along it, on the same scale as every other bar
          out.push({ link, s: d.s.map((x) => x / d.L), f: d[q].map((v) => (Number.isFinite(v) ? Math.min(1, Math.abs(v) / red) : 0)), marker: null });
        }
      });
      this.legend.querySelector('.bl-hi')!.textContent = `${red.toPrecision(3)} ${unit}`;
    } else if (q !== 'off') this.legend.querySelector('.bl-hi')!.textContent = 'while running';
    if (shown) out.push(shown);
    return out;
  }

  /** The right-click list's number boxes for the Beam forces block: deflection, E and I, breaking, the colour scale. */
  commands(): Command[] {
    const out: Command[] = [];
      const numbers: [string, string, string][] = [
        ['#deflect-scale', 'Deflection drawn larger by', '×'],
        ['#beam-E', "Young's modulus E (default for bars)", 'GPa'],
        ['#beam-I', 'Second moment of area I (default for bars)', 'cm⁴'],
        ['#break-at', 'Bars break at bending moment', 'N·m'],
        ['#beam-scale', 'Beam colour: value drawn red', ''],
      ];
      for (const [id, label, unit] of numbers) {
        const input = $<HTMLInputElement>(id);
        if (usable(input))
          out.push({ label, group: 'Beam forces', value: { type: 'number', min: input.min, max: input.max, step: input.step, get: () => input.value, set: (v) => drive(input, v, true, ['change']), unit: id === '#beam-scale' ? textOf($('#beam-legend .bl-unit')) : unit } });
      }
    return out;
  }
}
