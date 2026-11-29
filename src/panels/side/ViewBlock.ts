/**
 * The side panel's View block: labels on or off, and following a mechanism that travels.
 *
 * @module
 */
import { $ } from '../../ui/dom';

/** What the View block changes in the rest of the app. */
export interface ViewBlockApp {
  readonly LABELS_KEY: string;
  readonly settings: { gravity: boolean; labels: boolean; follow: boolean; damping: number; stiffness: number; speed: number; };
}

/** The View block's controls. */
export class ViewBlock {
  readonly labelsBox: HTMLInputElement;
  // a sample at the new volume
  
  readonly followBox: HTMLInputElement;

  constructor(private readonly app: ViewBlockApp) {
    this.labelsBox = $<HTMLInputElement>('#labels');
    this.labelsBox.checked = this.app.settings.labels;
    this.labelsBox.addEventListener('change', () => {
      this.app.settings.labels = this.labelsBox.checked;
      localStorage.setItem(this.app.LABELS_KEY, this.app.settings.labels ? 'on' : 'off'); // remembered between visits
    });
    this.followBox = $<HTMLInputElement>('#follow');
    this.followBox.addEventListener('change', () => (this.app.settings.follow = this.followBox.checked));
  }
}
