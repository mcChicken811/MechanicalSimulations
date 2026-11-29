"""What block programs compile to: one node on the chip, its readings kept as they arrive, and the
blocks' events as handlers. Values are in the app's display units (°, °/s, rpm), converted here
from and to the SI units of the chip's topics."""

import math

import _linkage_host as _host
from linkage_msgs.msg import KeyEvent, WireStatus
from rclpy.node import Node
from std_msgs.msg import Float64

#: Display units of a part's fields, as factors from SI.
PART_SCALE = {"theta": 180 / math.pi, "omega": 180 / math.pi, "spin": 60 / (2 * math.pi)}
MOTOR_SCALE = {"position": 180 / math.pi, "velocity": 180 / math.pi, "effort": 1.0}


def _b(block):
    """The block about to run (a statement's prefix): an error is shown on it."""
    _host.current.block = block


class Program(Node):
    def __init__(self):
        super().__init__("blocks")
        c = self._chip
        self._state = {}
        self._connected = {name: True for name, _ in c.wires}
        self._out = {}
        self._updates = {}
        self._snaps = {}
        self._params = {}
        self._start = []
        self._started = False
        self._on_key = {}
        self._held = set()
        msg_types = {"sensor_msgs/JointState": "sensor_msgs.msg.JointState", "linkage_msgs/PidState": "linkage_msgs.msg.PidState", "linkage_msgs/BodyState": "linkage_msgs.msg.BodyState"}
        import importlib

        for t in c.reads:
            mod, cls = msg_types[t["type"]].rsplit(".", 1)
            wire = t["name"].rsplit("/", 1)[0]
            self.create_subscription(getattr(importlib.import_module(mod), cls), t["name"], lambda m, w=wire: self._got(w, m), 10)
        for t in c.writes:
            self._out[t["name"]] = self.create_publisher(Float64, t["name"], 10)
        self.create_subscription(WireStatus, "wire_status", self._wires, 10)
        self.create_subscription(KeyEvent, "/keyboard", self._key, 10)

    # ---- events ----
    def on_start(self, handler):
        self._start.append(handler)

    def every(self, seconds, handler):
        self.create_timer(seconds, handler)

    def on_update(self, wire, handler):
        self._updates.setdefault(wire, []).append(handler)

    def on_snap(self, wire, handler):
        self._snaps.setdefault(wire, []).append(handler)

    def on_key(self, key, handler):
        """`key` pressed (`'any'`: any key)."""
        self._on_key.setdefault(key, []).append(handler)

    def _key(self, msg):
        self._held = set(msg.pressed)
        if msg.down:
            for f in self._on_key.get(msg.key, []) + self._on_key.get("any", []):
                f()

    def _got(self, wire, msg):
        self._state[wire] = msg
        for f in self._updates.get(wire, []):
            f()

    def _wires(self, msg):
        """The wires' status: first at the chip's first tick (then the program starts), and when one snaps."""
        for name, ok in zip(msg.names, msg.connected):
            self._connected[name] = ok
        if not self._started:
            self._started = True
            for f in self._start:
                f()
        for name in msg.snapped:
            for f in self._snaps.get(name, []):
                f()

    # ---- what blocks read ----
    def _field(self, wire, field):
        m = self._state.get(wire)
        if m is None or not self._connected.get(wire, False):
            return math.nan
        v = getattr(m, field)
        return v[0] if isinstance(v, list) else v

    def motor(self, wire, field):
        return self._field(wire, field) * MOTOR_SCALE[field]

    def pid(self, wire, field, scale):
        return self._field(wire, field) * (1.0 if field == "output" else scale)

    def part(self, wire, field):
        return self._field(wire, field) * PART_SCALE.get(field, 1.0)

    def time(self):
        return _host.now()

    def key_held(self, key):
        return bool(self._held) if key == "any" else key in self._held

    def connected(self, wire):
        return self._connected.get(wire, False)

    def param(self, name, default):
        if name not in self._params:
            self._params[name] = self.declare_parameter(name, float(default)).value
        return self._params[name]

    # ---- what blocks do ----
    def set_motor(self, wire, torque):
        self._out[f"{wire}/command"].publish(Float64(data=float(torque)))

    def set_pid(self, wire, target, scale):
        self._out[f"{wire}/target"].publish(Float64(data=float(target) / scale))

    def say(self, *parts):
        print(*parts)
