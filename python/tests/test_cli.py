"""The `linkage-lab` command: what each subcommand runs, and what training prints."""

import json
from pathlib import Path
from types import SimpleNamespace

import pytest

from linkage_lab import cli


@pytest.fixture()
def node_calls(monkeypatch):
    calls = []
    monkeypatch.setattr(cli, "_node", lambda args: calls.append(args) or 0)
    return calls


def test_examples_and_export_go_to_the_headless_app(node_calls):
    assert cli.main(["examples"]) == 0
    assert cli.main(["export", "--example", "Pendulum to swing up", "out.llpkg"]) == 0
    assert node_calls == [["examples"], ["export", "--example", "Pendulum to swing up", "out.llpkg"]]


def test_export_help_is_the_commands_own(node_calls, capsys):
    with pytest.raises(SystemExit):
        cli.main(["export", "--help"])
    assert node_calls == []
    assert "usage: linkage-lab export" in capsys.readouterr().out


def test_serve_passes_its_options_on(monkeypatch):
    got = []
    monkeypatch.setattr(cli, "_serve", lambda *a: got.append(a) or 0)
    assert cli.main(["serve", "--port", "8123", "--runs", "here", "--workers", "3", "--no-browser"]) == 0
    assert got == [(8123, Path("here"), 3, False)]


def test_a_bad_spec_is_reported_not_raised(tmp_path, capsys):
    (tmp_path / "spec.json").write_text("{}")
    assert cli.main(["train", str(tmp_path / "spec.json"), str(tmp_path / "missing.llpkg")]) == 2
    assert capsys.readouterr().err.startswith("linkage-lab: ")


def test_train_runs_with_the_engine_asked_for(monkeypatch, swing_pkg, swing_spec, tmp_path, capsys):
    import linkage_lab.train

    got = {}

    def fake_train(spec, pkg, out, **kw):
        got.update(engine=spec.engine, raw=spec.raw["engine"], out=out, **kw)
        return SimpleNamespace(folder=out, run={"status": "finished"})

    monkeypatch.setattr(linkage_lab.train, "train", fake_train)
    (tmp_path / "spec.json").write_text(json.dumps(swing_spec))
    args = ["train", str(tmp_path / "spec.json"), str(swing_pkg), "--engine", "node", "--steps", "64", "--out", str(tmp_path / "run")]
    assert cli.main(args) == 0
    assert (got["engine"], got["raw"], got["steps"], got["out"], got["on_event"]) == ("node", "node", 64, tmp_path / "run", cli._show)
    assert f"run written to {tmp_path / 'run'} (finished)" in capsys.readouterr().out
    del args[args.index("--out") : args.index("--out") + 2]
    cli.main(args)
    assert got["out"].parent == Path("runs") and got["out"].name.startswith("swing-")


def test_training_events_print_as_lines(capsys):
    cli._show("metric", {"step": 2048, "episodes": 12, "return": 1.5, "length": 400})
    cli._show("metric", {"step": 4096, "episodes": 24, "return": 2.0, "length": 400, "eval_return": 3.25})
    cli._show("metric", {"step": 4096})  # no return yet: nothing
    cli._show("checkpoint", {"name": "best", "return": 3.25, "best": 3.25})
    cli._show("status", {})
    lines = capsys.readouterr().out.splitlines()
    assert len(lines) == 3
    assert lines[0].startswith("step     2,048  episodes     12  return      1.50") and "eval" not in lines[0]
    assert lines[1].endswith("eval 3.25")
    assert lines[2] == "checkpoint best: evaluation return 3.25 (best 3.25)"


def test_the_address_is_announced_once_the_server_listens(monkeypatch, tmp_path, capsys):
    import time
    import webbrowser

    opened = []
    monkeypatch.setattr(webbrowser, "open", opened.append)
    server = SimpleNamespace(started=False)
    monkeypatch.setattr(time, "sleep", lambda s: setattr(server, "started", True))
    cli._announce(server, tmp_path, "http://127.0.0.1:1/?token=t", True)
    assert capsys.readouterr().out.endswith("open: http://127.0.0.1:1/?token=t\n")
    cli._announce(server, tmp_path, "http://x", False)
    assert opened == ["http://127.0.0.1:1/?token=t"]
