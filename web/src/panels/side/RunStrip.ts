/**
 * The run strip: whether the simulation runs, with Play / Pause and Reset, at the top left while the
 * side bar is away, so the run can be seen and worked without bringing the side bar back. The
 * stylesheet shows it only while the side bar is away (`#toolbar.away-left ~ #run-strip`); it
 * stands clear of the edge that brings the side bar back, so using it leaves the side bar where it is.
 *
 * @module
 */
import { $ } from '../../ui/dom';

/** The run as the strip shows it. */
export type RunState = 'editing' | 'running' | 'paused' | 'replaying' | 'replay-paused';

/** What the strip's buttons do: the same as the side bar's. */
export interface RunStripApp {
  readonly togglePlay: () => void;
  readonly reset: () => void;
}

const WORDS: Record<RunState, string> = { editing: 'Editing', running: 'Running', paused: 'Paused', replaying: 'Replaying', 'replay-paused': 'Paused' };
/** The buttons are icons, to keep the strip short of the message bar (style.css: #hint): ▶ and ❚❚. */
const PLAY = '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M4.5 2.8v10.4L13 8z" /></svg>';
const PAUSE = '<svg viewBox="0 0 16 16" aria-hidden="true"><rect x="3.5" y="3" width="3.2" height="10" rx="0.8" /><rect x="9.3" y="3" width="3.2" height="10" rx="0.8" /></svg>';

/** Whether it runs, Play / Pause and Reset, while the side bar is away. */
export class RunStrip {
  readonly el = $<HTMLElement>('#run-strip');
  private readonly play = $<HTMLButtonElement>('#rs-play');
  private readonly reset = $<HTMLButtonElement>('#rs-reset');
  private readonly word = this.el.querySelector<HTMLElement>('.rs-word')!;
  /** The action the Play button shows (null: none drawn yet; the page's own markup has a label but no icon). */
  private action: string | null = null;

  constructor(app: RunStripApp) {
    // (a click leaves no focus behind: Space would press the button again besides playing)
    this.play.addEventListener('click', () => {
      this.play.blur();
      app.togglePlay();
    });
    this.reset.addEventListener('click', () => {
      this.reset.blur();
      app.reset();
    });
  }

  /** Show the run as it is now. */
  render(state: RunState) {
    this.el.dataset.state = state;
    this.word.textContent = WORDS[state];
    const going = state === 'running' || state === 'replaying';
    const action = going ? 'Pause' : state === 'editing' ? 'Play' : 'Resume';
    if (this.action !== action) {
      this.action = action;
      this.play.innerHTML = going ? PAUSE : PLAY;
      this.play.setAttribute('aria-label', action);
      this.play.title = `${action} (Space)`;
    }
    this.reset.disabled = state === 'editing';
  }
}
