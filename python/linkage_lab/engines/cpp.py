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


def sensor_spec(design: dict[str, Any], body: dict[str, Any], quantity: str) -> dict[str, Any]:
    """How a quantity is read on a part (run/controllerSpecs.ts sensorSpecOf)."""
    s = {**_no_spec(), "quantity": QUANTITY[quantity]}
    if body["kind"] == "point":
        return {**s, "valid": True, "point": body["id"]}
    if body["kind"] == "link":
        link = next((x for x in design["links"] if x["id"] == body["id"]), None)
        return {**s, "valid": True, "a": link["a"], "b": link["b"]} if link else _no_spec()
    g = next((x for x in design["gears"] if x["id"] == body["id"]), None)
    return {**s, "valid": True, "gear": g["id"], "center": g["center"], "angle0": float((g.get("propeller") or {}).get("angle", 0))} if g else _no_spec()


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


def build_config(package: str | Path, chip: int, probes: list[dict[str, Any]], params: list[str], rates: list[str]) -> tuple[dict[str, Any], dict[str, Any]]:
    """The engine's configuration for a package's chip, and the package's header."""
    with zipfile.ZipFile(package) as z:
        head = json.loads(z.read("package.json"))
        arr = lambda name: np.load(io.BytesIO(z.read(f"{name}.npy")))  # noqa: E731
        tables = {
            "atoms": {k: np.ascontiguousarray(arr(f"atoms.{k}")) for k in ("kind", "argStart", "argVar", "argCoef")},
            "sets": {s: {k: np.ascontiguousarray(arr(f"sets.{s}.{k}")) for k in ("outStart", "termCoef", "factorStart", "factorAtom", "factorPow")} for s in head["sets"]},
        }
    design, der, settings = head["design"], head["derivation"], head["settings"]
    if settings.get("integrator") not in INTEGRATOR:
        raise UnsupportedPackage(f"the C++ engine does not know the integrator {settings.get('integrator')}")
    coords = der["coords"]
    syms = [c["sym"] for c in coords]
    psyms = [p["sym"] for p in der["params"]]
    pidx = {s: i for i, s in enumerate(psyms)}
    gear_ids = [g["id"] for g in der.get("gearAngles", [])]
    gear_coord = {g["id"]: g["coord"] for g in der.get("gearCoords", [])}
    init_rates = design.get("initialRates") or {}
    design_rates = [float(init_rates.get(s, 0.0)) for s in syms]
    entry = next((c for c in head["chips"] if c["manifest"]["chip"] == chip), None)
    if entry is None:
        raise ValueError(f"the package has no chip C{chip + 1}")
    manifest = entry["manifest"]
    # every chip's wires are watched (as the app's WireMonitor does); this chip's are read and written
    all_wires = []
    for c in head["chips"]:
        for w in c["wires"]:
            if c["anchor"] and w["end"]:
                all_wires.append({"id": w["id"], "length": float(w["length"]), "chip": _anchor(c["anchor"]), "end": _anchor(w["end"]), "name": str(w["id"])})
    wire_index = {w["id"]: i for i, w in enumerate(all_wires)}
    dwires = {w["id"]: w for w in design.get("wires", [])}
    gears = {g["id"]: g for g in design["gears"]}
    reads, sizes, writes = [], [], []
    for t in manifest["topics"]:
        w = dwires[t["wire"]]
        to = w["to"]
        idx = wire_index.get(t["wire"], -1)
        if t["dir"] == "in":
            if to["kind"] == "sensor":
                reads.append({"kind": 2, "wire": idx, "gear": -1, "specs": [sensor_spec(design, to["body"], FIELD_QUANTITY[f]) for f in t["fields"]]})
            else:
                reads.append({"kind": 0 if to["kind"] == "motor" else 1, "wire": idx, "gear": to["gear"], "specs": []})
            sizes.append(len(t["fields"]))
        else:
            if to["kind"] == "motor":
                writes.append({"kind": 0, "wire": idx, "gear": to["gear"], "max": abs(float(gears[to["gear"]]["motor"]["torque"]))})
            else:
                writes.append({"kind": 1, "wire": idx, "gear": to["gear"], "max": 0.0})
    if any(r["wire"] < 0 for r in reads) or any(w["wire"] < 0 for w in writes):
        raise UnsupportedPackage("a wire of the chip has an end the engine cannot place")
    probe_cfg = []
    for p in probes:
        kind = p["kind"]
        if kind == "quantity":
            probe_cfg.append({"kind": 0, "spec": sensor_spec(design, p["body"], p["quantity"]), "wire": -1})
        elif kind == "energy":
            probe_cfg.append({"kind": {"T": 1, "V": 2, "E": 3}[p["which"]], "spec": _no_spec(), "wire": -1})
        elif kind == "contacts":
            probe_cfg.append({"kind": 4, "spec": _no_spec(), "wire": -1})
        elif kind == "stretch":
            probe_cfg.append({"kind": 5, "spec": _no_spec(), "wire": int(p["wire"])})
        else:
            probe_cfg.append({"kind": 6, "spec": _no_spec(), "wire": -1})
    for s in params:
        if s not in pidx:
            raise ValueError(f"the mechanism has no parameter {s}")
    for s in rates:
        if s not in syms:
            raise ValueError(f"the mechanism has no coordinate {s}")
    nc = len(tables["sets"]["phi"]["outStart"]) - 1
    cfg = {
        "n": len(coords),
        "nc": nc,
        "params": [float(p["value"]) for p in der["params"]],
        "coordInitial": [float(c["initial"]) for c in coords],
        "designRates": design_rates,
        "hasDesignRates": any(abs(v) > 1e-12 for v in init_rates.values()),
        "tables": tables,
        "springs": [{"k": pidx[s["k"]], "rest": pidx[s["rest"]], "tensionOnly": bool(s.get("tensionOnly"))} for s in der.get("springs", [])],
        "motors": [{"id": m["id"], "terms": [(int(t["coord"]), float(t["k"])) for t in m["terms"]], "tau": pidx[m["tau"]], "b": pidx[m["b"]] if m.get("b") else -1} for m in der.get("motors", [])],
        "gearIds": gear_ids,
        "gearCoord": [int(gear_coord.get(g, -1)) for g in gear_ids],
        "motorAngleIds": [m["id"] for m in der.get("motorAngles", [])],
        "activePoints": list(der["activePoints"]),
        "drawn": [(p["id"], float(p["x"]), float(p["y"])) for p in design["points"]],
        "damping": float(settings["damping"]),
        "step": float(settings["step"]),
        "integrator": INTEGRATOR[settings["integrator"]],
        "controllers": [{"motor": c["motor"], "sensor": _spec_of(c["sensor"]), "kp": float(c["kp"]), "ki": float(c["ki"]), "kd": float(c["kd"]), "max": float(c["max"]), "target": float(c["target"]), "direction": {"forward": 1, "reverse": -1}.get(c.get("direction") or "auto", 0)} for c in head["controllers"]],
        "rateHz": float(manifest["rateHz"]),
        "wires": all_wires,
        "reads": reads,
        "readSizes": sizes,
        "writes": writes,
        "probes": probe_cfg,
        "paramIndex": [pidx[s] for s in params],
        "rateIndex": [syms.index(s) for s in rates],
        "tolerance": float(settings.get("tolerance", 1e-6)),
        **_forces(design, der, settings, gear_ids, gear_coord),
    }
    return cfg, head


def _forces(design: dict[str, Any], der: dict[str, Any], settings: dict[str, Any], gear_ids: list[int], gear_coord: dict[int, int]) -> dict[str, Any]:
    """What the simulator adds to the equations' forces: the ground, friction, the joints' bodies,
    slider stops, propellers, rims and bars, as the engine takes them (point indices, coordinates)."""
    point = {pid: i for i, pid in enumerate(der["activePoints"])}

    def idx(pid: int) -> int:
        if pid not in point:
            raise UnsupportedPackage(f"joint {pid} is not in the mechanism the engine runs")
        return point[pid]

    def coord_of(gid: int) -> int:  # NumericSystem.gearCoord: −1 for a gear that does not turn
        return int(gear_coord.get(gid, -1)) if gid in gear_ids else -1

    g = design.get("ground")
    ground = {"on": False}
    if g:
        pts = [(float(p[0]), float(p[1])) for p in g["points"]]
        ground = {"on": True, "restitution": float(g["restitution"]), "friction": float(g["friction"]), "xs": [p[0] for p in pts], "ys": [p[1] for p in pts]}
    fr = settings.get("friction") or {}
    joints = [
        {
            "point": idx(j["id"]),
            "bars": [(idx(b["a"]), idx(b["b"])) for b in j["bars"]],
            "gears": [coord_of(gid) for gid in j["gears"]],
            "ground": bool(j["ground"]),
            "hasRail": j.get("rail") is not None,
            "rail": float(j["rail"]) if j.get("rail") is not None else 0.0,
        }
        for j in der.get("joints", [])
    ]
    stops = [
        {
            "joint": int(st["joint"]),
            "hasMin": st.get("min") is not None,
            "hasMax": st.get("max") is not None,
            "min": float(st["min"]) if st.get("min") is not None else 0.0,
            "max": float(st["max"]) if st.get("max") is not None else 0.0,
            "restitution": float(st["restitution"]),
        }
        for st in der.get("sliderStops", [])
    ]
    props = [
        {
            "id": int(pr["id"]),
            "center": point.get(pr["center"], -1),
            "spin": int(pr["spin"]),
            "hub": gear_ids.index(pr["id"]) if pr["id"] in gear_ids else -1,
            "radius": float(pr["radius"]),
            "angle0": float(pr["angle0"]),
            **{k: float(pr["aero"][k]) for k in ("rho", "ct", "cq", "j0", "ch", "hand")},
        }
        for pr in der.get("propellers", [])
    ]
    disks = [{"gear": int(d["id"]), "point": idx(d["center"]), "phi": coord_of(d["id"]), "radius": float(d["radius"])} for d in der.get("gearDisks", [])]
    seen: set[int] = set()
    bars = []
    for j in der.get("joints", []):  # GroundContact.bars: each bar once, in the joints' order
        for b in j["bars"]:
            if b["link"] in seen:
                continue
            seen.add(b["link"])
            bars.append({"ia": idx(b["a"]), "ib": idx(b["b"]), "link": int(b["link"])})
    return {
        "pointIds": list(der["activePoints"]),
        "ground": ground,
        "friction": {"on": bool(fr.get("enabled")), "pin": float(fr.get("pin", 0)), "rail": float(fr.get("rail", 0)), "mesh": float(fr.get("mesh", 0))},
        "joints": joints,
        "meshes": len(der.get("meshes", [])),
        "stops": stops,
        "propellers": props,
        "disks": disks,
        "bars": bars,
    }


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
        m = next(c["manifest"] for c in head["chips"] if c["manifest"]["chip"] == chip)
        h = float(head["settings"]["step"])
        period = max(1, math.floor(1 / (m["rateHz"] * h) + 0.5)) * h  # (as Math.round)
        self.info = EngineInfo(
            fingerprint=head["fingerprint"],
            read_size=sum(cfg["readSizes"]),
            write_size=len(cfg["writes"]),
            probe_size=len(cfg["probes"]),
            reads=[(t["name"], f) for t in m["topics"] if t["dir"] == "in" for f in t["fields"]],
            writes=[t["name"] for t in m["topics"] if t["dir"] == "out"],
            params={p["sym"]: p["value"] for p in head["derivation"]["params"]},
            coords=[c["sym"] for c in head["derivation"]["coords"]],
            step=h,
            period=period,
            manifest=m,
        )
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
