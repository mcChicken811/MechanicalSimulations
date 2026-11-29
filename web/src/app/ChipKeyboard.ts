/**
 * The keyboard as the chips' teleop node: while a run goes and a chip's program listens to
 * `/keyboard`, keys pressed on the page go to the chips (each press and release, not the
 * keyboard's repeats, at each chip's next tick) instead of being the app's shortcuts, which then
 * take Option (Alt). Keys typed into a field or an editor stay there. A key still held when the
 * page loses the keyboard is released, so a program never sees a key held forever.
 *
 * @module
 */
import type { KeyEvent } from '../mechanics/chips/runtime';
import type { SimulationSession } from './SimulationSession';

/** What it needs from the rest of the app. */
export interface ChipKeyboardApp {
  readonly session: SimulationSession;
  /** Whether a chip's program in the run listens to the keyboard. */
  readonly listening: () => boolean;
  /** Give a key event to the run's chips. */
  readonly key: (e: KeyEvent) => void;
  /** Whether a dialog or the gallery has the keys. */
  readonly modal: () => boolean;
}

/** A key's name for programs: the browser's `key`, letters in lower case, `' '` as `'space'`. */
export function keyName(e: { key: string }): string {
  return e.key === ' ' ? 'space' : e.key.length === 1 ? e.key.toLowerCase() : e.key;
}

/** A shortcut's key: with Option (Alt) the physical key's (on a Mac, Option+R types ®). */
export function shortcutKey(e: { key: string; code: string; altKey: boolean }): string {
  if (!e.altKey) return e.key;
  const m = /^(?:Key|Digit)(.)$/.exec(e.code);
  return m ? m[1].toLowerCase() : e.code === 'Space' ? ' ' : e.key;
}

/** The page's keys, for the chips. */
export class ChipKeyboard {
  /** The keys given to the chips and not yet released: code to name. */
  private readonly held = new Map<string, string>();

  constructor(private readonly app: ChipKeyboardApp) {
    // (in the capture phase on the window: before the app's shortcuts, which listen as the event bubbles)
    window.addEventListener('keydown', (e) => this.down(e), { capture: true });
    window.addEventListener('keyup', (e) => this.up(e), { capture: true });
    window.addEventListener('blur', () => this.releaseAll());
    app.session.on('stopped', () => this.held.clear()); // (the run's chips are gone)
  }

  /** Whether keys go to the chips now. */
  get on(): boolean {
    return this.app.session.running && this.app.listening();
  }

  private down(e: KeyboardEvent) {
    if (!this.on || e.altKey || e.metaKey || e.ctrlKey || this.app.modal()) return; // (Ctrl/⌘ keys stay the app's: undo, copy)
    if ((e.target as HTMLElement).closest?.('input, select, textarea, [data-own-keys]')) return;
    e.preventDefault();
    e.stopImmediatePropagation();
    if (e.repeat || this.held.has(e.code)) return;
    const key = keyName(e);
    this.held.set(e.code, key);
    this.app.key({ key, code: e.code, down: true });
  }

  private up(e: KeyboardEvent) {
    const key = this.held.get(e.code);
    if (key === undefined) return; // (released even if the run has paused since: the chips have it when it goes on)
    e.preventDefault();
    e.stopImmediatePropagation();
    this.held.delete(e.code);
    this.app.key({ key, code: e.code, down: false });
  }

  private releaseAll() {
    for (const [code, key] of this.held) this.app.key({ key, code, down: false });
    this.held.clear();
  }
}
