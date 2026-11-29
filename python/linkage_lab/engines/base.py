"""What training needs from an engine: environments of one mechanism package, reset and stepped
together. The Node engine (the app's own TypeScript physics) and the C++ engine implement it."""

from __future__ import annotations

from dataclasses import dataclass
from typing import Any, Protocol, Sequence

import numpy as np

FLAG_FAILED = 1  # the solver could not take a step: the episode cannot go on
FLAG_SNAPPED = 2  # a wire snapped during the step


@dataclass(frozen=True)
class EngineInfo:
    """What an engine opened: sizes, and what its observations and commands are."""

    fingerprint: str
    read_size: int
    write_size: int
    probe_size: int
    reads: list[tuple[str, str]]  # (topic, field) per observation entry
    writes: list[str]  # topic per command entry
    params: dict[str, float]  # every parameter, as derived
    coords: list[str]
    step: float  # integration step (s)
    period: float  # time between the chip's ticks: one environment step (s)
    manifest: dict[str, Any]


@dataclass
class Blocks:
    """Environments' states after a reset or a step: one row each."""

    t: np.ndarray  # (n,) simulated time (s)
    flags: np.ndarray  # (n,) FLAG_FAILED | FLAG_SNAPPED bits
    obs: np.ndarray  # (n, read_size) the chip's readings (NaN where a wire has snapped)
    probes: np.ndarray  # (n, probe_size)

    @staticmethod
    def parse(data: np.ndarray, n: int, info: EngineInfo) -> "Blocks":
        b = data.reshape(n, 2 + info.read_size + info.probe_size)
        r = 2 + info.read_size
        return Blocks(b[:, 0].copy(), b[:, 1].astype(np.int64), b[:, 2:r].copy(), b[:, r:].copy())

    @staticmethod
    def join(parts: Sequence["Blocks"]) -> "Blocks":
        return Blocks(*(np.concatenate([getattr(p, k) for p in parts]) for k in ("t", "flags", "obs", "probes")))


class Engine(Protocol):
    """Environments of one package, all stepped at once."""

    info: EngineInfo
    envs: int

    def open(self, package: str, chip: int, envs: int, seed: int, probes: list[dict[str, Any]], params: list[str], rates: list[str]) -> EngineInfo: ...

    def reset(self, which: Sequence[int], params: np.ndarray, rates: np.ndarray) -> Blocks:
        """Start episodes in the environments `which`, with per environment the parameters and initial rates opened with (NaN: as designed)."""
        ...

    def step(self, commands: np.ndarray) -> Blocks:
        """Every environment's commands (envs × write_size; NaN: none) for the tick it waits at; run each to its next tick."""
        ...

    def state(self, env: int) -> dict[str, Any]:
        """An environment's state as the app records a frame: t, q, qd, qdd, loads, e, w, wm, wa, phi."""
        ...

    def close(self) -> None: ...
