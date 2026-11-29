"""The C++ engine against the Node engine (the app's own TypeScript physics): every example, with a
chip added on the ground that senses the first bar and drives the first motor (or sets the first
PID controller's target), the same commands given to both, compared at every tick; as drawn (RK4),
and again with friction on and the adaptive integrator (RK45)."""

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

# RK45 chooses its sub-steps by comparing an error estimate with 1: where the estimate is that
# close to 1, the same last-bit differences take one sub-step in one engine and two in the other,
# and the runs then part by about the tolerance (10⁻⁶). Measured: the rimless wheel identical
# (4e-16) until 0.8 s, then 8e-7; the hand within 0.1 s. Compared over 0.5 s, chaotic ones not at all.
ADAPTIVE_SECONDS = 0.5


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


SETTINGS = {"rk4": [], "friction-rk45": ["--friction", "on", "--integrator", "rk45"]}
PROBES = [{"kind": "energy", "which": "E"}, {"kind": "contacts"}]


@pytest.mark.parametrize("settings", list(SETTINGS))
@pytest.mark.parametrize("name", EXAMPLES)
def test_the_cpp_engine_moves_every_example_as_the_app_does(name, settings, tmp_path):
    design = with_chip(json.loads(node("design", name)))
    if design is None:
        pytest.skip("no bar to sense")
    adaptive = "rk45" in settings
    if adaptive and name.startswith(CHAOTIC):
        pytest.skip("chaotic, and RK45: one sub-step taken differently parts the runs at once (see ADAPTIVE_SECONDS)")
    (tmp_path / "d.json").write_text(json.dumps(design))
    pkg = tmp_path / "d.llpkg"
    node("export", str(tmp_path / "d.json"), str(pkg), *SETTINGS[settings])
    cpp = CppEngine(threads=2)
    cpp.open(str(pkg), chip=0, envs=2, probes=PROBES)
    nod = NodeEngine()
    nod.open(str(pkg), chip=0, envs=2, probes=PROBES)
    try:
        a, b = nod.reset([0, 1]), cpp.reset([0, 1])
        worst = np.max(np.abs(a.obs - b.obs))
        w = cpp.info.write_size
        ticks = 50 if name.startswith(CHAOTIC) or adaptive else 200  # 0.5 s, or 2 s of 100 Hz ticks
        for k in range(ticks):
            cmd = np.full((2, w), np.nan)
            if w:
                cmd[0] = 0.3 * np.sin(k / 9)
                cmd[1] = 0.2 * np.cos(k / 13)
            a, b = nod.step(cmd), cpp.step(cmd)
            assert (a.flags == b.flags).all()
            if (a.flags & 1).any():
                return  # the solver failed in both, at the same tick: what is left of the state means nothing
            worst = max(worst, np.max(np.abs(np.nan_to_num(a.obs - b.obs))), np.max(np.abs(a.probes - b.probes)))
            if k == 9:
                assert worst < 1e-12, f"{name}: the engines part by {worst:.2e} within 0.1 s: not rounding"
        sa, sb = nod.state(1), cpp.state(1)
        assert np.allclose(a.t, b.t)
        assert worst < 1e-9, f"{name}: the engines part by {worst:.2e}"
        assert np.max(np.abs(np.array(sa["q"]) - np.array(sb["q"]))) < 1e-9
        # the frame as recorded: heat and air work, and the loads (contacts, air, stops) for the replay's forces
        for k in ("e", "w", "wm", "wa"):
            assert abs(sa[k] - sb[k]) < 1e-6 * max(1.0, abs(sa[k])), f"{name}: {k} {sa[k]} against {sb[k]}"
        assert [(p["type"], p["on"]) for p in sa["loads"]["points"]] == [(p["type"], p["on"]) for p in sb["loads"]["points"]]
        assert [s["joint"] for s in sa["loads"]["stops"]] == [s["joint"] for s in sb["loads"]["stops"]]
        for pa, pb in zip(sa["loads"]["points"], sb["loads"]["points"]):
            assert np.allclose(pa["F"], pb["F"], rtol=1e-6, atol=1e-6)
    finally:
        nod.close()
        cpp.close()


def test_a_spec_for_the_cpp_engine_is_accepted_on_what_it_once_refused(tmp_path, swing_spec):
    """Ground contact (the box), friction and RK45: the C++ engine runs them all now."""
    from linkage_lab.package import read_package
    from linkage_lab.spec import TrainingSpec

    name = next(n for n in EXAMPLES if n.startswith("Box dropped"))
    (tmp_path / "d.json").write_text(json.dumps(with_chip(json.loads(node("design", name)))))
    node("export", str(tmp_path / "d.json"), str(tmp_path / "d.llpkg"), "--friction", "on", "--integrator", "rk45")
    pkg = read_package(tmp_path / "d.llpkg")
    assert pkg.settings["friction"]["enabled"] and pkg.settings["integrator"] == "rk45"
    spec = TrainingSpec.from_dict({**swing_spec, "engine": "cpp", "randomise": {}, "episode": {"seconds": 1}})
    spec._check_cpp(pkg)  # (raises if refused)


def test_a_project_is_packaged_with_its_own_simulation_settings(tmp_path):
    """The command line packages a project as the app does: its Simulation block, flags over it."""
    from linkage_lab.package import read_package

    design = json.loads(node("design", next(n for n in EXAMPLES if n.startswith("Pendulum to swing up"))))
    controls = {"gravity": True, "damping": "0.15", "integrator": "verlet", "step-size": "0.0005", "tolerance": "0.0001", "friction": True, "fpin": "0.05", "fmesh": "1.5", "frail": "0.7", "fcool": "6"}
    (tmp_path / "p.json").write_text(json.dumps({"format": "linkage-lab-project", "version": 1, "savedAt": "", "design": design, "controls": controls}))
    node("export", str(tmp_path / "p.json"), str(tmp_path / "p.llpkg"))
    s = read_package(tmp_path / "p.llpkg").settings
    assert (s["damping"], s["integrator"], s["step"], s["tolerance"]) == (0.15, "verlet", 0.0005, 0.0001)
    assert s["friction"]["enabled"] and (s["friction"]["pin"], s["friction"]["mesh"], s["friction"]["rail"], s["friction"]["coolingTime"]) == (0.05, 1.5, 0.7, 6)
    node("export", str(tmp_path / "p.json"), str(tmp_path / "q.llpkg"), "--friction", "off", "--integrator", "rk4")
    s = read_package(tmp_path / "q.llpkg").settings
    assert not s["friction"]["enabled"] and s["integrator"] == "rk4" and s["damping"] == 0.15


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
