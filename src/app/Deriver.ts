/**
 * Deriving the equations of motion, and typesetting them into the equations panel. Deriving and
 * typesetting a big mechanism takes a while (a 30-link chain: about a second), so both run as
 * generators, a slice at a time, behind a green fill in the panel; the new equations appear only
 * once both are done. Starting a job cancels the one before.
 *
 * @module
 */
import { type Derivation, deriveEquations, deriveSteps } from '../mechanics/derive';
import { cloneDesign, type Design } from '../mechanics/model';
import type { FrictionSettings } from '../mechanics/simulate';
import { enableLongEquations, eomPanelSteps } from '../ui/eomPanel';
import { $ } from '../ui/dom';

// ---- derivation --------------------------------------------------------------
// Deriving and typesetting a big mechanism takes a while (a 30-link chain: about a second), so
// both run as generators, a slice at a time, and the equations panel shows a green fill
// meanwhile. The new equations appear only once both are done.
export const SLICE_MS = 12; // work per slice, so the page keeps repainting

// work per slice, so the page keeps repainting
export const PROGRESS_DELAY_MS = 150; // quick jobs swap the panel without showing progress

// quick jobs swap the panel without showing progress
export const DERIVE_SHARE = 0.7; // part of the bar for deriving; the rest is typesetting

export const errorText = (e: unknown) => (e instanceof Error ? e.message : String(e));

/** What deriving needs from the rest of the app. */
export interface DeriverApp {
  readonly GRAVITY: number;
  readonly design: Design;
  readonly eomEl: HTMLDivElement;
  readonly friction: FrictionSettings;
  readonly groundNote: () => { zeta: number; omega: number; points: [number, number][]; restitution: number; friction: number; } | null;
  readonly settings: { gravity: boolean; labels: boolean; follow: boolean; damping: number; stiffness: number; speed: number; };
}

/** The current derivation, worked out after each edit (or at once when Play needs it), and the panel showing it. */
export class Deriver {
  derivation: Derivation | null = null;
  error: string | null = null;
  // part of the bar for deriving; the rest is typesetting
  readonly eomProgress: HTMLDivElement;
  readonly eomFill: HTMLDivElement;
  readonly eomProgressText: HTMLSpanElement;
  deriveTimer: number = 0;
  jobToken: number; // starting a job bumps it, which cancels the job before
  // starting a job bumps it, which cancels the job before
  jobStart: number = 0;
  deriving: boolean = false;

  constructor(private readonly app: DeriverApp) {
    this.eomProgress = $<HTMLDivElement>('#eom-progress');
    this.eomFill = $<HTMLDivElement>('#eom-progress .fill');
    this.eomProgressText = $<HTMLSpanElement>('#eom-progress .label');
    enableLongEquations(this.app.eomEl);
    this.jobToken = 0;
  }

  schedule() {
    clearTimeout(this.deriveTimer);
    this.deriveTimer = window.setTimeout(this.inBackground.bind(this), 40);
  }

  deriveOptions() {
    return ({ gravity: this.app.settings.gravity ? this.app.GRAVITY : 0 });
  }

  /** Run a generator a slice at a time. It stops quietly if another job has started since. */
  runSliced<T>(steps: Generator<number, T, void>, token: number, progress: (f: number) => void, done: (v: T) => void, fail: (e: unknown) => void) {
    const tick = () => {
      if (token !== this.jobToken) return;
      const end = performance.now() + SLICE_MS;
      try {
        for (;;) {
          const r = steps.next();
          if (r.done) return done(r.value);
          if (performance.now() > end) {
            progress(r.value);
            setTimeout(tick, 0);
            return;
          }
        }
      } catch (e) {
        fail(e);
      }
    };
    tick();
  }

  newJob(): number {
    clearTimeout(this.deriveTimer);
    this.jobStart = performance.now();
    return ++this.jobToken;
  }

  /** Fill the panel with green up to fraction f, once the job has run for a moment. */
  showProgress(f: number, what: string) {
    if (performance.now() - this.jobStart < PROGRESS_DELAY_MS) return;
    this.app.eomEl.hidden = true;
    this.eomProgress.hidden = false;
    this.eomFill.style.height = `${(100 * Math.min(Math.max(f, 0), 1)).toFixed(1)}%`;
    this.eomProgressText.textContent = `${what}… ${Math.round(100 * f)}%`;
  }

  hideProgress() {
    this.eomProgress.hidden = true;
    this.app.eomEl.hidden = false;
  }

  inBackground() {
    const token = this.newJob();
    this.deriving = true;
    const snapshot = cloneDesign(this.app.design); // the design may change while this runs
    const key = this.keyOf(snapshot);
    const finish = (d: Derivation | null, err: string | null) => {
      this.deriving = false;
      this.derivation = d;
      this.error = err;
      this.madeFrom = key;
      this.typeset(token, DERIVE_SHARE);
    };
    this.runSliced(
      deriveSteps(snapshot, this.deriveOptions()),
      token,
      (f) => this.showProgress(DERIVE_SHARE * f, "Deriving Lagrange's equations"),
      (d) => finish(d, null),
      (e) => finish(null, errorText(e)),
    );
  }

  /**
   * Derive right away (Play needs the equations now), then typeset the panel in the background;
   * nothing to do if the derivation is of the design and options as they are (deriving a big
   * mechanism again took a quarter of a second as Play was pressed).
   */
  now() {
    const key = this.keyOf(this.app.design);
    if (key === this.madeFrom && !this.deriving) return;
    const token = this.newJob();
    this.deriving = false;
    try {
      this.derivation = deriveEquations(this.app.design, this.deriveOptions());
      this.error = null;
    } catch (e) {
      this.derivation = null;
      this.error = errorText(e);
    }
    this.madeFrom = key;
    this.typeset(token, 0);
  }

  /** What a derivation is made from: the design and the options, as text. */
  private keyOf(d: Design): string {
    return JSON.stringify(d) + JSON.stringify(this.deriveOptions());
  }

  /** What the current derivation (or its error) was made from (see keyOf); '' for none yet. */
  private madeFrom = '';

  /** Typeset the current derivation into the panel; the bar runs from `from` to 100 %. */
  typeset(token: number, from: number) {
    this.runSliced(
      eomPanelSteps(this.derivation, this.error, this.app.friction.enabled, this.app.groundNote()),
      token,
      (f) => this.showProgress(from + (1 - from) * f, 'Typesetting the equations'),
      (html) => {
        this.app.eomEl.innerHTML = html;
        this.hideProgress();
      },
      (e) => {
        this.app.eomEl.textContent = `Could not typeset the equations: ${errorText(e)}`;
        this.hideProgress();
      },
    );
  }

  /** Re-typeset after a display option changed; a derivation still running will typeset when done. */
  retypeset() {
    if (!this.deriving) this.typeset(this.newJob(), 0);
  }
}
