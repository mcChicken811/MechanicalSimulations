import base64
import time

import pytest
from fastapi.testclient import TestClient

from linkage_lab.server import RunManager, create_app

TOKEN = "t0ken"


@pytest.fixture()
def server(tmp_path):
    page = tmp_path / "index.html"
    page.write_text("<!doctype html><title>Linkage Lab</title>")
    runs = RunManager(tmp_path / "runs")
    client = TestClient(create_app(runs, TOKEN, {"testserver"}, page))
    yield client, runs
    runs.close()


def auth(**extra):
    return {"Authorization": f"Bearer {TOKEN}", **extra}


def short_spec(spec: dict, steps: int = 512) -> dict:
    spec["algorithm"] = {"name": "ppo", "steps": steps, "settings": {"n_steps": 64, "batch_size": 64}}
    spec["envs"] = 4
    spec["episode"]["seconds"] = 0.5
    spec["evaluation"] = {"every": 256, "episodes": 1}
    return spec


def wait_for(client, run_id, statuses, timeout=120):
    end = time.time() + timeout
    while time.time() < end:
        s = client.get(f"/api/runs/{run_id}", headers=auth()).json()
        if s["status"] in statuses:
            return s
        time.sleep(0.2)
    raise AssertionError(f"run {run_id} still {s['status']}")


def test_only_its_own_page_with_the_token_may_ask(server):
    client, _ = server
    assert client.get("/").text.startswith("<!doctype html>")
    assert client.get("/api/info").status_code == 403
    assert client.get("/api/info?token=wrong").status_code == 403
    assert client.get("/api/info", headers=auth(Origin="http://evil.example")).status_code == 403
    assert client.get("/api/info", headers=auth(Host="attacker.example")).status_code == 403
    ok = client.get(f"/api/info?token={TOKEN}", headers={"Origin": "http://testserver"})
    assert ok.status_code == 200 and ok.json()["algorithms"] == ["ppo", "sac"]


def test_a_run_started_trains_and_is_followed_live(server, swing_pkg, swing_spec):
    client, _ = server
    body = {"spec": short_spec(swing_spec), "package": base64.b64encode(swing_pkg.read_bytes()).decode(), "name": "swing up"}
    run_id = client.post("/api/runs", json=body, headers=auth()).json()["id"]
    assert run_id.startswith("swing-up-")
    kinds = []
    with client.websocket_connect(f"/api/runs/{run_id}/live?token={TOKEN}") as ws:
        while True:
            e = ws.receive_json()
            kinds.append(e["kind"])
            if e["kind"] == "status" and e["data"]["status"] in ("finished", "failed", "stopped"):
                assert e["data"]["status"] == "finished"
                break
    assert {"metric", "checkpoint", "episode"} <= set(kinds)
    files = client.get(f"/api/runs/{run_id}/files", headers=auth()).json()
    assert {"run.json", "metrics.jsonl", "package.llpkg", "checkpoints/best.json", "episodes/index.json"} <= set(files)
    assert client.get(f"/api/runs/{run_id}/files/checkpoints/best.json", headers=auth()).json()["format"] == "linkage-lab-policy"
    assert client.get(f"/api/runs/{run_id}/files/%2e%2e/%2e%2e/etc/passwd", headers=auth()).status_code == 404  # never outside its folder
    assert [r["id"] for r in client.get("/api/runs", headers=auth()).json()] == [run_id]


def test_a_bad_spec_is_refused_saying_why(server, swing_pkg, swing_spec):
    client, _ = server
    swing_spec["observations"] = [{"topic": "nowhere/state", "fields": ["x"]}]
    r = client.post("/api/runs", json={"spec": swing_spec, "package": base64.b64encode(swing_pkg.read_bytes()).decode()}, headers=auth())
    assert r.status_code == 400 and "reads no topic nowhere/state" in r.json()["detail"]


def test_a_run_can_be_stopped(server, swing_pkg, swing_spec):
    client, _ = server
    body = {"spec": short_spec(swing_spec, steps=10_000_000), "package": base64.b64encode(swing_pkg.read_bytes()).decode()}
    run_id = client.post("/api/runs", json=body, headers=auth()).json()["id"]
    wait_for(client, run_id, ("running",))
    time.sleep(2)  # past starting up
    assert client.post(f"/api/runs/{run_id}/stop", headers=auth()).status_code == 200
    assert wait_for(client, run_id, ("stopped", "finished", "failed"))["status"] == "stopped"


def test_the_libraries_beside_the_page_are_served_but_nothing_outside_them(server, tmp_path):
    client, _ = server
    (tmp_path / "vendor" / "pyodide").mkdir(parents=True)
    (tmp_path / "vendor" / "pyodide" / "pyodide.asm.wasm").write_bytes(b"\0asm")
    (tmp_path / "secret.txt").write_text("not for the web")
    r = client.get("/vendor/pyodide/pyodide.asm.wasm")
    assert r.status_code == 200 and r.content == b"\0asm" and r.headers["content-type"] == "application/wasm"
    assert client.get("/vendor/../secret.txt").status_code == 404
    assert client.get("/vendor/%2e%2e/secret.txt").status_code == 404
    assert client.get("/vendor/pyodide/missing.js").status_code == 404
    assert client.get("/vendor/pyodide/pyodide.asm.wasm", headers={"Host": "attacker.example"}).status_code == 403


def test_pausing_and_stopping_a_run_the_server_holds(tmp_path):
    import threading

    from linkage_lab.server.runs import Job

    runs = RunManager(tmp_path / "runs")
    try:
        job = Job("r", tmp_path / "runs" / "r", {"algorithm": {"name": "sac", "steps": 9}}, tmp_path / "r.llpkg", status="running", pause=threading.Event(), stop=threading.Event())
        runs.jobs["r"] = job
        runs.pause("r", True)
        assert job.pause.is_set() and job.status == "paused"
        assert runs.summary("r")["status"] == "paused"  # as the server holds it, whatever run.json says
        runs.pause("r", False)
        assert not job.pause.is_set() and job.status == "running"
        with pytest.raises(KeyError):
            runs.pause("missing", True)
        told = []
        queued = Job("q", tmp_path / "runs" / "q", {}, tmp_path / "q.llpkg")
        runs.jobs["q"] = queued
        runs.listen("q", lambda kind, data: told.append((kind, data)))
        runs.stop("q")  # never started: stopped at once
        runs.stop("r")
        assert queued.status == "stopped" and told == [("status", {"status": "stopped"})] and job.stop.is_set()
        with pytest.raises(KeyError):
            runs.stop("missing")
    finally:
        runs.close()
