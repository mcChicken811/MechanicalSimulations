"""The app's side of the chips' Python (docs/programmable-chips-plan.md, "The chip's API").

Each chip's program runs once at load in a namespace of its own, with `__name__ == '__main__'`;
the nodes it makes are kept, and at each of the chip's ticks their subscriptions get the chip's
readings, then their timers that are due run, and what they published is the chip's commands.
Readings and commands come and go as JSON lists in the order of the chip's manifest (null: a
snapped wire, or no command).
"""

import json
import math
import os
import random
import sys
import time
import traceback


class SpinExit(BaseException):
    """Raised by `rclpy.spin` while loading: the script ends there and its nodes run at the ticks.
    A BaseException, so `except Exception` in a program does not catch it."""


class ChipFault(Exception):
    """A program used the API in a way a chip does not support."""


class Chip:
    """A chip's program while it runs: its manifest, nodes, commands, console."""

    def __init__(self, cid, manifest, filename, params, folder):
        self.id = cid
        self.manifest = manifest
        self.namespace = manifest["namespace"]
        self.period = 1.0 / manifest["rateHz"]
        self.filename = filename
        self.params = params
        self.folder = folder
        self.reads = [t for t in manifest["topics"] if t["dir"] == "in"]
        self.writes = [t for t in manifest["topics"] if t["dir"] == "out"]
        self.topic = {t["name"]: t for t in manifest["topics"]}
        self.write_at = {t["name"]: i for i, t in enumerate(self.writes)}
        self.wires = []  # (name, wire id), in order
        for t in manifest["topics"]:
            w = t["name"].rsplit("/", 1)[0]
            if w not in [n for n, _ in self.wires]:
                self.wires.append((w, t["wire"]))
        self.connected = {n: True for n, _ in self.wires}
        self.held = {}  # the keys held, by code (physical key) to key, as their key-downs named them
        self.graph_version = 0  # counts changes to the nodes, their topics and timers (sent to the page when it changes)
        self.graph_sent = -1
        self.nodes = []
        self.loading = True
        self.shut = False
        self.on_shutdown = []
        self.t = 0.0
        self.tick_no = -1
        self.out = [None] * len(self.writes)
        self.logs = []
        self.line = ""
        self.error = None
        self.block = None  # the block running, in a block program (set by linkage_blocks._b)
        self.reported = False  # (an error is told once, at the tick after it happened, or the first after loading)

    def log(self, level, text):
        self.logs.append({"chip": self.id, "level": level, "text": str(text)})

    def subscriptions(self, name):
        for n in self.nodes:
            if not n._destroyed:
                for s in n._subs:
                    if s.topic_name == name and not s._destroyed:
                        yield s

    def timers(self):
        for n in self.nodes:
            if not n._destroyed:
                yield from [t for t in n._timers if not t._cancelled]


chips: dict = {}
current = None  # the chip whose code is running


def chip() -> Chip:
    if current is None:
        raise ChipFault("rclpy is used outside a chip's program")
    return current


def now() -> float:
    """Simulated time (s)."""
    return current.t if current is not None else 0.0


# ---- the console, time and randomness, as a chip sees them ----


class _Console:
    def __init__(self, level, real):
        self.level, self.real = level, real

    def write(self, s):
        c = current
        if c is None:
            return self.real.write(s)
        c.line += s
        *lines, c.line = c.line.split("\n")
        for ln in lines:
            c.log(self.level, ln)
        return len(s)

    def flush(self):
        pass


def _flush(c):
    if c.line:
        c.log("info", c.line)
        c.line = ""


def _sleep(_secs):
    raise ChipFault("time.sleep: a chip's callbacks must return, not wait (use a timer: node.create_timer)")


def _no_input(*_a):
    raise ChipFault("input: a program cannot wait for typing (subscribe to the keyboard: /keyboard, linkage_msgs/KeyEvent; or use a parameter: node.declare_parameter)")


sys.stdout = _Console("info", sys.__stdout__)
sys.stderr = _Console("warn", sys.__stderr__)
time.time = time.monotonic = time.perf_counter = now
time.time_ns = time.monotonic_ns = time.perf_counter_ns = lambda: round(now() * 1e9)
time.sleep = _sleep
import builtins  # noqa: E402

builtins.input = _no_input


# ---- loading, ticks, reset ----


def _error(c, e):
    """What stopped a chip's program, with its traceback through the program's own lines."""
    frames = [f for f in traceback.extract_tb(e.__traceback__) if f.filename == c.filename]
    line = frames[-1].lineno if frames else getattr(e, "lineno", None) if isinstance(e, SyntaxError) else None
    if isinstance(e, SyntaxError) and e.filename == c.filename:
        line = e.lineno
    text = "".join(traceback.format_list(frames)) + "".join(traceback.format_exception_only(type(e), e))
    message = "".join(traceback.format_exception_only(type(e), e)).strip()
    if isinstance(e, ModuleNotFoundError) and e.name and e.name.split(".")[0].endswith(("_msgs", "_srvs")):
        message += " (a chip has std_msgs, sensor_msgs and linkage_msgs)"
    return {"chip": c.id, "message": message, "traceback": "Traceback (most recent call last):\n" + text, "line": line, "block": c.block}


def begin(seed: int) -> None:
    """A new run: no chips yet, and randomness from the run's seed."""
    reset()
    random.seed(seed)


def load(cid: int, manifest_json: str, source: str, filename: str, params_json: str, folder: str, files: dict) -> str:
    """Load a chip's program; its console (JSON). An error loading it is told at its first tick."""
    global current
    c = Chip(cid, json.loads(manifest_json), filename, json.loads(params_json), folder)
    chips[cid] = c
    os.makedirs(folder, exist_ok=True)
    for name, data in files.items():
        with open(os.path.join(folder, os.path.basename(name)), "wb") as f:
            f.write(bytes(data))
    current = c
    os.chdir(folder)
    g = {"__name__": "__main__", "__file__": filename, "__builtins__": builtins}
    try:
        exec(compile(source, filename, "exec"), g)
    except (SpinExit, SystemExit):
        pass
    except BaseException as e:  # noqa: B036 (a program's error, of whatever kind, stops only it)
        c.error = _error(c, e)
    finally:
        c.loading = False
        _flush(c)
        current = None
    if not c.error and not c.nodes:
        c.log("warn", "The program made no node, so it has nothing to run at its ticks (make one: class MyNode(Node), then rclpy.spin(node)).")
    out = {"logs": c.logs}
    c.logs = []
    return json.dumps(out)


def graph(c):
    """The chip's ROS graph: each live node, the topics it publishes and subscribes to, its timers' periods (s)."""
    return [
        {
            "name": n._name,
            "publishes": [p.topic_name for p in n._pubs if not p._destroyed],
            "subscribes": [s.topic_name for s in n._subs if not s._destroyed],
            "timers": [tm.timer_period_ns / 1e9 for tm in n._timers if not tm._cancelled],
        }
        for n in c.nodes
        if not n._destroyed
    ]


def _deliver(c, t, reads, snapped, keys):
    from linkage_msgs.msg import BodyState, KeyEvent, PidState, WireStatus
    from sensor_msgs.msg import JointState
    from std_msgs.msg import Header

    from rclpy.time import Time

    stamp = Time(nanoseconds=round(t * 1e9)).to_msg()
    for topic, values in zip(c.reads, reads):
        if values is None or all(v is None for v in values):
            continue  # a snapped wire brings nothing
        subs = list(c.subscriptions(topic["name"]))
        if not subs:
            continue
        v = dict(zip(topic["fields"], (math.nan if x is None else float(x) for x in values)))  # (JSON gives 0.0 as 0)
        typ = topic["type"]
        if typ == "sensor_msgs/JointState":
            msg = JointState(header=Header(stamp=stamp), name=[topic["name"].rsplit("/", 1)[0]], position=[v["position"]], velocity=[v["velocity"]], effort=[v["effort"]])
        elif typ == "linkage_msgs/PidState":
            msg = PidState(header=Header(stamp=stamp), **v)
        else:
            msg = BodyState(header=Header(stamp=stamp), **v)
        for s in subs:
            s.callback(msg)
    for name in snapped:
        c.connected[name] = False
    if c.tick_no == 0 or snapped:
        subs = list(c.subscriptions("wire_status"))
        if subs:
            msg = WireStatus(header=Header(stamp=stamp), names=[n for n, _ in c.wires], connected=[c.connected[n] for n, _ in c.wires], snapped=list(snapped))
            for s in subs:
                s.callback(msg)
    for k in keys:  # the keyboard (/keyboard), each key's press and release since the last tick, in order
        if k["down"]:
            c.held[k["code"]] = k["key"]
        else:
            k["key"] = c.held.pop(k["code"], k["key"])  # (named as it went down: Shift may have changed it since)
        msg = KeyEvent(header=Header(stamp=stamp), key=k["key"], code=k["code"], down=k["down"], pressed=list(c.held.values()))
        for s in list(c.subscriptions("/keyboard")):
            s.callback(msg)
    for tm in list(c.timers()):
        if tm._due(c.tick_no):
            tm.callback()


def tick(cid: int, t: float, reads_json: str, snapped_json: str, keys_json: str = "[]") -> str:
    """A chip's tick: its readings and key events in, its commands, console and error out (JSON)."""
    global current
    c = chips[cid]
    c.t = t
    c.tick_no += 1
    c.block = None
    if c.error is None and not c.shut:
        current = c
        os.chdir(c.folder)
        try:
            _deliver(c, t, json.loads(reads_json), json.loads(snapped_json), json.loads(keys_json))
        except SpinExit:
            c.error = {"chip": cid, "message": "rclpy.spin was called inside a callback: a callback must return (the chip calls the node's callbacks itself)", "traceback": "", "line": None}
        except BaseException as e:  # noqa: B036
            c.error = _error(c, e)
        finally:
            _flush(c)
            current = None
    error = c.error if c.error and not c.reported else None
    c.reported = c.reported or error is not None
    out = {"write": c.out, "logs": c.logs, "error": error}
    if c.graph_version != c.graph_sent:
        c.graph_sent = c.graph_version
        out["graph"] = graph(c)
    c.out = [None] * len(c.writes)
    c.logs = []
    return json.dumps(out)


def reset() -> None:
    """End every chip's program: its shutdown callbacks run, its nodes and state go."""
    global current
    for c in chips.values():
        current = c
        try:
            for f in c.on_shutdown:
                f()
        except BaseException:  # noqa: B036 (shutting down: nothing left to tell)
            pass
        finally:
            current = None
    chips.clear()
    try:
        os.chdir("/")
    except OSError:
        pass
