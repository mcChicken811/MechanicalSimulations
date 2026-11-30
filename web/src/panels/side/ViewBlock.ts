/**
 * The side panel's View block: labels on or off, and what the view follows during a run: the whole
 * mechanism, or a body picked on the drawing.
 *
 * @module
 */
import type { Follower } from '../../app/Follower';
import { $ } from '../../ui/dom';
import type { Command } from '../../ui/palette';

/** What the View block changes in the rest of the app. */
export interface ViewBlockApp {
  readonly follower: Follower;
  readonly LABELS_KEY: string;
  readonly settings: { gravity: boolean; labels: boolean; follow: boolean; damping: number; stiffness: number; speed: number; };
}

/** The View block's controls. */
export class ViewBlock {
  readonly labelsBox: HTMLInputElement;
  // a sample at the new volume
  
  readonly followBox: HTMLInputElement;
  private readonly target: HTMLButtonElement;

  constructor(private readonly app: ViewBlockApp) {
    this.labelsBox = $<HTMLInputElement>('#labels');
    this.labelsBox.checked = this.app.settings.labels;
    this.labelsBox.addEventListener('change', () => {
      this.app.settings.labels = this.labelsBox.checked;
      localStorage.setItem(this.app.LABELS_KEY, this.app.settings.labels ? 'on' : 'off'); // remembered between visits
    });
    this.followBox = $<HTMLInputElement>('#follow');
    this.followBox.addEventListener('change', () => (this.app.settings.follow = this.followBox.checked));
    this.target = $<HTMLButtonElement>('#follow-target');
    this.target.addEventListener('click', () => this.app.follower.startPick());
  }

  /** Whether the view follows, and what. */
  showFollowed() {
    const { picking, name } = this.app.follower;
    this.followBox.checked = this.app.settings.follow;
    this.target.textContent = picking ? 'click a body…' : name;
    this.target.classList.toggle('on', picking);
  }

  /** The right-click list's entry: pick what the view follows. */
  commands(): Command[] {
    return [{ label: 'Follow a body, or the mechanism…', group: 'View', keywords: 'camera view track rigid body rotate', run: () => this.app.follower.picking || this.app.follower.startPick() }];
  }
}
