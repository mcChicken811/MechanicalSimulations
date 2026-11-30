/**
 * The gallery's side of the app (the panel itself is ui/gallery.ts): the user's projects saved in
 * this browser, the examples as gallery items, opening and importing them, and asking first
 * when the drawing has unsaved changes.
 *
 * @module
 */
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
  readonly applyProject: (project: ProjectFile, d: Design, title: string) => unknown;
  readonly buildProject: () => ProjectFile;
  readonly designTitle: string;
  readonly messages: Messages;
  readonly normaliseDesign: (raw: unknown) => Design | null;
  readonly openPreset: (i: number) => void;
  readonly saveProject: () => Promise<boolean>;
  readonly setUnsaved: (v: boolean) => void;
  readonly sfx: (c: Cue) => void;
  readonly startImport: (d: Design, label: string) => void;
  readonly unsaved: boolean;
}

/** Said when the browser had no room for a project's run. */
const NO_RUN = ', without the run its graphs show (the browser has no room for it: a file keeps it)';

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
      saveCurrent: () => this.saveCurrent(),
      replace: (key) => {
        const list = this.projects();
        const sp = list.find((x) => `p:${x.id}` === key);
        if (!sp) return;
        Object.assign(sp, { project: this.app.buildProject(), savedAt: new Date().toISOString() });
        const kept = this.storeSaved(list, sp);
        if (!kept) return;
        this.app.setUnsaved(false);
        this.app.messages.notify(`Updated “${sp.name}” with the current project${kept === 'no run' ? NO_RUN : ''}.`);
      },
      rename: (key, name, description) => {
        const list = this.projects();
        const sp = list.find((x) => `p:${x.id}` === key);
        if (!sp) return;
        Object.assign(sp, { name, description });
        this.storeProjectList(list);
      },
      remove: async (key) => {
        const sp = this.projectOf(key);
        if (!sp) return false;
        const a = await askDialog({ title: `Delete “${sp.name}”?`, body: 'It is removed from the gallery in this browser. This cannot be undone (a copy saved to a file stays).', buttons: [{ id: 'delete', label: 'Delete', primary: true }, { id: 'cancel', label: 'Cancel' }] });
        if (a.choice !== 'delete') return false;
        this.storeProjectList(this.projects().filter((x) => x.id !== sp.id));
        this.app.messages.notify(`Deleted “${sp.name}” from the gallery.`);
        return true;
      },
    });
    $<HTMLButtonElement>('#gallery-btn').addEventListener('click', () => this.gallery.open());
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
    this.app.messages.notify("The browser has no room left to keep this project: save it to a file instead (Save & load), or delete some from the gallery.", 'error');
    return false;
  }

  /** A saved design made whole (from a copy: what is stored stays as it was). */
  designCopy(raw: unknown) {
    return this.app.normaliseDesign(JSON.parse(JSON.stringify(raw))) ?? emptyDesign();
  }

  items(): GalleryItem[] {
    const own = this.projects().map((sp): GalleryItem => ({ key: `p:${sp.id}`, group: MY_PROJECTS, name: sp.name, description: sp.description, notes: `Your project · saved ${when(sp.savedAt)}`, design: () => this.designCopy(sp.project.design), editable: true }));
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

  /** Save the current project to the gallery, in this browser, first in its list; its key, or null if there was no room. */
  saveCurrent(): string | null {
    const sp: StoredProject = { id: `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`, name: this.app.designTitle === 'linkage' ? 'Untitled project' : this.app.designTitle, description: '', savedAt: new Date().toISOString(), project: this.app.buildProject() };
    const kept = this.storeSaved([sp, ...this.projects()], sp);
    if (!kept) return null;
    this.app.setUnsaved(false);
    this.app.sfx('place');
    this.app.messages.notify(`Saved “${sp.name}” to the gallery, in this browser${kept === 'no run' ? NO_RUN : ''}: name it and describe it there.`);
    return `p:${sp.id}`;
  }

  /**
   * Whether to go ahead replacing the drawing with `what`: yes at once if it has no unsaved changes
   * (or the user said not to ask); else asked, with saving first as a choice.
   */
  async confirmReplace(what: string): Promise<boolean> {
    const muted = localStorage.getItem(NO_WARN_KEY) === '1' || sessionStorage.getItem(NO_WARN_KEY) === '1';
    if (!this.app.unsaved || muted) return true;
    const a = await askDialog({
      title: 'Your design has unsaved changes',
      body: `Opening “${what}” replaces your drawing, which has changes not saved. Undo can bring it back until you reload the page.`,
      buttons: [
        { id: 'gallery', label: 'Save to gallery first' },
        { id: 'save', label: 'Save to a file first…' },
        { id: 'open', label: 'Open without saving', primary: true },
        { id: 'cancel', label: 'Cancel' },
      ],
      remember: true,
    });
    if (a.remember === 'forever') localStorage.setItem(NO_WARN_KEY, '1');
    else if (a.remember === 'session') sessionStorage.setItem(NO_WARN_KEY, '1');
    return this.goAhead(a.choice);
  }

  /** Whether to go ahead after the answer: not on Cancel, nor if saving first did not happen (a file's save cancelled; no room in the gallery). */
  private async goAhead(choice: string): Promise<boolean> {
    if (choice === 'cancel') return false;
    if (choice === 'save') return this.app.saveProject();
    if (choice === 'gallery') return !!this.saveCurrent();
    return true;
  }

  /** Open example i (asking first about unsaved changes). */
  async requestPreset(i: number) {
    const p = presets[i];
    if (p && (await this.confirmReplace(p.name))) this.app.openPreset(i);
  }

  /** Open one of the user's projects from the gallery (asking first about unsaved changes). */
  async requestProject(key: string) {
    const sp = this.projectOf(key);
    if (!sp || !(await this.confirmReplace(sp.name))) return;
    this.app.applyProject(sp.project, this.designCopy(sp.project.design), sp.name);
    this.app.messages.notify(`Opened your project “${sp.name}”: its drawing, settings and view.`);
  }

  /** The right-click list's entries for the gallery and every example. */
  commands(): Command[] {
    const out: Command[] = [];
      out.push({ label: 'Open the gallery…', group: 'File', keywords: 'gallery examples presets projects browse', run: () => this.gallery.open() });
      out.push({ label: 'Save project to the gallery', group: 'File', keywords: 'save browser gallery project store', run: () => {
        this.gallery.open();
        (document.querySelector('#gallery .g-save') as HTMLButtonElement | null)?.click();
      } });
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
