"""The training spec: what a training run is, as data (docs/training-plan.md, "The training spec").
The browser writes it (or a person does), and it is checked here against the package before
anything runs. It describes; it never carries code."""

from __future__ import annotations

import json
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any

from .package import MechanismPackage

SPEC_VERSION = 1
ALGORITHMS = ("ppo", "sac")
ENGINES = ("node", "cpp")
ACTIVATIONS = ("tanh", "relu")
EVENTS = ("wire-snapped", "failed")


class SpecError(ValueError):
    """What is wrong with a spec, said so it can be fixed."""


@dataclass
class Observation:
    topic: str
    fields: list[str]


@dataclass
class Action:
    topic: str
    low: float
    high: float


@dataclass
class Term:
    """A reward term: weight × an expression each step, or weight once when an event happens."""

    weight: float
    expr: Any = None
    on: str | None = None


@dataclass
class Ending:
    """An episode ends when an expression is true (> 0.5), or when an event happens."""

    when: Any = None
    on: str | None = None


@dataclass
class TrainingSpec:
    chip: int
    observations: list[Observation]
    actions: list[Action]
    reward: list[Term]
    seconds: float
    endings: list[Ending] = field(default_factory=list)
    start_rates: dict[str, tuple[float, float]] = field(default_factory=dict)
    randomise: dict[str, tuple[float, float]] = field(default_factory=dict)
    algorithm: str = "ppo"
    steps: int = 200_000
    settings: dict[str, Any] = field(default_factory=dict)
    layers: list[int] = field(default_factory=lambda: [64, 64])
    activation: str = "tanh"
    envs: int = 8
    seed: int = 0
    record_every: int = 0  # record every Nth training episode of environment 0 (0: none)
    evaluate_every: int = 20_000  # steps between evaluations (recorded, checkpointed)
    evaluate_episodes: int = 3
    frame_stride: int = 1  # record every Nth tick
    precision: str = "float32"
    package: str | None = None  # the fingerprint it was written for, if given
    engine: str = "node"  # what simulates: "node" (the app's own TypeScript) or "cpp" (the C++ engine)
    raw: dict[str, Any] = field(default_factory=dict)

    @staticmethod
    def load(path: str | Path) -> "TrainingSpec":
        return TrainingSpec.from_dict(json.loads(Path(path).read_text()))

    @staticmethod
    def from_dict(d: dict[str, Any]) -> "TrainingSpec":
        def need(key: str) -> Any:
            if key not in d:
                raise SpecError(f'the spec needs "{key}"')
            return d[key]

        if d.get("version", SPEC_VERSION) != SPEC_VERSION:
            raise SpecError(f"spec version {d.get('version')}; this reads version {SPEC_VERSION}")
        episode = need("episode")
        algo = d.get("algorithm", {})
        net = d.get("network", {})
        record = d.get("record", {})
        evaluation = d.get("evaluation", {})
        if net.get("recurrent"):
            raise SpecError("recurrent networks are not supported yet: leave network.recurrent out")
        spec = TrainingSpec(
            chip=int(d.get("chip", 0)),
            observations=[Observation(o["topic"], list(o["fields"])) for o in need("observations")],
            actions=[Action(a["topic"], float(a["low"]), float(a["high"])) for a in need("actions")],
            reward=[Term(float(t.get("weight", 1.0)), t.get("expr"), t.get("on")) for t in need("reward")],
            seconds=float(episode["seconds"]),
            endings=[Ending(e.get("when"), e.get("on")) for e in d.get("termination", [])],
            start_rates={k: (float(v[0]), float(v[1])) for k, v in episode.get("start", {}).get("rates", {}).items()},
            randomise={k: (float(v[0]), float(v[1])) for k, v in d.get("randomise", {}).items()},
            algorithm=str(algo.get("name", "ppo")).lower(),
            steps=int(algo.get("steps", 200_000)),
            settings=dict(algo.get("settings", {})),
            layers=[int(x) for x in net.get("layers", [64, 64])],
            activation=str(net.get("activation", "tanh")).lower(),
            envs=int(d.get("envs", 8)),
            seed=int(d.get("seed", 0)),
            record_every=int(record.get("episodes", {}).get("every", 0)),
            evaluate_every=int(evaluation.get("every", 20_000)),
            evaluate_episodes=int(evaluation.get("episodes", 3)),
            frame_stride=max(1, int(record.get("frameStride", 1))),
            precision=str(record.get("precision", "float32")),
            package=d.get("package"),
            engine=str(d.get("engine", "node")).lower(),
            raw=d,
        )
        spec._check_alone()
        return spec

    def _check_alone(self) -> None:
        if self.engine not in ENGINES:
            raise SpecError(f"engine {self.engine}: choose one of {', '.join(ENGINES)}")
        if self.algorithm not in ALGORITHMS:
            raise SpecError(f"algorithm {self.algorithm}: choose one of {', '.join(ALGORITHMS)}")
        if self.activation not in ACTIVATIONS:
            raise SpecError(f"activation {self.activation}: choose one of {', '.join(ACTIVATIONS)}")
        if not self.observations:
            raise SpecError("the spec observes nothing: list at least one topic and field")
        if not self.actions:
            raise SpecError("the spec drives nothing: list at least one action")
        if self.seconds <= 0:
            raise SpecError("episode.seconds must be more than 0")
        for a in self.actions:
            if not a.high > a.low:
                raise SpecError(f"action {a.topic}: high must be more than low")
        for t in self.reward:
            if (t.expr is None) == (t.on is None):
                raise SpecError("each reward term has either an expression (expr) or an event (on)")
            if t.on is not None and t.on not in EVENTS:
                raise SpecError(f"reward event {t.on}: choose one of {', '.join(EVENTS)}")
        for e in self.endings:
            if (e.when is None) == (e.on is None):
                raise SpecError("each ending has either a condition (when) or an event (on)")
            if e.on is not None and e.on not in EVENTS:
                raise SpecError(f"ending event {e.on}: choose one of {', '.join(EVENTS)}")
        if self.precision not in ("float32", "float64"):
            raise SpecError("record.precision is float32 or float64")
        if self.envs < 1 or self.steps < 1:
            raise SpecError("envs and algorithm.steps must be at least 1")

    def check(self, pkg: MechanismPackage) -> None:
        """Check the spec against a package: its chip, topics, fields, parameters and coordinates."""
        if self.package and self.package != pkg.fingerprint:
            raise SpecError(f"the spec was written for package {self.package}, not {pkg.fingerprint}")
        m = pkg.manifest(self.chip)
        topics = {t.name: t for t in m.topics}
        for o in self.observations:
            t = topics.get(o.topic)
            if not t or t.dir != "in":
                raise SpecError(f"chip C{self.chip + 1} reads no topic {o.topic} (it reads: {', '.join(n for n, x in topics.items() if x.dir == 'in')})")
            for f in o.fields:
                if f not in t.fields:
                    raise SpecError(f"{o.topic} has no field {f} (it has: {', '.join(t.fields)})")
        for a in self.actions:
            t = topics.get(a.topic)
            if not t or t.dir != "out":
                raise SpecError(f"chip C{self.chip + 1} publishes no topic {a.topic} (it publishes: {', '.join(n for n, x in topics.items() if x.dir == 'out')})")
        for sym in self.randomise:
            if sym not in pkg.params:
                raise SpecError(f"the mechanism has no parameter {sym} to vary (it has: {', '.join(pkg.params)})")
        for sym in self.start_rates:
            if sym not in pkg.coords:
                raise SpecError(f"the mechanism has no coordinate {sym} (it has: {', '.join(pkg.coords)})")
        if self.engine == "cpp":
            self._check_cpp(pkg)

    def _check_cpp(self, pkg: MechanismPackage) -> None:
        """That the C++ engine is built and runs this package."""
        try:
            import linkage_engine  # noqa: F401
        except ImportError as e:
            raise SpecError("the C++ engine is not built (python/.venv/bin/pip install --no-build-isolation -e cpp): train on the Node engine") from e
        from .engines.cpp import UnsupportedPackage, build_config

        try:
            build_config(pkg.path, self.chip, [], list(self.randomise), list(self.start_rates))
        except UnsupportedPackage as e:
            raise SpecError(str(e)) from e
