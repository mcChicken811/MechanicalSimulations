"""Rewards and endings as expression trees, evaluated for every environment at once.

An expression is a number, or a list ``[operator, operands…]``:

- **Values:** ``["q", part, quantity]`` any quantity of any part (x, y, angle, vx, vy, omega, spin;
  SI units: m, rad, m/s, rad/s), ``["energy", "T" | "V" | "E"]``, ``["contacts"]``,
  ``["stretch", wire]`` (a wire's distance over its length; infinite once snapped),
  ``["time"]``, ``["obs", topic, field]`` (what the chip reads), ``["action", i or topic]`` (the
  command given this step, in its units).
- **Arithmetic:** add, sub, mul, div (n-ary add and mul), neg, abs, square, sqrt, exp, tanh, sin, cos,
  min, max, pow, ``["clamp", x, lo, hi]``.
- **Logic** (1 true, 0 false): gt, lt, ge, le, and, or, not, ``["if", cond, a, b]``.

Parts are named as the app labels them ("joint A", "bar 1", "gear g1") or given as {kind, id}.
Nothing here runs code from the spec: every operator is one of these.
"""

from __future__ import annotations

from dataclasses import dataclass
from typing import Any, Callable

import numpy as np

from .engines.base import FLAG_FAILED, FLAG_SNAPPED
from .package import MechanismPackage
from .spec import SpecError, TrainingSpec

QUANTITIES = ("x", "y", "angle", "vx", "vy", "omega", "spin")
EVENT_FLAG = {"wire-snapped": FLAG_SNAPPED, "failed": FLAG_FAILED}


@dataclass
class Context:
    """What expressions are evaluated on: one row per environment."""

    t: np.ndarray  # (n,)
    obs: np.ndarray  # (n, reads) the chip's full readings
    probes: np.ndarray  # (n, probes)
    actions: np.ndarray  # (n, actions) the commands given, in their units


Fn = Callable[[Context], np.ndarray]

UNARY: dict[str, Callable[[np.ndarray], np.ndarray]] = {
    "neg": np.negative,
    "abs": np.abs,
    "square": np.square,
    "sqrt": lambda x: np.sqrt(np.maximum(x, 0.0)),
    "exp": lambda x: np.exp(np.minimum(x, 700.0)),
    "tanh": np.tanh,
    "sin": np.sin,
    "cos": np.cos,
    "not": lambda x: (x <= 0.5).astype(np.float64),
}
BINARY: dict[str, Callable[[np.ndarray, np.ndarray], np.ndarray]] = {
    "sub": np.subtract,
    "div": lambda a, b: np.divide(a, np.where(b == 0, np.finfo(np.float64).tiny, b)),
    "min": np.minimum,
    "max": np.maximum,
    "pow": np.power,
    "gt": lambda a, b: (a > b).astype(np.float64),
    "lt": lambda a, b: (a < b).astype(np.float64),
    "ge": lambda a, b: (a >= b).astype(np.float64),
    "le": lambda a, b: (a <= b).astype(np.float64),
    "and": lambda a, b: ((a > 0.5) & (b > 0.5)).astype(np.float64),
    "or": lambda a, b: ((a > 0.5) | (b > 0.5)).astype(np.float64),
}


class RewardModel:
    """A spec's reward terms and endings, compiled; and the probes the engine must read for them."""

    def __init__(self, spec: TrainingSpec, pkg: MechanismPackage) -> None:
        self.pkg = pkg
        self.manifest = pkg.manifest(spec.chip)
        self.reads = self.manifest.reads
        self.action_topics = [a.topic for a in spec.actions]
        self.probes: list[dict[str, Any]] = []
        self._probe_index: dict[str, int] = {}
        self.terms = [(t.weight, self.compile(t.expr, f"reward[{i}]") if t.expr is not None else None, EVENT_FLAG.get(t.on or "", 0)) for i, t in enumerate(spec.reward)]
        self.endings = [(self.compile(e.when, f"termination[{i}]") if e.when is not None else None, EVENT_FLAG.get(e.on or "", 0)) for i, e in enumerate(spec.endings)]

    def _probe(self, p: dict[str, Any]) -> int:
        key = repr(sorted(p.items()))
        if key not in self._probe_index:
            self._probe_index[key] = len(self.probes)
            self.probes.append(p)
        return self._probe_index[key]

    def compile(self, e: Any, where: str) -> Fn:
        """An expression as a function of the context; raises SpecError saying where it is wrong."""
        if isinstance(e, bool):
            v = float(e)
            return lambda c: np.full(len(c.t), v)
        if isinstance(e, (int, float)):
            v = float(e)
            return lambda c: np.full(len(c.t), v)
        if not isinstance(e, list) or not e or not isinstance(e[0], str):
            raise SpecError(f"{where}: {json_text(e)} is not an expression (a number, or [operator, operands…])")
        op, args = e[0], e[1:]

        def arity(n: int) -> None:
            if len(args) != n:
                raise SpecError(f"{where}: {op} takes {n} operand{'s' if n != 1 else ''}, not {len(args)}")

        if op == "q":
            arity(2)
            part, quantity = args
            if quantity not in QUANTITIES:
                raise SpecError(f"{where}: no quantity {quantity} (choose from {', '.join(QUANTITIES)})")
            try:
                body = self.pkg.part(part)
            except ValueError as err:
                raise SpecError(f"{where}: {err}") from err
            i = self._probe({"kind": "quantity", "body": body, "quantity": quantity})
            return lambda c: c.probes[:, i]
        if op == "energy":
            arity(1)
            if args[0] not in ("T", "V", "E"):
                raise SpecError(f'{where}: energy is "T", "V" or "E"')
            i = self._probe({"kind": "energy", "which": args[0]})
            return lambda c: c.probes[:, i]
        if op == "contacts":
            arity(0)
            i = self._probe({"kind": "contacts"})
            return lambda c: c.probes[:, i]
        if op == "stretch":
            arity(1)
            wire = next((t.wire for t in self.manifest.topics if t.name.startswith(f"{args[0]}/")), None)
            if wire is None:
                raise SpecError(f"{where}: chip C{self.manifest.chip + 1} has no wire {args[0]}")
            i = self._probe({"kind": "stretch", "wire": wire})
            return lambda c: c.probes[:, i]
        if op in ("time", "t"):
            arity(0)
            return lambda c: c.t
        if op == "obs":
            arity(2)
            key = (args[0], args[1])
            if key not in self.reads:
                raise SpecError(f"{where}: chip C{self.manifest.chip + 1} reads no {args[0]} field {args[1]}")
            i = self.reads.index(key)
            return lambda c: np.nan_to_num(c.obs[:, i])
        if op == "action":
            arity(1)
            a = args[0]
            i = a if isinstance(a, int) else self.action_topics.index(a) if a in self.action_topics else -1
            if not 0 <= i < len(self.action_topics):
                raise SpecError(f"{where}: no action {a}")
            return lambda c: c.actions[:, i]
        subs = [self.compile(x, f"{where} → {op}") for x in args]
        if op in ("add", "mul"):
            if not subs:
                raise SpecError(f"{where}: {op} takes at least one operand")
            if op == "add":
                return lambda c: sum((f(c) for f in subs[1:]), subs[0](c))
            def product(c: Context) -> np.ndarray:
                out = subs[0](c)
                for f in subs[1:]:
                    out = out * f(c)
                return out
            return product
        if op in UNARY:
            arity(1)
            fn, a = UNARY[op], subs[0]
            return lambda c: fn(a(c))
        if op in BINARY:
            arity(2)
            fn, a, b = BINARY[op], subs[0], subs[1]
            return lambda c: fn(a(c), b(c))
        if op == "clamp":
            arity(3)
            x, lo, hi = subs
            return lambda c: np.clip(x(c), lo(c), hi(c))
        if op == "if":
            arity(3)
            cond, a, b = subs
            return lambda c: np.where(cond(c) > 0.5, a(c), b(c))
        raise SpecError(f"{where}: no operator {op}")

    def reward(self, c: Context, flags: np.ndarray) -> np.ndarray:
        """Each environment's reward for the step just taken (events count once, when they happen)."""
        r = np.zeros(len(c.t))
        for weight, fn, flag in self.terms:
            r += weight * (fn(c) if fn else (flags & flag != 0).astype(np.float64))
        return np.nan_to_num(r, nan=0.0, posinf=0.0, neginf=0.0)

    def ended(self, c: Context, flags: np.ndarray) -> np.ndarray:
        """Which environments' episodes end here: an ending holds, or the solver failed (always an ending)."""
        done = flags & FLAG_FAILED != 0
        for fn, flag in self.endings:
            done |= (fn(c) > 0.5) if fn else (flags & flag != 0)
        return done


def json_text(x: Any) -> str:
    import json

    try:
        return json.dumps(x)
    except TypeError:
        return repr(x)
