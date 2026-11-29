"""Training environments: a spec's view of a mechanism package's chip, as a Stable-Baselines3
vectorised environment over an engine. Observations are the spec's chosen fields of what the chip
reads; actions, in [−1, 1], are scaled to each command's range; rewards and endings come from the
spec's expressions; an environment whose episode ends starts the next at once (as SB3 expects)."""

from __future__ import annotations

from dataclasses import dataclass, field
from typing import Any, Callable, Sequence

import gymnasium as gym
import numpy as np
from stable_baselines3.common.vec_env.base_vec_env import VecEnv

from .engines.base import FLAG_FAILED, Blocks, Engine
from .engines.node import NodeEngine
from .package import MechanismPackage
from .reward import Context, RewardModel
from .spec import TrainingSpec


@dataclass
class Episode:
    """A recorded episode: the app's frame per tick recorded (as History keeps them), and what the agent did."""

    kind: str  # "train" or "eval"
    number: int  # the environment's episode count, or the evaluation's
    steps: int  # the training step it was recorded at
    frames: list[dict[str, Any]] = field(default_factory=list)
    obs: list[np.ndarray] = field(default_factory=list)  # the chip's full readings per frame
    actions: list[np.ndarray] = field(default_factory=list)  # the command given at each frame's tick (NaN at the last)
    rewards: list[float] = field(default_factory=list)  # reward summed from each frame to the next (NaN at the last)
    total: float = 0.0
    length: int = 0
    why: str = ""  # "time", "ended" or "failed"
    params: dict[str, float] = field(default_factory=dict)  # the parameters it was varied to (by symbol)
    rates: dict[str, float] = field(default_factory=dict)  # the initial rates it started with (by coordinate)
    _since: int = 0  # steps since the last frame
    _acc: float = 0.0  # reward since the last frame


def make_engine(kind: str, workers: int) -> Engine:
    """The spec's engine: the Node engine over `workers` processes, or the C++ engine in `workers` threads (0: all the CPUs)."""
    if kind == "cpp":
        from .engines.cpp import CppEngine

        return CppEngine(threads=workers or None)
    return NodeEngine(workers=max(1, workers))


class LinkageVecEnv(VecEnv):
    """`envs` environments of a package's chip, described by a spec, on an engine."""

    def __init__(self, spec: TrainingSpec, pkg: MechanismPackage, envs: int | None = None, engine: Engine | None = None, workers: int = 1, seed: int | None = None) -> None:
        spec.check(pkg)
        self.spec, self.pkg = spec, pkg
        n = envs if envs is not None else spec.envs
        self.rewards = RewardModel(spec, pkg)
        self.engine: Engine = engine if engine is not None else make_engine(spec.engine, workers)
        seed = spec.seed if seed is None else seed
        self.info = self.engine.open(str(pkg.path), spec.chip, n, seed, probes=self.rewards.probes, params=list(spec.randomise), rates=list(spec.start_rates))
        self.obs_index = np.array([self.info.reads.index((o.topic, f)) for o in spec.observations for f in o.fields], dtype=np.int64)
        self.act_index = np.array([self.info.writes.index(a.topic) for a in spec.actions], dtype=np.int64)
        self.low = np.array([a.low for a in spec.actions])
        self.high = np.array([a.high for a in spec.actions])
        self.max_steps = max(1, round(spec.seconds / self.info.period))
        self.rng = np.random.default_rng(seed)
        obs_space = gym.spaces.Box(-np.inf, np.inf, shape=(len(self.obs_index),), dtype=np.float32)
        act_space = gym.spaces.Box(-1.0, 1.0, shape=(len(self.act_index),), dtype=np.float32)
        self.render_mode = None  # nothing to render: the app replays recorded episodes
        super().__init__(n, obs_space, act_space)
        self.steps = np.zeros(n, dtype=np.int64)
        self.returns = np.zeros(n)
        self.episodes = np.zeros(n, dtype=np.int64)
        self.total_steps = 0
        self._actions = np.zeros((n, len(self.act_index)))
        self.recording: Episode | None = None
        self.on_episode: Callable[[Episode], None] | None = None  # recorded episodes go here
        self.on_finished: Callable[[float, int, str], None] | None = None  # every finished episode: return, length, why
        self.record_every = spec.record_every
        self.last: Blocks | None = None
        self.started: list[tuple[dict[str, float], dict[str, float]]] = [({}, {})] * n  # each environment's episode: its parameters and initial rates

    # ---- what an environment starts with ----

    def _draw(self, which: Sequence[int]) -> tuple[np.ndarray, np.ndarray]:
        """Parameters and initial rates for new episodes in the environments `which`, uniform in the spec's ranges (and kept, to record)."""
        k = len(which)
        params = np.array([[self.rng.uniform(lo, hi) for lo, hi in self.spec.randomise.values()] for _ in range(k)]).reshape(k, len(self.spec.randomise))
        rates = np.array([[self.rng.uniform(lo, hi) for lo, hi in self.spec.start_rates.values()] for _ in range(k)]).reshape(k, len(self.spec.start_rates))
        for row, i in enumerate(which):
            self.started[i] = (dict(zip(self.spec.randomise, params[row].tolist())), dict(zip(self.spec.start_rates, rates[row].tolist())))
        return params, rates

    def _obs(self, b: Blocks) -> np.ndarray:
        return np.nan_to_num(b.obs[:, self.obs_index]).astype(np.float32)

    def scale(self, actions: np.ndarray) -> np.ndarray:
        """Actions in [−1, 1] as commands in their units."""
        a = np.clip(np.asarray(actions, dtype=np.float64).reshape(self.num_envs, -1), -1.0, 1.0)
        return self.low + (a + 1.0) * 0.5 * (self.high - self.low)

    # ---- VecEnv ----

    def reset(self) -> np.ndarray:
        b = self.engine.reset(range(self.num_envs), *self._draw(range(self.num_envs)))
        self.steps[:] = 0
        self.returns[:] = 0
        self.last = b
        self._maybe_record_start(b)
        return self._obs(b)

    def step_async(self, actions: np.ndarray) -> None:
        self._actions = np.asarray(actions)

    def step_wait(self):
        phys = self.scale(self._actions)
        write = np.full((self.num_envs, self.info.write_size), np.nan)
        write[:, self.act_index] = phys
        b = self.engine.step(write)
        c = Context(b.t, b.obs, b.probes, phys)
        reward = self.rewards.reward(c, b.flags)
        self.steps += 1
        self.total_steps += self.num_envs
        self.returns += reward
        ended = self.rewards.ended(c, b.flags)
        timeout = (self.steps >= self.max_steps) & ~ended
        done = ended | timeout
        obs = self._obs(b)
        infos: list[dict[str, Any]] = [{} for _ in range(self.num_envs)]
        self._maybe_record_step(b, phys, reward, done, ended)
        finished = np.flatnonzero(done)
        for i in finished:
            why = "failed" if b.flags[i] & FLAG_FAILED else "ended" if ended[i] else "time"
            infos[i] = {"terminal_observation": obs[i].copy(), "TimeLimit.truncated": bool(timeout[i]), "episode": {"r": float(self.returns[i]), "l": int(self.steps[i]), "why": why}}
            if self.on_finished:
                self.on_finished(float(self.returns[i]), int(self.steps[i]), why)
        if len(finished):
            nb = self.engine.reset(finished.tolist(), *self._draw(finished.tolist()))
            obs[finished] = self._obs(nb)
            self.episodes[finished] += 1
            self.steps[finished] = 0
            self.returns[finished] = 0
            if 0 in finished:
                self._maybe_record_start(nb, row=int(np.flatnonzero(finished == 0)[0]))
        self.last = b
        return obs, reward.astype(np.float32), done, infos

    # ---- recording environment 0's episodes, every Nth ----

    def _maybe_record_start(self, b: Blocks, row: int = 0) -> None:
        if self.record_every <= 0 or self.episodes[0] % self.record_every:
            self.recording = None
            return
        self.recording = Episode("train", int(self.episodes[0]), self.total_steps, params=self.started[0][0], rates=self.started[0][1])
        self._frame(b.obs[row])

    def _frame(self, obs: np.ndarray) -> None:
        rec = self.recording
        assert rec is not None
        rec.frames.append(self.engine.state(0))
        rec.obs.append(np.asarray(obs, dtype=np.float64).copy())

    def _maybe_record_step(self, b: Blocks, phys: np.ndarray, reward: np.ndarray, done: np.ndarray, ended: np.ndarray) -> None:
        rec = self.recording
        if rec is None:
            return
        if rec._since == 0:
            rec.actions.append(phys[0].copy())  # the command at the last frame's tick
        rec._acc += float(reward[0])
        rec._since += 1
        rec.total += float(reward[0])
        rec.length += 1
        if rec._since == self.spec.frame_stride or done[0]:
            rec.rewards.append(rec._acc)
            rec._acc, rec._since = 0.0, 0
            self._frame(b.obs[0])
        if done[0]:
            rec.actions.append(np.full(len(self.act_index), np.nan))
            rec.rewards.append(np.nan)
            rec.why = "failed" if b.flags[0] & FLAG_FAILED else "ended" if ended[0] else "time"
            if self.on_episode:
                self.on_episode(rec)
            self.recording = None

    def close(self) -> None:
        self.engine.close()

    def get_attr(self, attr_name: str, indices: Any = None) -> list[Any]:
        return [getattr(self, attr_name)] * len(self._indices(indices))

    def set_attr(self, attr_name: str, value: Any, indices: Any = None) -> None:
        setattr(self, attr_name, value)

    def env_method(self, method_name: str, *args: Any, indices: Any = None, **kwargs: Any) -> list[Any]:
        return [getattr(self, method_name)(*args, **kwargs)] * len(self._indices(indices))

    def env_is_wrapped(self, wrapper_class: type, indices: Any = None) -> list[bool]:
        return [False] * len(self._indices(indices))

    def _indices(self, indices: Any) -> Sequence[int]:
        if indices is None:
            return range(self.num_envs)
        return [indices] if isinstance(indices, int) else list(indices)
