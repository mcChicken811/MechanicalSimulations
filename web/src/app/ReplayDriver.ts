/**
 * Replaying a recorded episode: the run's simulator is set to the recorded state at each frame's
 * time (between recorded ticks, linearly, for the drawing), and each recorded frame goes into the
 * run's record (History) as the replay passes it, with its recorded q̈ and loads. So measurements,
 * graphs, joint forces and beam diagrams show what training recorded, exactly at its frames.
 *
 * @module
 */
import { type RecordedEpisode, type RecordedFrame, stateAt } from '../mechanics/run/episode';
import type { Simulator } from '../mechanics/simulate';

/** A recorded episode being replayed. */
export class ReplayDriver {
  /** Time into the episode (s). */
  t = 0;
  /** The episode's length (s). */
  readonly duration: number;
  private pushed = 0;

  constructor(
    readonly episode: RecordedEpisode,
    /** What it is, for the status bar: "evaluation episode 2 at step 150,000". */
    readonly label: string,
    private readonly record: (f: RecordedFrame) => void,
    private readonly clearRecord: () => void,
  ) {
    const f = episode.frames;
    this.duration = f[f.length - 1].t - f[0].t;
  }

  /** Put the simulator at the replay's time, and record the frames passed. */
  show(sim: Simulator) {
    const i = stateAt(this.episode, this.t, sim.q, sim.qd);
    sim.t = this.episode.frames[0].t + this.t;
    while (this.pushed <= i) this.record(this.episode.frames[this.pushed++]);
  }

  /** Go on by `seconds`; false once at the end (where it stays). */
  advance(sim: Simulator, seconds: number): boolean {
    this.t = Math.min(this.duration, this.t + seconds);
    this.show(sim);
    return this.t < this.duration;
  }

  /** Back to the start, the record emptied. */
  restart(sim: Simulator) {
    this.t = 0;
    this.pushed = 0;
    this.clearRecord();
    this.show(sim);
  }

  /** Whether it has reached the end. */
  get ended(): boolean {
    return this.t >= this.duration;
  }
}
