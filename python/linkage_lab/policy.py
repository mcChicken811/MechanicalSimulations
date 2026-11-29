"""Trained policies, exported for a chip: a NumPy form the chip's program evaluates (weights,
observation normalisation, action scaling), `policy.json` saying what it observes and commands in
the chip's manifest, and ONNX for other tools. The NumPy form is evaluated here too
(`NumpyPolicy`), and tested against the trained network."""

from __future__ import annotations

import contextlib
import io
import json
import logging
import warnings
from dataclasses import dataclass
from pathlib import Path
from typing import Any

import numpy as np

POLICY_FORMAT = "linkage-lab-policy"
POLICY_VERSION = 1


@dataclass
class PolicyParts:
    """A deterministic policy as plain arrays: normalise, then dense layers, then the output layer and its squashing."""

    obs_mean: np.ndarray
    obs_var: np.ndarray
    clip: float
    epsilon: float
    hidden: list[tuple[np.ndarray, np.ndarray]]  # (W (out, in), b) per hidden layer
    activation: str  # "tanh" or "relu"
    out: tuple[np.ndarray, np.ndarray]
    squash: str  # "clip" (PPO) or "tanh" (SAC)
    low: np.ndarray
    high: np.ndarray


class NumpyPolicy:
    """Evaluates a policy's NumPy form: observations (the spec's fields, in order) → commands in their units."""

    def __init__(self, parts: PolicyParts) -> None:
        self.p = parts

    def __call__(self, obs: np.ndarray) -> np.ndarray:
        p = self.p
        x = np.clip((np.asarray(obs, dtype=np.float64) - p.obs_mean) / np.sqrt(p.obs_var + p.epsilon), -p.clip, p.clip)
        act = np.tanh if p.activation == "tanh" else (lambda v: np.maximum(v, 0.0))
        for w, b in p.hidden:
            x = act(x @ w.T + b)
        a = x @ p.out[0].T + p.out[1]
        a = np.tanh(a) if p.squash == "tanh" else np.clip(a, -1.0, 1.0)
        return p.low + (a + 1.0) * 0.5 * (p.high - p.low)

    @staticmethod
    def load(stem: str | Path) -> "NumpyPolicy":
        """A policy saved by export_policy, from NAME.npz and NAME.json."""
        stem = Path(stem)
        meta = json.loads(stem.with_suffix(".json").read_text())
        z = np.load(stem.with_suffix(".npz"))
        n = meta["network"]["hidden"]
        parts = PolicyParts(
            z["obs_mean"], z["obs_var"], meta["normalisation"]["clip"], meta["normalisation"]["epsilon"],
            [(z[f"w{i}"], z[f"b{i}"]) for i in range(n)], meta["network"]["activation"], (z["w_out"], z["b_out"]), meta["squash"],
            np.array([a["low"] for a in meta["actions"]]), np.array([a["high"] for a in meta["actions"]]),
        )
        return NumpyPolicy(parts)


def export_policy(stem: Path, parts: PolicyParts, meta: dict[str, Any], onnx: bool = True) -> dict[str, Any]:
    """Write NAME.npz, NAME.json and (if it can) NAME.onnx; policy.json's content."""
    stem = Path(stem)
    arrays = {"obs_mean": parts.obs_mean, "obs_var": parts.obs_var, "w_out": parts.out[0], "b_out": parts.out[1]}
    for i, (w, b) in enumerate(parts.hidden):
        arrays[f"w{i}"], arrays[f"b{i}"] = w, b
    np.savez(stem.with_suffix(".npz"), **{k: np.asarray(v, dtype=np.float64) for k, v in arrays.items()})
    doc = {
        "format": POLICY_FORMAT,
        "version": POLICY_VERSION,
        **meta,
        "network": {"hidden": len(parts.hidden), "sizes": [int(w.shape[0]) for w, _ in parts.hidden], "activation": parts.activation},
        "normalisation": {"clip": parts.clip, "epsilon": parts.epsilon},
        "squash": parts.squash,
        "files": {"numpy": stem.with_suffix(".npz").name, "onnx": None},
    }
    if onnx:
        try:
            _export_onnx(stem.with_suffix(".onnx"), parts)
            doc["files"]["onnx"] = stem.with_suffix(".onnx").name
        except Exception as e:  # ONNX is for other tools: a policy is usable without it
            warnings.warn(f"no ONNX export: {e}")
    stem.with_suffix(".json").write_text(json.dumps(doc, indent=1))
    return doc


def _export_onnx(path: Path, parts: PolicyParts) -> None:
    import torch

    class Net(torch.nn.Module):
        def __init__(self) -> None:
            super().__init__()
            f = lambda a: torch.tensor(np.asarray(a), dtype=torch.float32)  # noqa: E731
            self.register_buffer("mean", f(parts.obs_mean))
            self.register_buffer("std", f(np.sqrt(parts.obs_var + parts.epsilon)))
            self.register_buffer("low", f(parts.low))
            self.register_buffer("high", f(parts.high))
            layers: list[torch.nn.Module] = []
            for w, b in parts.hidden:
                lin = torch.nn.Linear(w.shape[1], w.shape[0])
                lin.weight.data, lin.bias.data = f(w), f(b)
                layers += [lin, torch.nn.Tanh() if parts.activation == "tanh" else torch.nn.ReLU()]
            out = torch.nn.Linear(parts.out[0].shape[1], parts.out[0].shape[0])
            out.weight.data, out.bias.data = f(parts.out[0]), f(parts.out[1])
            self.body = torch.nn.Sequential(*layers, out)

        def forward(self, obs: torch.Tensor) -> torch.Tensor:
            x = torch.clamp((obs - self.mean) / self.std, -parts.clip, parts.clip)
            a = self.body(x)
            a = torch.tanh(a) if parts.squash == "tanh" else torch.clamp(a, -1.0, 1.0)
            return self.low + (a + 1.0) * 0.5 * (self.high - self.low)

    net = Net().eval()
    dummy = torch.zeros(1, len(parts.obs_mean))
    quiet = logging.getLogger("torch.onnx")
    level = quiet.level
    quiet.setLevel(logging.ERROR)
    try:
        # the exporter reports each of its stages: not wanted in a training log
        with warnings.catch_warnings(), contextlib.redirect_stdout(io.StringIO()):
            warnings.simplefilter("ignore")
            torch.onnx.export(net, (dummy,), str(path), input_names=["obs"], output_names=["action"], dynamic_axes={"obs": {0: "batch"}, "action": {0: "batch"}}, verbose=False, external_data=False)
    finally:
        quiet.setLevel(level)
