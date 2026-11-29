"""The Node engine: the app's own physics (web/dist/headless.mjs) in Node processes, spoken to
over their standard input and output (web/src/headless/EngineServer.ts). Identical physics by
construction; environments can be spread over several processes, stepped in parallel."""

from __future__ import annotations

import json
import os
import shutil
import struct
import subprocess
from pathlib import Path
from typing import Any, Sequence

import numpy as np

from .base import Blocks, EngineInfo

OPEN, RESET, STEP, STATE, CLOSE = 1, 2, 3, 4, 5


def headless_path() -> Path:
    """The built headless app: $LINKAGE_LAB_HEADLESS, else web/dist/headless.mjs beside this package in the repository."""
    env = os.environ.get("LINKAGE_LAB_HEADLESS")
    p = Path(env) if env else Path(__file__).resolve().parents[3] / "web" / "dist" / "headless.mjs"
    if not p.exists():
        raise FileNotFoundError(f"the headless app is not at {p}: build it (cd web && npm run build) or set LINKAGE_LAB_HEADLESS")
    return p


def node_binary() -> str:
    node = os.environ.get("LINKAGE_LAB_NODE") or shutil.which("node")
    if not node:
        raise FileNotFoundError("Node.js is needed to run the Node engine (install Node 22 or newer, or set LINKAGE_LAB_NODE)")
    return node


class EngineError(RuntimeError):
    """What the engine said went wrong."""


class _Process:
    """One Node process serving some of the environments."""

    def __init__(self) -> None:
        self.proc = subprocess.Popen([node_binary(), str(headless_path()), "serve"], stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.PIPE)

    def send(self, op: int, payload: bytes = b"") -> None:
        assert self.proc.stdin
        self.proc.stdin.write(struct.pack("<IB", 1 + len(payload), op) + payload)
        self.proc.stdin.flush()

    def receive(self) -> bytes:
        assert self.proc.stdout
        head = self.proc.stdout.read(4)
        if len(head) < 4:
            err = self.proc.stderr.read().decode(errors="replace") if self.proc.stderr else ""
            raise EngineError(f"the Node engine stopped: {err.strip() or 'no reason given'}")
        (length,) = struct.unpack("<I", head)
        body = self.proc.stdout.read(length)
        if body[0] != 0:
            raise EngineError(body[1:].decode(errors="replace"))
        return body[1:]

    def call(self, op: int, payload: bytes = b"") -> bytes:
        self.send(op, payload)
        return self.receive()

    def close(self) -> None:
        if self.proc.poll() is None:
            try:
                self.call(CLOSE)
            except (EngineError, BrokenPipeError, OSError):
                pass
            self.proc.wait(timeout=5)


def _slices(envs: int, k: int) -> list[range]:
    """`envs` environments over `k` processes, as evenly as they go (the first ones one more)."""
    sizes = [envs // k + (1 if i < envs % k else 0) for i in range(k)]
    starts = [sum(sizes[:i]) for i in range(k)]
    return [range(a, a + n) for a, n in zip(starts, sizes)]


def _info(r: dict[str, Any]) -> EngineInfo:
    """What the headless app opened, from its reply."""
    return EngineInfo(
        fingerprint=r["fingerprint"],
        read_size=r["readSize"],
        write_size=r["writeSize"],
        probe_size=r["probeSize"],
        reads=[(x["topic"], x["field"]) for x in r["reads"]],
        writes=list(r["writes"]),
        params={x["sym"]: x["value"] for x in r["params"]},
        coords=list(r["coords"]),
        step=r["step"],
        period=r["period"],
        manifest=r["manifest"],
    )


class NodeEngine:
    """Environments in Node processes: `workers` processes share `envs` environments as evenly as they can."""

    def __init__(self, workers: int = 1) -> None:
        self.workers = max(1, workers)
        self.procs: list[_Process] = []
        self.slices: list[range] = []
        self.envs = 0
        self.info: EngineInfo
        self.params: list[str] = []
        self.rates: list[str] = []

    def open(self, package: str, chip: int, envs: int, seed: int = 0, probes: list[dict[str, Any]] | None = None, params: list[str] | None = None, rates: list[str] | None = None) -> EngineInfo:
        self.close()
        self.envs = envs
        self.params, self.rates = list(params or []), list(rates or [])
        self.slices = _slices(envs, min(self.workers, envs))
        self.procs = [_Process() for _ in self.slices]
        for p, sl in zip(self.procs, self.slices):
            req = {"package": str(Path(package).resolve()), "chip": chip, "envs": len(sl), "seed": seed + sl.start, "probes": probes or [], "params": self.params, "rates": self.rates}
            p.send(OPEN, json.dumps(req).encode())
        replies = [json.loads(p.receive()) for p in self.procs]
        self.info = _info(replies[0])
        return self.info

    def _owner(self, env: int) -> tuple[int, int]:
        for i, sl in enumerate(self.slices):
            if env in sl:
                return i, env - sl.start
        raise IndexError(f"no environment {env} (opened {self.envs})")

    def reset(self, which: Sequence[int], params: np.ndarray | None = None, rates: np.ndarray | None = None) -> Blocks:
        which = list(which)
        params = np.full((len(which), len(self.params)), np.nan) if params is None else np.asarray(params, dtype=np.float64).reshape(len(which), len(self.params))
        rates = np.full((len(which), len(self.rates)), np.nan) if rates is None else np.asarray(rates, dtype=np.float64).reshape(len(which), len(self.rates))
        per: dict[int, list[int]] = {}
        for row, env in enumerate(which):
            per.setdefault(self._owner(env)[0], []).append(row)
        for w, rows in per.items():
            payload = bytearray(struct.pack("<I", len(rows)))
            for row in rows:
                payload += struct.pack("<I", self._owner(which[row])[1])
                payload += params[row].tobytes() + rates[row].tobytes()
            self.procs[w].send(RESET, bytes(payload))
        out: list[Blocks | None] = [None] * len(which)
        for w, rows in per.items():
            blocks = Blocks.parse(np.frombuffer(self.procs[w].receive(), dtype=np.float64), len(rows), self.info)
            for i, row in enumerate(rows):
                out[row] = Blocks(blocks.t[i : i + 1], blocks.flags[i : i + 1], blocks.obs[i : i + 1], blocks.probes[i : i + 1])
        return Blocks.join([b for b in out if b is not None])

    def step(self, commands: np.ndarray) -> Blocks:
        commands = np.ascontiguousarray(commands, dtype=np.float64).reshape(self.envs, self.info.write_size)
        for p, sl in zip(self.procs, self.slices):
            p.send(STEP, commands[sl.start : sl.stop].tobytes())
        return Blocks.join([Blocks.parse(np.frombuffer(p.receive(), dtype=np.float64), len(sl), self.info) for p, sl in zip(self.procs, self.slices)])

    def state(self, env: int) -> dict[str, Any]:
        w, i = self._owner(env)
        return json.loads(self.procs[w].call(STATE, struct.pack("<I", i)))

    def close(self) -> None:
        for p in self.procs:
            p.close()
        self.procs = []

    def __enter__(self) -> "NodeEngine":
        return self

    def __exit__(self, *exc: object) -> None:
        self.close()
