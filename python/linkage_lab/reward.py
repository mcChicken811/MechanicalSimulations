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


def _arity(where: str, op: str, args: list[Any], n: int) -> None:
    if len(args) != n:
        raise SpecError(f"{where}: {op} takes {n} operand{'s' if n != 1 else ''}, not {len(args)}")


def _unary(fn: Callable[[np.ndarray], np.ndarray]) -> Callable[..., Fn]:
    return lambda a: lambda c: fn(a(c))


def _binary(fn: Callable[[np.ndarray, np.ndarray], np.ndarray]) -> Callable[..., Fn]:
    return lambda a, b: lambda c: fn(a(c), b(c))


def _sum(subs: list[Fn]) -> Fn:
    return lambda c: sum((f(c) for f in subs[1:]), subs[0](c))


def _product(subs: list[Fn]) -> Fn:
    def product(c: Context) -> np.ndarray:
        out = subs[0](c)
        for f in subs[1:]:
            out = out * f(c)
        return out

    return product


# operators on compiled operands: how many they take, and what makes their function
COMBINE: dict[str, tuple[int, Callable[..., Fn]]] = {
    **{op: (1, _unary(fn)) for op, fn in UNARY.items()},
    **{op: (2, _binary(fn)) for op, fn in BINARY.items()},
    "clamp": (3, lambda x, lo, hi: lambda c: np.clip(x(c), lo(c), hi(c))),
    "if": (3, lambda cond, a, b: lambda c: np.where(cond(c) > 0.5, a(c), b(c))),
}


def _combine(op: str, subs: list[Fn], where: str) -> Fn:
    """The function of an operator on its compiled operands: n-ary add and mul, or one of COMBINE."""
    if op in ("add", "mul"):
        if not subs:
            raise SpecError(f"{where}: {op} takes at least one operand")
        return _sum(subs) if op == "add" else _product(subs)
    if op not in COMBINE:
        raise SpecError(f"{where}: no operator {op}")
    n, make = COMBINE[op]
    _arity(where, op, subs, n)
    return make(*subs)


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

    # value operators: operands taken as they are (not compiled), and the method that reads the value
    VALUES: dict[str, tuple[int, str]] = {
        "q": (2, "_quantity"),
        "energy": (1, "_energy"),
        "contacts": (0, "_contacts"),
        "stretch": (1, "_stretch"),
        "time": (0, "_time"),
        "t": (0, "_time"),
        "obs": (2, "_obs"),
        "action": (1, "_action"),
    }

    def compile(self, e: Any, where: str) -> Fn:
        """An expression as a function of the context; raises SpecError saying where it is wrong."""
        if isinstance(e, (int, float)):  # (True and False too: 1 and 0)
            v = float(e)
            return lambda c: np.full(len(c.t), v)
        if not isinstance(e, list) or not e or not isinstance(e[0], str):
            raise SpecError(f"{where}: {json_text(e)} is not an expression (a number, or [operator, operands…])")
        op, args = e[0], e[1:]
        if op in self.VALUES:
            n, method = self.VALUES[op]
            _arity(where, op, args, n)
            return getattr(self, method)(args, where)
        return _combine(op, [self.compile(x, f"{where} → {op}") for x in args], where)

    def _reading(self, probe: dict[str, Any]) -> Fn:
        i = self._probe(probe)
        return lambda c: c.probes[:, i]

    def _quantity(self, args: list[Any], where: str) -> Fn:
        part, quantity = args
        if quantity not in QUANTITIES:
            raise SpecError(f"{where}: no quantity {quantity} (choose from {', '.join(QUANTITIES)})")
        try:
            body = self.pkg.part(part)
        except ValueError as err:
            raise SpecError(f"{where}: {err}") from err
        return self._reading({"kind": "quantity", "body": body, "quantity": quantity})

    def _energy(self, args: list[Any], where: str) -> Fn:
        if args[0] not in ("T", "V", "E"):
            raise SpecError(f'{where}: energy is "T", "V" or "E"')
        return self._reading({"kind": "energy", "which": args[0]})

    def _contacts(self, args: list[Any], where: str) -> Fn:
        return self._reading({"kind": "contacts"})

    def _stretch(self, args: list[Any], where: str) -> Fn:
        wire = next((t.wire for t in self.manifest.topics if t.name.startswith(f"{args[0]}/")), None)
        if wire is None:
            raise SpecError(f"{where}: chip C{self.manifest.chip + 1} has no wire {args[0]}")
        return self._reading({"kind": "stretch", "wire": wire})

    def _time(self, args: list[Any], where: str) -> Fn:
        return lambda c: c.t

    def _obs(self, args: list[Any], where: str) -> Fn:
        key = (args[0], args[1])
        if key not in self.reads:
            raise SpecError(f"{where}: chip C{self.manifest.chip + 1} reads no {args[0]} field {args[1]}")
        i = self.reads.index(key)
        return lambda c: np.nan_to_num(c.obs[:, i])

    def _action(self, args: list[Any], where: str) -> Fn:
        a = args[0]
        i = a if isinstance(a, int) else self.action_topics.index(a) if a in self.action_topics else -1
        if not 0 <= i < len(self.action_topics):
            raise SpecError(f"{where}: no action {a}")
        return lambda c: c.actions[:, i]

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
