"""The `linkage-lab` command.

    linkage-lab train SPEC.json PACKAGE.llpkg [--out FOLDER] [--steps N] [--envs N] [--workers K]
    linkage-lab export (DESIGN.json | --example NAME) OUT.llpkg [--gravity G] [--damping C] [--step H]
    linkage-lab examples
    linkage-lab serve [--port P] [--runs FOLDER] [--workers K] [--no-browser]
"""

from __future__ import annotations

import argparse
import subprocess
import sys
from datetime import datetime
from pathlib import Path

from .engines.node import headless_path, node_binary


def _node(args: list[str]) -> int:
    return subprocess.call([node_binary(), str(headless_path()), *args])


def _announce(server, runs: Path, url: str, browser: bool) -> None:
    """Once the server listens: its address (with its token), and the app opened at it."""
    import time
    import webbrowser

    while not server.started:
        time.sleep(0.05)
    print(f"Linkage Lab training server, runs in {runs.resolve()}\nopen: {url}", flush=True)
    if browser:
        webbrowser.open(url)


def _serve(port: int, runs: Path, workers: int, browser: bool) -> int:
    import secrets
    import socket
    import threading

    import uvicorn

    from .server import RunManager, create_app

    if not port:
        with socket.socket() as s:
            s.bind(("127.0.0.1", 0))
            port = s.getsockname()[1]
    token = secrets.token_urlsafe(24)
    manager = RunManager(runs, workers=workers)
    app = create_app(manager, token, {f"127.0.0.1:{port}", f"localhost:{port}"}, headless_path().parent / "index.html")
    url = f"http://127.0.0.1:{port}/?token={token}"
    server = uvicorn.Server(uvicorn.Config(app, host="127.0.0.1", port=port, log_level="warning"))

    threading.Thread(target=_announce, args=(server, runs, url, browser), daemon=True).start()
    try:
        server.run()
    finally:
        manager.close()
    return 0


def _parser() -> argparse.ArgumentParser:
    ap = argparse.ArgumentParser(prog="linkage-lab", description="Train controllers for Linkage Lab mechanisms (docs/training-plan.md).")
    sub = ap.add_subparsers(dest="cmd", required=True)
    t = sub.add_parser("train", help="train a policy for a chip, into a run folder")
    t.add_argument("spec")
    t.add_argument("package")
    t.add_argument("--out", help="the run folder (default runs/<package>-<time>)")
    t.add_argument("--steps", type=int, help="training steps (default: the spec's)")
    t.add_argument("--envs", type=int, help="environments (default: the spec's)")
    t.add_argument("--workers", type=int, default=1, help="Node processes to spread the environments over (the C++ engine: threads)")
    t.add_argument("--engine", choices=["node", "cpp"], help="what simulates (default: the spec's, else node)")
    e = sub.add_parser("export", help="package a design for training (as the app's Export package)")
    e.add_argument("rest", nargs=argparse.REMAINDER)
    sub.add_parser("examples", help="the app's examples, by name")
    sv = sub.add_parser("serve", help="the local training server: the app, starting and following runs")
    sv.add_argument("--port", type=int, default=0, help="the port (default: a free one)")
    sv.add_argument("--runs", default="runs", help="the folder runs are kept in (default runs/)")
    sv.add_argument("--workers", type=int, default=1, help="Node processes per run")
    sv.add_argument("--no-browser", action="store_true", help="don't open the app in the browser")
    return ap


def _show(kind: str, data: dict) -> None:
    """A training event as a line of the terminal: metrics with a return, and checkpoints."""
    if kind == "metric" and "return" in data:
        ev = f"  eval {data['eval_return']:.2f}" if "eval_return" in data else ""
        print(f"step {data['step']:>9,}  episodes {data['episodes']:>6}  return {data['return']:9.2f}  length {data['length']:6.0f}{ev}", flush=True)
    elif kind == "checkpoint":
        print(f"checkpoint {data['name']}: evaluation return {data['return']:.2f} (best {data['best']:.2f})", flush=True)


def _train(a: argparse.Namespace) -> int:
    from .package import read_package
    from .spec import SpecError, TrainingSpec
    from .train import train

    try:
        spec = TrainingSpec.load(a.spec)
        if a.engine:
            spec.engine = a.engine
            spec.raw["engine"] = a.engine
        pkg = read_package(a.package)
        spec.check(pkg)
    except (SpecError, ValueError, OSError) as err:
        print(f"linkage-lab: {err}", file=sys.stderr)
        return 2
    out = Path(a.out) if a.out else Path("runs") / f"{Path(a.package).stem}-{datetime.now():%Y%m%d-%H%M%S}"
    store = train(spec, pkg, out, steps=a.steps, envs=a.envs, workers=a.workers, on_event=_show)
    print(f"run written to {store.folder} ({store.run['status']})")
    return 0


def main(argv: list[str] | None = None) -> int:
    args = sys.argv[1:] if argv is None else list(argv)
    if args[:1] == ["export"] and not {"-h", "--help"} & set(args[1:2]):
        # its options are the headless app's, passed on as they are (argparse cannot pass on a remainder that starts with an option, as --example does)
        return _node(args)
    a = _parser().parse_args(args)
    commands = {
        "examples": lambda: _node(["examples"]),
        "export": lambda: _node(["export", *a.rest]),
        "serve": lambda: _serve(a.port, Path(a.runs), a.workers, not a.no_browser),
        "train": lambda: _train(a),
    }
    return commands[a.cmd]()


if __name__ == "__main__":
    sys.exit(main())
