import json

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
