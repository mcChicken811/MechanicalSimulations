"""A training run, start to finish: environments on the engine, the trainer, the run folder, and at
intervals an evaluation (deterministic episodes, recorded) with a checkpoint of the policy, the best
kept as `best`. The command line and the local server both run training through `train`."""

from __future__ import annotations

import shutil
import time
from collections import deque
from pathlib import Path
from typing import Any, Callable

import numpy as np
from stable_baselines3.common.callbacks import BaseCallback

from .env import Episode, LinkageVecEnv
from .package import MechanismPackage
from .policy import export_policy
from .recorder import RunStore
from .spec import TrainingSpec
from .trainers.sb3 import Sb3Trainer

Event = Callable[[str, dict[str, Any]], None]


def _asked(signal: Callable[[], bool] | None) -> bool:
    """Whether a run's pause or stop signal, if it has one, says so now."""
    return bool(signal and signal())


class _Progress(BaseCallback):
    """Metrics at each update, evaluations at intervals, stopping when asked."""

    def __init__(self, run: "TrainingRun") -> None:
        super().__init__()
        self.run = run
        self.next_eval = run.spec.evaluate_every
        self.next_metric = 1000

    def _on_step(self) -> bool:
        r = self.run
        self._hold_while_paused()
        if _asked(r.stop):
            r.stopped = True
            return False
        if self.num_timesteps >= self.next_eval:
            self.next_eval += r.spec.evaluate_every
            r.evaluate(self.num_timesteps)
        if r.spec.algorithm != "ppo" and self.num_timesteps >= self.next_metric:  # (no rollouts to end)
            self.next_metric += 1000
            r.metric(self.num_timesteps)
        return True

    def _hold_while_paused(self) -> None:
        """Waits while the run is paused (or until it is stopped), saying so."""
        r = self.run
        if not _asked(r.pause):
            return
        r._emit("status", {"status": "paused"})
        while _asked(r.pause) and not _asked(r.stop):
            time.sleep(0.1)
        r._emit("status", {"status": "running"})

    def _on_rollout_end(self) -> None:
        self.run.metric(self.num_timesteps)


class TrainingRun:
    """One run of a spec on a package, into a folder."""

    def __init__(self, spec: TrainingSpec, pkg: MechanismPackage, folder: Path, workers: int = 1, envs: int | None = None, stop: Callable[[], bool] | None = None, pause: Callable[[], bool] | None = None, on_event: Event | None = None) -> None:
        spec.check(pkg)
        self.spec, self.pkg = spec, pkg
        self.stop, self.pause, self.on_event = stop, pause, on_event
        self.stopped = False
        self.env = LinkageVecEnv(spec, pkg, envs=envs, workers=workers)
        self.eval_env = LinkageVecEnv(spec, pkg, envs=1, seed=spec.seed + 10_000)
        self.eval_env.record_every = 1
        info = self.env.info
        self.store = RunStore(folder, spec, pkg, {
            "observations": [{"topic": o.topic, "field": f} for o in spec.observations for f in o.fields],
            "actions": [{"topic": a.topic, "low": a.low, "high": a.high} for a in spec.actions],
            "reads": [{"topic": t, "field": f} for t, f in info.reads],
            "period": info.period,
            "step": info.step,
            "envs": self.env.num_envs,
        })
        self.recent: deque[tuple[float, int, str]] = deque(maxlen=100)
        self.episodes = 0
        self.best = -np.inf
        self.env.on_finished = self._finished
        self.env.on_episode = lambda ep: self._recorded(ep)
        self.trainer = Sb3Trainer(spec, self.env)

    def _emit(self, kind: str, data: dict[str, Any]) -> None:
        if self.on_event:
            self.on_event(kind, data)

    def _finished(self, ret: float, length: int, why: str) -> None:
        self.episodes += 1
        self.recent.append((ret, length, why))

    def _recorded(self, ep: Episode) -> dict[str, Any]:
        entry = self.store.episode(ep, self.spec.precision)
        self._emit("episode", entry)
        return entry

    def metric(self, steps: int, **extra: Any) -> None:
        """A metrics line: the step, episodes so far, recent returns and lengths, the last update's losses."""
        row: dict[str, Any] = {"step": steps, "episodes": self.episodes}
        if self.recent:
            row["return"] = float(np.mean([r for r, _, _ in self.recent]))
            row["length"] = float(np.mean([n for _, n, _ in self.recent]))
            row["failed"] = sum(w == "failed" for _, _, w in self.recent) / len(self.recent)
        row.update(self.trainer.losses())
        row.update(extra)
        self.store.metric(row)
        self._emit("metric", row)

    def evaluate(self, steps: int) -> float:
        """Run the deterministic policy for the spec's evaluation episodes (recorded), checkpoint it, keep the best."""
        returns: list[float] = []
        for k in range(self.spec.evaluate_episodes):
            captured: list[Episode] = []
            self.eval_env.on_episode = captured.append
            obs = self.eval_env.reset()
            while True:
                obs, _, done, _ = self.eval_env.step(self.trainer.act(obs))
                if done[0]:
                    break
            if captured:
                ep = captured[0]
                ep.kind, ep.number, ep.steps = "eval", k, steps
                self._recorded(ep)
                returns.append(ep.total)
        mean = float(np.mean(returns)) if returns else float("nan")
        name = f"{steps:09d}"
        doc = self.checkpoint(name, steps, mean)
        self.metric(steps, eval_return=mean)
        if mean > self.best:
            self.best = mean
            for ext in (".npz", ".json", ".onnx"):
                src = self.store.checkpoint_path(name + ext)
                if src.exists():
                    shutil.copyfile(src, self.store.checkpoint_path("best" + ext))
            self.store.note(best={"step": steps, "return": mean, "checkpoint": name})
        self._emit("checkpoint", {"name": name, "step": steps, "return": mean, "best": self.best, "files": doc["files"]})
        return mean

    def checkpoint(self, name: str, steps: int, eval_return: float) -> dict[str, Any]:
        info = self.env.info
        meta = {
            "chip": self.spec.chip,
            "manifestVersion": info.manifest["version"],
            "package": self.pkg.fingerprint,
            "rateHz": info.manifest["rateHz"],
            "period": info.period,
            "step": info.step,
            "observations": [{"topic": o.topic, "field": f} for o in self.spec.observations for f in o.fields],
            "actions": [{"topic": a.topic, "low": a.low, "high": a.high} for a in self.spec.actions],
            "algorithm": self.spec.algorithm,
            "trainedSteps": steps,
            "evalReturn": eval_return,
        }
        return export_policy(self.store.checkpoint_path(name), self.trainer.parts(), meta)

    def run(self, steps: int | None = None) -> RunStore:
        """Train to the spec's steps (or `steps`), evaluating at intervals and at the end."""
        status = "failed"
        self._emit("status", {"status": "running"})
        try:
            self.trainer.train(steps or self.spec.steps, _Progress(self))
            self.evaluate(self.trainer.model.num_timesteps)
            status = "stopped" if self.stopped else "finished"
        except BaseException as e:
            self.store.note(error=f"{type(e).__name__}: {e}")
            raise
        finally:
            self.env.close()
            self.eval_env.close()
            self.store.finish(status)
            self._emit("status", {"status": status})
        return self.store


def train(spec: TrainingSpec, pkg: MechanismPackage, folder: str | Path, **kwargs: Any) -> RunStore:
    """Train a spec on a package into a folder (see TrainingRun for the options)."""
    steps = kwargs.pop("steps", None)
    return TrainingRun(spec, pkg, Path(folder), **kwargs).run(steps)
