# Writing chip programs: ROS 2 in Linkage Lab

A chip is a small part you place in a drawing and wire to motors, PID controllers and sensors. Its program is a ROS 2 node written in Python with `rclpy`, the same way you would write one for a robot. Linkage Lab runs it in the browser, in step with the simulation.

This guide covers how to write one: what the chip's topics carry, how and when your code runs, what is supported, and what changes if you take the program to a real ROS 2 system.

Contents: [Quick start](#quick-start) · [The chip's topics](#the-chips-topics) · [Messages](#messages) · [How a program runs](#how-a-program-runs) · [The rclpy API](#the-rclpy-api) · [The keyboard](#the-keyboard) · [Parameters and files](#parameters-and-files) · [The graph, errors and the console](#the-graph-errors-and-the-console) · [The code editor](#the-code-editor) · [On a real ROS 2 system](#on-a-real-ros-2-system)

---

## Quick start

1. **Place a chip:** choose the chip tool (**H**) and click a bar, rack, gear, wheel, propeller or motor housing to mount it there, or empty space to mount it on the ground.
2. **Wire it:** select the chip and press **Run a wire…** in its inspector (or use the wire tool, **T**, and click the chip). Then click a motor's housing (the chip drives the motor), a PID controller's box (the chip sets its target), or a part to sense (a joint, bar, rack, gear, wheel or propeller). The chip stays chosen, so you can run several wires in a row; Esc lets it go. Each wire gives the chip one or two topics.
3. **Write the program:** press **New Python program**. You get a node already wired to the chip's topics, with a publisher for each command, a subscription for each reading and a timer at the chip's rate. **Edit program…** opens it in the chip's program window.
4. **Run it:** press Play. The first run loads Python, which takes a few seconds; later runs start at once.

The examples **Motor car driven by a chip until its wire snaps** and **Robot-arm joint swept by a chip's Python program** are complete programs to start from.

A program is an ordinary ROS 2 node. This one is for a chip wired to the motor on gear 1 and to bar 1:

```python
"""Hold the arm at 0.5 rad: a PD controller on the motor."""

import rclpy
from rclpy.node import Node
from std_msgs.msg import Float64
from linkage_msgs.msg import BodyState


class Holder(Node):
    def __init__(self):
        super().__init__('holder')
        self.cmd = self.create_publisher(Float64, 'motor_g1/command', 10)
        self.create_subscription(BodyState, 'bar_1/state', self.on_arm, 10)
        self.create_timer(0.02, self.tick)
        self.theta, self.omega = 0.0, 0.0

    def on_arm(self, msg: BodyState):
        self.theta, self.omega = msg.theta, msg.omega

    def tick(self):
        self.cmd.publish(Float64(data=-3.0 * (self.theta - 0.5) - 0.3 * self.omega))  # N·m


def main():
    rclpy.init()
    rclpy.spin(Holder())


if __name__ == '__main__':
    main()
```

---

## The chip's topics

Each chip is a ROS 2 namespace (`/chip_c1` for chip C1), and its wires are its topics. A topic's name starts with its wire's name: `motor_g1` for the motor on gear 1, `pid_g2` for a PID controller, `bar_3`, `joint_a`, `wheel_w1`, `propeller_p1` or `gear_g4` for a sensed part. A second wire to the same thing gets `_2`. You can rename a wire in its inspector. The inspector lists the chip's wires, and the code editor suggests the topic names when you type a string.

| Wire to | Topic | Type | Direction | What it carries (SI units) |
|---|---|---|---|---|
| a motor | `<wire>/command` | `std_msgs/Float64` | the chip publishes | Torque (N·m), anticlockwise positive, held until the next command and clamped to ± the motor's torque. Like a voltage on a DC motor, it sets both the push and the top speed. |
| a motor | `<wire>/state` | `sensor_msgs/JointState` | the chip reads | The gear's turn in its housing (rad), its rate (rad/s), the torque applied (N·m) |
| a PID controller | `<wire>/target` | `std_msgs/Float64` | the chip publishes | The target, in the sensed quantity's unit (m, rad, m/s, rad/s) |
| a PID controller | `<wire>/state` | `linkage_msgs/PidState` | the chip reads | Measurement, target, error, output torque |
| a part | `<wire>/state` | `linkage_msgs/BodyState` | the chip reads | x, y (m), θ (rad), ẋ, ẏ (m/s), ω (rad/s), and spin (rad/s) for a propeller |
| (any) | `wire_status` | `linkage_msgs/WireStatus` | the chip reads | Which wires are connected: sent at the first tick, and when one snaps |
| (the page) | `/keyboard` | `linkage_msgs/KeyEvent` | the chip reads | Keys pressed and released on the page (see [The keyboard](#the-keyboard)) |

- **Readings arrive at every tick.** A sensor on a joint has no angle or turn rate, so `theta` and `omega` are NaN. Only a propeller has `spin`.
- **Wires snap.** A wire stretched past its length breaks for the rest of the run. A snapped motor wire drops the motor to zero torque, and a snapped PID wire leaves the controller on its last target. A snapped sensor wire stops its messages. The program is told through `wire_status`.
- **Topics of your own** (any name that is not a wire's) are delivered at once to the chip's own subscribers, so several nodes on one chip can talk to each other.

## Messages

Fields are plain Python values. Build a message with keyword arguments (`Float64(data=1.5)`); a field the message does not have is an error, as in ROS. The messages a chip reads have a `header`, whose `stamp` is the simulated time of the reading.

| Message | Fields |
|---|---|
| `std_msgs.msg.Float64` | `data: float` |
| `sensor_msgs.msg.JointState` | `name: list[str]` (`['motor_g1']`), `position`, `velocity`, `effort: list[float]`: one joint, so each list holds one value (`msg.velocity[0]`) |
| `linkage_msgs.msg.BodyState` | `x`, `y`, `theta`, `vx`, `vy`, `omega`, `spin: float` (NaN where the part has none) |
| `linkage_msgs.msg.PidState` | `measurement`, `target`, `error` (target − measurement), `output` (N·m): `float` |
| `linkage_msgs.msg.WireStatus` | `names: list[str]` (the chip's wires, in order), `connected: list[bool]`, `snapped: list[str]` (those that snapped at this tick) |
| `linkage_msgs.msg.KeyEvent` | `key: str`, `code: str`, `down: bool`, `pressed: list[str]` |

`std_msgs` also has `Float32`, `Int32`, `Int64`, `Bool`, `String`, `Empty` and `Header`, for topics of your own. `builtin_interfaces` has `Time` and `Duration`.

## How a program runs

```mermaid
flowchart LR
  sim["the simulation"] -- "waits at each tick" --> chip["the chip"]
  chip -- "readings on its topics<br/>(sensors, wire_status, /keyboard)" --> node["your node:<br/>subscriptions, timers"]
  node -- "commands published<br/>(motors, PID targets)" --> chip
  chip -- "held until the next tick" --> sim
```

- **Loading:** at Play, the script runs once, as `__main__`. `rclpy.spin(node)` registers the node and ends the script there; from then on the chip calls the node's callbacks. Code after `spin` does not run. To do something at Reset, register it with `rclpy.get_default_context().on_shutdown(f)`.
- **Ticks:** callbacks run only at the chip's ticks, every 1/rate of simulated time. Set the rate in the chip's inspector (1–1000 Hz, 100 by default).
- **Order within a tick:**
  1. subscriptions get the readings taken at that moment;
  2. `wire_status`;
  3. key events;
  4. timers that are due.

  What the callbacks publish then drives the motors and controllers until the next tick.
- **Timers** are rounded to whole ticks of the chip. A timer first fires one period after it is made, not at once.
- **In step with the simulation:** the simulation never steps past a tick until the chip has answered it, so a program sees the same thing at the same moment on every run, however fast the computer is. If the programs take longer than real time allows, the run goes in slow motion, and the status bar says so (`chips: 0.6× real time`).
- **Time:** `node.get_clock().now()` is simulated time, and so are `time.time()`, `time.monotonic()` and `time.perf_counter()`. `time.sleep()` is an error: a callback must return, not wait. Use a timer instead.
- **Repeatable:** `random` is seeded for each run, so the same design gives the same run.
- **Time limits:** a tick must answer within 50 ms, and loading within 5 s, or Python is stopped (a loop that never ends) and the run pauses.
- **Pause, Step, Reset:** paused, no ticks happen. Reset ends the programs and clears their state. Edits to a program apply at the next Play.
- **Packages:** Python's standard library, and the packages Pyodide provides (NumPy, SciPy and others), loaded when a program imports them. Once they are loaded, the network is taken away: a program cannot reach the network, the page or its storage.

## The rclpy API

The chip's `rclpy` implements what a node on a chip needs, with ROS 2's names and arguments:

| | Supported |
|---|---|
| `rclpy` | `init`, `ok`, `spin`, `spin_once`, `shutdown`, `create_node`, `get_default_context` |
| `Node` | `create_publisher`, `create_subscription`, `create_timer` (and `create_wall_timer`), `get_clock`, `get_logger`, `get_name`, `get_namespace`, `declare_parameter(s)`, `get_parameter(s)`, `has_parameter`, `set_parameters`, `add_on_set_parameters_callback`, `count_publishers`, `count_subscribers`, `get_topic_names_and_types`, `destroy_node` |
| Publisher, timer | `publish(msg)`; `cancel()`, `reset()`, `is_canceled()` |
| Clock and time | `Clock.now()`, `rclpy.time.Time` and `rclpy.duration.Duration` (with their arithmetic, `to_msg`, `from_msg`) |
| Logger | `debug` (hidden by default), `info`, `warn`, `error`, `fatal`, `set_level`, `get_child` |
| Accepted, same behaviour for every topic | QoS profiles and depths, callback groups, executors (a chip runs its callbacks one at a time) |

**Not supported:** services, clients, actions and `create_rate`. Each raises an error naming itself. `spin_until_future_complete`, `time.sleep()` and `input()` also raise errors. Only `std_msgs`, `sensor_msgs`, `linkage_msgs` and `builtin_interfaces` messages exist.

## The keyboard

The page plays the part a ROS teleop node plays on a robot. Keys pressed on it are published on `/keyboard`, one topic for every chip. Note the leading slash: `keyboard` without it would be a topic under the chip's own namespace, where nothing publishes.

```python
"""Drive the car from the keyboard: ↑ forward, ↓ back, neither: coast.
For the example *Motor car driven by a chip until its wire snaps* (its wire is short on purpose:
lengthen it in the wire's inspector to drive further)."""

import rclpy
from rclpy.node import Node
from std_msgs.msg import Float64
from linkage_msgs.msg import KeyEvent


class Teleop(Node):
    def __init__(self):
        super().__init__('teleop')
        self.torque = self.declare_parameter('torque', 2.0).value  # N·m
        self.cmd = self.create_publisher(Float64, 'motor_g1/command', 10)
        self.create_subscription(KeyEvent, '/keyboard', self.on_key, 10)

    def on_key(self, msg: KeyEvent):
        forward = 'ArrowUp' in msg.pressed
        back = 'ArrowDown' in msg.pressed
        # positive torque turns anticlockwise; this car goes forward clockwise
        self.cmd.publish(Float64(data=self.torque * (back - forward)))


rclpy.init()
rclpy.spin(Teleop())
```

- **One message per press and per release,** in order, at the chip's next tick. The keyboard's auto-repeat is left out.
- **`key`** is the key as typed: letters in lower case whether or not Shift is down (`'w'`), `'space'`, `'ArrowUp'`, `'Enter'`, `'Shift'`. **`code`** is the physical key, whatever the keyboard layout (`'KeyW'`). A release is named as its key was when pressed. **`pressed`** lists the keys held after this event.
- **When the keys go to the chips:** while a run is going and a chip's program subscribes to `'/keyboard'` (or uses a key block), and the drawing has the keys. The status bar then says *keys go to the chips*, and the app's shortcuts need Option (Alt on Windows): Option+Space pauses, Option+R resets. Paused, Space resumes as usual. Keys typed in a field or the program editor stay there, and Ctrl/⌘ shortcuts stay the app's.
- **A key held when the page loses the keyboard** (another window takes it) is released to the chips, so a program never sees a key stuck down.
- **Not recorded:** a run driven from the keyboard does not repeat exactly.

## Parameters and files

- **Parameters:** `self.declare_parameter('gain', 3.0).value` gives the value set in the chip's inspector, or the default if none is set. The inspector lists the parameters it finds in the program, so you can set them before the first run. A value is read in the type of its default: a whole number, a number, text, or True/False.
- **Files:** attach data or weights with **Attach files…** in the chip's inspector. The program runs in its chip's folder, so `open('weights.csv')` works. `linkage.attachment('weights.csv')` gives the file's bytes, and `linkage.attachment_path(name)` gives its path.

## The graph, errors and the console

- **The ROS graph:** while the run goes, the chip's inspector (click the chip) draws its nodes (ovals, with their timers) and topics (boxes), with arrows from each publisher to its topic and from each topic to its subscribers, as `rqt_graph` does. Each wire's topic says what it comes from or goes to on the machine; a snapped wire's is drawn broken. It changes as the program makes or ends nodes, publishers, subscriptions and timers.
- `print()` and the node's logger write to the chip's console, shown in its inspector and in its program window. Lines from `stderr` show as warnings.
- An uncaught exception stops the chip's program; the rest of the run goes on. The chip's light turns red, its wires go dead as if snapped, the console shows the traceback, and the program window marks the line. A crash while loading is reported at the chip's first tick.
- `rclpy.spin` called inside a callback, or a message of the wrong type for a wire (`Float64` on `bar_1/state`), is reported the same way, with what to do instead.

## The code editor

The program window's editor helps the way VS Code does, using Jedi, which reads the program without running it:

- **Suggestions** of names, methods and message fields, each with its signature and docs beside the list. In a string, it suggests the chip's topic names.
- **Signature help:** typing `(` or `,` in a call shows the signature, the parameter you are on in bold with its description, and the docstring. Ctrl/⌘+Shift+Space shows it again.
- **Hover:** rest the mouse on a name to see what it is (`theta: float`) and its docs.

Annotate a callback's message (`def on_arm(self, msg: BodyState):`) so the editor knows its fields. Your own functions get their docs from their docstring, or from a `#` comment just above the `def`. Ctrl/⌘+S saves; so do clicking out of the window and closing it.

---

## On a real ROS 2 system

The program's code is ROS 2's: the same imports, classes and calls run on a robot. What differs is around it.

**What carries over unchanged:** the node, its publishers, subscriptions, timers, logger and parameters; `std_msgs` and `sensor_msgs`; topic names, which are relative to the node's namespace. Run the node in the chip's namespace so its topics keep their names:

```
ros2 run my_package holder --ros-args -r __ns:=/chip_c1
```

**`linkage_msgs` has to exist.** It is Linkage Lab's own message package. On a robot, create an interface package named `linkage_msgs` with these files in `msg/`, and the program's imports work as they are:

```
# BodyState.msg: a part's state in the plane (SI units); NaN where the part has none
std_msgs/Header header
float64 x        # m
float64 y        # m
float64 theta    # rad, anticlockwise
float64 vx       # m/s
float64 vy       # m/s
float64 omega    # rad/s, anticlockwise
float64 spin     # rad/s, propellers
```

```
# PidState.msg: a PID controller's state, in its quantity's SI unit
std_msgs/Header header
float64 measurement
float64 target
float64 error    # target - measurement
float64 output   # N·m
```

```
# WireStatus.msg: which of the chip's wires are connected
std_msgs/Header header
string[] names
bool[] connected
string[] snapped
```

```
# KeyEvent.msg: a key pressed or released
std_msgs/Header header
string key       # 'w', 'space', 'ArrowUp'
string code      # the physical key: 'KeyW'
bool down        # pressed (true) or released (false)
string[] pressed # the keys held after this event
```

**Something has to publish what the app publishes.** On a robot, the readings come from your hardware drivers (a motor controller publishing `JointState`, a state estimator for `BodyState`). `/keyboard` needs a small node that reads the keyboard and publishes `KeyEvent`. A terminal does not report key releases, so use a library that does. Commands on `<wire>/command` go to whatever drives the motor (for example a ros2_control effort controller).

**Behaviour that differs:**

| | On a chip | On a robot |
|---|---|---|
| When callbacks run | At the chip's ticks, in a fixed order, in simulated time | As messages arrive, in real time |
| Code after `spin` | Does not run (use `on_shutdown`) | Runs when `spin` returns |
| `time.sleep` | An error | Allowed (but blocks the executor) |
| Services and actions | Not supported | Supported |
| Parameters | Set in the chip's inspector | Set by launch files or `ros2 param set` |
| QoS | Accepted; every message arrives | Matters: best-effort messages can be dropped |

Trained policies (from Linkage Lab's training) can also run on a chip; see the [training guide](training-guide.md). How the chips are built is in the [programmable chips plan](programmable-chips-plan.md).
