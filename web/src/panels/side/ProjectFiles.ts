/**
 * The side panel's Save & load block: designs (the drawing) and projects (the drawing and every
 * setting) exported to files, projects opened from them, designs imported into the drawing or in
 * place of it. (Its Save is the gallery's: `GalleryController.save`.)
 *
 * @module
 */
import type { BeamAnalysis, BeamColour } from '../../app/BeamAnalysis';
import { errorText } from '../../app/Deriver';
import { type DesignDocument, normaliseDesign } from '../../app/DesignDocument';
import { type Follower, validBody } from '../../app/Follower';
import type { History } from '../../app/History';
import { packRun, readRun, rebuildRun, type RunRecord, type SavedRun } from '../../app/savedRun';
import type { SelectionModel } from '../../app/SelectionModel';
import type { SimulationSession } from '../../app/SimulationSession';
import type { Viewport } from '../../app/Viewport';
import type { Cue } from '../../audio/sound';
import { NO_BACKGROUND } from '../../background/background';
import { fragmentCentre } from '../../mechanics/fragment';
import type { Derivation } from '../../mechanics/derive';
import { cloneDesign, type Design, emptyDesign } from '../../mechanics/model';
import type { ConstrainTool } from '../../tools/ConstrainTool';
import type { DuplicatePlacement } from '../../tools/DuplicatePlacement';
import type { GroundEditor } from '../../tools/GroundEditor';
import type { InitialStateTool } from '../../tools/InitialStateTool';
import type { ToolController } from '../../tools/ToolController';
import { askDialog } from '../../ui/dialog';
import { $ } from '../../ui/dom';
import { DESIGN_FORMAT, fileName, pickJson, PROJECT_FORMAT, type ProjectFile, readFile, saveBytes, saveJson } from '../../ui/files';
import { buildPackage, packPackage } from '../../mechanics/run/package';
import type { FrictionSettings } from '../../mechanics/simulate';
import type { Messages } from '../../ui/messages';
import type { Command } from '../../ui/palette';
import type { GraphPanels } from '../graphs/GraphPanels';
import type { SavedPanels } from '../canvas/savedPanels';
import { type BackgroundBlock, validBackground } from './BackgroundBlock';
import type { SideBar } from './SideBar';
import { inSide, isInSide } from './sideBlocks';
import { keepSpec, keptSpec } from '../training/SpecEditor';

// ---- Save & load: designs (the drawing) and projects (the drawing and every setting), see ui/files.ts ----
/** Side-panel controls that are part of the design (the ground) or of the beam colouring (saved with it): not saved as settings. */
export const NOT_SETTINGS = new Set(['ground', 'ground-e', 'ground-mu', 'beam-scale', 'bg-kind', 'bg-opacity', 'bg-animate', 'bg-time', 'bg-day', 'bg-birds', 'bg-weather', 'bg-sound', 'bg-style', 'bg-trigger-kind', 'bg-trigger-for']);

/** The settings the browser forgets over a reload of the page, by control id (it keeps the rest: the labels, the integrator, the beam analysis, the sound…). */
const FORGOTTEN = new Set(['gravity', 'damping', 'stiffness', 'speed', 'follow', 'friction', 'fpin', 'fmesh', 'frail', 'fcool']);

/** What files need from the rest of the app. */
export interface ProjectFilesApp {
  readonly beamAnalysis: BeamAnalysis;
  readonly bgBlock: BackgroundBlock;
  readonly constrainTool: ConstrainTool;
  readonly designChanged: (opts?: { keepInspector?: boolean; }) => void;
  readonly doc: DesignDocument;
  readonly duplicator: DuplicatePlacement;
  readonly follower: Follower;
  readonly friction: FrictionSettings;
  readonly graphs: GraphPanels;
  /** The panels in the drawing, every kind. */
  readonly panels: SavedPanels;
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
    if (!el || !isInSide(el)) continue;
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
    $<HTMLButtonElement>('#export-design').addEventListener('click', () => void this.exportDesign());
    $<HTMLButtonElement>('#export-project').addEventListener('click', () => void this.exportProject());
    $<HTMLButtonElement>('#open-project').addEventListener('click', () => void this.openProjectFile());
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
    document.querySelectorAll<HTMLInputElement | HTMLSelectElement>(`${inSide('input[id]')}, ${inSide('select[id]')}`).forEach((el) => {
      if (NOT_SETTINGS.has(el.id)) return;
      out[el.id] = el instanceof HTMLInputElement && el.type === 'checkbox' ? el.checked : el.value;
    });
    return out;
  }

  /** Set the side panel's controls as if by hand (their own handlers apply them), from captureControls. */
  applyControls(c: Record<string, boolean | string>) {
    applyControls(c);
  }

  /** With no project open, the drawing in a file is saved; a project open is still to be saved itself. */
  private exported() {
    if (this.app.doc.project === null) this.app.doc.setUnsaved(false);
  }

  /** Write the drawing to a design file; whether it was (false: cancelled). */
  async exportDesign(): Promise<boolean> {
    const ok = await saveJson({ format: DESIGN_FORMAT, version: 1, design: this.app.doc.persistable() }, fileName(this.app.doc.title, 'design'), 'Linkage Lab design');
    if (ok) {
      this.exported();
      this.app.messages.notify('Design exported.');
    }
    return ok;
  }

  /** The project as it is now: the drawing, the side panel's settings, the beam colouring, the view, the background, the panels in the drawing, with the run the graphs show. */
  buildProject(): ProjectFile {
    return { format: PROJECT_FORMAT, version: 1, savedAt: new Date().toISOString(), design: cloneDesign(this.app.doc.persistable()), controls: this.captureControls(), beamColour: { ...this.app.beamAnalysis.colour, fixed: { ...this.app.beamAnalysis.colour.fixed } }, view: this.app.viewport.upright(), follow: this.app.follower.target, ...this.training(), background: this.app.bgBlock.backgroundNow(), ...this.app.panels.saved(), run: this.runToSave() };
  }

  /** Its training spec, if one is kept. */
  private training(): Pick<ProjectFile, 'training'> {
    const spec = keptSpec();
    return spec ? { training: { spec } } : {};
  }

  /** A new project: an empty drawing, with the settings and background there are now, and no panels in the drawing. */
  blankProject(): ProjectFile {
    return { ...this.buildProject(), design: emptyDesign(), view: undefined, follow: null, training: undefined, ...this.app.panels.none(), run: undefined };
  }

  /** The record of the run the graphs show, with the settings it had if they have changed since; none with no graphs, or no run. */
  private runToSave(): object | undefined {
    const r = this.app.session.record;
    if (!r || !this.app.graphs.all.length) return undefined;
    const own = JSON.stringify(r.design) === JSON.stringify(this.app.doc.persistable());
    const run = packRun(r, this.app.history, this.app.runGravity(), own ? null : r.design);
    return run ? { ...run, settingsThen: this.app.graphs.settingsThen() } : undefined;
  }

  /** The run of a project whose design is `own`: the record of its frames; null with none, or one that cannot be taken. */
  private runOf(project: ProjectFile, own: Design): { record: RunRecord; saved: SavedRun } | null {
    const saved = readRun(project.run);
    const design = saved && (saved.design ? normaliseDesign(saved.design) : cloneDesign(own));
    if (!saved || !design) return null;
    try {
      const record = rebuildRun(saved, design, this.app.derive(design, saved.gravity));
      return record && { record, saved };
    } catch {
      return null; // (a design that cannot be derived)
    }
  }

  /** Write the project to a file; whether it was (false: cancelled). */
  async exportProject(): Promise<boolean> {
    const project = this.buildProject();
    const ok = await saveJson(project, fileName(this.app.doc.title, 'project'), 'Linkage Lab project');
    if (ok) {
      this.exported();
      this.app.messages.notify('Project exported: the drawing, every setting, the view and the graphs with their run.');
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
      this.app.messages.notify(`${picked.name} is a design, not a project: import it (Design) instead (it has no settings).`, 'warn');
      return null;
    }
    return { design: d, project: read.project, name: picked.name.replace(/\.(design|project)?\.?json$/i, '') };
  }

  /** Put a design in place of the drawing (one undo step): a gallery project's, or (null) no project's, of that title; or, `of` left out, the same project's. */
  replaceDesign(d: Design, of?: { project: string | null; title: string }) {
    this.app.session.stop();
    if (this.app.initialTool.active || !this.app.initialTool.menu.hidden) this.app.initialTool.cancel();
    this.app.duplicator.active = null;
    this.app.doc.pushUndo();
    this.app.doc.open(d);
    if (of) this.app.doc.become(of.project, of.title);
    this.app.selModel.current = null;
    this.app.selModel.multi = null;
    this.app.constrainTool.active = null;
    this.app.groundEd.selected = null;
    this.app.groundEd.syncUI();
    this.app.designChanged();
  }

  /** Open a project from a file: it is not one of the gallery's until it is saved there. */
  async openProjectFile() {
    const f = await this.openDesignFile('project');
    if (!f || !f.project) return;
    const shown = this.applyProject(f.project, f.design, { project: null, title: f.name });
    this.app.messages.notify(`Opened project ${f.name}: its drawing, settings and view. Save keeps it in the gallery, as a new project.${shown ? '' : ' Its last run could not be read, or this version simulates it differently: Play to fill its graphs.'}`);
  }

  /** Put a project (a gallery's, `of.project`, or from a file) in place of everything: its drawing, its settings, its beam colouring, its view, its background, its panels in the drawing, with the run the graphs show. Whether a run it has could be shown. */
  applyProject(project: ProjectFile, d: Design, of: { project: string | null; title: string }): boolean {
    this.replaceDesign(d, of);
    keepSpec((project.training as { spec?: unknown } | undefined)?.spec ?? null); // (its own, or none: one is made for its chip)
    this.app.doc.setUnsaved(false);
    this.applyControls(project.controls ?? {});
    const bc = project.beamColour as Partial<BeamColour> | undefined;
    if (bc && typeof bc === 'object') {
      Object.assign(this.app.beamAnalysis.colour, beamColourFrom(bc, this.app.beamAnalysis.colour));
      this.app.beamAnalysis.saveColour();
      this.app.beamAnalysis.showColour();
    }
    this.showView(project);
    this.app.bgBlock.setBackground(validBackground(project.background) ?? { ...NO_BACKGROUND }); // a project without one has none
    const shown = this.showPanels(project, d);
    this.app.sfx('preset');
    return shown;
  }

  /**
   * The gallery project open before the page was reloaded: what the browser did not keep of it
   * (`FORGOTTEN`, the view, the panels in the drawing, with the graphs' run) as it was saved. The
   * drawing, with its unsaved changes, and the settings the browser keeps stay as they were left.
   */
  resume(project: ProjectFile, d: Design, title: string) {
    this.app.doc.title = title;
    this.applyControls(Object.fromEntries(Object.entries(project.controls ?? {}).filter(([id]) => FORGOTTEN.has(id))));
    this.showView(project);
    this.showPanels(project, d);
  }

  /** A project's view, and what it follows. */
  private showView(project: ProjectFile) {
    const v = project.view;
    if (goodView(v)) Object.assign(this.app.viewport.view, { ox: v.ox, oy: v.oy, scale: v.scale, rot: 0 });
    else this.app.viewport.fit();
    this.app.follower.set(validBody(project.follow));
  }

  /** A project's panels in the drawing, with the run the graphs show (of its design d, unless it has the run's own), in place of those open. Whether a run it has could be shown. */
  private showPanels(project: ProjectFile, d: Design): boolean {
    const run = this.runOf(project, d);
    this.app.session.setRecord(run?.record ?? null, run?.saved.frames ?? []);
    this.app.panels.restore(project);
    return !project.run || !!run;
  }

  /** Import a design from a file: added to the drawing, or (asked; not unless ticked) in place of it. */
  async importDesignFile() {
    const f = await this.openDesignFile('design');
    if (!f) return;
    const a = await askDialog({
      title: `Import “${f.name}”`,
      body: 'It is added to your drawing: its outline follows the mouse, and a click places it. Or it can take the place of your drawing, which Undo brings back.',
      check: 'Override the current design',
      buttons: [{ id: 'import', label: 'Import', primary: true }, { id: 'cancel', label: 'Cancel' }],
    });
    if (a.choice !== 'import') return;
    if (a.checked) this.overrideDesign(f.design, f.name);
    else this.startImport(f.design, f.name);
  }

  /** Put design d (named `label`) in place of the drawing, in the project open (its settings left as they are). */
  private overrideDesign(d: Design, label: string) {
    this.replaceDesign(d);
    this.app.viewport.fit();
    this.app.sfx('preset');
    this.app.messages.notify(`Imported ${label} in place of the drawing (Undo brings it back).`);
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

  /** The right-click list's entries for files: export, import and open. */
  commands(): Command[] {
    const out: Command[] = [];
      for (const [id, label] of [['#export-design', 'Export design…'], ['#import-design', 'Import design…'], ['#open-project', 'Open project from file…'], ['#export-project', 'Export project…']] as const) {
        const b = $<HTMLButtonElement>(id);
        out.push({ label, group: 'File', keywords: `${b.title} save load open import export file`, run: () => b.click() });
      }
    return out;
  }
}
