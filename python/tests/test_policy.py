import numpy as np
import pytest

from linkage_lab.policy import NumpyPolicy, PolicyParts, export_policy


@pytest.mark.parametrize("squash", ["clip", "tanh"])
def test_numpy_form_and_onnx_give_the_same_commands(tmp_path, squash):
    rng = np.random.default_rng(3)
    parts = PolicyParts(rng.normal(size=3), rng.random(3) + 0.5, 10.0, 1e-8, [(rng.normal(size=(16, 3)), rng.normal(size=16)), (rng.normal(size=(16, 16)), rng.normal(size=16))], "relu", (rng.normal(size=(2, 16)), rng.normal(size=2)), squash, np.array([-2.0, 0.0]), np.array([2.0, 5.0]))
    doc = export_policy(tmp_path / "p", parts, {"observations": [], "actions": [{"topic": "a", "low": -2.0, "high": 2.0}, {"topic": "b", "low": 0.0, "high": 5.0}]})
    policy = NumpyPolicy.load(tmp_path / "p")
    obs = rng.normal(size=(50, 3)) * 3
    got = policy(obs)
    assert got.shape == (50, 2) and np.all(got[:, 0] >= -2) and np.all(got[:, 1] <= 5)
    onnx = pytest.importorskip("onnx")
    from onnx.reference import ReferenceEvaluator

    assert doc["files"]["onnx"] == "p.onnx"
    (out,) = ReferenceEvaluator(onnx.load(str(tmp_path / "p.onnx"))).run(None, {"obs": obs.astype(np.float32)})
    np.testing.assert_allclose(out, got, rtol=1e-4, atol=1e-4)  # (ONNX in float32)
