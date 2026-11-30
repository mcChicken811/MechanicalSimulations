/**
 * The side panel's Save & load block: designs (the drawing) and projects (the drawing and every
 * setting) saved to and read from files, opened in place of the drawing or imported into it.
 *
 * @module
 */
import type { BeamAnalysis, BeamColour } from '../../app/BeamAnalysis';
import { errorText } from '../../app/Deriver';
import { type DesignDocument, normaliseDesign } from '../../app/DesignDocument';
import type { History } from '../../app/History';
import { packRun, readRun, rebuildRun, type RunRecord, type SavedRun } from '../../app/savedRun';
import type { SelectionModel } from '../../app/SelectionModel';
import type { SimulationSession } from '../../app/SimulationSession';
import type { Viewport } from '../../app/Viewport';
import type { Cue } from '../../audio/sound';
import { NO_BACKGROUND } from '../../background/background';
import { fragmentCentre } from '../../mechanics/fragment';
import type { Derivation } from '../../mechanics/derive';
import { cloneDesign, type Design } from '../../mechanics/model';
import type { ConstrainTool } from '../../tools/ConstrainTool';
import type { DuplicatePlacement } from '../../tools/DuplicatePlacement';
import type { GroundEditor } from '../../tools/GroundEditor';
import type { InitialStateTool } from '../../tools/InitialStateTool';
import type { ToolController } from '../../tools/ToolController';
import { $ } from '../../ui/dom';
import { DESIGN_FORMAT, fileName, pickJson, PROJECT_FORMAT, type ProjectFile, readFile, saveBytes, saveJson } from '../../ui/files';
import { buildPackage, packPackage } from '../../mechanics/run/package';
import type { FrictionSettings } from '../../mechanics/simulate';
import type { Messages } from '../../ui/messages';
import type { Command } from '../../ui/palette';
import type { GraphPanels } from '../graphs/GraphPanels';
import { validGraphs } from '../graphs/savedGraphs';
import type { PinnedInspectors } from '../inspector/PinnedInspectors';
import { validPins } from '../inspector/savedPins';
import { type BackgroundBlock, validBackground } from './BackgroundBlock';
import type { SideBar } from './SideBar';

// ---- Save & load: designs (the drawing) and projects (the drawing and every setting), see ui/files.ts ----
/** Side-panel controls that are part of the design (the ground) or of the beam colouring (saved with it): not saved as settings. */
export const NOT_SETTINGS = new Set(['ground', 'ground-e', 'ground-mu', 'beam-scale', 'bg-kind', 'bg-opacity', 'bg-animate', 'bg-time', 'bg-day', 'bg-birds', 'bg-weather', 'bg-sound', 'bg-style', 'bg-trigger-kind', 'bg-trigger-for']);

/** What files need from the rest of the app. */
export interface ProjectFilesApp {
  readonly beamAnalysis: BeamAnalysis;
  readonly bgBlock: BackgroundBlock;
  readonly constrainTool: ConstrainTool;
  readonly designChanged: (opts?: { keepInspector?: boolean; }) => void;
  readonly doc: DesignDocument;
  readonly duplicator: DuplicatePlacement;
  readonly friction: FrictionSettings;
  readonly graphs: GraphPanels;
  readonly pins: PinnedInspectors;
  readonly history: History;
  /** The gravity the record's run had (m/s²). */
  readonly runGravity: () => number;
  /** A design derived with a gravity (the drawing's derivation, if that is what it is). */
  readonly derive: (d: Design, gravity: number) => Derivation;
  readonly gravity: number;
  readonly settings: { damping: number };
  readonly groundEd: GroundEditor;
  readonly initialTool: InitialStateTool;
  readonly messages: Messages;
  readonly selModel: SelectionModel;
  readonly session: SimulationSession;
  readonly sfx: (c: Cue) => void;
  readonly sideBar: SideBar;
  readonly toolCtl: ToolController;
  readonly viewport: Viewport;
}

/** A select set to v (an option added if it has none such), as if by hand. */
function setSelect(el: HTMLSelectElement, v: string) {
  if (![...el.options].some((o) => o.value === v)) el.append(new Option(v, v)); // a step not in the list
  if (el.value === v) return;
  el.value = v;
  el.dispatchEvent(new Event('change', { bubbles: true }));
}

/** An input set to v as if by hand: a box ticked or not (v a boolean), else its value (v a string). */
function setInput(el: HTMLInputElement, v: boolean | string) {
  if (el.type === 'checkbox') {
    if (typeof v !== 'boolean' || el.checked === v) return;
    el.checked = v;
    el.dispatchEvent(new Event('change', { bubbles: true }));
    return;
  }
  if (typeof v !== 'string' || el.value === v) return;
  el.value = v;
  el.dispatchEvent(new Event('input', { bubbles: true }));
  el.dispatchEvent(new Event('change', { bubbles: true }));
}

/** Set the side panel's controls (by id) as if by hand, their own handlers applying them; settings kept elsewhere, and controls not on the panel, left alone. */
export function applyControls(c: Record<string, boolean | string>) {
  for (const [id, v] of Object.entries(c)) {
    const el = document.getElementById(id);
    if (!el?.closest('#toolbar')) continue;
    if (el instanceof HTMLSelectElement && typeof v === 'string') setSelect(el, v);
    else if (el instanceof HTMLInputElement && !NOT_SETTINGS.has(id)) setInput(el, v);
  }
}

/** The beam colouring as a project gives it: each part it gives that is one, the rest as it is. */
export function beamColourFrom(bc: Partial<BeamColour>, now: BeamColour): BeamColour {
  const out = { ...now };
  if (['off', 'N', 'V', 'M'].includes(bc.q as string)) out.q = bc.q!;
  if (['max', 'dist'].includes(bc.mode as string)) out.mode = bc.mode!;
  if (['now', 'run', 'set'].includes(bc.scale as string)) out.scale = bc.scale!;
  if (bc.fixed && typeof bc.fixed === 'object') out.fixed = { ...bc.fixed };
  return out;
}

/** Whether a project's view can be shown: its origin and a positive scale. */
const goodView = (v: ProjectFile['view'] | undefined): v is NonNullable<ProjectFile['view']> => !!v && [v.ox, v.oy, v.scale].every(Number.isFinite) && v.scale > 0;

/** Saving, loading and importing designs and projects. */
export class ProjectFiles {
  constructor(private readonly app: ProjectFilesApp) {
    $<HTMLButtonElement>('#save-design').addEventListener('click', () => void this.saveDesign());
    $<HTMLButtonElement>('#save-project').addEventListener('click', () => void this.saveProject());
    $<HTMLButtonElement>('#load-design').addEventListener('click', () => void this.loadDesignFile());
    $<HTMLButtonElement>('#load-project').addEventListener('click', () => void this.loadProjectFile());
    $<HTMLButtonElement>('#import-design').addEventListener('click', () => void this.importDesignFile());
    $<HTMLButtonElement>('#export-package').addEventListener('click', () => void this.exportPackage());
  }

  /**
   * Save the design as a mechanism package for training outside the app: derived and started as a
   * run here would be, with the Simulation block's settings (integrator, step, gravity, drag, friction).
   */
  /** The design as a mechanism package, with the Simulation block's settings; throws if it cannot be packaged. */
  packageBytes(): Uint8Array {
    const st = this.app.session.stepping;
    return packPackage(buildPackage(this.app.session.unbroken ?? this.app.doc.design, { gravity: this.app.gravity, damping: this.app.settings.damping, friction: { ...this.app.friction }, integrator: st.integrator, step: st.h, tolerance: st.tolerance }));
  }

  async exportPackage(): Promise<boolean> {
    let bytes: Uint8Array;
    try {
      bytes = this.packageBytes();
    } catch (e) {
      this.app.messages.notify(`This design could not be packaged: ${errorText(e)}`);
      return false;
    }
    const ok = await saveBytes(bytes, `${this.app.doc.title}.llpkg`, 'Linkage Lab mechanism package', '.llpkg');
    if (ok) this.app.messages.notify(`Exported the mechanism package (${(bytes.length / 1024).toFixed(0)} KB). Train with: linkage-lab train spec.json ${this.app.doc.title}.llpkg`);
    return ok;
  }

  /** The side panel's settings, by control id: ticked or not, or the value. */
  captureControls(): Record<string, boolean | string> {
    const out: Record<string, boolean | string> = {};
    document.querySelectorAll<HTMLInputElement | HTMLSelectElement>('#toolbar input[id], #toolbar select[id]').forEach((el) => {
      if (NOT_SETTINGS.has(el.id)) return;
      out[el.id] = el instanceof HTMLInputElement && el.type === 'checkbox' ? el.checked : el.value;
    });
    return out;
  }

  /** Set the side panel's controls as if by hand (their own handlers apply them), from captureControls. */
  applyControls(c: Record<string, boolean | string>) {
    applyControls(c);
  }

  /** Save the drawing as a design file; whether it was (false: cancelled). */
  async saveDesign(): Promise<boolean> {
    const ok = await saveJson({ format: DESIGN_FORMAT, version: 1, design: this.app.doc.persistable() }, fileName(this.app.doc.title, 'design'), 'Linkage Lab design');
    if (ok) {
      this.app.doc.setUnsaved(false);
      this.app.messages.notify('Design saved.');
    }
    return ok;
  }

  /** The project as it is now: the drawing, the side panel's settings, the beam colouring, the view, the background, the graph panels with the run they show, the pinned inspectors. */
  buildProject(): ProjectFile {
    return { format: PROJECT_FORMAT, version: 1, savedAt: new Date().toISOString(), design: cloneDesign(this.app.doc.persistable()), controls: this.captureControls(), beamColour: { ...this.app.beamAnalysis.colour, fixed: { ...this.app.beamAnalysis.colour.fixed } }, view: { ...this.app.viewport.view }, background: this.app.bgBlock.backgroundNow(), graphs: this.app.graphs.saved(), pins: this.app.pins.saved(), run: this.runToSave() };
  }

  /** The record of the run the graphs show, with the settings it had if they have changed since; none with no graphs, or no run. */
  private runToSave(): object | undefined {
    const r = this.app.session.record;
    if (!r || !this.app.graphs.all.length) return undefined;
    const own = JSON.stringify(r.design) === JSON.stringify(this.app.doc.persistable());
    const run = packRun(r, this.app.history, this.app.runGravity(), own ? null : r.design);
    return run ? { ...run, settingsThen: this.app.graphs.settingsThen() } : undefined;
  }

  /** The run of a project opened (its drawing already in place), the record of its frames and whether it could be taken. */
  private runOf(project: ProjectFile): { record: RunRecord; saved: SavedRun } | null {
    const saved = readRun(project.run);
    const design = saved && (saved.design ? normaliseDesign(saved.design) : cloneDesign(this.app.doc.design));
    if (!saved || !design) return null;
    try {
      const record = rebuildRun(saved, design, this.app.derive(design, saved.gravity));
      return record && { record, saved };
    } catch {
      return null; // (a design that cannot be derived)
    }
  }

  async saveProject(): Promise<boolean> {
    const project = this.buildProject();
    const ok = await saveJson(project, fileName(this.app.doc.title, 'project'), 'Linkage Lab project');
    if (ok) {
      this.app.doc.setUnsaved(false);
      this.app.messages.notify('Project saved: the drawing, every setting, the view and the graphs with their run.');
    }
    return ok;
  }

  /** Ask for a file and read the design in it (a design, a project, or a bare design); null if cancelled or unreadable (said so). */
  async openDesignFile(want: 'design' | 'project'): Promise<{ design: Design; project: ProjectFile | null; name: string } | null> {
    let picked;
    try {
      picked = await pickJson();
    } catch (e) {
      this.app.messages.notify(errorText(e), 'error');
      return null;
    }
    if (!picked) return null;
    const read = readFile(picked.data);
    const d = read && normaliseDesign(read.design);
    if (!read || !d) {
      this.app.messages.notify(`${picked.name} is not a Linkage Lab ${want}.`, 'error');
      return null;
    }
    if (want === 'project' && !read.project) {
      this.app.messages.notify(`${picked.name} is a design, not a project: use Load design to open it (it has no settings).`, 'warn');
      return null;
    }
    return { design: d, project: read.project, name: picked.name.replace(/\.(design|project)?\.?json$/i, '') };
  }

  /** Put a design in place of the drawing (one undo step). */
  replaceDesign(d: Design, title: string) {
    this.app.session.stop();
    if (this.app.initialTool.active || !this.app.initialTool.menu.hidden) this.app.initialTool.cancel();
    this.app.duplicator.active = null;
    this.app.doc.pushUndo();
    this.app.doc.open(d);
    this.app.doc.title = title;
    this.app.selModel.current = null;
    this.app.selModel.multi = null;
    this.app.constrainTool.active = null;
    this.app.groundEd.selected = null;
    this.app.groundEd.syncUI();
    this.app.designChanged();
  }

  async loadDesignFile() {
    const f = await this.openDesignFile('design');
    if (!f) return;
    this.replaceDesign(f.design, f.name);
    this.app.doc.setUnsaved(false); // as it is in the file
    this.app.viewport.fit();
    this.app.sfx('preset');
    this.app.messages.notify(`Loaded ${f.name}${f.project ? ' (the drawing from that project; its settings are left as they are)' : ''}.`);
  }

  async loadProjectFile() {
    const f = await this.openDesignFile('project');
    if (!f || !f.project) return;
    const shown = this.applyProject(f.project, f.design, f.name);
    this.app.messages.notify(`Loaded project ${f.name}: its drawing, settings and view.${shown ? '' : ' Its last run could not be read, or this version simulates it differently: Play to fill its graphs.'}`);
  }

  /** Put a project in place of everything: its drawing, its settings, its beam colouring, its view, its background, its graphs with the run they show and its pinned inspectors. Whether a run it has could be shown. */
  applyProject(project: ProjectFile, d: Design, title: string): boolean {
    this.replaceDesign(d, title);
    this.app.doc.setUnsaved(false);
    this.applyControls(project.controls ?? {});
    const bc = project.beamColour as Partial<BeamColour> | undefined;
    if (bc && typeof bc === 'object') {
      Object.assign(this.app.beamAnalysis.colour, beamColourFrom(bc, this.app.beamAnalysis.colour));
      this.app.beamAnalysis.saveColour();
      this.app.beamAnalysis.showColour();
    }
    const v = project.view;
    if (goodView(v)) Object.assign(this.app.viewport.view, { ox: v.ox, oy: v.oy, scale: v.scale });
    else this.app.viewport.fit();
    this.app.bgBlock.setBackground(validBackground(project.background) ?? { ...NO_BACKGROUND }); // a project without one has none
    const run = this.runOf(project);
    this.app.session.setRecord(run?.record ?? null, run?.saved.frames ?? []);
    const then = (project.run as { settingsThen?: unknown } | undefined)?.settingsThen;
    this.app.graphs.restore(validGraphs(project.graphs), typeof then === 'string' ? then : null);
    this.app.pins.restore(validPins(project.pins));
    this.app.sfx('preset');
    return !project.run || !!run;
  }

  /** Add a design to the drawing: its outline follows the mouse until a click places it (as a duplicate does). */
  async importDesignFile() {
    const f = await this.openDesignFile('design');
    if (!f) return;
    this.startImport(f.design, f.name);
  }

  /** Add design d (named `label`) to the drawing: its outline follows the mouse until a click places it. */
  startImport(d: Design, label: string) {
    if (!d.points.length) {
      this.app.messages.notify(`${label} is empty: nothing to import.`, 'warn');
      return;
    }
    this.app.session.stop();
    if (this.app.initialTool.active || !this.app.initialTool.menu.hidden) this.app.initialTool.cancel();
    this.app.toolCtl.setTool('select');
    this.app.selModel.current = null;
    this.app.selModel.multi = null;
    this.app.duplicator.active = { frag: d, centre: fragmentCentre(d), label };
    this.app.sfx('copy');
    this.app.sideBar.refreshControls();
  }

  /** The right-click list's entries for files: save, load and import. */
  commands(): Command[] {
    const out: Command[] = [];
      for (const [id, label, hint] of [['#save-design', 'Save design…', ''], ['#load-design', 'Load design…', ''], ['#import-design', 'Import design…', ''], ['#save-project', 'Save project…', 'Ctrl S'], ['#load-project', 'Load project…', '']] as const) {
        const b = $<HTMLButtonElement>(id);
        out.push({ label, group: 'File', hint: hint || undefined, keywords: `${b.title} save load open import file`, run: () => b.click() });
      }
    return out;
  }
}
