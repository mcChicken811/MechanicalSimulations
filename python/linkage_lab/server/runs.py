"""The server's runs: each in a folder under its root, trained in a process of its own (so the
server stays responsive), one at a time, others waiting. Events from the training process (metrics,
episodes, checkpoints, status) are passed on to whoever listens (the live channel). A run started
from one of the app's projects says whose it is (project.json in its folder: the project's id and
name), so the app lists each project's runs."""

from __future__ import annotations

import json
import multiprocessing as mp
import queue
import re
import threading
from dataclasses import dataclass, field
from datetime import datetime
from pathlib import Path
from typing import Any, Callable

from ..package import read_package
from ..spec import TrainingSpec

Listener = Callable[[str, dict[str, Any]], None]


def _train(spec: dict[str, Any], package: str, folder: str, stop: Any, pause: Any, events: Any, workers: int) -> None:
    """The training process: a TrainingRun, its events put on the queue."""
    from ..train import TrainingRun

    try:
        run = TrainingRun(TrainingSpec.from_dict(spec), read_package(package), Path(folder), workers=workers, stop=stop.is_set, pause=pause.is_set, on_event=lambda k, d: events.put((k, d)))
        run.run()
    except BaseException as e:  # (also written to run.json by the run, where it got that far)
        events.put(("error", {"message": f"{type(e).__name__}: {e}"}))
    finally:
        events.put(("exit", {}))


@dataclass
class Job:
    """A run the server started: its process, its controls, and who listens."""

    id: str
    folder: Path
    spec: dict[str, Any]
    package: Path
    status: str = "queued"
    error: str | None = None
    process: Any = None
    stop: Any = None
    pause: Any = None
    events: Any = None
    listeners: list[Listener] = field(default_factory=list)
    project: dict[str, str] | None = None


def project_of(value: Any) -> dict[str, str] | None:
    """The project a run is started from: its id (1–100 letters, digits, '.', '_' or '-') and name (at most 200 characters); None for none. Raises ValueError for anything else."""
    if value is None:
        return None
    pid, name = (value.get("id"), value.get("name", "")) if isinstance(value, dict) else (None, None)
    if not isinstance(pid, str) or not re.fullmatch(r"[A-Za-z0-9._-]{1,100}", pid) or not isinstance(name, str):
        raise ValueError("the project must be {id, name}: an id of letters, digits, '.', '_' or '-'")
    return {"id": pid, "name": name[:200]}


def _status(job: Job | None, meta: dict[str, Any]) -> str:
    """A run's status: queued or paused as the server holds it, else as its run.json says."""
    if job and job.status in ("queued", "paused"):
        return job.status
    return meta.get("status", job.status if job else "unknown")


class RunManager:
    """Runs in folders under `root`; at most one training at a time."""

    def __init__(self, root: Path, workers: int = 1) -> None:
        self.root = Path(root)
        self.root.mkdir(parents=True, exist_ok=True)
        self.workers = workers
        self.ctx = mp.get_context("spawn")
        self.jobs: dict[str, Job] = {}
        self.lock = threading.Lock()
        self._pump = threading.Thread(target=self._pass_events, daemon=True)
        self._running = True
        self._pump.start()

    # ---- what there is ----

    def runs(self, project: str | None = None) -> list[dict[str, Any]]:
        """Every run under the root, newest first: from its run.json, or as queued; only a project's, given its id ('' for those of none)."""
        out = []
        for d in sorted((p for p in self.root.iterdir() if p.is_dir() and not p.name.startswith(".")), key=lambda p: p.stat().st_mtime, reverse=True):
            out.append(self.summary(d.name))
        return [r for r in out if r and (project is None or (r["project"] or {}).get("id", "") == project)]

    def summary(self, run_id: str) -> dict[str, Any] | None:
        folder = self.folder(run_id)
        job = self.jobs.get(run_id)
        has_meta = (folder / "run.json").exists()
        if not has_meta and not job:
            return None
        meta: dict[str, Any] = json.loads((folder / "run.json").read_text()) if has_meta else {}
        spec = meta.get("spec") or (job.spec if job else {})
        algo = spec.get("algorithm", {})
        return {"id": run_id, "status": _status(job, meta), "created": meta.get("created"), "chip": spec.get("chip", 0), "algorithm": algo.get("name"), "steps": algo.get("steps"), "best": meta.get("best"), "error": meta.get("error") or (job.error if job else None), "project": self._project(folder, job)}

    @staticmethod
    def _project(folder: Path, job: Job | None) -> dict[str, str] | None:
        """Whose a run is: from its project.json (None if it has none, or one that cannot be read)."""
        if job:
            return job.project
        try:
            return project_of(json.loads((folder / "project.json").read_text()))
        except (OSError, ValueError, AttributeError):
            return None

    def folder(self, run_id: str) -> Path:
        if not re.fullmatch(r"[A-Za-z0-9._-]+", run_id) or run_id.startswith("."):
            raise KeyError(run_id)
        return self.root / run_id

    def files(self, run_id: str) -> list[str]:
        folder = self.folder(run_id)
        if not folder.is_dir():
            raise KeyError(run_id)
        return sorted(str(p.relative_to(folder)) for p in folder.rglob("*") if p.is_file() and not p.name.endswith(".tmp"))

    def file(self, run_id: str, path: str) -> Path:
        """A run's file, never outside its folder."""
        folder = self.folder(run_id).resolve()
        p = (folder / path).resolve()
        if folder not in p.parents or not p.is_file():
            raise KeyError(path)
        return p

    # ---- starting and controlling runs ----

    def start(self, spec: dict[str, Any], package: bytes, name: str | None = None, project: Any = None) -> str:
        """Check a spec and package, and queue a run of them (of a project, if given: see project_of); its id. Raises SpecError or ValueError."""
        whose = project_of(project)
        incoming = self.root / ".incoming"
        incoming.mkdir(exist_ok=True)
        stem = re.sub(r"[^A-Za-z0-9._-]+", "-", name or "run").strip("-.") or "run"
        run_id = f"{stem}-{datetime.now():%Y%m%d-%H%M%S}"
        while (self.root / run_id).exists() or run_id in self.jobs:
            run_id += "x"
        pkg_path = incoming / f"{run_id}.llpkg"
        pkg_path.write_bytes(package)
        try:
            TrainingSpec.from_dict(spec).check(read_package(pkg_path))
        except Exception:
            pkg_path.unlink(missing_ok=True)
            raise
        if whose:
            (self.root / run_id).mkdir()
            (self.root / run_id / "project.json").write_text(json.dumps(whose))
        with self.lock:
            self.jobs[run_id] = Job(run_id, self.root / run_id, spec, pkg_path, project=whose)
        self._next()
        return run_id

    def _next(self) -> None:
        """Start the next queued run if none is training."""
        with self.lock:
            if any(j.status in ("running", "paused") for j in self.jobs.values()):
                return
            job = next((j for j in self.jobs.values() if j.status == "queued"), None)
            if not job:
                return
            job.stop, job.pause, job.events = self.ctx.Event(), self.ctx.Event(), self.ctx.Queue()
            job.process = self.ctx.Process(target=_train, args=(job.spec, str(job.package), str(job.folder), job.stop, job.pause, job.events, self.workers), daemon=True)
            job.status = "running"
            job.process.start()
        self._tell(job, "status", {"status": "running"})

    def stop(self, run_id: str) -> None:
        job = self.jobs.get(run_id)
        if not job:
            raise KeyError(run_id)
        if job.status == "queued":
            job.status = "stopped"
            self._tell(job, "status", {"status": "stopped"})
        elif job.stop:
            job.stop.set()

    def pause(self, run_id: str, paused: bool) -> None:
        job = self.jobs.get(run_id)
        if not job or not job.pause:
            raise KeyError(run_id)
        (job.pause.set if paused else job.pause.clear)()
        job.status = "paused" if paused else "running"

    # ---- events ----

    def listen(self, run_id: str, f: Listener) -> Callable[[], None]:
        """Call f with each event of a run the server is training; returns a function that stops listening."""
        job = self.jobs.get(run_id)
        if not job:
            return lambda: None
        job.listeners.append(f)
        return lambda: job.listeners.remove(f) if f in job.listeners else None

    def _tell(self, job: Job, kind: str, data: dict[str, Any]) -> None:
        for f in list(job.listeners):
            try:
                f(kind, data)
            except Exception:
                pass

    def _pass_events(self) -> None:
        """Move events from the training processes to the listeners; start the next run when one ends."""
        while self._running:
            busy = [self._drain(job) for job in list(self.jobs.values()) if job.events is not None]
            if not any(busy):
                threading.Event().wait(0.05)

    def _drain(self, job: Job) -> bool:
        """Passes on the events a run's process has sent so far; whether there were any."""
        busy = False
        try:
            while job.events is not None:
                kind, data = job.events.get_nowait()
                busy = True
                self._event(job, kind, data)
        except (queue.Empty, OSError, EOFError):
            pass
        return busy

    def _event(self, job: Job, kind: str, data: dict[str, Any]) -> None:
        if kind == "exit":
            self._ended(job)
            return
        if kind == "error":
            job.error = data["message"]
        if kind == "status" and job.status != "paused":
            job.status = data["status"]
        self._tell(job, kind, data)

    def _ended(self, job: Job) -> None:
        """A run's process has exited: its status as its run.json has it (failed without one), and the next run."""
        job.process.join(timeout=5)
        job.events = None
        meta = job.folder / "run.json"
        job.status = json.loads(meta.read_text()).get("status", "failed") if meta.exists() else "failed"
        self._tell(job, "status", {"status": job.status})
        job.package.unlink(missing_ok=True)
        self._next()

    def close(self) -> None:
        self._running = False
        for job in self.jobs.values():
            if job.process and job.process.is_alive():
                job.stop.set()
                job.process.join(timeout=10)
                if job.process.is_alive():
                    job.process.terminate()
