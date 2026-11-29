"""Trainers: what learns a policy on a vectorised environment. Stable-Baselines3 for now."""

from typing import Protocol

import numpy as np

from ..policy import PolicyParts


class Trainer(Protocol):
    """Learns a policy; gives deterministic actions and the policy as arrays for export."""

    def train(self, steps: int, callback: object | None = None) -> None: ...

    def act(self, obs: np.ndarray) -> np.ndarray: ...

    def losses(self) -> dict[str, float]: ...

    def parts(self) -> PolicyParts: ...


__all__ = ["Trainer"]
