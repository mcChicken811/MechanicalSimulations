"""The C++ engine (cpp/, `linkage_engine`): a package's environments stepped in C++ threads, from the
equations as tables, with the same results as the Node engine (the conformance tests check how
closely). Python reads the package and gives the engine plain arrays and numbers: the chips'
bindings, sensors and wires are worked out here as the app's TypeScript works them out
(chips/ChipIO.ts, run/controllerSpecs.ts, chips/anchors.ts), and the derivation's joints, stops,
propellers and rims as point indices and coordinates (mechanics/simulate.ts NumericSystem).
Everything the app simulates runs here (bars breaking, a setting of the app's, is left off in
training on either engine).
"""

from __future__ import annotations

import io
import json
import math
import os
import zipfile
from pathlib import Path
from typing import Any, Sequence

import numpy as np

from .base import Blocks, EngineInfo

QUANTITY = {"x": 0, "y": 1, "angle": 2, "vx": 3, "vy": 4, "omega": 5, "spin": 6}
FIELD_QUANTITY = {"x": "x", "y": "y", "theta": "angle", "vx": "vx", "vy": "vy", "omega": "omega", "spin": "spin"}
INTEGRATOR = {"euler": 0, "midpoint": 1, "heun": 2, "rk3": 3, "rk4": 4, "symplectic-euler": 5, "verlet": 6, "rk45": 7}
ANCHOR = {"bar": 0, "gear": 1, "housing": 2, "point": 3, "world": 4}


class UnsupportedPackage(ValueError):
    """A package using what the C++ engine does not run yet."""


def _no_spec() -> dict[str, Any]:
    return {"valid": False, "quantity": 0, "point": -1, "a": -1, "b": -1, "gear": -1, "center": -1, "angle0": 0.0}


def _by_id(items: list[dict[str, Any]], pid: int) -> dict[str, Any] | None:
    return next((x for x in items if x["id"] == pid), None)


def sensor_spec(design: dict[str, Any], body: dict[str, Any], quantity: str) -> dict[str, Any]:
    """How a quantity is read on a part (run/controllerSpecs.ts sensorSpecOf)."""
    s = {**_no_spec(), "valid": True, "quantity": QUANTITY[quantity]}
    if body["kind"] == "point":
        return {**s, "point": body["id"]}
    if body["kind"] == "link":
        link = _by_id(design["links"], body["id"])
        return {**s, "a": link["a"], "b": link["b"]} if link else _no_spec()
    g = _by_id(design["gears"], body["id"])
    return {**s, "gear": g["id"], "center": g["center"], "angle0": float((g.get("propeller") or {}).get("angle", 0))} if g else _no_spec()


def _spec_of(sensor: dict[str, Any]) -> dict[str, Any]:
    """A ControllerSpec's sensor (package JSON) as the engine takes it."""
    s = {**_no_spec(), "valid": True, "quantity": QUANTITY[sensor["quantity"]]}
    for k in ("point", "a", "b", "gear", "center"):
        if sensor.get(k) is not None:
            s[k] = int(sensor[k])
    s["angle0"] = float(sensor.get("angle0") or 0)
    return s


def _anchor(a: dict[str, Any]) -> dict[str, Any]:
    out = {"kind": ANCHOR[a["kind"]], "a": -1, "b": -1, "center": -1, "gear": -1, "id": -1, "u": 0.0, "v": 0.0, "x": 0.0, "y": 0.0}
    for k in ("a", "b", "center", "gear", "id"):
        if k in a:
            out[k] = int(a[k])
    for k in ("u", "v", "x", "y"):
        if k in a:
            out[k] = float(a[k])
    return out


def _read_package(package: str | Path) -> tuple[dict[str, Any], dict[str, Any]]:
    """The package's header and its equations' tables."""
    with zipfile.ZipFile(package) as z:
        head = json.loads(z.read("package.json"))
        arr = lambda name: np.ascontiguousarray(np.load(io.BytesIO(z.read(f"{name}.npy"))))  # noqa: E731
        tables = {
            "atoms": {k: arr(f"atoms.{k}") for k in ("kind", "argStart", "argVar", "argCoef")},
            "sets": {s: {k: arr(f"sets.{s}.{k}") for k in ("outStart", "termCoef", "factorStart", "factorAtom", "factorPow")} for s in head["sets"]},
        }
    return head, tables


def _manifest(head: dict[str, Any], chip: int) -> dict[str, Any]:
    entry = next((c for c in head["chips"] if c["manifest"]["chip"] == chip), None)
    if entry is None:
        raise ValueError(f"the package has no chip C{chip + 1}")
    return entry["manifest"]


def _all_wires(head: dict[str, Any]) -> list[dict[str, Any]]:
    """Every chip's wires that are placed: all are watched (as the app's WireMonitor does), one chip's read and written."""
    placed = [(c, w) for c in head["chips"] if c["anchor"] for w in c["wires"] if w["end"]]
    return [{"id": w["id"], "length": float(w["length"]), "chip": _anchor(c["anchor"]), "end": _anchor(w["end"]), "name": str(w["id"])} for c, w in placed]


def _read(design: dict[str, Any], topic: dict[str, Any], to: dict[str, Any], wire: int) -> dict[str, Any]:
    """What a topic coming into the chip reads: a sensor's quantities, or a motor's (0) or controller's (1) state."""
    if to["kind"] == "sensor":
        return {"kind": 2, "wire": wire, "gear": -1, "specs": [sensor_spec(design, to["body"], FIELD_QUANTITY[f]) for f in topic["fields"]]}
    return {"kind": 0 if to["kind"] == "motor" else 1, "wire": wire, "gear": to["gear"], "specs": []}


def _write(design: dict[str, Any], to: dict[str, Any], wire: int) -> dict[str, Any]:
    """What a topic going out of the chip drives: a motor's torque (0, up to its own) or a controller's target (1)."""
    if to["kind"] == "motor":
        gear = _by_id(design["gears"], to["gear"])
        return {"kind": 0, "wire": wire, "gear": to["gear"], "max": abs(float(gear["motor"]["torque"]))}
    return {"kind": 1, "wire": wire, "gear": to["gear"], "max": 0.0}


def _topics(design: dict[str, Any], manifest: dict[str, Any], wires: list[dict[str, Any]]) -> dict[str, Any]:
    """The chip's topics as the engine reads and writes them, through its wires."""
    wire_index = {w["id"]: i for i, w in enumerate(wires)}
    dwires = {w["id"]: w for w in design.get("wires", [])}
    reads, sizes, writes = [], [], []
    for t in manifest["topics"]:
        to, idx = dwires[t["wire"]]["to"], wire_index.get(t["wire"], -1)
        if t["dir"] == "in":
            reads.append(_read(design, t, to, idx))
            sizes.append(len(t["fields"]))
        else:
            writes.append(_write(design, to, idx))
    if any(x["wire"] < 0 for x in reads + writes):
        raise UnsupportedPackage("a wire of the chip has an end the engine cannot place")
    return {"reads": reads, "readSizes": sizes, "writes": writes}


ENERGY_PROBE = {"T": 1, "V": 2, "E": 3}
PLAIN_PROBE = {"contacts": 4}  # (anything else unknown: 6)


def _probe(design: dict[str, Any], p: dict[str, Any]) -> dict[str, Any]:
    """A probe as the engine takes it: its kind's number, and the part or wire it reads."""
    if p["kind"] == "quantity":
        return {"kind": 0, "spec": sensor_spec(design, p["body"], p["quantity"]), "wire": -1}
    if p["kind"] == "stretch":
        return {"kind": 5, "spec": _no_spec(), "wire": int(p["wire"])}
    kind = ENERGY_PROBE[p["which"]] if p["kind"] == "energy" else PLAIN_PROBE.get(p["kind"], 6)
    return {"kind": kind, "spec": _no_spec(), "wire": -1}


def _check_names(params: list[str], rates: list[str], psyms: list[str], syms: list[str]) -> None:
    """Randomised parameters and rates must be the mechanism's."""
    if missing := [s for s in params if s not in psyms]:
        raise ValueError(f"the mechanism has no parameter {missing[0]}")
    if missing := [s for s in rates if s not in syms]:
        raise ValueError(f"the mechanism has no coordinate {missing[0]}")


def _motor(m: dict[str, Any], pidx: dict[str, int]) -> dict[str, Any]:
    return {"id": m["id"], "terms": [(int(t["coord"]), float(t["k"])) for t in m["terms"]], "tau": pidx[m["tau"]], "b": pidx[m["b"]] if m.get("b") else -1}


DIRECTION = {"forward": 1, "reverse": -1}  # (auto: 0)


def _controller(c: dict[str, Any]) -> dict[str, Any]:
    gains = {k: float(c[k]) for k in ("kp", "ki", "kd", "max", "target")}
    return {"motor": c["motor"], "sensor": _spec_of(c["sensor"]), **gains, "direction": DIRECTION.get(c.get("direction"), 0)}


def _coordinates(design: dict[str, Any], der: dict[str, Any]) -> dict[str, Any]:
    """The coordinates and parameters, and the rates the design starts with."""
    coords = der["coords"]
    init_rates = design.get("initialRates") or {}
    return {
        "n": len(coords),
        "params": [float(p["value"]) for p in der["params"]],
        "coordInitial": [float(c["initial"]) for c in coords],
        "designRates": [float(init_rates.get(c["sym"], 0.0)) for c in coords],
        "hasDesignRates": any(abs(v) > 1e-12 for v in init_rates.values()),
        "activePoints": list(der["activePoints"]),
        "drawn": [(p["id"], float(p["x"]), float(p["y"])) for p in design["points"]],
    }


def _equations(design: dict[str, Any], der: dict[str, Any], pidx: dict[str, int]) -> dict[str, Any]:
    """The derivation's coordinates, parameters, springs, motors and gears."""
    gear_ids = [g["id"] for g in der.get("gearAngles", [])]
    gear_coord = {g["id"]: g["coord"] for g in der.get("gearCoords", [])}
    return {
        **_coordinates(design, der),
        "springs": [{"k": pidx[s["k"]], "rest": pidx[s["rest"]], "tensionOnly": bool(s.get("tensionOnly"))} for s in der.get("springs", [])],
        "motors": [_motor(m, pidx) for m in der.get("motors", [])],
        "gearIds": gear_ids,
        "gearCoord": [int(gear_coord.get(g, -1)) for g in gear_ids],
        "motorAngleIds": [m["id"] for m in der.get("motorAngles", [])],
    }


def build_config(package: str | Path, chip: int, probes: list[dict[str, Any]], params: list[str], rates: list[str]) -> tuple[dict[str, Any], dict[str, Any]]:
    """The engine's configuration for a package's chip, and the package's header."""
    head, tables = _read_package(package)
    design, der, settings = head["design"], head["derivation"], head["settings"]
    if settings.get("integrator") not in INTEGRATOR:
        raise UnsupportedPackage(f"the C++ engine does not know the integrator {settings.get('integrator')}")
    syms = [c["sym"] for c in der["coords"]]
    psyms = [p["sym"] for p in der["params"]]
    _check_names(params, rates, psyms, syms)
    pidx = {s: i for i, s in enumerate(psyms)}
    manifest = _manifest(head, chip)
    wires = _all_wires(head)
    equations = _equations(design, der, pidx)
    cfg = {
        **equations,
        "nc": len(tables["sets"]["phi"]["outStart"]) - 1,
        "tables": tables,
        "damping": float(settings["damping"]),
        "step": float(settings["step"]),
        "integrator": INTEGRATOR[settings["integrator"]],
        "tolerance": float(settings.get("tolerance", 1e-6)),
        "controllers": [_controller(c) for c in head["controllers"]],
        "rateHz": float(manifest["rateHz"]),
        "wires": wires,
        **_topics(design, manifest, wires),
        "probes": [_probe(design, p) for p in probes],
        "paramIndex": [pidx[s] for s in params],
        "rateIndex": [syms.index(s) for s in rates],
        **_forces(design, der, settings, equations["gearIds"], {g["id"]: g["coord"] for g in der.get("gearCoords", [])}),
    }
    return cfg, head


class _Points:
    """The derivation's joints as the engine indexes them, and its gears' coordinates."""

    def __init__(self, der: dict[str, Any], gear_ids: list[int], gear_coord: dict[int, int]) -> None:
        self.index = {pid: i for i, pid in enumerate(der["activePoints"])}
        self.gear_ids, self.gear_coord = gear_ids, gear_coord

    def idx(self, pid: int) -> int:
        if pid not in self.index:
            raise UnsupportedPackage(f"joint {pid} is not in the mechanism the engine runs")
        return self.index[pid]

    def coord_of(self, gid: int) -> int:
        """NumericSystem.gearCoord: −1 for a gear that does not turn."""
        return int(self.gear_coord.get(gid, -1)) if gid in self.gear_ids else -1

    def hub(self, gid: int) -> int:
        return self.gear_ids.index(gid) if gid in self.gear_ids else -1


def _optional(d: dict[str, Any], key: str) -> tuple[bool, float]:
    """Whether `key` is set, and its value (0 if not)."""
    return (True, float(d[key])) if d.get(key) is not None else (False, 0.0)


def _ground(design: dict[str, Any]) -> dict[str, Any]:
    g = design.get("ground")
    if not g:
        return {"on": False}
    return {"on": True, "restitution": float(g["restitution"]), "friction": float(g["friction"]), "xs": [float(p[0]) for p in g["points"]], "ys": [float(p[1]) for p in g["points"]]}


def _joint(j: dict[str, Any], pts: _Points) -> dict[str, Any]:
    has_rail, rail = _optional(j, "rail")
    bars = [(pts.idx(b["a"]), pts.idx(b["b"])) for b in j["bars"]]
    return {"point": pts.idx(j["id"]), "bars": bars, "gears": [pts.coord_of(g) for g in j["gears"]], "ground": bool(j["ground"]), "hasRail": has_rail, "rail": rail}


def _stop(st: dict[str, Any]) -> dict[str, Any]:
    (has_min, lo), (has_max, hi) = _optional(st, "min"), _optional(st, "max")
    return {"joint": int(st["joint"]), "hasMin": has_min, "hasMax": has_max, "min": lo, "max": hi, "restitution": float(st["restitution"])}


def _propeller(pr: dict[str, Any], pts: _Points) -> dict[str, Any]:
    aero = {k: float(pr["aero"][k]) for k in ("rho", "ct", "cq", "j0", "ch", "hand")}
    return {"id": int(pr["id"]), "center": pts.index.get(pr["center"], -1), "spin": int(pr["spin"]), "hub": pts.hub(pr["id"]), "radius": float(pr["radius"]), "angle0": float(pr["angle0"]), **aero}


def _bars(der: dict[str, Any], pts: _Points) -> list[dict[str, Any]]:
    """GroundContact.bars: each bar once, in the joints' order."""
    first: dict[int, dict[str, Any]] = {}
    for j in der.get("joints", []):
        for b in j["bars"]:
            first.setdefault(b["link"], b)
    return [{"ia": pts.idx(b["a"]), "ib": pts.idx(b["b"]), "link": int(link)} for link, b in first.items()]


def _forces(design: dict[str, Any], der: dict[str, Any], settings: dict[str, Any], gear_ids: list[int], gear_coord: dict[int, int]) -> dict[str, Any]:
    """What the simulator adds to the equations' forces: the ground, friction, the joints' bodies,
    slider stops, propellers, rims and bars, as the engine takes them (point indices, coordinates)."""
    pts = _Points(der, gear_ids, gear_coord)
    fr = settings.get("friction") or {}
    disks = [{"gear": int(d["id"]), "point": pts.idx(d["center"]), "phi": pts.coord_of(d["id"]), "radius": float(d["radius"])} for d in der.get("gearDisks", [])]
    return {
        "pointIds": list(der["activePoints"]),
        "ground": _ground(design),
        "friction": {"on": bool(fr.get("enabled")), **{k: float(fr.get(k, 0)) for k in ("pin", "rail", "mesh")}},
        "joints": [_joint(j, pts) for j in der.get("joints", [])],
        "meshes": len(der.get("meshes", [])),
        "stops": [_stop(st) for st in der.get("sliderStops", [])],
        "propellers": [_propeller(pr, pts) for pr in der.get("propellers", [])],
        "disks": disks,
        "bars": _bars(der, pts),
    }


def _info(head: dict[str, Any], cfg: dict[str, Any], m: dict[str, Any]) -> EngineInfo:
    """What the engine opened, from the package and its configuration."""
    h = float(head["settings"]["step"])
    period = max(1, math.floor(1 / (m["rateHz"] * h) + 0.5)) * h  # (as Math.round)
    topics = m["topics"]
    return EngineInfo(
        fingerprint=head["fingerprint"],
        read_size=sum(cfg["readSizes"]),
        write_size=len(cfg["writes"]),
        probe_size=len(cfg["probes"]),
        reads=[(t["name"], f) for t in topics if t["dir"] == "in" for f in t["fields"]],
        writes=[t["name"] for t in topics if t["dir"] == "out"],
        params={p["sym"]: p["value"] for p in head["derivation"]["params"]},
        coords=[c["sym"] for c in head["derivation"]["coords"]],
        step=h,
        period=period,
        manifest=m,
    )


class CppEngine:
    """Environments in the C++ engine, stepped in `threads` threads (default: the CPUs)."""

    def __init__(self, threads: int | None = None) -> None:
        self.threads = threads or os.cpu_count() or 1
        self.batch: Any = None
        self.envs = 0
        self.info: EngineInfo
        self.params: list[str] = []
        self.rates: list[str] = []

    def open(self, package: str, chip: int, envs: int, seed: int = 0, probes: list[dict[str, Any]] | None = None, params: list[str] | None = None, rates: list[str] | None = None) -> EngineInfo:
        import linkage_engine  # the built engine (pip install -e cpp)

        self.params, self.rates = list(params or []), list(rates or [])
        cfg, head = build_config(package, chip, probes or [], self.params, self.rates)
        self.batch = linkage_engine.Batch(cfg, envs, self.threads)
        self.envs = envs
        self.info = _info(head, cfg, _manifest(head, chip))
        return self.info

    def reset(self, which: Sequence[int], params: np.ndarray | None = None, rates: np.ndarray | None = None) -> Blocks:
        which = list(which)
        p = np.full((len(which), len(self.params)), np.nan) if params is None else np.ascontiguousarray(params, dtype=np.float64).reshape(len(which), len(self.params))
        r = np.full((len(which), len(self.rates)), np.nan) if rates is None else np.ascontiguousarray(rates, dtype=np.float64).reshape(len(which), len(self.rates))
        return Blocks.parse(self.batch.reset(which, p.ravel() if p.size else np.zeros(0), r.ravel() if r.size else np.zeros(0)), len(which), self.info)

    def step(self, commands: np.ndarray) -> Blocks:
        c = np.ascontiguousarray(commands, dtype=np.float64).reshape(self.envs, self.info.write_size)
        return Blocks.parse(self.batch.step(c.ravel() if c.size else np.zeros(0)), self.envs, self.info)

    def state(self, env: int) -> dict[str, Any]:
        return dict(self.batch.state(env))

    def close(self) -> None:
        self.batch = None

    def __enter__(self) -> "CppEngine":
        return self

    def __exit__(self, *exc: object) -> None:
        self.close()
