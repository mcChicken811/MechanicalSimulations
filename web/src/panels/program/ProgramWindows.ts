/**
 * The chips' program windows, one per chip, on the drawing's layer of panels (`CanvasPanels`, which
 * places, selects and stacks them): opened beside their chip, following the drawing and the run. A
 * project keeps which are open, and their places.
 *
 * @module
 */
import type { ChipError } from '../../mechanics/chips/runtime';
import type { Vec } from '../../render/render';
import { type Placement, validPlacement } from '../canvas/savedPlacement';
import type { CanvasPanels } from '../canvas/CanvasPanels';
import { ProgramWindow, type ProgramWindowApp } from './ProgramWindow';

/** A program window open: its chip, and its place. */
export interface SavedProgramWindow extends Placement {
  chip: number;
}

/** The program windows open in a project file, one to a chip. */
export function validProgramWindows(v: unknown): SavedProgramWindow[] {
  if (!Array.isArray(v)) return [];
  const out = new Map<number, SavedProgramWindow>();
  for (const x of v as (Partial<SavedProgramWindow> | null)[]) {
    const place = validPlacement(x);
    if (place && Number.isInteger(x!.chip)) out.set(x!.chip!, { ...place, chip: x!.chip! });
  }
  return [...out.values()];
}

/** The program windows. */
export class ProgramWindows {
  private readonly windows = new Map<number, ProgramWindow>();

  constructor(
    private readonly app: ProgramWindowApp,
    private readonly layer: CanvasPanels,
  ) {}

  /** The chips whose windows are open. */
  get open(): number[] {
    return [...this.windows.keys()];
  }

  /** Open a chip's program in its window (or bring its window forward, opened out). */
  async show(chip: number) {
    const existing = this.windows.get(chip);
    if (existing) {
      existing.fold(false);
      this.layer.activate(existing);
      return;
    }
    const c = this.app.chips().find((x) => x.id === chip);
    if (!c) return;
    // beside the chip, up and to the right, kept on screen; at its default size, whatever the zoom
    const p = this.app.chipAt(c) ?? this.app.toWorld([innerWidth / 2, innerHeight / 2]);
    const s = this.app.toScreen(p);
    const corner: Vec = [Math.min(Math.max(16, s[0] + 60), innerWidth - 580), Math.min(Math.max(70, s[1] - 300), innerHeight - 480)];
    const w = this.add(chip, this.app.toWorld(corner));
    this.layer.place();
    if (!(await w.load())) this.drop(w);
  }

  private add(chip: number, at: Vec): ProgramWindow {
    const w = new ProgramWindow(this.app, chip, at);
    w.onClose = () => this.close(chip);
    this.windows.set(chip, w);
    this.layer.add(w);
    return w;
  }

  /** A window found to have no program to show: closed, unless it already was. */
  private drop(w: ProgramWindow) {
    if (this.windows.get(w.chip) === w) this.close(w.chip);
  }

  /** The program windows as a project keeps them. */
  saved(): SavedProgramWindow[] {
    return [...this.windows].map(([chip, w]) => ({ ...w.placement(), chip }));
  }

  /** The program windows of a project in place of those open (those whose chips are in the drawing). */
  restore(v: unknown) {
    for (const chip of this.open) this.close(chip);
    for (const s of validProgramWindows(v)) if (this.app.chips().some((c) => c.id === s.chip)) void this.reopen(s);
  }

  private async reopen(s: SavedProgramWindow) {
    const w = this.add(s.chip, s.at);
    w.setPlacement({ ...s, collapsed: false }); // (an editor loads open)
    if (await w.load(false)) w.fold(!!s.collapsed);
    else this.drop(w);
  }

  /** Close a chip's window, keeping its edits. */
  close(chip: number) {
    const w = this.windows.get(chip);
    if (!w) return;
    this.windows.delete(chip);
    this.layer.remove(w);
  }

  /** A chip's console changed. */
  consoleChanged(chip: number) {
    this.windows.get(chip)?.consoleChanged();
  }

  /** A chip's program stopped with an error. */
  stopped(e: ChipError) {
    this.windows.get(e.chip)?.stopped(e);
  }

  /** A run started or stopped. */
  runChanged() {
    for (const w of this.windows.values()) w.runChanged();
  }

  /** The drawing changed: windows follow their programs, and close when their chips or programs go. */
  designChanged() {
    for (const [chip, w] of this.windows) if (!w.designChanged()) this.close(chip);
  }
}
