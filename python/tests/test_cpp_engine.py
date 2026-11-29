"""The C++ engine against the Node engine (the app's own TypeScript physics): every example it runs,
with a chip added on the ground that senses the first bar and drives the first motor (or sets the
first PID controller's target), the same commands given to both, compared at every tick."""

import json
import subprocess

import numpy as np
import pytest

from linkage_lab.engines.node import NodeEngine, headless_path, node_binary

engine = pytest.importorskip("linkage_engine", reason="the C++ engine is not built (pip install -e cpp)")
from linkage_lab.engines.cpp import CppEngine, UnsupportedPackage  # noqa: E402


def node(*args: str) -> str:
    return subprocess.run([node_binary(), str(headless_path()), *args], check=True, capture_output=True, text=True).stdout


EXAMPLES = node("examples").strip().split("\n")

# Mechanisms that amplify the last-bit differences of sin and cos (C++'s and V8's round a few
# inputs differently) exponentially: measured, the hand's grow from 1e-15 to 3e-10 in 0.6 s and
# 0.7 rad in 2 s, the ring's to 3e-8 in 2 s. Compared over 0.5 s, before rounding has grown.
CHAOTIC = ("Human hand", "Ring chain")


def with_chip(design: dict) -> dict | None:
    """The design with a chip on the ground, wired to its first bar and its first motor or controller; None without a bar."""
    if not design["links"]:
        return None
    wires = [{"id": 0, "chip": 0, "to": {"kind": "sensor", "body": {"kind": "link", "id": design["links"][0]["id"]}, "at": [0, 0]}, "length": 1e6}]
    motor = next((g for g in design["gears"] if g.get("motor")), None)
    if motor:
        kind = "pid" if motor["motor"].get("pid") else "motor"
        wires.append({"id": 1, "chip": 0, "to": {"kind": kind, "gear": motor["id"]}, "length": 1e6})
        if kind == "motor":
            motor["motor"].pop("lever", None)
    design["chips"] = [{"id": 0, "on": None, "at": [0, 0], "rateHz": 100, "program": None}]
    design["wires"] = wires
    return design


@pytest.mark.parametrize("name", EXAMPLES)
def test_the_cpp_engine_moves_every_example_as_the_app_does(name, tmp_path):
    design = with_chip(json.loads(node("design", name)))
    if design is None:
        pytest.skip("no bar to sense")
    (tmp_path / "d.json").write_text(json.dumps(design))
    pkg = tmp_path / "d.llpkg"
    node("export", str(tmp_path / "d.json"), str(pkg))
    try:
        cpp = CppEngine(threads=2)
        cpp.open(str(pkg), chip=0, envs=2, probes=[{"kind": "energy", "which": "E"}])
    except UnsupportedPackage as e:
        pytest.skip(str(e))
    nod = NodeEngine()
    nod.open(str(pkg), chip=0, envs=2, probes=[{"kind": "energy", "which": "E"}])
    try:
        a, b = nod.reset([0, 1]), cpp.reset([0, 1])
        worst = np.max(np.abs(a.obs - b.obs))
        w = cpp.info.write_size
        ticks = 50 if name.startswith(CHAOTIC) else 200  # 0.5 s, or 2 s of 100 Hz ticks
        for k in range(ticks):
            cmd = np.full((2, w), np.nan)
            if w:
                cmd[0] = 0.3 * np.sin(k / 9)
                cmd[1] = 0.2 * np.cos(k / 13)
            a, b = nod.step(cmd), cpp.step(cmd)
            assert (a.flags == b.flags).all()
            worst = max(worst, np.max(np.abs(np.nan_to_num(a.obs - b.obs))), np.max(np.abs(a.probes - b.probes)))
            if k == 9:
                assert worst < 1e-12, f"{name}: the engines part by {worst:.2e} within 0.1 s: not rounding"
        qa, qb = np.array(nod.state(1)["q"]), np.array(cpp.state(1)["q"])
        assert np.allclose(a.t, b.t)
        assert worst < 1e-9, f"{name}: the engines part by {worst:.2e}"
        assert np.max(np.abs(qa - qb)) < 1e-9
    finally:
        nod.close()
        cpp.close()


def test_unsupported_packages_are_refused_saying_why(tmp_path):
    name = next(n for n in EXAMPLES if n.startswith("Box dropped"))
    design = with_chip(json.loads(node("design", name)))
    (tmp_path / "d.json").write_text(json.dumps(design))
    node("export", str(tmp_path / "d.json"), str(tmp_path / "d.llpkg"))
    with pytest.raises(UnsupportedPackage, match="ground contact"):
        CppEngine().open(str(tmp_path / "d.llpkg"), chip=0, envs=1)


def test_a_spec_for_the_cpp_engine_is_refused_on_a_package_it_cannot_run(tmp_path, swing_spec):
    from linkage_lab.package import read_package
    from linkage_lab.spec import SpecError, TrainingSpec

    name = next(n for n in EXAMPLES if n.startswith("Box dropped"))
    (tmp_path / "d.json").write_text(json.dumps(with_chip(json.loads(node("design", name)))))
    node("export", str(tmp_path / "d.json"), str(tmp_path / "d.llpkg"))
    pkg = read_package(tmp_path / "d.llpkg")
    spec = TrainingSpec.from_dict({**swing_spec, "engine": "cpp", "randomise": {}, "episode": {"seconds": 1}})
    with pytest.raises(SpecError, match="ground contact"):
        spec._check_cpp(pkg)


def test_a_short_run_trains_on_the_cpp_engine(swing_pkg, swing_spec, tmp_path):
    from linkage_lab.package import read_package
    from linkage_lab.spec import TrainingSpec
    from linkage_lab.train import TrainingRun

    swing_spec.update(engine="cpp", envs=4, algorithm={"name": "ppo", "steps": 1024, "settings": {"n_steps": 128, "batch_size": 64}}, evaluation={"every": 512, "episodes": 1})
    swing_spec["episode"]["seconds"] = 1
    run = TrainingRun(TrainingSpec.from_dict(swing_spec), read_package(swing_pkg), tmp_path / "run", workers=2)
    assert isinstance(run.env.engine, CppEngine) and isinstance(run.eval_env.engine, CppEngine)
    store = run.run()
    assert store.run["status"] == "finished" and store.run["best"]["checkpoint"]
    assert (tmp_path / "run" / "checkpoints" / "best.json").exists()
