"""The code editor's help with Python (Jedi): completions with their docs, the signature of the call
being typed, and what a name under the mouse is, for a chip's program against the stand-in (its
`.pyi` stubs give the messages' fields). Jedi reads the program; it never runs it. Lines count from
1, columns from 0; each answer is JSON."""

import io
import json
import re
import sys
import tokenize

import jedi

_project = None
_last = []  # the last completions, for their docs (asked for one at a time, as each is shown)
_code = ""  # the program last asked about (it is not a file Jedi could read)
PATH = "/home/pyodide/chip_program.py"


def setup(lib):
    global _project
    _project = jedi.Project(lib, sys_path=[lib, *sys.path], smart_sys_path=False)
    # the first answer reads the builtins' stubs (about 0.3 s): done now, not at the first key
    _script("import math\nfrom rclpy.node import Node\nNode('n').create_timer(").get_signatures(3, 23)
    _script("print").complete(1, 5)


def _answer(empty):
    """Each request's answer: `empty` if Jedi fails (a column past the line's end, if the program
    changed since it was asked; code Jedi cannot parse), rather than an error in the editor."""

    def wrap(f):
        def g(*a):
            try:
                return f(*a)
            except Exception:
                return empty

        g.__doc__ = f.__doc__
        return g

    return wrap


def _script(code):
    global _code
    _code = code
    return jedi.Script(code, path=PATH, project=_project)


def _lines(path):
    if str(path) == PATH:
        return _code.splitlines()
    try:
        with open(path, encoding="utf-8") as f:
            return f.read().splitlines()
    except OSError:
        return []


def _comments(n):
    """A definition's doc comment, when it has no docstring: the `#` lines just above it (above its
    decorators), or for a variable the comment ending the line that sets it."""
    if n.type not in ("function", "class", "statement") or n.line is None or n.module_path is None:
        return ""
    lines = _lines(n.module_path)
    i = n.line - 1
    if not 0 <= i < len(lines):
        return ""
    if n.type == "statement":
        try:
            for tok in tokenize.generate_tokens(io.StringIO(lines[i]).readline):
                if tok.type == tokenize.COMMENT:
                    return tok.string.lstrip("#").strip()
        except (tokenize.TokenError, SyntaxError):
            pass
    k = i - 1
    while k >= 0 and lines[k].lstrip().startswith("@"):
        k -= 1
    above = []
    while k >= 0 and lines[k].lstrip().startswith("#") and not lines[k].lstrip().startswith(("#!", "# noqa", "# type:")):
        above.append(lines[k].lstrip()[1:].strip())
        k -= 1
    return "\n".join(reversed(above))


def _doc(n):
    d = n.docstring(raw=True).strip() if n.type in ("function", "class", "module", "property", "statement") else ""
    return d or _comments(n)


def _header(n, name=None):
    """How a name reads in its docs' first line: `def f(x) -> float`, `class C(…)`, `x: float`."""
    t, name = n.type, name or n.name
    if t in ("function", "class", "property"):
        sigs = n.get_signatures() if t != "property" else []
        if sigs:
            return ("def " if t == "function" else "class ") + sigs[0].to_string()
        return f"{t} {name}"
    if t == "module":
        return f"module {n.full_name or name}"
    if t == "keyword":
        return None
    if re.match(rf"{re.escape(n.name)}\s*:", n.description or ""):
        return n.description  # as annotated: `velocity: list[float]` (inferred, it is just `list`)
    types = sorted({d.name for d in n.infer() if d.type in ("instance", "class")})
    return f"{name}: {' | '.join(types)}" if types else name


def _describe(n, name=None):
    header = _header(n, name)
    if header is None:
        return None
    return {"header": header, "doc": _doc(n)}


@_answer("[]")
def complete(code, line, col):
    global _last
    cs = _script(code).complete(line, col)
    typed = cs[0].name[: len(cs[0].name) - len(cs[0].complete)] if cs else ""
    _last = [c for c in cs if c.type != "path" and (typed.startswith("_") or not c.name.startswith("_"))]
    return json.dumps([{"label": c.name, "type": c.type} for c in _last])


@_answer("null")
def info(i):
    """The docs of the last completions' `i`th."""
    if not 0 <= i < len(_last):
        return "null"
    return json.dumps(_describe(_last[i]))


@_answer("null")
def hover(code, line, col):
    s = _script(code)
    names = [n for n in s.help(line, col) if n.type != "keyword"]
    if not names:
        return "null"
    n = names[0]
    own = n.type in ("statement", "param", "instance") and _doc(n)  # a message field's doc, a variable's comment
    defs = [d for d in s.infer(line, col) if d.type in ("function", "class", "module", "property")]
    # a function, class or module (imported or assigned) as it is defined; a variable as its type
    return json.dumps(_describe(defs[0]) if defs and not own else _describe(n))


@_answer("null")
def signature(code, line, col):
    sigs = _script(code).get_signatures(line, col)
    if not sigs:
        return "null"
    s = sigs[0]
    doc = s.docstring(raw=True).strip() or _comments(s)
    i = s.index
    return json.dumps({
        "at": list(s.bracket_start),
        "label": s.to_string(),
        "params": [p.to_string() for p in s.params],
        "index": i,
        "doc": doc,
        "paramDoc": _param_doc(doc, s.params[i].name) if i is not None else "",
        "more": len(sigs) - 1,
    })


_SECTION = re.compile(r"^\s*(Args|Arguments|Parameters|Params|Keyword Args|Keyword Arguments|Other Parameters)\s*:?\s*$")


def _param_doc(doc, name):
    """A parameter's description in a docstring: `:param name: …` (reST) anywhere, or under an
    `Args:` / `Parameters` heading `name: …`, `name (type): …` (Google) or `name : type` with the
    description indented under it (NumPy)."""
    lines = doc.splitlines()
    n = re.escape(name)
    for ln in lines:
        m = re.match(rf"\s*:param\s+(?:[\w\[\], .]+\s+)?\*{{0,2}}{n}\s*:\s*(.*)", ln)
        if m:
            return m.group(1).strip()
    section = False
    for k, ln in enumerate(lines):
        if _SECTION.match(ln):
            section = True
            continue
        if not section:
            continue
        m = re.match(rf"(\s*)\*{{0,2}}{n}\s*(\([^)]*\))?(\s*):\s*(.*)$", ln)
        if not m:
            continue
        indent = len(m.group(1))
        numpy = m.group(3) != ""  # `name : type` (spaced) is NumPy's: the type, the description under it
        text = [] if numpy else [m.group(4).strip()]
        for more in lines[k + 1:]:
            if not more.strip() or len(more) - len(more.lstrip()) <= indent:
                break
            text.append(more.strip())
        out = " ".join(t for t in text if t)
        return f"{m.group(4).strip()} — {out}" if numpy and out else out or m.group(4).strip()
    return ""
