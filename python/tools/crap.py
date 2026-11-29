"""CRAP scores (Change Risk Anti-Patterns) of linkage_lab's functions: how risky each one is to
change, from how complex it is and how much of it the tests run.

    CRAP = c² · (1 − cov)³ + c

with c the function's cyclomatic complexity and cov the fraction of its statements the tests ran.
A fully tested function scores its complexity; an untested one c² + c. The project's limit is 10: above it a
function is too complex for its tests: test it more or split it. The same measure as the web app's
`npm run crap` (web/tools/crap.mjs).

Runs the tests under coverage.py (not the slow ones), then prints the worst functions and a summary
by module, and writes every function to python/coverage/crap.json:

    python/.venv/bin/python python/tools/crap.py [--top N] [--only TEXT] [--threshold S] [--max S]
                                                 [--no-run] [--slow]

--top N        how many of the worst to list (25)
--only TEXT    only files whose path contains TEXT, e.g. `engines/`
--threshold S  the score counted as too high in the summary (10)
--max S        exit with 1 if any function listed scores above S (for checks)
--no-run       use the coverage of the last run instead of running the tests
--slow         run the slow tests too (they train for real: minutes)
"""

from __future__ import annotations

import argparse
import ast
import json
import subprocess
import sys
from dataclasses import asdict, dataclass
from pathlib import Path

PYTHON = Path(__file__).resolve().parent.parent  # python/
PACKAGE = PYTHON / "linkage_lab"
OUT = PYTHON / "coverage"


@dataclass
class Function:
    file: str
    line: int
    name: str
    complexity: int
    coverage: float
    statements: int
    crap: float


def decisions(node: ast.AST) -> int:
    """McCabe's decision points in `node` itself, as radon counts them (lambdas count in their function)."""
    if isinstance(node, (ast.If, ast.IfExp, ast.For, ast.AsyncFor, ast.While, ast.ExceptHandler)):
        return 1
    if isinstance(node, ast.BoolOp):  # `a and b and c`: two
        return len(node.values) - 1
    if isinstance(node, ast.comprehension):
        return 1 + len(node.ifs)
    if isinstance(node, ast.match_case):  # `case _:` is the default, not a decision
        return 0 if isinstance(node.pattern, ast.MatchAs) and node.pattern.pattern is None else 1
    return 0


class Collector(ast.NodeVisitor):
    """Every function and method with its complexity and the lines of its body."""

    def __init__(self) -> None:
        self.found: list[dict] = []
        self.names: list[str] = []
        self.current: dict | None = None

    def visit_ClassDef(self, node: ast.ClassDef) -> None:
        self.names.append(node.name)
        outer, self.current = self.current, None  # a class body is no function's code
        for child in node.body:
            self.visit(child)
        self.current = outer
        self.names.pop()

    def visit_FunctionDef(self, node: ast.FunctionDef | ast.AsyncFunctionDef) -> None:
        # the body from its first statement: the `def` line (and decorators) run in the enclosing code
        fn = {"name": ".".join([*self.names, node.name]), "line": node.lineno, "first": node.body[0].lineno, "last": node.end_lineno, "complexity": 1}
        self.found.append(fn)
        self.names.append(node.name)
        outer, self.current = self.current, fn
        for child in node.body:
            self.visit(child)
        self.current = outer
        self.names.pop()

    visit_AsyncFunctionDef = visit_FunctionDef

    def generic_visit(self, node: ast.AST) -> None:
        if self.current is not None:
            self.current["complexity"] += decisions(node)
        super().generic_visit(node)


def functions_of(path: Path) -> list[dict]:
    c = Collector()
    c.visit(ast.parse(path.read_text(), str(path)))
    return c.found


def crap(c: int, cov: float) -> float:
    return c * c * (1 - cov) ** 3 + c


def run_tests(slow: bool) -> None:
    OUT.mkdir(exist_ok=True)
    for old in OUT.glob(".coverage*"):
        old.unlink()
    marks = [] if slow else ["-m", "not slow"]
    # the tests' own outcome does not stop the report: a failing test still ran what it ran
    subprocess.run([sys.executable, "-m", "coverage", "run", "-m", "pytest", "-q", *marks], cwd=PYTHON)
    subprocess.run([sys.executable, "-m", "coverage", "combine", "-q"], cwd=PYTHON, check=True)
    subprocess.run([sys.executable, "-m", "coverage", "html", "-q"], cwd=PYTHON, check=True)


def measure(only: str) -> list[Function]:
    import coverage

    cov = coverage.Coverage(config_file=str(PYTHON / "pyproject.toml"), data_file=str(OUT / ".coverage"))
    cov.load()
    result: list[Function] = []
    for path in sorted(PACKAGE.rglob("*.py")):
        file = str(path.relative_to(PYTHON))
        if only and only not in file:
            continue
        _, statements, _, missing, _ = cov.analysis2(str(path))
        missing = set(missing)
        fns = functions_of(path)
        for fn in fns:
            fn["statements"] = fn["covered"] = 0
        for line in statements:
            inside = [f for f in fns if f["first"] <= line <= f["last"]]
            if not inside:
                continue
            f = max(inside, key=lambda f: f["first"])  # the innermost
            f["statements"] += 1
            f["covered"] += line not in missing
        for f in fns:
            c = f["covered"] / f["statements"] if f["statements"] else 0.0
            result.append(Function(file, f["line"], f["name"], f["complexity"], c, f["statements"], crap(f["complexity"], c)))
    result.sort(key=lambda f: (-f.crap, -f.complexity))
    return result


def report(fns: list[Function], top: int, threshold: float, only: str) -> None:
    pct = lambda x: f"{round(100 * x)}%"  # noqa: E731
    high = [f for f in fns if f.crap > threshold]
    statements = sum(f.statements for f in fns)
    covered = sum(f.coverage * f.statements for f in fns)
    files = len({f.file for f in fns})
    print(f"\nCRAP: {len(fns)} functions in {files} files{f' matching {only!r}' if only else ''}, statement coverage from the tests")
    print(f"  {len(high)} score above {threshold:g} ({pct(len(high) / (len(fns) or 1))}); statements run: {pct(covered / (statements or 1))}\n")
    print(f"{'CRAP':>8} {'complexity':>10} {'covered':>7}  function")
    for f in fns[:top]:
        print(f"{f.crap:8.0f} {f.complexity:10d} {pct(f.coverage):>7}  {f.name}  {f.file}:{f.line}")

    modules: dict[str, dict] = {}
    for f in fns:
        g = modules.setdefault(f.file.removeprefix("linkage_lab/"), {"functions": 0, "high": 0, "statements": 0, "covered": 0.0, "worst": 0.0})
        g["functions"] += 1
        g["high"] += f.crap > threshold
        g["statements"] += f.statements
        g["covered"] += f.coverage * f.statements
        g["worst"] = max(g["worst"], f.crap)
    print(f"\n{'module':<22} {'functions':>9} {'>' + format(threshold, 'g'):>5} {'run':>5} {'worst':>7}")
    for name, g in sorted(modules.items(), key=lambda kv: (-kv[1]["high"], -kv[1]["worst"])):
        print(f"{name:<22} {g['functions']:9d} {g['high']:5d} {pct(g['covered'] / (g['statements'] or 1)):>5} {g['worst']:7.0f}")


def main() -> int:
    p = argparse.ArgumentParser(description=__doc__.split("\n\n")[0])
    p.add_argument("--top", type=int, default=25)
    p.add_argument("--only", default="")
    p.add_argument("--threshold", type=float, default=10)
    p.add_argument("--max", type=float)
    p.add_argument("--no-run", action="store_true")
    p.add_argument("--slow", action="store_true")
    a = p.parse_args()
    if not a.no_run:
        run_tests(a.slow)
    elif not (OUT / ".coverage").exists():
        print("crap: no coverage yet: run without --no-run first", file=sys.stderr)
        return 2
    fns = measure(a.only)
    report(fns, a.top, a.threshold, a.only)
    OUT.mkdir(exist_ok=True)
    (OUT / "crap.json").write_text(json.dumps({"threshold": a.threshold, "functions": [asdict(f) for f in fns]}, indent=1))
    print(f"\nAll {len(fns)} in python/coverage/crap.json; line by line in python/coverage/html/index.html")
    if a.max is not None and (over := [f for f in fns if f.crap > a.max]):
        print(f"crap: {len(over)} functions score above {a.max:g}", file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    sys.exit(main())
