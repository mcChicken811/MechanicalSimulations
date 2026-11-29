/**
 * The Training panel: a training run opened from disk (a run folder, or a zip of one) shown as its
 * spec in brief, its learning curve, its recorded episodes (each one replayed on the drawing) and
 * its checkpoints. The side panel's Training block opens it.
 *
 * @module
 */
import type { Cue } from '../../audio/sound';
import { $, esc } from '../../ui/dom';
import { pickFile, pickFolder } from '../../ui/files';
import type { Messages } from '../../ui/messages';
import { FolderRun, ZipRun } from '../../training/FileSource';
import type { EpisodeEntry, MetricRow, RunRecord, RunSource } from '../../training/RunSource';
import { drawLearningCurve } from './LearningCurve';

/** What the Training panel needs from the rest of the app. */
export interface TrainingPanelApp {
  readonly messages: Messages;
  readonly sfx: (c: Cue) => void;
  /** Replay a recorded episode of a run on the drawing. */
  readonly replayEpisode: (source: RunSource, run: RunRecord, entry: EpisodeEntry) => Promise<void>;
}

/** The Training panel. */
export class TrainingPanel {
  readonly el: HTMLDivElement;
  source: RunSource | null = null;
  private run: RunRecord | null = null;
  private metrics: MetricRow[] = [];
  private episodes: EpisodeEntry[] = [];
  private checkpoints: string[] = [];

  constructor(private readonly app: TrainingPanelApp) {
    this.el = document.createElement('div');
    this.el.id = 'training-panel';
    this.el.className = 'panel';
    this.el.hidden = true;
    $<HTMLButtonElement>('#open-run-folder').addEventListener('click', () => void this.openFolder());
    $<HTMLButtonElement>('#open-run-zip').addEventListener('click', () => void this.openZip());
    $<HTMLButtonElement>('#show-run').addEventListener('click', () => (this.el.hidden = false));
  }

  async openFolder() {
    const files = await pickFolder();
    if (files) await this.open(new FolderRun(files));
  }

  async openZip() {
    const f = await pickFile('.zip,application/zip');
    if (f) await this.open(await ZipRun.read(f.name, new Uint8Array(await f.arrayBuffer())));
  }

  /** Show a run. */
  async open(source: RunSource) {
    try {
      this.source = source;
      await this.reload();
      this.el.hidden = false;
      $<HTMLButtonElement>('#show-run').hidden = false;
      this.app.sfx('select');
    } catch (e) {
      this.app.messages.notify(`That is not a training run that can be opened: ${e instanceof Error ? e.message : String(e)}`);
    }
  }

  /** Read the run again (a run still training has more since). */
  async reload() {
    const s = this.source!;
    [this.run, this.metrics, this.episodes, this.checkpoints] = await Promise.all([s.run(), s.metrics(), s.episodes(), s.checkpoints()]);
    this.render();
  }

  close() {
    this.el.hidden = true;
  }

  private render() {
    const run = this.run!;
    const spec = run.spec as { algorithm?: { name?: string; steps?: number }; episode?: { seconds?: number } };
    const last = this.metrics[this.metrics.length - 1];
    const fmt = (v: number | undefined, d = 1) => (v === undefined || !Number.isFinite(v) ? '—' : v.toFixed(d));
    this.el.innerHTML = `
      <div class="tp-head"><h4>Training run ${esc(this.source!.name)} <span class="muted">(${esc(run.status)})</span></h4><span><button id="tp-reload" title="Read the run again: one still training has more since">Reload</button> <button id="tp-close" title="Close">×</button></span></div>
      <p class="muted">Chip C${run.chip + 1} · ${esc((spec.algorithm?.name ?? '').toUpperCase())} · ${last ? `${last.step.toLocaleString()} of ${(spec.algorithm?.steps ?? 0).toLocaleString()} steps` : 'no steps yet'} · ${run.envs} environments · episodes of ${fmt(spec.episode?.seconds, 0)} s · best evaluation ${run.best ? `${fmt(run.best.return)} at step ${run.best.step.toLocaleString()}` : '—'}${run.error ? ` · <span class="err">${esc(run.error)}</span>` : ''}</p>
      <p class="muted">Observes ${run.observations.map((o) => `${esc(o.topic)}.${esc(o.field)}`).join(', ')}; commands ${run.actions.map((a) => `${esc(a.topic)} (${a.low} to ${a.high})`).join(', ')}.</p>
      <canvas id="tp-curve" class="tp-curve"></canvas>
      <div class="tp-list">${
        this.episodes.length
          ? `<table><thead><tr><th>Episode</th><th>Step</th><th>Return</th><th>Length</th><th>Ended</th><th></th></tr></thead><tbody>${[...this.episodes]
              .reverse()
              .map((e) => `<tr><td>${e.kind === 'eval' ? 'evaluation' : 'training'} ${e.number + 1}</td><td>${e.step.toLocaleString()}</td><td>${fmt(e.return)}</td><td>${e.length}</td><td>${esc(e.why)}</td><td><button data-replay="${esc(e.file)}" title="Replay it on the drawing: measure, graph and analyse it as a run">Replay</button></td></tr>`)
              .join('')}</tbody></table>`
          : '<p class="muted">No recorded episodes yet.</p>'
      }</div>
      <p class="muted">Checkpoints: ${this.checkpoints.map((c) => esc(c)).join(', ') || 'none yet'}.</p>`;
    drawLearningCurve(this.el.querySelector<HTMLCanvasElement>('#tp-curve')!, this.metrics);
    this.el.querySelector('#tp-close')!.addEventListener('click', () => this.close());
    this.el.querySelector('#tp-reload')!.addEventListener('click', () => void this.reload());
    this.el.querySelectorAll<HTMLButtonElement>('[data-replay]').forEach((b) =>
      b.addEventListener('click', () => {
        const entry = this.episodes.find((e) => e.file === b.dataset.replay)!;
        this.close(); // out of the way of the replay; Show run brings it back
        void this.app.replayEpisode(this.source!, this.run!, entry);
      }),
    );
  }
}
