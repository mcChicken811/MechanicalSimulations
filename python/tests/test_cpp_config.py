"""The C++ engine's configuration, read from a package in Python (no built engine needed): what it
refuses, and how it reads parts."""

import json
import zipfile

import pytest

from linkage_lab.engines.cpp import UnsupportedPackage, build_config, sensor_spec


def with_settings(src, dst, **settings):
    """A copy of a package with its settings changed."""
    with zipfile.ZipFile(src) as z, zipfile.ZipFile(dst, "w") as out:
        for item in z.infolist():
            data = z.read(item)
            if item.filename == "package.json":
                head = json.loads(data)
                head["settings"].update(settings)
                data = json.dumps(head).encode()
            out.writestr(item, data)
    return dst


def test_names_it_does_not_know_are_refused(swing_pkg):
    with pytest.raises(ValueError, match="no parameter nope"):
        build_config(swing_pkg, 0, [], ["nope"], [])
    with pytest.raises(ValueError, match="no coordinate nope"):
        build_config(swing_pkg, 0, [], [], ["nope"])
    with pytest.raises(ValueError, match="no chip C3"):
        build_config(swing_pkg, 2, [], [], [])


def test_an_integrator_it_does_not_have_is_refused(swing_pkg, tmp_path):
    with pytest.raises(UnsupportedPackage, match="integrator magic"):
        build_config(with_settings(swing_pkg, tmp_path / "p.llpkg", integrator="magic"), 0, [], [], [])


def test_every_probe_kind_has_its_number(swing_pkg):
    probes = [{"kind": "energy", "which": "V"}, {"kind": "contacts"}, {"kind": "stretch", "wire": 0}, {"kind": "something new"}]
    cfg, _ = build_config(swing_pkg, 0, probes, [], [])
    assert [p["kind"] for p in cfg["probes"]] == [2, 4, 5, 6]
    assert cfg["probes"][2]["wire"] == 0


def test_a_sensor_reads_a_joint_a_bar_or_a_gear():
    design = {"links": [{"id": 1, "a": 0, "b": 2}], "gears": [{"id": 3, "center": 4, "propeller": {"angle": 0.5}}]}
    assert sensor_spec(design, {"kind": "point", "id": 7}, "vy")["point"] == 7
    bar = sensor_spec(design, {"kind": "link", "id": 1}, "angle")
    assert (bar["valid"], bar["a"], bar["b"], bar["quantity"]) == (True, 0, 2, 2)
    gear = sensor_spec(design, {"kind": "gear", "id": 3}, "omega")
    assert (gear["gear"], gear["center"], gear["angle0"]) == (3, 4, 0.5)
    assert not sensor_spec(design, {"kind": "link", "id": 9}, "x")["valid"]
    assert not sensor_spec(design, {"kind": "gear", "id": 9}, "x")["valid"]
