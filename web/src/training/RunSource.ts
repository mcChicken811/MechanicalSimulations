/**
 * Where a training run's record comes from: a run folder on disk (FileSource) or, later, the local
 * training server. The Training panel reads runs only through this, and never knows which it has.
 * The record is a run folder's (python/linkage_lab/recorder.py).
 *
 * @module
 */
import { readEpisode, type EpisodeMeta, type RecordedEpisode } from '../mechanics/run/episode';

/** run.json: what the run is and how it went. */
export interface RunRecord {
  format: 'linkage-lab-run';
  version: number;
  spec: Record<string, unknown>;
  /** The package's fingerprint. */
  package: string;
  chip: number;
  status: 'running' | 'finished' | 'stopped' | 'failed' | string;
  created: string;
  finished: string | null;
  best?: { step: number; return: number; checkpoint: string };
  error?: string;
  observations: { topic: string; field: string }[];
  actions: { topic: string; low: number; high: number }[];
  /** Seconds between the chip's ticks: one step. */
  period: number;
  envs: number;
  versions: Record<string, string>;
}

/** A line of metrics.jsonl. */
export interface MetricRow {
  step: number;
  time: number;
  episodes?: number;
  return?: number;
  length?: number;
  eval_return?: number;
  [key: string]: number | undefined;
}

/** An entry of episodes/index.json. */
export interface EpisodeEntry extends EpisodeMeta {
  file: string;
  frames: number;
}

/** One run's record. */
export interface RunSource {
  /** What it is, for the panel: its folder's name. */
  readonly name: string;
  run(): Promise<RunRecord>;
  metrics(): Promise<MetricRow[]>;
  episodes(): Promise<EpisodeEntry[]>;
  episode(file: string): Promise<RecordedEpisode>;
  /** The package it was trained on. */
  packageBytes(): Promise<Uint8Array>;
  /** Its checkpoints' names (NAME for NAME.npz, NAME.json …), `best` included. */
  checkpoints(): Promise<string[]>;
  /** A file of the run by its path in the folder (checkpoints/best.json …); null if it has none. */
  file(path: string): Promise<Uint8Array | null>;
  /** Learn what files it has now (a run still training writes more); for sources that must ask. */
  refresh?(): Promise<void>;
}

const dec = new TextDecoder();

/** The record read from the run's files, by path: what every source does once it can get a file. */
export abstract class FileBackedRun implements RunSource {
  abstract readonly name: string;
  abstract file(path: string): Promise<Uint8Array | null>;
  /** Every file's path in the run. */
  protected abstract paths(): string[];

  protected async need(path: string): Promise<Uint8Array> {
    const b = await this.file(path);
    if (!b) throw new Error(`the run has no ${path} (is this a training run's folder?)`);
    return b;
  }

  async run(): Promise<RunRecord> {
    const r = JSON.parse(dec.decode(await this.need('run.json'))) as RunRecord;
    if (r.format !== 'linkage-lab-run') throw new Error('run.json is not a Linkage Lab training run');
    return r;
  }

  async metrics(): Promise<MetricRow[]> {
    const b = await this.file('metrics.jsonl');
    return b
      ? dec
          .decode(b)
          .split('\n')
          .filter((l) => l.trim())
          .flatMap((l) => {
            try {
              return [JSON.parse(l) as MetricRow];
            } catch {
              return []; // a line still being written
            }
          })
      : [];
  }

  async episodes(): Promise<EpisodeEntry[]> {
    const b = await this.file('episodes/index.json');
    return b ? (JSON.parse(dec.decode(b)) as EpisodeEntry[]) : [];
  }

  async episode(file: string): Promise<RecordedEpisode> {
    return readEpisode(await this.need(`episodes/${file}`));
  }

  packageBytes(): Promise<Uint8Array> {
    return this.need('package.llpkg');
  }

  async checkpoints(): Promise<string[]> {
    return [...new Set(this.paths().filter((p) => p.startsWith('checkpoints/') && p.endsWith('.json')).map((p) => p.slice('checkpoints/'.length, -'.json'.length)))].sort((a, b) => (a === 'best' ? -1 : b === 'best' ? 1 : a.localeCompare(b)));
  }
}
