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
