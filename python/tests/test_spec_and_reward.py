import numpy as np
import pytest

from linkage_lab.engines.base import FLAG_FAILED, FLAG_SNAPPED
from linkage_lab.package import read_package
from linkage_lab.reward import Context, RewardModel
from linkage_lab.spec import SpecError, TrainingSpec


def test_package_header(swing_pkg):
    pkg = read_package(swing_pkg)
    assert pkg.coords == ["th0"]
    assert pkg.params["tau0"] == 0  # a chip-driven motor starts at no torque
    m = pkg.manifest(0)
    assert m.writes == ["motor_g1/command"]
    assert m.reads[3:6] == [("bar_1/state", "x"), ("bar_1/state", "y"), ("bar_1/state", "theta")]
    assert pkg.part("bar 1") == {"kind": "link", "id": 0}
    assert pkg.part("joint B") == {"kind": "point", "id": 1}
    assert pkg.part("gear g1") == {"kind": "gear", "id": 0}
    with pytest.raises(ValueError, match="no bar 7"):
        pkg.part("bar 7")
    with pytest.raises(ValueError, match="no chip C3"):
        pkg.manifest(2)


def test_spec_is_checked_against_the_package(swing_pkg, swing_spec):
    pkg = read_package(swing_pkg)
    TrainingSpec.from_dict(swing_spec).check(pkg)
    bad = dict(swing_spec, observations=[{"topic": "bar_1/state", "fields": ["spin"]}])
    with pytest.raises(SpecError, match="has no field spin"):
        TrainingSpec.from_dict(bad).check(pkg)
    bad = dict(swing_spec, actions=[{"topic": "bar_1/state", "low": -1, "high": 1}])
    with pytest.raises(SpecError, match="publishes no topic bar_1/state"):
        TrainingSpec.from_dict(bad).check(pkg)
    with pytest.raises(SpecError, match="no parameter zz"):
        TrainingSpec.from_dict(dict(swing_spec, randomise={"zz": [0, 1]})).check(pkg)
    with pytest.raises(SpecError, match="recurrent"):
        TrainingSpec.from_dict(dict(swing_spec, network={"layers": [8], "recurrent": {"cells": 8}}))
    with pytest.raises(SpecError, match="either an expression"):
        TrainingSpec.from_dict(dict(swing_spec, reward=[{"weight": 1}]))


def test_reward_expressions_and_probes(swing_pkg, swing_spec):
    pkg = read_package(swing_pkg)
    swing_spec["reward"] = [
        {"weight": 2.0, "expr": ["clamp", ["mul", ["q", "bar 1", "angle"], 10], -1, 1]},
        {"weight": 1.0, "expr": ["if", ["gt", ["time"], 1], ["square", ["action", "motor_g1/command"]], 0]},
        {"weight": -5.0, "on": "wire-snapped"},
    ]
    swing_spec["termination"] = [{"when": ["gt", ["abs", ["obs", "bar_1/state", "omega"]], 20]}, {"on": "wire-snapped"}]
    model = RewardModel(TrainingSpec.from_dict(swing_spec), pkg)
    assert model.probes == [{"kind": "quantity", "body": {"kind": "link", "id": 0}, "quantity": "angle"}]
    obs = np.zeros((3, 9))
    obs[2, 8] = 25.0  # omega
    c = Context(t=np.array([0.5, 2.0, 2.0]), obs=obs, probes=np.array([[0.05], [-1.0], [0.0]]), actions=np.array([[0.5], [0.5], [1.0]]))
    flags = np.array([0, FLAG_SNAPPED, FLAG_FAILED])
    np.testing.assert_allclose(model.reward(c, flags), [2 * 0.5, 2 * -1 + 0.25 - 5, 1.0])
    assert model.ended(c, flags).tolist() == [False, True, True]  # a snapped wire; the solver failing (and |ω| > 20)


def test_bad_expressions_say_where(swing_pkg, swing_spec):
    pkg = read_package(swing_pkg)
    for expr, msg in [(["wobble", 1], "no operator wobble"), (["q", "bar 1", "heat"], "no quantity heat"), (["abs", 1, 2], "abs takes 1 operand"), (["stretch", "nowire"], "has no wire nowire")]:
        swing_spec["reward"] = [{"weight": 1, "expr": expr}]
        with pytest.raises(SpecError, match=msg):
            RewardModel(TrainingSpec.from_dict(swing_spec), pkg)


def test_the_command_line_exports_an_example_by_name(tmp_path):
    """`linkage-lab export --example NAME OUT`: its options go to the headless app as they are."""
    from linkage_lab.cli import main
    from linkage_lab.package import read_package

    assert main(["export", "--example", "Pendulum to swing up", str(tmp_path / "s.llpkg"), "--friction", "on"]) == 0
    assert read_package(tmp_path / "s.llpkg").settings["friction"]["enabled"]


def test_every_spec_mistake_is_named(swing_pkg, swing_spec):
    pkg = read_package(swing_pkg)
    alone = [
        (dict(swing_spec, version=99), "spec version 99"),
        ({k: v for k, v in swing_spec.items() if k != "actions"}, 'needs "actions"'),
        (dict(swing_spec, engine="gpu"), "engine gpu: choose one of"),
        (dict(swing_spec, algorithm={"name": "dqn"}), "algorithm dqn"),
        (dict(swing_spec, network={"activation": "gelu"}), "activation gelu"),
        (dict(swing_spec, observations=[]), "observes nothing"),
        (dict(swing_spec, actions=[]), "drives nothing"),
        (dict(swing_spec, episode={"seconds": 0}), "more than 0"),
        (dict(swing_spec, actions=[{"topic": "motor_g1/command", "low": 1, "high": 1}]), "high must be more than low"),
        (dict(swing_spec, reward=[{"on": "exploded"}]), "reward event exploded"),
        (dict(swing_spec, termination=[{}]), "either a condition"),
        (dict(swing_spec, termination=[{"on": "exploded"}]), "ending event exploded"),
        (dict(swing_spec, record={"precision": "float16"}), "float32 or float64"),
        (dict(swing_spec, envs=0), "at least 1"),
    ]
    for spec, msg in alone:
        with pytest.raises(SpecError, match=msg):
            TrainingSpec.from_dict(spec)
    against = [
        (dict(swing_spec, package="0123"), "written for package 0123"),
        (dict(swing_spec, observations=[{"topic": "nowhere", "fields": ["x"]}]), "reads no topic nowhere"),
        (dict(swing_spec, episode={"seconds": 1, "start": {"rates": {"zz": [0, 1]}}}), "no coordinate zz"),
    ]
    for spec, msg in against:
        with pytest.raises(SpecError, match=msg):
            TrainingSpec.from_dict(spec).check(pkg)


def test_every_value_and_operator_compiles(swing_pkg, swing_spec):
    pkg = read_package(swing_pkg)
    good = [["energy", "E"], ["contacts"], ["stretch", "bar_1"], ["t"], ["action", 0], ["add", 1, 2, True], ["sub", 3, 1], ["div", 1, 0], ["neg", 1], ["sqrt", -4], ["exp", 1000]]
    swing_spec["reward"] = [{"weight": 1, "expr": e} for e in good]
    model = RewardModel(TrainingSpec.from_dict(swing_spec), pkg)
    assert [p["kind"] for p in model.probes] == ["energy", "contacts", "stretch"]
    c = Context(t=np.array([1.5]), obs=np.zeros((1, 9)), probes=np.array([[4.0, 2.0, 0.5]]), actions=np.array([[0.25]]))
    values = [float(fn(c)[0]) for _, fn, _ in model.terms]
    assert values[:8] == [4.0, 2.0, 0.5, 1.5, 0.25, 4.0, 2.0, 1 / np.finfo(np.float64).tiny]
    assert values[8:10] == [-1.0, 0.0] and np.isfinite(values[10])
    bad = [
        ("text", "is not an expression"),
        (["energy", "Q"], 'energy is "T", "V" or "E"'),
        (["q", "bar 9", "x"], "no bar 9"),
        (["obs", "bar_1/state", "heat"], "reads no bar_1/state field heat"),
        (["action", "elsewhere"], "no action elsewhere"),
        (["action", 5], "no action 5"),
        (["add"], "add takes at least one operand"),
        (["clamp", 1, 2], "clamp takes 3 operands, not 2"),
    ]
    for expr, msg in bad:
        swing_spec["reward"] = [{"weight": 1, "expr": expr}]
        with pytest.raises(SpecError, match=msg):
            RewardModel(TrainingSpec.from_dict(swing_spec), pkg)


def test_parts_by_name_or_reference(swing_pkg):
    pkg = read_package(swing_pkg)
    assert pkg.part({"kind": "link", "id": "0"}) == {"kind": "link", "id": 0}
    assert pkg.part("joint A") == {"kind": "point", "id": 0}
    assert pkg.part(" bar 1 ") == {"kind": "link", "id": 0}
    gear = next(g["id"] for g in pkg.design["gears"])
    assert pkg.part(f"gear g{gear + 1}") == {"kind": "gear", "id": gear}
    for ref, msg in [("joint P99", "no joint P99"), ("joint AB", "no joint AB"), ("rack 7", "no rack 7"), ("wheel w9", "no wheel w9"), ("spring 1", "is not a part")]:
        with pytest.raises(ValueError, match=msg):
            pkg.part(ref)
