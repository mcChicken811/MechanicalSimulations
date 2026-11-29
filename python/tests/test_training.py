import json
from pathlib import Path

import numpy as np
import pytest

from linkage_lab.package import read_package
from linkage_lab.policy import NumpyPolicy
from linkage_lab.spec import TrainingSpec
from linkage_lab.train import TrainingRun


@pytest.mark.parametrize("algorithm", ["ppo", "sac"])
def test_a_short_run_writes_its_folder_and_policies(swing_pkg, swing_spec, tmp_path, algorithm):
    swing_spec["algorithm"] = {"name": algorithm, "steps": 1024, "settings": {"n_steps": 128, "batch_size": 64} if algorithm == "ppo" else {"learning_starts": 100, "batch_size": 64}}
    swing_spec["envs"] = 4
    swing_spec["episode"]["seconds"] = 1
    swing_spec["evaluation"] = {"every": 512, "episodes": 1}
    swing_spec["record"] = {"episodes": {"every": 3}, "frameStride": 1}
    spec = TrainingSpec.from_dict(swing_spec)
    run = TrainingRun(spec, read_package(swing_pkg), tmp_path / "run")
    store = run.run()
    folder = store.folder
    meta = json.loads((folder / "run.json").read_text())
    assert meta["status"] == "finished" and meta["best"]["checkpoint"]
    lines = [json.loads(x) for x in (folder / "metrics.jsonl").read_text().splitlines()]
    assert lines and all("step" in x for x in lines) and any("eval_return" in x for x in lines)
    index = json.loads((folder / "episodes" / "index.json").read_text())
    assert {e["kind"] for e in index} == {"train", "eval"}
    ev = np.load(folder / "episodes" / next(e["file"] for e in index if e["kind"] == "eval"))
    assert ev["q"].shape == (51, 1) and ev["t"][-1] == pytest.approx(1.0)  # 50 ticks of 20 ms, and the start
    assert ev["actions"].shape == (51, 1) and np.isnan(ev["actions"][-1, 0])
    import zipfile

    with zipfile.ZipFile(folder / "episodes" / index[0]["file"]) as z:
        assert len(json.loads(z.read("loads.json"))) == len(np.load(folder / "episodes" / index[0]["file"])["t"])
    # the exported NumPy form acts as the trained network does
    policy = NumpyPolicy.load(folder / "checkpoints" / "best")
    doc = json.loads((folder / "checkpoints" / "best.json").read_text())
    assert doc["observations"] == [{"topic": "bar_1/state", "field": f} for f in ("x", "y", "omega")]
    assert doc["actions"] == [{"topic": "motor_g1/command", "low": -1.0, "high": 1.0}]
    obs = np.random.default_rng(0).normal(size=(20, 3)).astype(np.float32) * [0.3, 0.3, 4]
    a = run.trainer.act(obs).reshape(20, 1)
    want = -1.0 + (np.clip(a, -1, 1) + 1.0) * 0.5 * 2.0  # the command's range is −1 to 1 N·m
    np.testing.assert_allclose(policy(obs), want, atol=1e-5)
    assert (folder / "checkpoints" / "best.onnx").exists() == (doc["files"]["onnx"] is not None)


@pytest.mark.slow
def test_ppo_learns_to_swing_the_pendulum_up(swing_pkg, swing_spec, tmp_path):
    """Learning for real: PPO lifts the pendulum (mean height of the bar's centre over an episode well above hanging)."""
    spec = TrainingSpec.from_dict(swing_spec)
    store = TrainingRun(spec, read_package(swing_pkg), tmp_path / "run", workers=2).run()
    best = json.loads((store.folder / "run.json").read_text())["best"]["return"]
    assert best > 0.0  # hanging still scores −300 over 6 s; above 0 it spends most of the episode up


def test_the_balancing_spec_fits_the_example(swing_pkg):
    """examples/swing_up_balance.json: SAC, a reward for being up and still there; checked against the example's package."""
    from linkage_lab.reward import RewardModel

    spec = TrainingSpec.load(Path(__file__).resolve().parents[1] / "examples" / "swing_up_balance.json")
    pkg = read_package(swing_pkg)
    spec.check(pkg)
    assert spec.algorithm == "sac" and len(RewardModel(spec, pkg).terms) == 3


@pytest.mark.slow
def test_sac_learns_to_swing_the_pendulum_up_and_hold_it(swing_pkg, tmp_path):
    """Learning for real: the balancing spec swings the pendulum up within 3 s and holds it there (its centre's height
    over the last 2 s of every evaluation episode within 1 cm of upright, 0.3 m), on the C++ engine if it is built."""
    import importlib.util

    import numpy as np

    d = json.loads((Path(__file__).resolve().parents[1] / "examples" / "swing_up_balance.json").read_text())
    if importlib.util.find_spec("linkage_engine"):
        d["engine"] = "cpp"
    store = TrainingRun(TrainingSpec.from_dict(d), read_package(swing_pkg), tmp_path / "run", workers=4).run()
    evals = [e for e in json.loads((store.folder / "episodes" / "index.json").read_text()) if e["kind"] == "eval"]
    last = [e for e in evals if e["step"] == evals[-1]["step"]]
    for e in last:
        z = np.load(store.folder / "episodes" / e["file"])
        t, y = z["t"], z["obs"][:, 4]  # bar_1/state y: −0.3 m hanging, +0.3 m upright
        assert t[np.argmax(y > 0.27)] < 3.0 and (y > 0.27).any()
        assert abs(y[t >= t[-1] - 2].mean() - 0.3) < 0.01


def test_a_paused_run_waits_until_resumed_or_stopped(monkeypatch):
    from types import SimpleNamespace

    import linkage_lab.train as train_module

    answers = iter([True, True, False])  # paused for two looks, then resumed
    events = []
    run = SimpleNamespace(pause=lambda: next(answers), stop=None, _emit=lambda kind, data: events.append(data["status"]))
    monkeypatch.setattr(train_module.time, "sleep", lambda s: None)
    progress = train_module._Progress.__new__(train_module._Progress)
    progress.run = run
    progress._hold_while_paused()
    assert events == ["paused", "running"]
    run.pause, run.stop = (lambda: True), (lambda: True)  # stopped while paused: no more waiting
    progress._hold_while_paused()
    assert events == ["paused", "running", "paused", "running"]
