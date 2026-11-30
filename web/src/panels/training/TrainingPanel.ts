/**
 * The Training panel: a training run, opened from disk (a run folder, or a zip of one) or on the
 * training server (followed live as it trains), shown as its spec in brief, its learning curve, its
 * recorded episodes (each one replayed on the drawing, or checked) and its checkpoints (each put on
 * the chip). On the server, it also lists the runs, starts one from a spec, and stops, pauses and
 * resumes it. A run is started as the open project's (the gallery's, or none), and the list shows
 * that project's runs, or (ticked) every project's. The side panel's Training block opens it.
 *
 * @module
 */
import type { Cue } from '../../audio/sound';
import { $, esc } from '../../ui/dom';
import { pickFile, pickFolder, saveJson } from '../../ui/files';
import type { Design } from '../../mechanics/model';
import type { Derivation } from '../../mechanics/derive';
import { SpecEditor } from './SpecEditor';
import type { Messages } from '../../ui/messages';
import { FolderRun, ZipRun } from '../../training/FileSource';
import { type LiveEvent, ServerConnection, ServerRun, type ServerRunSummary } from '../../training/ServerSource';
import type { EpisodeEntry, MetricRow, RunRecord, RunSource } from '../../training/RunSource';
import { drawLearningCurve } from './LearningCurve';
import { errorText } from '../../app/Deriver';
import { unpackPackage } from '../../mechanics/run/package';
import { checkEpisode } from '../../training/checkInBrowser';

/** The checkpoint saved at a training step: its name. */
const checkpointAt = (step: number) => String(step).padStart(9, '0');

/** What the Training panel needs from the rest of the app. */
export interface TrainingPanelApp {
  readonly messages: Messages;
  readonly sfx: (c: Cue) => void;
  /** Put a run's checkpoint on its chip (opening the run's design if the drawing has no such chip). */
  readonly loadPolicy: (source: RunSource, run: RunRecord, checkpoint: string) => Promise<void>;
  /** Replay a recorded episode of a run on the drawing. */
  readonly replayEpisode: (source: RunSource, run: RunRecord, entry: EpisodeEntry) => Promise<void>;
  /** The drawing as a mechanism package (with the Simulation block's settings), and a name for it. */
  readonly packageDesign: () => { bytes: Uint8Array; name: string };
  readonly design: () => Design;
  readonly derivation: () => Derivation | null;
  /** The gallery project open (its id and name), or null with none. */
  readonly project: () => { id: string; name: string } | null;
  /** The training spec kept was changed: what is open has unsaved changes. */
  readonly specKept: () => void;
}

/** Whose a run is, in a table of every project's. */
const projectCell = (r: ServerRunSummary) => `<td>${r.project ? esc(r.project.name) : '<span class="muted">none</span>'}</td>`;

/** Runs as a table (with whose each is, for every project's), each to open; or what to do when there are none (`whose`: of what they would be). */
export function runsTable(runs: ServerRunSummary[], all: boolean, whose: string): string {
  if (!runs.length) return `<p class="muted">No runs ${whose}: Start training… in the Training block${all ? '' : ", or tick every project's"}.</p>`;
  const row = (r: ServerRunSummary) => `<tr><td>${esc(r.id)}</td>${all ? projectCell(r) : ''}<td>${esc(r.status)}</td><td>${esc((r.algorithm ?? '').toUpperCase())}${r.steps ? `, ${r.steps.toLocaleString()} steps` : ''}</td><td>${r.best ? r.best.return.toFixed(1) : '—'}</td><td><button data-open="${esc(r.id)}">Open</button></td></tr>`;
  return `<table><thead><tr><th>Run</th>${all ? '<th>Project</th>' : ''}<th>Status</th><th>Algorithm</th><th>Best</th><th></th></tr></thead><tbody>${runs.map(row).join('')}</tbody></table>`;
}

/** The Training panel. */
export class TrainingPanel {
  readonly el: HTMLDivElement;
  source: RunSource | null = null;
  private run: RunRecord | null = null;
  private metrics: MetricRow[] = [];
  private episodes: EpisodeEntry[] = [];
  private checkpoints: string[] = [];
  /** The training server the app was opened from, if it was. */
  readonly server: ServerConnection | null = ServerConnection.fromLocation();
  /** Stops following the run live (the server's), if following one. */
  private unfollow: (() => void) | null = null;
  private redraw = 0;

  constructor(private readonly app: TrainingPanelApp) {
    this.el = document.createElement('div');
    this.el.id = 'training-panel';
    this.el.className = 'panel';
    this.el.hidden = true;
    $<HTMLButtonElement>('#open-run-folder').addEventListener('click', () => void this.openFolder());
    $<HTMLButtonElement>('#open-run-zip').addEventListener('click', () => void this.openZip());
    $<HTMLButtonElement>('#show-run').addEventListener('click', () => (this.el.hidden = false));
    $<HTMLButtonElement>('#new-training').addEventListener('click', () => this.newTraining());
    if (this.server) {
      $<HTMLElement>('#server-row').hidden = false;
      $<HTMLButtonElement>('#server-runs').addEventListener('click', () => void this.showRuns());
      $<HTMLButtonElement>('#server-start').addEventListener('click', () => this.newTraining());
      this.server
        .info()
        .then((i) => ($<HTMLElement>('#server-status').textContent = `Server ${i.version} (${i.devices.join(', ')})`))
        .catch(() => ($<HTMLElement>('#server-status').textContent = 'Server: not answering'));
    }
  }

  /** The server's runs, newest first, each to open: the open project's (or, with none open, those of none), or (`all`) every project's. */
  async showRuns(all = false) {
    try {
      const project = this.app.project();
      const runs = (await this.server!.runs()).filter((r) => all || (r.project?.id ?? null) === (project?.id ?? null));
      this.follow(null);
      const whose = all ? 'of every project' : project ? `of ${esc(project.name)}` : 'of no project';
      this.el.innerHTML = `
        <div class="tp-head"><h4>Runs ${whose}</h4><span><label class="tp-all" title="List the runs of every project on the server, not only the open one's"><input type="checkbox" ${all ? 'checked' : ''}> every project's</label> <button id="tp-close" title="Close">×</button></span></div>
        <div class="tp-list">${runsTable(runs, all, whose)}</div>`;
      this.el.querySelector('#tp-close')!.addEventListener('click', () => this.close());
      this.el.querySelector<HTMLInputElement>('.tp-all input')!.addEventListener('change', (e) => void this.showRuns((e.target as HTMLInputElement).checked));
      this.el.querySelectorAll<HTMLButtonElement>('[data-open]').forEach((b) => b.addEventListener('click', () => void this.open(this.server!.run(b.dataset.open!))));
      this.el.hidden = false;
    } catch (e) {
      this.app.messages.notify(`The training server did not answer: ${e instanceof Error ? e.message : String(e)}`);
    }
  }

  /** The spec editor: describe a run for the drawing's chip; start it on the server, or save it. */
  newTraining() {
    this.follow(null);
    const editor = new SpecEditor(this.el, {
      design: this.app.design,
      derivation: this.app.derivation,
      canStart: !!this.server,
      start: (spec) => this.start(spec),
      save: async (spec) => {
        if (await saveJson(spec, `${this.app.packageDesign().name}-training.json`, 'Linkage Lab training spec')) this.app.messages.notify('Saved the training spec: train with linkage-lab train SPEC.json PACKAGE.llpkg (Export package writes the package).');
      },
      load: async () => {
        const f = await pickFile('.json,application/json');
        return f ? (JSON.parse(await f.text()) as unknown) : null;
      },
      close: () => this.close(),
      kept: () => this.app.specKept(),
    });
    editor.open();
    this.el.hidden = false;
  }

  /** Start a run of a spec on the drawing; then follow it. Throws with what is wrong. */
  async start(spec: unknown, name?: string) {
    const pkg = this.app.packageDesign();
    const id = await this.server!.start(spec, pkg.bytes, name ?? pkg.name, this.app.project());
    this.app.messages.notify(`Training started on the server: run ${id}. Its learning curve grows here as it trains.`);
    this.el.innerHTML = `<div class="tp-head"><h4>Training run ${esc(id)} <span class="muted">(starting)</span></h4><span><button id="tp-close" title="Close">×</button></span></div><p class="muted">The trainer is starting up (loading PyTorch, opening the engine)…</p>`;
    this.el.querySelector('#tp-close')!.addEventListener('click', () => this.close());
    this.el.hidden = false;
    // its folder appears once the training process has started: wait for its run.json
    const run = this.server!.run(id);
    for (let k = 0; k < 240; k++) {
      await run.refresh();
      if (run.has('run.json')) return this.open(run);
      const s = (await this.server!.runs()).find((r) => r.id === id);
      if (s && ['failed', 'stopped'].includes(s.status)) throw new Error(s.error ?? `the run ${s.status} before it began`);
      await new Promise((r) => setTimeout(r, 500));
    }
    throw new Error('the trainer has not started after two minutes');
  }

  /** Follow a server run's live events (null: stop following). */
  private follow(run: ServerRun | null) {
    this.unfollow?.();
    this.unfollow = run ? run.server.live(run.id, (e) => this.onLive(e)) : null;
  }

  private onLive(e: LiveEvent) {
    if (this.run) this.live[e.kind]?.(e);
  }

  /** What each kind of live event does: a metric grows the curve; a new status, an episode or a checkpoint reads the run again (the end of a run brings its last checkpoint and evaluation); an error is told. */
  private readonly live: Partial<Record<LiveEvent['kind'], (e: LiveEvent) => void>> = {
    metric: (e) => this.addMetric(e.data as unknown as MetricRow),
    status: (e) => {
      if (typeof e.data.status !== 'string' || e.data.status === this.run!.status) return;
      this.run!.status = e.data.status;
      this.reloadLive();
    },
    episode: () => this.reloadLive(),
    checkpoint: () => this.reloadLive(),
    error: (e) => this.app.messages.notify(`The training run stopped with an error: ${String(e.data.message)}`),
  };

  /** A metric added to the curve, redrawn at the next frame. */
  private addMetric(m: MetricRow) {
    this.metrics.push(m);
    cancelAnimationFrame(this.redraw);
    this.redraw = requestAnimationFrame(() => {
      const c = this.el.querySelector<HTMLCanvasElement>('#tp-curve');
      if (c) drawLearningCurve(c, this.metrics);
    });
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
      this.follow(source instanceof ServerRun ? source : null);
      this.el.hidden = false;
      $<HTMLButtonElement>('#show-run').hidden = false;
      this.app.sfx('select');
    } catch (e) {
      this.app.messages.notify(`That is not a training run that can be opened: ${e instanceof Error ? e.message : String(e)}`);
    }
  }

  /** Stop, pause or resume the server's run; its new status shown, or what went wrong. */
  private async control(what: 'stop' | 'pause' | 'resume') {
    const src = this.source as ServerRun;
    try {
      this.run!.status = (await src.server.control(src.id, what)).status;
      this.render();
    } catch (e) {
      this.app.messages.notify(`The server could not ${what} the run: ${errorText(e)}`);
    }
  }

  /** Read a run still training again; a read that fails (a file being written, the server busy) is tried again at its next event. */
  private reloadLive() {
    this.reload().catch(() => {});
  }

  /** Read the run again (a run still training has more since). */
  async reload() {
    const s = this.source!;
    await s.refresh?.();
    [this.run, this.metrics, this.episodes, this.checkpoints] = await Promise.all([s.run(), s.metrics(), s.episodes(), s.checkpoints()]);
    this.render();
  }

  close() {
    this.el.hidden = true;
  }

  /** Check in browser: this step's policy run in the app from the episode's start, against the record. */
  private async check(entry: EpisodeEntry, button: HTMLButtonElement) {
    const s = this.source!;
    const name = checkpointAt(entry.step);
    button.disabled = true;
    button.textContent = 'Checking…';
    try {
      const [pkg, ep, json, npz] = await Promise.all([s.packageBytes().then(unpackPackage), s.episode(entry.file), s.file(`checkpoints/${name}.json`), s.file(`checkpoints/${name}.npz`)]);
      if (!json || !npz) throw new Error(`the run has no checkpoint ${name}`);
      const r = await checkEpisode(pkg, ep, this.run!.chip, json, npz);
      const unit = r.largest < 1e-9 ? '' : ' (m or rad)';
      this.app.messages.notify(`Checked ${entry.kind === 'eval' ? 'evaluation' : 'training'} episode ${entry.number + 1} at step ${entry.step.toLocaleString()} in the app, ${r.frames} frames: its coordinates part from the recorded run by at most ${r.largest.toExponential(2)}${unit}, at ${r.at.toFixed(2)} s; ${r.last.toExponential(2)} at the end.${ep.meta.params ? '' : ' (This run recorded no varied parameters: the check used the design as drawn.)'}`);
    } catch (e) {
      this.app.messages.notify(`That episode could not be checked: ${e instanceof Error ? e.message : String(e)}`);
    } finally {
      button.disabled = false;
      button.textContent = 'Check';
    }
  }

  /** Stop, Pause, Resume: for a run training on the server. */
  private controls(status: string): string {
    if (!(this.source instanceof ServerRun) || !['running', 'paused', 'queued'].includes(status)) return '';
    const pause = status === 'paused' ? '<button data-control="resume">Resume</button> ' : status === 'running' ? '<button data-control="pause">Pause</button> ' : '';
    return `${pause}<button data-control="stop" title="Stop training: its last policy is checkpointed">Stop</button> `;
  }

  private render() {
    const run = this.run!;
    const spec = run.spec as { algorithm?: { name?: string; steps?: number }; episode?: { seconds?: number } };
    const last = this.metrics[this.metrics.length - 1];
    const fmt = (v: number | undefined, d = 1) => (v === undefined || !Number.isFinite(v) ? '—' : v.toFixed(d));
    this.el.innerHTML = `
      <div class="tp-head"><h4>Training run ${esc(this.source!.name)} <span class="muted">(${esc(run.status)})</span></h4><span>${this.controls(run.status)}<button id="tp-reload" title="Read the run again: one still training has more since">Reload</button> <button id="tp-close" title="Close">×</button></span></div>
      <p class="muted">Chip C${run.chip + 1} · ${esc((spec.algorithm?.name ?? '').toUpperCase())} · ${last ? `${last.step.toLocaleString()} of ${(spec.algorithm?.steps ?? 0).toLocaleString()} steps` : 'no steps yet'} · ${run.envs} environments · episodes of ${fmt(spec.episode?.seconds, 0)} s · best evaluation ${run.best ? `${fmt(run.best.return)} at step ${run.best.step.toLocaleString()}` : '—'}${run.error ? ` · <span class="err">${esc(run.error)}</span>` : ''}</p>
      <p class="muted">Observes ${run.observations.map((o) => `${esc(o.topic)}.${esc(o.field)}`).join(', ')}; commands ${run.actions.map((a) => `${esc(a.topic)} (${a.low} to ${a.high})`).join(', ')}.</p>
      <canvas id="tp-curve" class="tp-curve"></canvas>
      <div class="tp-list">${
        this.episodes.length
          ? `<table><thead><tr><th>Episode</th><th>Step</th><th>Return</th><th>Length</th><th>Ended</th><th></th></tr></thead><tbody>${[...this.episodes]
              .reverse()
              .map((e) => `<tr><td>${e.kind === 'eval' ? 'evaluation' : 'training'} ${e.number + 1}</td><td>${e.step.toLocaleString()}</td><td>${fmt(e.return)}</td><td>${e.length}</td><td>${esc(e.why)}</td><td><button data-replay="${esc(e.file)}" title="Replay it on the drawing: measure, graph and analyse it as a run">Replay</button>${e.kind === 'eval' && this.checkpoints.includes(checkpointAt(e.step)) ? ` <button data-check="${esc(e.file)}" title="Run this step's policy in the app from the episode's start, and see how far the two runs part">Check</button>` : ''}</td></tr>`)
              .join('')}</tbody></table>`
          : '<p class="muted">No recorded episodes yet.</p>'
      }</div>
      <div class="tp-checkpoints"><span class="muted">Checkpoints:</span> ${this.checkpoints.map((c) => `<button data-policy="${esc(c)}" title="Put this policy on chip C${run.chip + 1}, to watch it drive">${esc(c === 'best' ? 'best' : Number(c).toLocaleString())}</button>`).join(' ') || '<span class="muted">none yet</span>'}</div>`;
    drawLearningCurve(this.el.querySelector<HTMLCanvasElement>('#tp-curve')!, this.metrics);
    this.el.querySelector('#tp-close')!.addEventListener('click', () => this.close());
    this.el.querySelector('#tp-reload')!.addEventListener('click', () => void this.reload());
    this.el.querySelectorAll<HTMLButtonElement>('[data-control]').forEach((b) => b.addEventListener('click', () => void this.control(b.dataset.control as 'stop' | 'pause' | 'resume')));
    this.el.querySelectorAll<HTMLButtonElement>('[data-policy]').forEach((b) =>
      b.addEventListener('click', () => {
        this.close();
        void this.app.loadPolicy(this.source!, this.run!, b.dataset.policy!);
      }),
    );
    this.el.querySelectorAll<HTMLButtonElement>('[data-check]').forEach((b) => b.addEventListener('click', () => void this.check(this.episodes.find((e) => e.file === b.dataset.check)!, b)));
    this.el.querySelectorAll<HTMLButtonElement>('[data-replay]').forEach((b) =>
      b.addEventListener('click', () => {
        const entry = this.episodes.find((e) => e.file === b.dataset.replay)!;
        this.close(); // out of the way of the replay; Show run brings it back
        void this.app.replayEpisode(this.source!, this.run!, entry);
      }),
    );
  }
}
