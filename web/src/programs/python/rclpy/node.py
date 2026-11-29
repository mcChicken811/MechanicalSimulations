"""rclpy.node.Node, on a chip: its topics are the chip's (from its wires), its time simulated time."""

import math

import _linkage_host as _host

from .clock import Clock
from .logging import RcutilsLogger
from .parameter import Parameter, ParameterNotDeclaredException


class Publisher:
    """Publishes on one of the chip's topics: made by `node.create_publisher`."""

    def __init__(self, node, msg_type, topic):
        self.node, self.msg_type, self.topic_name = node, msg_type, topic
        self._destroyed = False

    def publish(self, msg):
        """Send a message on the topic: to the motor or PID controller wired to it, or to the chip's own subscribers (at once).

        Args:
            msg: a message of the publisher's type (`Float64(data=…)`); its data must be a finite number for a wire.
        """
        if not isinstance(msg, self.msg_type):
            raise TypeError(f"{self.topic_name}: publish a {self.msg_type.__name__}, not a {type(msg).__name__}")
        c = self.node._chip
        i = c.write_at.get(self.topic_name)
        if i is not None:
            v = msg.data
            if isinstance(v, bool) or not isinstance(v, (int, float)):
                raise TypeError(f"{self.topic_name}: data must be a number, not {v!r}")
            if not math.isfinite(v):
                raise ValueError(f"{self.topic_name}: data must be finite, not {v!r}")
            c.out[i] = float(v)
        for s in list(c.subscriptions(self.topic_name)):  # the chip's own subscribers get it at once
            s.callback(msg)

    def get_subscription_count(self):
        """How many read the topic: 1 for a wire, else the chip's own subscribers."""
        return 1 if self.topic_name in self.node._chip.write_at else len(list(self.node._chip.subscriptions(self.topic_name)))

    def destroy(self):
        self._destroyed = True
        self.node._chip.graph_version += 1


class Subscription:
    """A subscription to a topic: made by `node.create_subscription`."""

    def __init__(self, node, msg_type, topic, callback):
        self.node, self.msg_type, self.topic_name, self.callback = node, msg_type, topic, callback
        self._destroyed = False

    def destroy(self):
        self._destroyed = True
        self.node._chip.graph_version += 1


class Timer:
    """Runs every `n` of the chip's ticks (its period rounded to whole ticks), first `n` after it is made."""

    def __init__(self, node, period, callback, autostart=True):
        c = node._chip
        self.timer_period_ns = round(period * 1e9)
        self.callback = callback
        self.n = max(1, round(period / c.period))
        self._start = max(c.tick_no, 0)
        self._cancelled = not autostart
        self._node = node

    def _due(self, k):
        return k > self._start and (k - self._start) % self.n == 0

    def cancel(self):
        """Stop the timer (`reset` starts it again)."""
        self._cancelled = True
        self._node._chip.graph_version += 1

    def reset(self):
        """Start the timer again: it next fires a period from now."""
        self._cancelled = False
        self._node._chip.graph_version += 1
        self._start = max(self._node._chip.tick_no, 0)

    def is_canceled(self):
        """Whether the timer is stopped."""
        return self._cancelled

    def is_ready(self):
        """Whether it fires at the next tick."""
        return not self._cancelled and self._due(self._node._chip.tick_no + 1)

    def destroy(self):
        self._cancelled = True
        self._node._chip.graph_version += 1


def _unsupported(what):
    def f(self, *a, **kw):
        raise _host.ChipFault(f"{what}: a chip has topics, timers and parameters, but no services or actions")

    return f


class Node:
    """A ROS 2 node on the chip that made it."""

    def __init__(self, node_name, *, context=None, cli_args=None, namespace=None, use_global_arguments=True, enable_rosout=True, start_parameter_services=True, parameter_overrides=None, allow_undeclared_parameters=False, automatically_declare_parameters_from_overrides=False, **kw):
        self._chip = _host.chip()
        self._name = node_name
        self._pubs, self._subs, self._timers = [], [], []
        self._params = {}
        self._param_callbacks = []
        self._allow_undeclared = allow_undeclared_parameters
        self._destroyed = False
        self._logger = RcutilsLogger(node_name)
        self._clock = Clock()
        self._chip.nodes.append(self)
        self._chip.graph_version += 1
        for p in parameter_overrides or []:
            self._chip.params.setdefault(p.name, p.value)

    # ---- names ----
    def get_name(self):
        """The node's name."""
        return self._name

    def get_namespace(self):
        """The chip's namespace (`/chip_c1`)."""
        return self._chip.namespace

    def get_fully_qualified_name(self):
        """`/chip_c1/<name>`."""
        return f"{self._chip.namespace}/{self._name}"

    def _resolve(self, topic):
        if topic.startswith("~/"):
            topic = f"{self._name}/{topic[2:]}"
        ns = self._chip.namespace + "/"
        if topic.startswith(ns):
            topic = topic[len(ns):]
        return topic.strip("/") if not topic.startswith("/") else topic

    def get_topic_names_and_types(self, no_demangle=False):
        """The chip's topics, with their types: `[('/chip_c1/motor_g1/command', ['std_msgs/msg/Float64']), …]`."""
        return [(f"{self._chip.namespace}/{t['name']}", [t["type"].replace("/", "/msg/")]) for t in self._chip.manifest["topics"]]

    # ---- topics and timers ----
    def create_publisher(self, msg_type, topic, qos_profile=10, *, callback_group=None, event_callbacks=None, **kw):
        """A publisher on one of the chip's topics: what it sends goes down the wire at the tick.

        Args:
            msg_type: the message class: `Float64` for a motor's `<wire>/command` (N·m) or a PID controller's `<wire>/target`.
            topic: the topic's name under the chip: `'motor_g1/command'` (or a topic of the chip's own).
            qos_profile: a depth or a `QoSProfile`: accepted, the same for every topic.

        Returns:
            A `Publisher`: call its `publish(msg)`.
        """
        name = self._resolve(topic)
        t = self._chip.topic.get(name)
        if t and t["dir"] == "in":
            raise _host.ChipFault(f"{name} is what the chip reads ({t['type']}): it cannot publish it")
        if t and getattr(msg_type, "_type", None) != t["type"]:
            raise TypeError(f"{name} carries {t['type']}, not {getattr(msg_type, '_type', msg_type)}")
        p = Publisher(self, msg_type, name)
        self._pubs.append(p)
        self._chip.graph_version += 1
        return p

    def create_subscription(self, msg_type, topic, callback, qos_profile=10, *, callback_group=None, event_callbacks=None, raw=False, **kw):
        """Call `callback(msg)` with each message on a topic: a wire's readings arrive at each tick, before the timers.

        Args:
            msg_type: the message class: `JointState` (a motor), `PidState` (a PID controller), `BodyState` (a part), `WireStatus` (`wire_status`), `KeyEvent` (`/keyboard`).
            topic: the topic's name under the chip: `'bar_1/state'`, or `'wire_status'`; or `'/keyboard'`, the keyboard's, the same for every chip.
            callback: called with the message, as `callback(msg)`.
            qos_profile: a depth or a `QoSProfile`: accepted, the same for every topic.

        Returns:
            A `Subscription`.
        """
        name = self._resolve(topic)
        t = self._chip.topic.get(name)
        want = t["type"] if t else "linkage_msgs/WireStatus" if name == "wire_status" else None
        if want and getattr(msg_type, "_type", None) != want:
            raise TypeError(f"{name} carries {want}, not {getattr(msg_type, '_type', msg_type)}")
        if name == "keyboard" and name not in self._chip.topic:
            self._chip.log("warn", "Subscribed to keyboard, under the chip's namespace, where nothing publishes: the keyboard is /keyboard, one topic for every chip.")
        if name == "/keyboard" and getattr(msg_type, "_type", None) != "linkage_msgs/KeyEvent":
            raise TypeError(f"/keyboard carries linkage_msgs/KeyEvent, not {getattr(msg_type, '_type', msg_type)}")
        s = Subscription(self, msg_type, name, callback)
        self._subs.append(s)
        self._chip.graph_version += 1
        return s

    def create_timer(self, timer_period_sec, callback, callback_group=None, clock=None, autostart=True):
        """Call `callback()` every period, in simulated time: the period is rounded to whole ticks of the chip, and the first call is one period from now.

        Args:
            timer_period_sec: the period (s), more than 0: `0.02` is every tick at 50 Hz.
            callback: called with no arguments.
            autostart: False to start it stopped (`reset()` starts it).

        Returns:
            A `Timer`: `cancel()` stops it.
        """
        if not timer_period_sec > 0:
            raise ValueError("a timer's period must be more than 0 s")
        tm = Timer(self, float(timer_period_sec), callback, autostart)
        self._timers.append(tm)
        self._chip.graph_version += 1
        return tm

    def create_wall_timer(self, timer_period_sec, callback, callback_group=None):
        """As `create_timer`: a chip's clocks are all simulated time."""
        return self.create_timer(timer_period_sec, callback, callback_group)

    def destroy_publisher(self, p):
        """Stop using a publisher."""
        p.destroy()
        return True

    def destroy_subscription(self, s):
        """Stop a subscription."""
        s.destroy()
        return True

    def destroy_timer(self, t):
        """Stop a timer."""
        t.destroy()
        return True

    def count_publishers(self, topic):
        """How many publish on a topic: 1 for a wire the chip reads, else the chip's own publishers."""
        name = self._resolve(topic)
        t = self._chip.topic.get(name)
        return 1 if t and t["dir"] == "in" else sum(p.topic_name == name for n in self._chip.nodes for p in n._pubs)

    def count_subscribers(self, topic):
        """How many read a topic: the wire (for what the chip publishes) and the chip's own subscribers."""
        name = self._resolve(topic)
        t = self._chip.topic.get(name)
        return (1 if t and t["dir"] == "out" else 0) + len(list(self._chip.subscriptions(name)))

    create_service = _unsupported("create_service")
    create_client = _unsupported("create_client")
    create_rate = _unsupported("create_rate")
    create_guard_condition = _unsupported("create_guard_condition")

    # ---- time and logging ----
    def get_clock(self):
        """The node's clock: `get_clock().now()` is simulated time, a `Time`."""
        return self._clock

    def get_logger(self):
        """The node's logger: `get_logger().info('…')` writes a line in the chip's console."""
        return self._logger

    # ---- parameters ----
    def declare_parameter(self, name, value=None, descriptor=None, ignore_override=False):
        """Declare a parameter, settable in the chip's inspector; the value set there, in the default's type, or the default.

        Args:
            name: the parameter's name, as the inspector lists it.
            value: its default (a number, text, True/False or a list), which also sets its type.

        Returns:
            A `Parameter`: its `.value`.
        """
        given = self._chip.params.get(name)
        v = value if ignore_override or given is None else _like(given, value)
        if isinstance(value, Parameter.Type):
            v = given
        p = Parameter(name, value=v)
        self._params[name] = p
        return p

    def declare_parameters(self, namespace, parameters, ignore_override=False):
        """Declare several parameters: `[(name, default), …]`, each under `namespace.` if one is given."""
        out = []
        for entry in parameters:
            name, value = (entry[0], entry[1] if len(entry) > 1 else None) if isinstance(entry, (tuple, list)) else (entry, None)
            out.append(self.declare_parameter(f"{namespace}.{name}" if namespace else name, value, ignore_override=ignore_override))
        return out

    def has_parameter(self, name):
        """Whether a parameter is declared."""
        return name in self._params

    def get_parameter(self, name):
        """A declared parameter (its `.value`); an error if it is not declared.

        Args:
            name: the name it was declared with.
        """
        if name not in self._params:
            if self._allow_undeclared:
                return Parameter(name)
            raise ParameterNotDeclaredException(name)
        return self._params[name]

    def get_parameters(self, names):
        """Several declared parameters, in order."""
        return [self.get_parameter(n) for n in names]

    def get_parameter_or(self, name, alternative_value=None):
        """A parameter, or `alternative_value` as one if it is not declared."""
        return self._params.get(name, alternative_value if isinstance(alternative_value, Parameter) else Parameter(name, value=alternative_value))

    def set_parameters(self, parameters):
        """Set parameters (the `add_on_set_parameters_callback` callbacks may refuse each)."""
        from .parameter import SetParametersResult

        out = []
        for p in parameters:
            ok = all(getattr(f([p]), "successful", True) for f in self._param_callbacks)
            if ok:
                self._params[p.name] = p
            out.append(SetParametersResult(successful=ok))
        return out

    def add_on_set_parameters_callback(self, callback):
        """Call `callback([parameter])` before a parameter is set; it returns a `SetParametersResult`."""
        self._param_callbacks.append(callback)

    # ---- the end ----
    def destroy_node(self):
        """While loading, nothing (the node goes at Reset); in a callback, the node stops."""
        if not self._chip.loading:
            self._destroyed = True
            self._chip.graph_version += 1
        return True


def _like(given, default):
    """A parameter set in the inspector (as text, or a number) in the type of its default."""
    if default is None or isinstance(given, type(default)) and not isinstance(default, bool):
        return given
    s = str(given).strip()
    if isinstance(default, bool):
        return s.lower() in ("1", "true", "yes", "on")
    if isinstance(default, int):
        return int(float(s))
    if isinstance(default, float):
        return float(s)
    return s
