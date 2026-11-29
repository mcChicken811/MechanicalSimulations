"""The `linkage-lab` command.

    linkage-lab train SPEC.json PACKAGE.llpkg [--out FOLDER] [--steps N] [--envs N] [--workers K]
    linkage-lab export (DESIGN.json | --example NAME) OUT.llpkg [--gravity G] [--damping C] [--step H]
    linkage-lab examples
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


def main(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser(prog="linkage-lab", description="Train controllers for Linkage Lab mechanisms (docs/training-plan.md).")
    sub = ap.add_subparsers(dest="cmd", required=True)
    t = sub.add_parser("train", help="train a policy for a chip, into a run folder")
    t.add_argument("spec")
    t.add_argument("package")
    t.add_argument("--out", help="the run folder (default runs/<package>-<time>)")
    t.add_argument("--steps", type=int, help="training steps (default: the spec's)")
    t.add_argument("--envs", type=int, help="environments (default: the spec's)")
    t.add_argument("--workers", type=int, default=1, help="Node processes to spread the environments over")
    e = sub.add_parser("export", help="package a design for training (as the app's Export package)")
    e.add_argument("rest", nargs=argparse.REMAINDER)
    sub.add_parser("examples", help="the app's examples, by name")
    a = ap.parse_args(argv)

    if a.cmd == "examples":
        return _node(["examples"])
    if a.cmd == "export":
        return _node(["export", *a.rest])

    from .package import read_package
    from .spec import SpecError, TrainingSpec
    from .train import train

    try:
        spec = TrainingSpec.load(a.spec)
        pkg = read_package(a.package)
        spec.check(pkg)
    except (SpecError, ValueError, OSError) as err:
        print(f"linkage-lab: {err}", file=sys.stderr)
        return 2
    out = Path(a.out) if a.out else Path("runs") / f"{Path(a.package).stem}-{datetime.now():%Y%m%d-%H%M%S}"

    def show(kind: str, data: dict) -> None:
        if kind == "metric" and "return" in data:
            ev = f"  eval {data['eval_return']:.2f}" if "eval_return" in data else ""
            print(f"step {data['step']:>9,}  episodes {data['episodes']:>6}  return {data['return']:9.2f}  length {data['length']:6.0f}{ev}", flush=True)
        elif kind == "checkpoint":
            print(f"checkpoint {data['name']}: evaluation return {data['return']:.2f} (best {data['best']:.2f})", flush=True)

    store = train(spec, pkg, out, steps=a.steps, envs=a.envs, workers=a.workers, on_event=show)
    print(f"run written to {store.folder} ({store.run['status']})")
    return 0


if __name__ == "__main__":
    sys.exit(main())
