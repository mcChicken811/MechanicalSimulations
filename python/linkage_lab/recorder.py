"""Run folders: the record of a training run, readable by the app with or without the server
(docs/training-plan.md, "Run folders").

    run.json            the spec, the package's fingerprint, versions, status, times
    package.llpkg       the mechanism, as trained on
    metrics.jsonl       one JSON line per update, appended as it trains
    episodes/index.json the recorded episodes
    episodes/*.npz      one episode each: as the app's History records frames, plus what the agent did
    checkpoints/        policies: NAME.npz (for chips), NAME.json (policy.json), NAME.onnx
"""

from __future__ import annotations

import io
import json
import shutil
import time
import zipfile
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

import numpy as np

from .env import Episode
from .package import MechanismPackage
from .spec import TrainingSpec

RUN_FORMAT = "linkage-lab-run"
RUN_VERSION = 1


def versions() -> dict[str, str]:
    """The versions of what trained, for the record."""
    from . import __version__

    out = {"linkage_lab": __version__, "numpy": np.__version__}
    for mod in ("torch", "stable_baselines3", "gymnasium"):
        try:
            out[mod] = __import__(mod).__version__
        except ImportError:
            pass
    return out


def write_npz(path: Path, arrays: dict[str, np.ndarray], json_entries: dict[str, Any]) -> None:
    """An .npz with JSON entries beside the arrays (deflated, as np.savez_compressed writes)."""
    tmp = path.with_suffix(".tmp")
    with zipfile.ZipFile(tmp, "w", compression=zipfile.ZIP_DEFLATED) as z:
        for name, value in json_entries.items():
            z.writestr(f"{name}.json", json.dumps(value))
        for name, a in arrays.items():
            buf = io.BytesIO()
            np.lib.format.write_array(buf, np.ascontiguousarray(a), allow_pickle=False)
            z.writestr(f"{name}.npy", buf.getvalue())
    tmp.replace(path)


class RunStore:
    """A run's folder, written as it trains."""

    def __init__(self, folder: Path, spec: TrainingSpec, pkg: MechanismPackage, info: dict[str, Any]) -> None:
        self.folder = Path(folder)
        if (self.folder / "run.json").exists():
            raise FileExistsError(f"{self.folder} already holds a run")
        (self.folder / "episodes").mkdir(parents=True, exist_ok=True)
        (self.folder / "checkpoints").mkdir(exist_ok=True)
        shutil.copyfile(pkg.path, self.folder / "package.llpkg")
        self.started = time.time()
        self.run: dict[str, Any] = {
            "format": RUN_FORMAT,
            "version": RUN_VERSION,
            "spec": spec.raw,
            "package": pkg.fingerprint,
            "chip": spec.chip,
            "status": "running",
            "created": datetime.now(timezone.utc).isoformat(timespec="seconds"),
            "finished": None,
            "versions": versions(),
            **info,
        }
        self.episodes: list[dict[str, Any]] = []
        self._save_run()
        self._save_index()
        (self.folder / "metrics.jsonl").write_text("")

    def _save_run(self) -> None:
        tmp = self.folder / "run.json.tmp"
        tmp.write_text(json.dumps(self.run, indent=1))
        tmp.replace(self.folder / "run.json")

    def _save_index(self) -> None:
        tmp = self.folder / "episodes" / "index.json.tmp"
        tmp.write_text(json.dumps(self.episodes, indent=1))
        tmp.replace(self.folder / "episodes" / "index.json")

    def metric(self, row: dict[str, Any]) -> None:
        """Append one update's metrics (the step and wall time are added)."""
        line = {"time": round(time.time() - self.started, 3), **{k: (float(v) if isinstance(v, (np.floating, np.integer)) else v) for k, v in row.items()}}
        with open(self.folder / "metrics.jsonl", "a") as f:
            f.write(json.dumps(line) + "\n")

    def episode(self, ep: Episode, precision: str) -> dict[str, Any]:
        """Store a recorded episode; its index entry."""
        dtype = np.float32 if precision == "float32" else np.float64
        name = f"{ep.kind}-{len(self.episodes):05d}.npz"
        fr = ep.frames
        arrays = {
            "t": np.array([f["t"] for f in fr], dtype=np.float64),
            "q": np.array([f["q"] for f in fr], dtype=dtype),
            "qd": np.array([f["qd"] for f in fr], dtype=dtype),
            "qdd": np.array([f["qdd"] for f in fr], dtype=dtype),
            "e": np.array([f["e"] for f in fr], dtype=dtype),
            "w": np.array([f["w"] for f in fr], dtype=dtype),
            "wm": np.array([f["wm"] for f in fr], dtype=dtype),
            "wa": np.array([f["wa"] for f in fr], dtype=dtype),
            "phi": np.array([f["phi"] for f in fr], dtype=dtype),
            "obs": np.array(ep.obs, dtype=dtype),
            "actions": np.array(ep.actions, dtype=dtype),
            "rewards": np.array(ep.rewards, dtype=dtype),
        }
        meta = {"kind": ep.kind, "number": ep.number, "step": ep.steps, "return": ep.total, "length": ep.length, "why": ep.why, "params": ep.params, "rates": ep.rates}
        write_npz(self.folder / "episodes" / name, arrays, {"loads": [f["loads"] for f in fr], "meta": meta})
        entry = {**meta, "file": name, "frames": len(fr)}
        self.episodes.append(entry)
        self._save_index()
        return entry

    def checkpoint_path(self, name: str) -> Path:
        return self.folder / "checkpoints" / name

    def note(self, **fields: Any) -> None:
        """Add to run.json (the best checkpoint, a warning …)."""
        self.run.update(fields)
        self._save_run()

    def finish(self, status: str) -> None:
        self.run["status"] = status
        self.run["finished"] = datetime.now(timezone.utc).isoformat(timespec="seconds")
        self._save_run()
