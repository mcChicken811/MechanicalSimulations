/**
 * Saving and opening files: designs (the drawing) and projects (the drawing and every setting).
 *
 * Both are JSON with a `format` tag:
 *   { "format": "linkage-lab-design",  "version": 1, "design": { … } }
 *   { "format": "linkage-lab-project", "version": 1, "design": { … }, "controls": { … }, … }
 * A bare design (as kept in the browser) opens as a design too. Saving asks where (the browser's
 * save dialog, where it has one) or downloads the file; opening asks for a file.
 *
 * @module
 */
export const DESIGN_FORMAT = 'linkage-lab-design';
export const PROJECT_FORMAT = 'linkage-lab-project';

/** A project: the design, the side panel's settings by control id, the beam colouring, the view, the background, the panels in the drawing. */
export interface ProjectFile {
  format: typeof PROJECT_FORMAT;
  version: 1;
  savedAt: string;
  design: unknown;
  controls: Record<string, boolean | string>;
  beamColour?: unknown;
  view?: { ox: number; oy: number; scale: number };
  /** The background: a scene, or an image (as a data URL) and where it lies (ui/background.ts). */
  background?: unknown;
  /** The body the view follows, when it follows one (app/Follower.ts). */
  follow?: unknown;
  /** Its training: the spec of its runs (panels/training/SpecEditor.ts). */
  training?: unknown;
  /** The graph panels: where each is and what it shows (panels/graphs/savedGraphs.ts). */
  graphs?: unknown;
  /** The inspectors pinned on the drawing: whose, and where (panels/inspector/savedPins.ts). */
  pins?: unknown;
  /** The side panels pinned on the drawing: which, and where (panels/canvas/PinnedPanels.ts). */
  sidePanels?: unknown;
  /** The chips' program windows open: whose, and where (panels/program/ProgramWindows.ts). */
  programs?: unknown;
  /** The last run's record, which the graphs are worked out from (app/savedRun.ts): only with graphs. */
  run?: unknown;
}

/** What a file holds: a design (from a design file, a project, or bare), and the project if it is one. */
export function readFile(data: unknown): { design: unknown; project: ProjectFile | null } | null {
  if (!data || typeof data !== 'object') return null;
  const o = data as Record<string, unknown>;
  if (o.format === PROJECT_FORMAT && o.design) return { design: o.design, project: o as unknown as ProjectFile };
  if (o.format === DESIGN_FORMAT && o.design) return { design: o.design, project: null };
  if (Array.isArray(o.points) && Array.isArray(o.links)) return { design: o, project: null }; // a bare design
  return null;
}

type SavePicker = (opts: { suggestedName: string; types: { description: string; accept: Record<string, string[]> }[] }) => Promise<{ createWritable(): Promise<{ write(d: Blob): Promise<void>; close(): Promise<void> }> }>;

/**
 * Save `obj` as a JSON file named like `name`: in the browser's save dialog where it has one
 * (choose the folder and name), else as a download. Whether it was saved (false: cancelled).
 */
export async function saveJson(obj: unknown, name: string, description: string): Promise<boolean> {
  return saveBlob(new Blob([JSON.stringify(obj, null, 1)], { type: 'application/json' }), name, description, '.json');
}

/** Save bytes as a file named like `name` (extension `ext`), as saveJson does. */
export async function saveBytes(bytes: Uint8Array, name: string, description: string, ext: string): Promise<boolean> {
  return saveBlob(new Blob([bytes as BlobPart], { type: 'application/octet-stream' }), name, description, ext);
}

async function saveBlob(blob: Blob, name: string, description: string, ext: string): Promise<boolean> {
  const picker = (window as unknown as { showSaveFilePicker?: SavePicker }).showSaveFilePicker;
  if (picker) {
    try {
      const handle = await picker({ suggestedName: name, types: [{ description, accept: { [blob.type]: [ext] } }] });
      const w = await handle.createWritable();
      await w.write(blob);
      await w.close();
      return true;
    } catch (e) {
      if ((e as Error).name === 'AbortError') return false; // cancelled
      // no access (a file:// page, a sandbox): download it instead
    }
  }
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = name;
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 10000);
  return true;
}

/** The file input waiting on the browser's file dialog, if one is (taken off the page once answered). */
let picking: HTMLInputElement | null = null;

/**
 * Ask for a file with the browser's file dialog: the chosen file, or null if cancelled. Call it
 * straight from a click (browsers only open the dialog for one).
 *
 * The input that opens the dialog is put on the page (out of sight) while the dialog is open,
 * and taken off once it is answered. Safari lets go of an input that is not on the page while
 * its dialog is open, and then never hears which file was chosen: nothing happens.
 * (Where the browser does not say the dialog was cancelled, an input left over from a cancelled
 * dialog goes when the next one opens.)
 */
export async function pickFile(accept: string): Promise<File | null> {
  return (await pickFiles(accept, false))?.[0] ?? null;
}

/** Ask for several files at once (Ctrl/⌘-click in the dialog): the chosen files, or null if cancelled. */
export function pickManyFiles(accept: string): Promise<File[] | null> {
  return pickFiles(accept, false, true);
}

/** Ask for a folder with the browser's folder dialog: its files (each with its path in webkitRelativePath), or null if cancelled. */
export function pickFolder(): Promise<File[] | null> {
  return pickFiles('', true);
}

/** The file dialog behind pickFile and pickFolder (see pickFile for why the input goes on the page). */
function pickFiles(accept: string, folder: boolean, many = false): Promise<File[] | null> {
  picking?.remove();
  return new Promise((resolve) => {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = accept;
    if (folder) input.webkitdirectory = true;
    if (many) input.multiple = true;
    input.tabIndex = -1;
    input.setAttribute('aria-hidden', 'true');
    input.style.cssText = 'position:fixed;left:-10000px;top:0;width:1px;height:1px;opacity:0;pointer-events:none';
    document.body.append(input);
    picking = input;
    const done = (files: File[] | null) => {
      input.remove();
      if (picking === input) picking = null;
      resolve(files);
    };
    input.addEventListener('change', () => done(input.files?.length ? [...input.files] : null), { once: true });
    input.addEventListener('cancel', () => done(null), { once: true });
    input.click();
  });
}

/** Ask for a JSON file and read it: its name and contents, or null if cancelled; throws if it is not JSON. */
export async function pickJson(): Promise<{ name: string; data: unknown } | null> {
  const file = await pickFile('.json,application/json');
  if (!file) return null;
  try {
    return { name: file.name, data: JSON.parse(await file.text()) };
  } catch {
    throw new Error(`${file.name} is not a JSON file`);
  }
}

/** A file name from a title: letters, digits and dashes. */
export function fileName(title: string, kind: 'design' | 'project'): string {
  const base = title.trim().replace(/[^\p{L}\p{N}]+/gu, '-').replace(/^-|-$/g, '') || 'linkage';
  return `${base}.${kind}.json`;
}
