/**
 * The gallery's side of the app (the panel itself is ui/gallery.ts): the user's projects saved in
 * this browser, the examples as gallery items, opening and importing them, and asking first
 * when the drawing has unsaved changes. It saves to the project open (`DesignDocument.project`);
 * with none open (a first visit, an example, a project from a file), as a new one, asking its name.
 *
 * @module
 */
import type { DesignDocument } from '../app/DesignDocument';
import { type Design, emptyDesign } from '../mechanics/model';
import { askDialog } from '../ui/dialog';
import type { ProjectFile } from '../ui/files';
import { Gallery, type GalleryItem, MY_PROJECTS } from '../ui/gallery';
import type { Messages } from '../ui/messages';
import { presets } from '../ui/presets';
import type { Cue } from '../audio/sound';
import { $ } from '../ui/dom';
import type { Command } from '../ui/palette';

// ---- the gallery (ui/gallery.ts): the user's projects, saved in this browser, and the examples ----
/** A project kept in the gallery: its name and description (the user's to edit), when, and the project itself. */
export interface StoredProject {
  id: string;
  name: string;
  description: string;
  savedAt: string;
  project: ProjectFile;
}

export const PROJECTS_KEY = 'linkage-lab:projects';

export const when = (iso: string) => {
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? '' : d.toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });
};

export const NO_WARN_KEY = 'linkage-lab:no-unsaved-warning';

/** What the gallery needs from the rest of the app. */
export interface GalleryControllerApp {
  readonly applyProject: (project: ProjectFile, d: Design, of: { project: string; title: string }) => unknown;
  readonly buildProject: () => ProjectFile;
  readonly doc: DesignDocument;
  /** Write the project to a file; whether it was. */
  readonly exportProject: () => Promise<boolean>;
  readonly messages: Messages;
  readonly normaliseDesign: (raw: unknown) => Design | null;
  readonly openPreset: (i: number) => void;
  /** Bring back what a reload lost of the project open. */
  readonly resume: (project: ProjectFile, d: Design, title: string) => void;
  readonly sfx: (c: Cue) => void;
  readonly startImport: (d: Design, label: string) => void;
}

/** Said when the browser had no room for a project's run. */
const NO_RUN = ', without the run its graphs show (the browser has no room for it: a file keeps it)';

/** A new project's name, unless one is given. */
const UNTITLED = 'Untitled project';

/** Connects the gallery panel to the user's saved projects and to opening examples and projects. */
export class GalleryController {
  readonly gallery: Gallery;

  constructor(private readonly app: GalleryControllerApp) {
    this.gallery = new Gallery({
      items: this.items.bind(this),
      open: (key) => {
        if (key.startsWith('e:')) void this.requestPreset(Number(key.slice(2)));
        else void this.requestProject(key);
      },
      import: (key) => {
        const sp = this.projectOf(key);
        const p = key.startsWith('e:') ? presets[Number(key.slice(2))] : null;
        if (sp) this.app.startImport(this.designCopy(sp.project.design), sp.name);
        else if (p) this.app.startImport(p.build(), p.name);
      },
      create: () => this.create(),
      replace: (key) => this.saveOver(key.slice(2)),
      rename: (key, name, description) => {
        const list = this.projects();
        const sp = list.find((x) => `p:${x.id}` === key);
        if (!sp) return;
        Object.assign(sp, { name, description });
        if (this.storeProjectList(list) && sp.id === this.app.doc.project) this.app.doc.title = name;
      },
      remove: async (key) => {
        const sp = this.projectOf(key);
        if (!sp) return false;
        const a = await askDialog({ title: `Delete “${sp.name}”?`, body: 'It is removed from the gallery in this browser. This cannot be undone (a copy saved to a file stays).', buttons: [{ id: 'delete', label: 'Delete', primary: true }, { id: 'cancel', label: 'Cancel' }] });
        if (a.choice !== 'delete') return false;
        this.storeProjectList(this.projects().filter((x) => x.id !== sp.id));
        if (sp.id === this.app.doc.project) this.app.doc.lostProject();
        this.app.messages.notify(`Deleted “${sp.name}” from the gallery.`);
        return true;
      },
    });
    $<HTMLButtonElement>('#gallery-btn').addEventListener('click', () => this.gallery.open());
    $<HTMLButtonElement>('#save-project').addEventListener('click', () => void this.save());
  }

  /** The user's projects in this browser, newest first. */
  projects(): StoredProject[] {
    try {
      const list = JSON.parse(localStorage.getItem(PROJECTS_KEY) ?? '[]');
      return Array.isArray(list) ? list.filter((x) => x && typeof x.id === 'string' && x.project?.design) : [];
    } catch {
      return [];
    }
  }

  /** Keep the user's projects, if the browser has room for them. */
  private fits(list: StoredProject[]): boolean {
    try {
      localStorage.setItem(PROJECTS_KEY, JSON.stringify(list));
      return true;
    } catch {
      return false;
    }
  }

  /** Keep the user's projects, `saved` (the one just saved) without its run if there is no room for that; what was kept: all, all but the run, or (said so) nothing. */
  private storeSaved(list: StoredProject[], saved: StoredProject): 'all' | 'no run' | null {
    if (this.fits(list)) return 'all';
    if (!saved.project.run) return this.storeProjectList(list) ? 'all' : null;
    delete saved.project.run;
    return this.storeProjectList(list) ? 'no run' : null;
  }

  /** Keep the user's projects; false (and said so) if the browser has no room for them. */
  storeProjectList(list: StoredProject[]): boolean {
    if (this.fits(list)) return true;
    this.app.messages.notify("The browser has no room left to keep this project: export it to a file instead (Save & load), or delete some from the gallery.", 'error');
    return false;
  }

  /** A saved design made whole (from a copy: what is stored stays as it was). */
  designCopy(raw: unknown) {
    return this.app.normaliseDesign(JSON.parse(JSON.stringify(raw))) ?? emptyDesign();
  }

  items(): GalleryItem[] {
    const own = this.projects().map((sp): GalleryItem => ({ key: `p:${sp.id}`, group: MY_PROJECTS, name: sp.name, description: sp.description, notes: `Your project${sp.id === this.app.doc.project ? ' · open' : ''} · saved ${when(sp.savedAt)}`, design: () => this.designCopy(sp.project.design), editable: true, current: sp.id === this.app.doc.project }));
    const examples = presets.map((p, i): GalleryItem => ({
      key: `e:${i}`,
      group: p.group,
      name: p.name,
      description: p.description ?? '',
      notes: `${p.group}${p.topView ? ' · seen from above (no gravity)' : ''}${p.follow ? ' · the view follows it' : ''}`,
      design: () => p.build(),
    }));
    return [...own, ...examples];
  }

  projectOf(key: string) {
    return this.projects().find((x) => `p:${x.id}` === key);
  }

  /** Save to the project open, or as a new one (asking its name) if none is, or it is no longer in the gallery; whether it was. */
  async save(): Promise<boolean> {
    const { project } = this.app.doc;
    if (project !== null && this.projectOf(`p:${project}`)) return this.saveOver(project);
    return this.saveAs();
  }

  /** Save what is open over a project of the gallery's, which is then the project open; whether it was. */
  private saveOver(id: string): boolean {
    const list = this.projects();
    const sp = list.find((x) => x.id === id);
    if (!sp) return false;
    Object.assign(sp, { project: this.app.buildProject(), savedAt: new Date().toISOString() });
    return this.kept(sp, this.storeSaved(list, sp));
  }

  /** Save what is open as a new project, asking its name, and go on with that one; whether it was. */
  async saveAs(): Promise<boolean> {
    const { title, project } = this.app.doc;
    const name = await this.askName('Save as a new project', `${project === null ? 'No project is open. ' : ''}A new one is made in the gallery, kept in this browser.`, title === 'linkage' ? UNTITLED : title, 'Save');
    if (name === null) return false;
    const sp = this.newProject(name, this.app.buildProject());
    return this.kept(sp, this.storeSaved([sp, ...this.projects()], sp));
  }

  /** Make a new project (asking about unsaved changes, then its name): an empty drawing with the settings there are, and no graphs nor pinned inspectors; kept in the gallery, and opened. Whether it was. */
  async create(): Promise<boolean> {
    if (!(await this.confirmReplace('A new project'))) return false;
    const name = await this.askName('New project', 'It starts with an empty drawing and the settings as they are now, and is kept in the gallery, in this browser.', UNTITLED, 'Create');
    if (name === null) return false;
    const sp = this.newProject(name, { ...this.app.buildProject(), design: emptyDesign(), view: undefined, graphs: [], pins: [], run: undefined });
    if (!this.storeProjectList([sp, ...this.projects()])) return false;
    this.app.applyProject(sp.project, emptyDesign(), { project: sp.id, title: name });
    this.app.messages.notify(`New project “${name}”, in the gallery.`);
    return true;
  }

  /** Ask a project's name; null if cancelled. */
  private async askName(title: string, body: string, value: string, button: string): Promise<string | null> {
    const a = await askDialog({ title, body, text: { label: 'Name', value }, buttons: [{ id: 'ok', label: button, primary: true }, { id: 'cancel', label: 'Cancel' }] });
    return a.choice === 'ok' ? a.text || UNTITLED : null;
  }

  private newProject(name: string, project: ProjectFile): StoredProject {
    return { id: `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`, name, description: '', savedAt: new Date().toISOString(), project };
  }

  /** What is open was saved as `sp` (all of it, or without its run; null: it was not): it is the project open, and says so. Whether it was saved. */
  private kept(sp: StoredProject, what: 'all' | 'no run' | null): boolean {
    if (!what) return false;
    this.app.doc.savedAs(sp.id, sp.name);
    this.app.sfx('place');
    this.app.messages.notify(`Saved “${sp.name}” in the gallery${what === 'no run' ? NO_RUN : ''}.`);
    return true;
  }

  /** The page was loaded: the project open before, if the drawing is still of one the gallery has, goes on. */
  resume() {
    const { doc } = this.app;
    if (doc.project === null) return;
    const sp = this.projectOf(`p:${doc.project}`);
    if (!sp) return doc.lostProject();
    this.app.resume(sp.project, this.designCopy(sp.project.design), sp.name);
  }

  /**
   * Whether to go ahead with `what` (as it starts a sentence), which replaces the drawing: yes at once if it has no unsaved changes
   * (or the user said not to ask); else asked, with saving first as a choice.
   */
  async confirmReplace(what: string): Promise<boolean> {
    const muted = localStorage.getItem(NO_WARN_KEY) === '1' || sessionStorage.getItem(NO_WARN_KEY) === '1';
    if (!this.app.doc.unsaved || muted) return true;
    const a = await askDialog({
      title: 'Your design has unsaved changes',
      body: `${what} replaces your drawing, which has changes not saved. Undo can bring it back until you reload the page.`,
      buttons: [
        { id: 'save', label: 'Save first' },
        { id: 'export', label: 'Export to a file first…' },
        { id: 'open', label: 'Open without saving', primary: true },
        { id: 'cancel', label: 'Cancel' },
      ],
      remember: true,
    });
    if (a.remember === 'forever') localStorage.setItem(NO_WARN_KEY, '1');
    else if (a.remember === 'session') sessionStorage.setItem(NO_WARN_KEY, '1');
    return this.goAhead(a.choice);
  }

  /** Whether to go ahead after the answer: not on Cancel, nor if saving first did not happen (a name or a file not given; no room in the gallery). */
  private async goAhead(choice: string): Promise<boolean> {
    if (choice === 'cancel') return false;
    if (choice === 'save') return this.save();
    if (choice === 'export') return this.app.exportProject();
    return true;
  }

  /** Open example i (asking first about unsaved changes). */
  async requestPreset(i: number) {
    const p = presets[i];
    if (p && (await this.confirmReplace(`Opening “${p.name}”`))) this.app.openPreset(i);
  }

  /** Open one of the user's projects from the gallery (asking first about unsaved changes). */
  async requestProject(key: string) {
    const sp = this.projectOf(key);
    if (!sp || !(await this.confirmReplace(`Opening “${sp.name}”`))) return;
    this.app.applyProject(sp.project, this.designCopy(sp.project.design), { project: sp.id, title: sp.name });
    this.app.messages.notify(`Opened your project “${sp.name}”: its drawing, settings and view.`);
  }

  /** The right-click list's entries for the gallery and every example. */
  commands(): Command[] {
    const out: Command[] = [];
      out.push({ label: 'Open the gallery…', group: 'File', keywords: 'gallery examples presets projects browse', run: () => this.gallery.open() });
      out.push({ label: 'Save project', group: 'File', hint: 'Ctrl S', keywords: 'save browser gallery project store', run: () => void this.save() });
      out.push({ label: 'Save as a new project…', group: 'File', keywords: 'save as copy duplicate browser gallery project store', run: () => void this.saveAs() });
      out.push({ label: 'New project…', group: 'File', keywords: 'new create empty gallery project', run: () => void this.create() });
      presets.forEach((p, i) =>
        out.push({
          label: p.name,
          group: 'Example',
          keywords: p.group,
          run: () => void this.requestPreset(i),
        }),
      );
    return out;
  }
}
