import numpy as np
import pytest

from linkage_lab.engines import EngineError, NodeEngine
from linkage_lab.env import LinkageVecEnv
from linkage_lab.package import read_package
from linkage_lab.spec import TrainingSpec

PROBES = [{"kind": "quantity", "body": {"kind": "link", "id": 0}, "quantity": "angle"}, {"kind": "time"}]


def test_engine_steps_environments_alike_in_one_process_or_several(swing_pkg):
    runs = []
    for workers in (1, 3):
        with NodeEngine(workers=workers) as eng:
            info = eng.open(str(swing_pkg), chip=0, envs=4, probes=PROBES)
            assert (info.read_size, info.write_size, info.probe_size, info.period) == (9, 1, 2, 0.02)
            b = eng.reset(range(4))
            assert np.allclose(b.probes[:, 0], -np.pi / 2)
            for k in range(25):
                b = eng.step(np.linspace(-1, 1, 4).reshape(4, 1) * np.cos(k / 5))
            runs.append(b)
            state = eng.state(3)
            assert set(state) >= {"t", "q", "qd", "qdd", "loads", "e"}
            assert state["q"][0] == pytest.approx(b.probes[3, 0])
    np.testing.assert_array_equal(runs[0].obs, runs[1].obs)  # the same physics, split differently
    np.testing.assert_allclose(runs[0].t, 0.5)


def test_engine_resets_with_parameters_and_rates(swing_pkg):
    with NodeEngine() as eng:
        eng.open(str(swing_pkg), chip=0, envs=2, probes=PROBES, params=["g"], rates=["th0"])
        b = eng.reset([0, 1], params=np.array([[0.0], [np.nan]]), rates=np.array([[3.0], [np.nan]]))
        assert b.obs[0, 8] == pytest.approx(3.0)  # omega, from the rate given
        assert b.obs[1, 8] == pytest.approx(0.0)
        for _ in range(10):
            b = eng.step(np.zeros((2, 1)))
        assert b.probes[0, 0] == pytest.approx(-np.pi / 2 + 3.0 * 0.2, abs=1e-9)  # no gravity: it turns at 3 rad/s


def test_engine_says_what_is_wrong(swing_pkg, tmp_path):
    eng = NodeEngine()
    with pytest.raises(EngineError, match="no parameter zz"):
        eng.open(str(swing_pkg), chip=0, envs=1, params=["zz"])
    eng.close()
    bad = tmp_path / "bad.llpkg"
    bad.write_bytes(b"not a package")
    with pytest.raises(EngineError, match="not a zip archive"):
        NodeEngine().open(str(bad), chip=0, envs=1)


def test_env_scales_actions_ends_episodes_and_starts_the_next(swing_pkg, swing_spec):
    swing_spec["episode"]["seconds"] = 0.2  # 10 steps of 20 ms
    swing_spec["termination"] = [{"when": ["gt", ["time"], 0.15]}]
    env = LinkageVecEnv(TrainingSpec.from_dict(swing_spec), read_package(swing_pkg), envs=2)
    try:
        obs = env.reset()
        assert obs.shape == (2, 3) and obs.dtype == np.float32
        assert env.scale(np.array([[-1.0], [0.5]])).ravel().tolist() == [-1.0, 0.5]
        finished = []
        env.on_finished = lambda r, n, why: finished.append((n, why))
        for k in range(8):
            obs, reward, done, info = env.step(np.zeros((2, 1)))
            if k < 7:
                assert not done.any()
        assert done.all()
        assert info[0]["episode"]["why"] == "ended" and info[0]["TimeLimit.truncated"] is False
        assert finished == [(8, "ended"), (8, "ended")]
        assert env.steps.tolist() == [0, 0]  # the next episodes have started
    finally:
        env.close()


def test_env_records_episodes(swing_pkg, swing_spec):
    swing_spec["episode"]["seconds"] = 0.1
    swing_spec["record"] = {"episodes": {"every": 2}, "frameStride": 2}
    env = LinkageVecEnv(TrainingSpec.from_dict(swing_spec), read_package(swing_pkg), envs=1)
    got = []
    env.on_episode = got.append
    try:
        env.reset()
        for _ in range(20):
            env.step(np.full((1, 1), 0.5))
    finally:
        env.close()
    assert [e.number for e in got] == [0, 2]  # every second episode
    ep = got[0]
    assert ep.length == 5 and len(ep.frames) == 4  # ticks 0, 2, 4 and the last (5)
    assert len(ep.actions) == len(ep.rewards) == len(ep.obs) == 4
    assert np.isnan(ep.rewards[-1]) and ep.actions[0][0] == 0.5
    assert ep.total == pytest.approx(sum(ep.rewards[:-1]))
