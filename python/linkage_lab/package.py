"""Mechanism packages (``.llpkg``), as the app writes them: an uncompressed zip of ``package.json``
and NumPy arrays (web/src/mechanics/run/package.ts). Read here for what a training run needs to
know (the chips' manifests, the parameters and coordinates, the design's parts); the engine reads
the whole package itself and checks its fingerprint."""

from __future__ import annotations

import io
import json
import re
import zipfile
from dataclasses import dataclass
from pathlib import Path
from typing import Any

import numpy as np

PACKAGE_FORMAT = "linkage-lab-package"
PACKAGE_VERSION = 1


@dataclass(frozen=True)
class Topic:
    """A chip's topic: its name, message type, whether the chip reads it ("in") or publishes it ("out"), its wire and fields."""

    name: str
    type: str
    dir: str
    wire: int
    fields: tuple[str, ...]


@dataclass(frozen=True)
class Manifest:
    """A chip's topics, in the order readings and commands are passed."""

    version: int
    chip: int
    namespace: str
    rate_hz: float
    topics: tuple[Topic, ...]

    @property
    def reads(self) -> list[tuple[str, str]]:
        """Every (topic, field) the chip reads, in order: the engine's observation."""
        return [(t.name, f) for t in self.topics if t.dir == "in" for f in t.fields]

    @property
    def writes(self) -> list[str]:
        """Every topic the chip publishes, in order: the engine's commands."""
        return [t.name for t in self.topics if t.dir == "out"]

    @staticmethod
    def from_json(d: dict[str, Any]) -> "Manifest":
        topics = tuple(Topic(t["name"], t["type"], t["dir"], t["wire"], tuple(t["fields"])) for t in d["topics"])
        return Manifest(d["version"], d["chip"], d["namespace"], d["rateHz"], topics)


@dataclass
class MechanismPackage:
    """A package's header (the arrays of equations are left to the engine)."""

    path: Path
    fingerprint: str
    design: dict[str, Any]
    settings: dict[str, Any]
    derivation: dict[str, Any]
    manifests: dict[int, Manifest]

    @property
    def params(self) -> dict[str, float]:
        """The mechanism's parameters by symbol, as derived (m2 a mass, L0 a length, g gravity …)."""
        return {p["sym"]: p["value"] for p in self.derivation["params"]}

    @property
    def coords(self) -> list[str]:
        """The generalized coordinates' symbols, in order (th0 a bar's angle …)."""
        return [c["sym"] for c in self.derivation["coords"]]

    def manifest(self, chip: int) -> Manifest:
        if chip not in self.manifests:
            raise ValueError(f"the package has no chip C{chip + 1} (it has {', '.join(f'C{c + 1}' for c in self.manifests) or 'none'})")
        return self.manifests[chip]

    def part(self, ref: str | dict[str, Any]) -> dict[str, Any]:
        """A part by name, as the app labels them ("joint A", "bar 2", "rack 1", "gear g1", "wheel w1", "propeller P1") or as {kind, id}."""
        if isinstance(ref, dict):
            return {"kind": ref["kind"], "id": int(ref["id"])}
        m = re.fullmatch(r"\s*(joint|bar|rack|gear|wheel|propeller)\s+([A-Za-z]*)(\d*)\s*", ref)
        if not m:
            raise ValueError(f'"{ref}" is not a part (try "joint A", "bar 1" or "gear g1")')
        kind, letters, digits = m.groups()
        if kind == "joint":
            return self._joint((letters + digits).upper())
        n = int(digits or "0") - 1
        body, items = PART_KINDS[kind]
        if not _has(self.design[items], n):
            raise ValueError(f"the design has no {kind} {'' if body == 'link' else letters}{n + 1}")
        return {"kind": body, "id": n}

    def _joint(self, label: str) -> dict[str, Any]:
        """A joint by its label: A to Z, or P26 and on."""
        pid = _joint_id(label)
        if pid is None or not _has(self.design["points"], pid):
            raise ValueError(f"the design has no joint {label}")
        return {"kind": "point", "id": pid}


PART_KINDS = {"bar": ("link", "links"), "rack": ("link", "links"), "gear": ("gear", "gears"), "wheel": ("gear", "gears"), "propeller": ("gear", "gears")}


def _has(items: list[dict[str, Any]], pid: int) -> bool:
    return any(x["id"] == pid for x in items)


def _joint_id(label: str) -> int | None:
    if len(label) == 1 and label.isalpha():
        return ord(label) - 65
    return int(label[1:]) if label.startswith("P") else None


def read_package(path: str | Path) -> MechanismPackage:
    """Read a package's header; raises ValueError if the file is not a package this reads."""
    path = Path(path)
    try:
        with zipfile.ZipFile(path) as z:
            head = json.loads(z.read("package.json"))
    except (KeyError, zipfile.BadZipFile) as e:
        raise ValueError(f"{path} is not a Linkage Lab mechanism package") from e
    if head.get("format") != PACKAGE_FORMAT:
        raise ValueError(f"{path} is not a Linkage Lab mechanism package")
    if head.get("version") != PACKAGE_VERSION:
        raise ValueError(f"{path} is package version {head.get('version')}; this reads version {PACKAGE_VERSION}")
    manifests = {c["manifest"]["chip"]: Manifest.from_json(c["manifest"]) for c in head["chips"]}
    return MechanismPackage(path, head["fingerprint"], head["design"], head["settings"], head["derivation"], manifests)


def read_array(path: str | Path, name: str) -> np.ndarray:
    """One of a package's (or any .npz-style archive's) arrays, by its name without .npy."""
    with zipfile.ZipFile(path) as z:
        return np.load(io.BytesIO(z.read(f"{name}.npy")))
