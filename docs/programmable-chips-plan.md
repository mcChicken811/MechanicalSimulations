# Programmable chips: plan

*Plan, 28 November 2026. **Phases C1 (chips and wires), C2 (the run without Python), C3 (Python, uploaded), C4 (the code editor) and C5 (the block editor) done 29 November**; trained policies run on chips too (training plan T4, in TypeScript rather than Pyodide). See [As built](#as-built) for where the building changed the plan. Where the building changed a sketch below, the text says so. It covers tier 1: chips whose programs run inside the app, written in Python against a ROS 2-style API. The [training plan](training-plan.md) builds on it; the [roadmap](#roadmap-chips-then-training) gives the order of both. A bridge to a real ROS 2 system (tier 2) is left for later, and the design keeps room for it.*

How to add a **chip**: a massless part fixed on any rigid body (or on the ground) that runs a program. Wires connect it to motors, PID controllers and sensors. A wire stretched past its length snaps, and from then on nothing passes along it. Programs are written against a ROS 2-style API (`rclpy`'s nodes, topics and timers) and run in the browser in Python, in step with the simulation. They come in three kinds: a **Python program**, uploaded first and then written in an editor in the app; a **block program**, built from Scratch-style blocks and compiled to Python in the background; and, from the training plan, a **policy program**, a trained network.

Contents: [What the user gets](#what-the-user-gets) · [Scope](#scope) · [Principles](#principles) · [Overview](#overview) · [The design data](#the-design-data) · [The chip's API](#the-chips-api) · [Running in step](#running-in-step) · [Wires and breaking](#wires-and-breaking) · [Python in the browser](#python-in-the-browser) · [The editors](#the-editors) · [Modules](#modules) · [Interfaces](#interfaces) · [Testing](#testing) · [Phases](#phases) · [Roadmap: chips, then training](#roadmap-chips-then-training) · [Risks](#risks) · [Decisions needed](#decisions-needed)

## What the user gets

- **Placing a chip:** the Chip tool (H) puts a chip on a bar, rack, gear, wheel, propeller, motor housing, or on the ground. It moves rigidly with that body, has no mass, and changes nothing in the equations of motion.
- **Wiring it:** the Wire tool (T) runs a wire from a chip to:
  - a **motor**, which the chip then drives (in place of a lever);
  - a **PID controller**, whose target the chip then sets (in place of the controller's lever);
  - a **part**, which the chip then senses: a joint, bar, rack, gear, wheel or propeller, read as the same quantities a PID sensor reads.
- **Wire length:** each wire has a length (5 m by default). Wires are drawn sagging while slack and tighten as the distance grows. If the run stretches one past its length, it snaps for the rest of the run, as a bar breaks: commands no longer reach the motor or controller, and readings no longer reach the chip. Reset puts it back.
- **Programs:** the chip's inspector holds its program.
  - **Python:** upload a `.py` file (phase C3), or write one in the code editor (phase C4).
  - **Blocks:** build one in the block editor (phase C5). It is a program type of its own, compiled to Python behind the scenes. It is never turned into editable Python.
  - **Policy:** a network trained as the [training plan](training-plan.md) describes, loaded onto the chip (phase T4).
- **Running:** Play starts every chip's program, Pause pauses it, and Reset stops it. Program time is simulated time, so a run with chips is repeatable: the same design always gives the same motion.
- **Seeing what it does:** each chip has a console in its inspector (`print` and the node's logger), a status light on the drawing (idle, running, crashed), and its errors in the message bar with the line, or for blocks the block, where they happened.

## Scope

| In | Out (for now) |
|---|---|
| Chips on any rigid body or the ground; wires to motors, PID controllers and parts; wires that snap | Wireless links; wires with mass or forces |
| A ROS 2-style Python API: nodes, publishers, subscriptions, timers, the clock, the logger, parameters | Services, actions, and the ROS 2 graph tools (`ros2 topic`); talking to real ROS 2 (tier 2) |
| Uploading and downloading `.py` files; a code editor in the app; files attached to a program (data, weights) | Several source files per chip; `pip` packages beyond those Pyodide ships |
| Block programs compiled to Python in the background | Turning block programs into Python for editing, or Python into blocks |
| Policy programs (trained networks), from the training plan | Training on the chip itself |
| Python running inside the browser (Pyodide) | Running the user's Python outside the browser |

## Principles

1. **The design stays plain data.** A chip, its wires and its program are JSON in the `Design`, saved, copied, undone and brought up to date like every other part. Behaviour lives in objects that act on that data (`ChipProgram`, `ChipIO`, `WireMonitor`), as the [refactoring](refactoring-proposal.md#what-to-keep) set out.
2. **Programs never touch the simulator.** A program sees messages on topics and nothing else. `ChipIO` turns the simulator's state into messages and the program's commands into motor torques and PID targets. The Python side cannot reach the app's objects, and the app does not depend on Python being there.
3. **One interface for every runtime.** `ChipRuntime` is all a run knows about how programs execute. Python in a worker implements it now, a TypeScript fake for tests, the training engines' agent link later, and a ROS 2 bridge after that. Nothing outside `src/programs/` knows about Pyodide or workers.
4. **One interface for every program kind.** `ChipProgram.compile()` gives Python source with a map back to lines or blocks. The runtime never knows whether a program was written, built from blocks, or trained.
5. **The run does not know about chips.** `SimulationSession` gains a general `StepGate`: a point in simulated time it may not step past until the gate lets it. The simulator, its force elements and the integrators do not change.
6. **Built to run without the page.** Setting up a run (`RunCore`) and running the chips' ticks (`ChipBank`) are DOM-free classes in `mechanics/`, used by the app and, unchanged, by the training engines. A controller trained headless sees exactly the messages it will see on a chip.
7. **The manifest is a contract.** A chip's manifest (its topics, their fields and their order) is versioned. Programs, the training spec and trained policies all name it, and it changes only with a new version.
8. **Shared code is shared, not copied.** Sensor reading moves out of `Controllers` into a `Sensors` class used by the PID controllers and the chips alike, so a quantity means the same in both. Building the PID controllers' specs moves out of `tools/` so a headless run can do it.
9. **The existing rules hold:** one job per class, dependencies through the constructor as a `<Class>App` interface, no garbage in hot loops, [code style](code-style.md), and a journal entry plus a documentation update with every change.

## Overview

```mermaid
flowchart TB
  main["<b>main.ts</b>"]

  subgraph PANELS["panels/"]
    csec["inspector/ChipSection ·<br/>WireSection"]
    ped["program/ProgramPanel<br/>CodeEditorView · BlockEditorView"]
  end

  subgraph TOOLS["tools/"]
    ctool["ChipTool · WireTool"]
  end

  subgraph APP["app/"]
    session["SimulationSession<br/>+ StepGate"]
    chips["ChipSession<br/>the page's side: status,<br/>events, messages"]
  end

  subgraph PROG["programs/ (no DOM, a Worker at most)"]
    prog["ChipProgram<br/>Python · Blocks · Policy"]
    rt["ChipRuntime<br/>interface"]
    py["PyodideRuntime"]
    worker["chip worker<br/>Pyodide + rclpy stand-in"]
    fake["FakeRuntime (tests)"]
    bc["blocks/BlockCompiler"]
  end

  subgraph MECH["mechanics/ (no DOM)"]
    model["model: DChip · DWire · DProgram"]
    run["run/RunCore<br/>a run's setup, reset"]
    bank["chips/ChipBank<br/>a StepGate: ticks"]
    mchips["chips/<br/>anchors · WireMonitor ·<br/>ChipIO · topics"]
    sensors["simulate/Sensors<br/>(from Controllers)"]
    sim["Simulator (unchanged)"]
  end

  main --> APP
  main --> TOOLS
  main --> PANELS
  session --> run
  session -. gate .-> bank
  chips --> bank
  bank --> rt
  bank --> mchips
  chips --> prog
  py -. implements .-> rt
  fake -. implements .-> rt
  py --> worker
  prog --> bc
  mchips --> sensors
  run --> sim
  mchips --> sim
  sensors --> sim
  TOOLS --> model
  PANELS --> chips
  ped --> prog
```

- **`RunCore`** builds a run from a design and plain settings: the simulator, its settings, initial rates, controllers and ground; and it resets one to its start. `SimulationSession` uses it for starting, rebuilding and breaking, which today each repeat that setup.
- **`ChipBank`** is the chips during a run with no page: the tick schedule, `ChipIO`, `WireMonitor` and the runtime. It is the `StepGate`. **`ChipSession`** is the page's side of it: it makes the `ChipBank`, compiles the programs, and turns its events into messages, sounds and the status lights.

**Layers,** added to the table in [code-structure.md](code-structure.md#layers):

| Layer | Folders | Knows about | Never imports |
|---|---|---|---|
| Programs | `programs/` | `mechanics/` (types, topics) | `app/`, `tools/`, `panels/`, `render/`; the DOM (a `Worker` only) |

## The design data

```ts
interface Design {
  // … as now
  chips?: DChip[];
  wires?: DWire[];
}

/** A massless chip fixed on a body (or the ground) that runs a program. */
interface DChip {
  id: number;
  /** The body it is fixed on: a bar or rack, a gear, wheel or propeller, a motor housing; null for the ground. */
  on: DBodyRef | null;
  /** Where on it (m): along a bar from joint a and to its left; from a gear's centre in its drawn frame; world x, y on the ground. */
  at: [number, number];
  /** How often its program runs (Hz); rounded to whole steps of the integrator. */
  rateHz: number;
  program: DProgram | null;
}

type DProgram = (
  | { kind: 'python'; source: string; fileName?: string }
  | { kind: 'blocks'; workspace: unknown }   // Blockly's JSON; its Python is never saved
  | { kind: 'policy'; policy: string }       // the attachment holding policy.json (phase T4)
) & {
  /** Files the program reads (data, weights), base64; readable by name from Python. */
  attachments?: { name: string; data: string }[];
};

/** A wire from a chip to what it drives or senses. */
interface DWire {
  id: number;
  chip: number;
  to:
    | { kind: 'motor'; gear: number }                                     // the chip drives the motor
    | { kind: 'pid'; gear: number }                                       // the chip sets the controller's target
    | { kind: 'sensor'; body: DSensor['body']; at: [number, number] };   // the chip reads the part
  /** Longest it stretches before it snaps (m). */
  length: number;
  /** Its name in the chip's topics; defaults to what it reaches, such as `motor_g3`. */
  name?: string;
}
```

- **Who drives a motor.** A motor has one driver: a lever, a PID controller or a chip. Wiring a motor that has a lever replaces the lever, as one undo step, with a message. A motor with a PID controller takes a wire to the controller instead. A motor can take only one chip's wire.
- **Bringing designs up to date.** `normaliseDesign` adds empty `chips` and `wires` and drops wires whose ends are gone. Older versions of the app opening a newer file ignore what they don't know.
- **Copying, deleting, breaking.** `fragment.ts` copies chips with their body, and wires whose two ends are both copied (as constraints are copied now). Deleting a body deletes the chips on it and the wires to it. When a bar breaks, `fracture.ts` moves each chip and sensor-wire end to the piece it sits on, as it does pinned joints.
- **Undo.** Chip and wire edits are undo steps like any other. Program text joins the undo history when the editor commits it (closing, Ctrl/⌘+S, leaving the editor), not at every key press.
- **Attachments and storage.** Designs are kept in the browser's storage, which holds a few MB. Small attachments (a network of tens of thousands of weights is about 100 KB in base64) fit; larger ones are saved in design files, and the gallery says when a project is too big for it.

## The chip's API

Each chip is a ROS 2 namespace, `/chip_c1`. Its wires appear as topics under it:

| Wire to | Topic | Type | Direction | Meaning (SI units, as ROS uses) |
|---|---|---|---|---|
| a motor | `<wire>/command` | `std_msgs/Float64` | the chip publishes | torque in N·m, held until the next command, clamped to ± the motor's torque |
| a motor | `<wire>/state` | `sensor_msgs/JointState` | the chip subscribes | the gear's turn in its housing (rad), its rate (rad/s), the torque applied (N·m) |
| a PID controller | `<wire>/target` | `std_msgs/Float64` | the chip publishes | the target, in the quantity's SI unit (m, rad, m/s, rad/s) |
| a PID controller | `<wire>/state` | `linkage_msgs/PidState` | the chip subscribes | measurement, target, error, output torque |
| a part | `<wire>/state` | `linkage_msgs/BodyState` | the chip subscribes | x, y (m), θ (rad), ẋ, ẏ (m/s), ω (rad/s), and spin (rad/s) for propellers |
| (any) | `wire_status` | `linkage_msgs/WireStatus` | the chip subscribes | which wires are connected; sent when one snaps |
| (the page) | `/keyboard` | `linkage_msgs/KeyEvent` | the chip subscribes (one topic for every chip) | a key pressed or released: its name, physical key, down or up, and the keys held *(added after C5)* |

- **Why a custom message for parts:** ROS's standard pose and twist messages are 3D (a quaternion for the angle). A planar state is clearer as its own message. Motors use `JointState` as `ros2_control` does for an effort-driven joint, so the code looks familiar.
- **A motor command** works like a lever at the same torque: `b = |τ_max| / Ω` stays fixed, so the command sets both the push and the top speed, as a voltage does in a DC motor.
- **The manifest** lists a chip's topics in wire order, each message's fields in a fixed order, with a version number. Training specs and policies refer to topics and fields by name, and check them against it.

**The `rclpy` stand-in.** A small Python package bundled with the app provides `rclpy.init`, `spin`, `spin_once`, `shutdown`, `Node` (`create_publisher`, `create_subscription`, `create_timer`, `get_clock`, `get_logger`, `declare_parameter`, `get_parameter`, `destroy_node`), `Time` and `Duration`, plus the message classes above, and `linkage.attachment(name)` for a program's files. Anything else raises an error naming what the chip does not support. Scripts written the usual way run unchanged:

```python
import rclpy
from rclpy.node import Node
from std_msgs.msg import Float64
from linkage_msgs.msg import BodyState

class Holder(Node):
    def __init__(self):
        super().__init__('holder')
        self.cmd = self.create_publisher(Float64, 'motor_g3/command', 10)
        self.create_subscription(BodyState, 'bar_2/state', self.on_arm, 10)
        self.create_timer(0.01, self.tick)
        self.theta = 0.0

    def on_arm(self, msg):
        self.theta = msg.theta

    def tick(self):
        self.cmd.publish(Float64(data=-3.0 * (self.theta - 0.5)))

def main():
    rclpy.init()
    node = Holder()
    rclpy.spin(node)
    node.destroy_node()
    rclpy.shutdown()

if __name__ == '__main__':
    main()
```

**How it runs:**
- **Loading:** the script runs once at Play, with `__name__ == '__main__'`. `rclpy.spin` registers the node and ends the script there, by raising an exception derived from `BaseException`, so `except Exception` does not catch it. Code after `spin` runs only at Reset, as it would at shutdown on a robot. `destroy_node` and `shutdown` called while loading wait until then.
- **Ticks:** callbacks run only at the chip's ticks, every 1/`rateHz` of simulated time. Timer periods are rounded to whole ticks.
- **Time:** `get_clock().now()` is simulated time. `time.time()` and `time.monotonic()` are patched to give it too. `time.sleep` raises an error: a callback must return, not wait.
- **Repeatable runs:** `random` is seeded per run and Python's hash seed is fixed, so the same design gives the same run.
- **Parameters:** `declare_parameter` values can be set in the chip's inspector. They give a way to tune a program without editing it.

## Running in step

The simulator steps in bursts: each frame it runs the whole steps of real time owed since the last (about 16 at 60 Hz, [SimulationSession.advance](../web/src/app/SimulationSession.ts)). A program left to run beside it would see time jump and act late by different amounts each run. So the run never steps past a chip's tick until the chip has answered it.

```mermaid
sequenceDiagram
  participant L as FrameLoop
  participant S as SimulationSession
  participant B as ChipBank (StepGate)
  participant R as PyodideRuntime
  participant W as chip worker (Python)

  L->>S: advance(dt)
  S->>S: step until the next gate t_k
  S->>B: pass(sim) at t_k
  B->>B: WireMonitor.check, ChipIO.read: state at t_k → messages
  B->>R: tick(inputs)
  R->>W: postMessage(inputs)
  Note over S: no steps past t_k meanwhile; frames keep drawing
  W->>W: subscription callbacks, then timers due at t_k
  W-->>R: commands, logs, errors
  R-->>B: TickResult
  B->>B: ChipIO.apply: torques and targets, held until t_k+1
  B-->>S: resolved
  S->>S: carries on stepping what the frame owed
```

- **The gate.** `SimulationSession.advance` asks the gate for its next time and steps up to it. At the gate it calls `pass(sim)`. A synchronous answer (the fake runtime, a training engine) lets it carry on at once. A promise (the worker) stops stepping until it resolves, and stepping then resumes in the reply's callback with what the frame still owes. The 0.1 s cap on catching up stays.
- **The same gate without the page.** A training engine steps `RunCore`'s simulator to `ChipBank`'s next gate, hands the observations to the agent, and applies its action through the same `ChipIO`. An environment step is a chip tick.
- **Cost.** A worker round trip from a page opened from disk is 12 µs in Chrome and 33 µs in WebKit (journal, 28 Nov), plus the Python callbacks themselves. At 100 Hz that is about two ticks a frame.
- **Too slow for real time.** If the programs take longer than real time allows, the run goes in slow motion, and the status bar says so ("chips: 0.6× real time") rather than dropping time.
- **Order within a tick:** read the state at t_k, deliver the messages, run the subscription callbacks and then the timers due, collect the commands, and apply them from t_k until t_k+1 (a zero-order hold). Commands take effect with no delay in simulated time. A one-tick compute delay could be added as a setting later, for realism.
- **Across a rebuild or a break.** When the session builds a new simulator (a setting changed, or a bar broke), `ChipBank.rebind` points `ChipIO` at the new one. The programs, their state and the broken wires carry on.
- **Pause, Step, Reset.** Paused, no ticks happen. Step runs the ticks inside one frame. Reset ends the programs (running whatever follows `spin`) and clears their state. The interpreter stays loaded, so the next Play is quick.

## Wires and breaking

- **Each step,** `WireMonitor` measures every intact wire, from the chip's anchor to the end's anchor (the motor's axle, the controller's motor, or the sensed point), using the positions the simulator already computes. Past its length the wire snaps. That is a few square roots per step, and nothing at all for a design without chips.
- **When a wire snaps:**
  - **Motor:** goes to zero torque (see [decisions](#decisions-needed)).
  - **PID controller:** keeps the last target it was given.
  - **Sensor:** its topic stops receiving messages.
  - **The program** gets a `wire_status` message. The message bar says which wire snapped, and a snap sound plays. The wire stays broken until Reset.
- **A crashed program** (an uncaught exception) is treated as if all its wires snapped, for what it drives. The chip's light turns red and its console shows the traceback.
- **Drawing:** a wire is a curve that sags in proportion to its slack, drawn heavier as it nears its length. A snapped wire shows two short dangling ends. In the blueprint and pencil styles, tension shows only by the curve and the line weight, like everything else.

## As built

Where phases C1–C3 changed the plan below:

- **Loading Python** (decision 1): the build puts Pyodide's core (and Blockly's scripts) in `dist/vendor/` beside the page, used when the page is served; a page opened from disk cannot read files beside it from a worker, so it loads them from the CDN (jsDelivr), as does a build without them. Packages programs import (NumPy) always come from the CDN. `vendor/` is not in git (15 MB).
- **The worker is a classic one without `importScripts`.** Pyodide 314 refuses classic workers (it checks for `importScripts`), and a module worker made from a blob fails on a page opened from disk (an opaque origin), in Chromium and WebKit alike. A classic worker that deletes `importScripts` and loads Pyodide with `import()` works in both, from disk and served. (Cross-origin scripts' errors are reported only as "failed to load", which hid Pyodide's own message.)
- **Code after `spin` does not run at Reset.** `spin` ends the script with an exception, and Python cannot resume a frame it has left; Reset runs the context's shutdown callbacks instead (`get_default_context().on_shutdown`). `destroy_node` and `shutdown` called while loading do nothing, so the usual `try: spin … finally: destroy_node()` keeps the node.
- **Errors** are told at the chip's next tick, a loading error at its first: a runtime's `load` cannot fail for one chip alone.
- **Readings and commands** cross into Python as JSON lists (about 4 µs a call), the readings as floats, NaN as null.
- **Parameters** shown in the inspector are found in the source (`declare_parameter('name', default)`), so they can be set before the program first runs; their values are kept as text in the program (`DProgram.parameters`) and read in each default's type.
- **Asking before running** (decision 8) uses fingerprints of the programs this browser has run (`ProgramTrust`), so the gallery and the drawing kept in the browser need no marking: programs written, uploaded, opened from the examples or agreed to are trusted.
- **Topics outside the chip's wires** are delivered at once to the chip's own subscribers, so nodes on one chip can talk.
- **The network** is taken away by deleting `fetch`, `XMLHttpRequest`, `WebSocket`, `EventSource`, `WebTransport`, `Worker` and `caches` from the worker's global and its prototypes, after Pyodide and the programs' packages load. JavaScript reached through Pyodide's `js` module could still use `import()`, which cannot be removed; the worker has no access to the page or its storage either way.
- **Tests** run the stand-in on Pyodide in Node (Vitest), and the worker in Chromium (Playwright), Pyodide served from `node_modules`.
- **Program windows, not one panel:** each chip's program opens in a window of its own placed in the drawing (a `CanvasPanel`, as the graphs are since: see [code-structure.md](code-structure.md#panels-in-the-drawing)) (its corner a point of the world, repositioned every frame), with a pointer to its chip; a click on its title bar collapses it to the program's name. It scales with the zoom, relative to the zoom it was opened at, open or collapsed; drawn below 0.6× it shows only the program's name, and below 0.25× nothing, so no text shrinks out of reading. CodeMirror (6.44) takes the pointer right inside a CSS-scaled window; Blockly does not, so its element undoes the window's scale and Blockly is zoomed by it instead.
- **The keyboard, as ROS does it:** in ROS a teleop node reads the keyboard (only its terminal's) and publishes on a topic any node may subscribe to. The page plays that node: `/keyboard`, outside the chips' namespaces, so every chip that subscribes has the same keys. Events, not polled state: each press and release is queued and given at the chip's next tick (Python runs only at ticks, in simulated time), so a run stays in step whatever the speed; the keys held come with each event. While a program listens, the app's shortcuts take Option (Alt), matched by the physical key, since Option changes the character a Mac key types. Key presses are not recorded, so a run driven from the keyboard does not repeat exactly.
- **The ROS graph in the inspector:** the Python host counts changes to a chip's nodes, publishers, subscriptions and timers, and sends the graph with a tick when it has changed (the first tick always), so a steady program costs nothing; the chip session keeps it, and builds a policy's (one node) itself. `panels/inspector/rosGraph.ts` lays it out in layers, as `rqt_graph` draws it, in SVG.
- **Python help from Jedi, in a worker of its own:** completions with docs, signature help and hover come from Jedi (in Pyodide's packages: 1.6 MB, and parso 0.1 MB) on a second Pyodide, not the chips' worker, which runs in step with the simulation and is restarted when a program hangs. Jedi reads the program and never runs it. Answers take 1–25 ms once warm (the first, which reads the builtins' stubs, about 0.3 s, so it is done as the worker starts). Messages are classes made at run time, which Jedi cannot see into, so each message package has a `.pyi` stub with its fields, types, defaults and units (a test checks them against the modules). Docs are docstrings, or a definition's `#` comment when it has none, since that is how much hand-written Python is documented.
- **The editor interface** is `ProgramEditor` (`panels/program/ProgramEditor.ts`), not `EditorView`, which is CodeMirror's own class. CodeMirror is bundled into the page (about 0.48 MB of the 1.8 MB): a page opened from disk cannot load module chunks beside it. Edits are committed when the focus leaves the panel too, which also covers pressing Play. The panel's keys are its editor's: the app's shortcuts skip anything inside an element marked `data-own-keys`, rather than the panel stopping keys, which would keep Blockly's own (it listens on the document) from working.
- **Block programs** compile to calls of `linkage_blocks` (in the stand-in): one node with all the chip's topics, a handler per event block, display units converted there. Errors are placed by Blockly's statement prefix: each statement first calls `_b(id)`, so an error names the block that was running, with no map from lines to blocks (`CompiledProgram.blockAt` is not used). *When the program starts* runs at the chip's first tick, with its first readings. Variables are shared between events (each handler declares them `global`). A block naming a wire that has gone does not stop the compile for every chip: its program stops on that block when it runs. Blockly loads by script tag (from `vendor/`, else the CDN), so a page opened from disk can use its copy. Not built: running blocks glowing as they run, and reward blocks for the spec editor (training plan T6 has templates instead). The editor takes the page's colours and font, but not the drawing styles' own palettes.

## Python in the browser

- **Pyodide** (CPython compiled to WebAssembly) runs in one Web Worker shared by all the chips. Each chip has its own namespace and its own instance of the stand-in. The worker is built inline (Vite's `?worker&inline`), so it is part of the single file.
- **Stopping a stuck program.** Each tick has a time limit (50 ms by default). Past it, the app terminates the worker, says which chip did not answer, and pauses the run. Restarting Python takes a second or two. A stuck program can never freeze the page.
- **Loading.** Pyodide only loads when a design has a chip with a program, so nothing else gets slower. Where it is loaded from is [a decision](#decisions-needed): from a CDN on first use (recommended), inlined in `dist/index.html` (about 10 MB more, offline), or a second file beside it. NumPy, which policy programs use, is one of Pyodide's packages, loaded the first time a program imports it. The tests serve Pyodide from the `pyodide` npm package either way, so they run offline.
- **Hardening.** A design file from someone else can contain a program. The worker cannot touch the page or its storage. After Pyodide (and any package a program imports) loads, the worker also removes `fetch`, `XMLHttpRequest`, `WebSocket` and `importScripts` from its global scope. Opening a design file that has programs asks before running them the first time; the built-in examples and the user's own gallery projects don't ask.

## The editors

**The program panel (phase C4)** is a floating panel opened from the chip's inspector (**Edit program…**). It is resizable, can stay open while the mechanism runs, and shows the console and errors under the program. It hosts one editor view at a time behind an `EditorView` interface, composed rather than inherited:
- **`CodeEditorView`:** CodeMirror 6 with Python highlighting, completion of the chip's topic names and message fields, and markers on lines with errors. *(As built: also Jedi's help, as below.)*
- **Edits apply at the next run.** While running, the panel says "changed: applies at the next Play". Swapping code mid-run would make runs unrepeatable.
- **Upload and download** stay in the inspector (phase C3), with the attachments. The file input is kept referenced, because Safari can discard one while its picker is open (journal, 28 Nov).

**The block editor (phase C5)** is a second `EditorView`, **`BlockEditorView`**, using Blockly with its Scratch-style `zelos` renderer.
- **A program type of its own.** A chip's program is Python or blocks, chosen when it is created. Blocks are compiled to Python in the background as they change. The Python is never shown or saved, and there is no conversion either way.
- **The blocks:**

  | Group | Blocks |
  |---|---|
  | Events | when the program starts · every (n) ms · when [wire] updates · when [wire] snaps |
  | Motors | set motor [wire] torque to (n) N·m · motor [wire]'s (turn · speed · torque) |
  | PID | set PID [wire] target to (n) · PID [wire]'s (measurement · error · output) |
  | Sensors | [wire]'s (x · y · angle · ẋ · ẏ · ω · spin) |
  | Chip | time (s) · [wire] connected? · say (text) to the console · parameter [name] |
  | Built in | Blockly's logic, loops, maths, text, lists, variables and functions |

- **Units.** Blocks use the app's display units (°, °/s, rpm), as the inspector does, and the generated code converts. Python uses SI, as ROS does.
- **Dropdowns** list only this chip's wires, filled when opened. A block whose wire is deleted gets a warning badge, and the program will not run until it is fixed.
- **Compiling** (`BlockCompiler`) uses Blockly's Python generator, with a generator for each of our blocks writing calls to a small helper module in the stand-in. Blockly's statement prefix tags every statement with its block's id. An error therefore names its block, and the editor highlights it. The same tags let the running blocks glow, as in Scratch.
- **Reused for training:** the training plan's reward terms can be built from blocks too. Those blocks produce expression trees, not Python (phase T6).

## Modules

**New:**

| Module | Job |
|---|---|
| `mechanics/run/RunCore.ts` | A run from a design and plain `RunSettings`: the simulator and its settings, initial rates, controllers, ground; resetting to the start; carrying the state across a rebuild |
| `mechanics/run/controllerSpecs.ts` | The PID controllers' `ControllerSpec`s from a design (moved from `tools/PidControllers.specs`) |
| `mechanics/chips/anchors.ts` | Where a chip or a wire end is at a state: a point fixed on a bar, gear, housing or the ground, from the simulator's positions and angles |
| `mechanics/chips/WireMonitor.ts` | Each wire's stretch (distance / length) and snapping; which wires are broken, carried across rebuilds and breaks |
| `mechanics/chips/topics.ts` | `ChipManifest`: a chip's namespace, rate, topics and fields, in order, with a version, from its wires |
| `mechanics/chips/ChipIO.ts` | Reads the state into each chip's messages; applies commands as motor torques and PID targets; the fail-safe for snapped wires and crashed programs |
| `mechanics/chips/ChipBank.ts` | The chips during a run, without the page: a `StepGate`; owns `ChipIO`, `WireMonitor` and the runtime; rebinds on rebuilds and breaks; events |
| `mechanics/simulate/Sensors.ts` | Reading a quantity on a part with its rate and ∂/∂q, moved out of `Controllers` (and made allocation-free), used by PID controllers and chips |
| `programs/ChipProgram.ts` | `ChipProgram`, `CompiledProgram`, `programOf(d)`: `PythonProgram` passes its source through; `BlockProgram` compiles; `PolicyProgram` comes with the training plan |
| `mechanics/chips/runtime.ts` | The runtime interface, `TickInputs`, `TickResult` (as built: beside `ChipBank`, so `mechanics/` never imports `programs/`) |
| `programs/PyodideRuntime.ts` | The worker's main-thread side: loading, ticks, the time limit, restarting, logs and errors |
| `programs/worker/chipWorker.ts` | The worker: Pyodide, the stand-in, one namespace per chip, attachments as files, running a tick |
| `programs/worker/python/` | The stand-in as Python files imported as text (`?raw`): `rclpy/`, `std_msgs/`, `sensor_msgs/`, `linkage_msgs/`, `linkage` (attachments), the blocks' helpers |
| `programs/FakeRuntime.ts` | A runtime of TypeScript functions, synchronous, for unit tests |
| `programs/blocks/blocks.ts`, `BlockCompiler.ts` | The block definitions and their Python generators; blocks → `CompiledProgram` with lines mapped to blocks (phase C5) |
| `app/ChipSession.ts` | The page's side of the chips: makes the `ChipBank` at Play with the compiled programs; each chip's status; messages, sounds and status lights from its events |
| `tools/ChipTool.ts`, `tools/WireTool.ts` | Placing chips; running wires (chip, then the motor, controller or part) |
| `panels/inspector/ChipSection.ts`, `WireSection.ts` | A chip: rate, program kind, upload and download, attachments, Edit program…, parameters, its wires, status and console. A wire: name, length, stretch now |
| `panels/program/ProgramPanel.ts`, `EditorView.ts`, `CodeEditorView.ts`, `BlockEditorView.ts` | The program panel and its two editor views (phases C4 and C5) |
| `render/parts/chip.ts` | Chips with their status lights, and wires (sag, tension, snapped ends) |

**Changed:**

| Module | Change |
|---|---|
| `mechanics/model.ts` | `DChip`, `DWire`, `DProgram`; labels (`C1`, wire names); `motorTorque` gives 0 for a chip-driven motor, as for a PID controller |
| `mechanics/derive.ts` | A chip-driven motor's speed falloff `b = |τ_max| / Ω` (as a lever's) |
| `mechanics/simulate/Controllers.ts` | Uses `Sensors` |
| `mechanics/fragment.ts`, `fracture.ts` | Chips and wires copied with the parts; moved onto the pieces of a broken bar |
| `app/SimulationSession.ts` | Uses `RunCore` for starting, rebuilding and breaking; the `StepGate` hook in `advance`, and resuming after a gate's promise |
| `app/DesignDocument.ts` | Normalising chips and wires |
| `tools/PidControllers.ts` | Its `specs` delegates to `controllerSpecs` |
| `tools/PartLocator.ts`, `PartEditor.ts`, `ToolController.ts`, `types.ts` | Hit tests, deletion cascades and motor-driver rules, the two tools |
| `render/render.ts` | `Selection` gains chips and wires; the chip layer's place in `drawScene` |
| `panels/inspector/Inspector.ts`, `CommandPalette.ts`, `StatusBar.ts` | Routing to the new sections; right-click entries; the chips' real-time factor |
| `audio/sound.ts` | Cues for placing a chip, wiring, and a wire snapping |
| `ui/presets.ts` | Examples (see the phases) |

## Interfaces

Sketches; names may change in the building.

```ts
/**
 * What may hold a run before a step. (As built: one call before every step, which also measures
 * the wires, rather than the sketch's nextGate and pass.)
 */
interface StepGate {
  /** Before a step of h from the simulator's state: true to step now, or a promise to wait for first. */
  before(sim: Simulator, h: number): true | Promise<void>;
}

/** Everything a run needs besides the design, as plain data (the side panel's settings, frozen). */
interface RunSettings {
  gravity: number; damping: number; integrator: Integrator; step: number; tolerance: number;
  friction: FrictionSettings; ground: GroundSettings | null;
}

/** A run's setup, without the page. */
interface RunCore {
  readonly sim: Simulator;
  /** Back to the start: the drawing, with its initial rates (or those given), controllers reset. */
  reset(rates?: Record<string, number>, params?: Record<string, number>): void;
  /** A new simulator for a changed derivation, the state carried over (a rebuild or a break). */
  rebuild(derivation: Derivation, carry: 'parameters' | { cuts: Cut[]; pieces: Piece[] }): void;
}

/** What a chip's program can use: from its wires. A versioned contract. */
interface ChipManifest {
  version: 1;
  chip: number;
  namespace: string;                 // '/chip_c1'
  periodSteps: number;               // ticks every this many integrator steps
  topics: { name: string; type: MessageType; dir: 'in' | 'out'; wire: number; fields: string[] }[];
}

// As built, readings and commands are numbers in manifest order, not named messages: the same
// arrays serve a Python program and a training agent, and nothing is allocated per tick.
interface TickInputs {
  t: number;                                                  // simulated time (s)
  read: Float64Array[];                                       // per topic the chip reads, its fields (NaN: wire snapped)
  snapped: readonly string[];                                 // its wires that snapped since its last tick
}
interface TickOutputs { write: Float64Array }                 // per topic the chip publishes (NaN: no new command)

/** The chips during a run, without the page; the app, Node and the training engines use it alike. */
interface ChipBank extends StepGate {
  status(chip: number): 'idle' | 'loading' | 'running' | 'crashed';
  stretch(wire: number): number;     // distance / length now, for drawing; Infinity once snapped
  rebind(sim: Simulator): void;      // after a rebuild or a break
  on(event: 'wire-snapped' | 'error' | 'log', f: (detail: unknown) => void): void;
}

/** A program, whatever it was written in, as the runtime runs it. */
interface CompiledProgram {
  source: string;                                             // Python
  attachments: { name: string; data: Uint8Array }[];
  /** For block programs: the block a line belongs to, to show errors on blocks. */
  blockAt?(line: number): string | null;
}
interface ChipProgram {
  readonly kind: 'python' | 'blocks' | 'policy';
  compile(manifest: ChipManifest): CompiledProgram;           // throws with what to fix (a block missing its wire)
}

/** Runs the chips' programs: Pyodide in a worker, a fake in tests, an agent in training, a ROS 2 bridge later. */
interface ChipRuntime {
  load(chips: { manifest: ChipManifest; program: CompiledProgram }[], seed: number): Promise<void>;
  tick(inputs: ReadonlyMap<number, TickInputs>): TickResult | Promise<TickResult>;
  /** End the programs (what follows spin runs) and clear their state; keep the interpreter. */
  reset(): Promise<void>;
  dispose(): void;
}
interface TickResult {
  outputs: Map<number, TickOutputs>;
  logs: { chip: number; level: 'info' | 'warn' | 'error'; text: string }[];
  errors: { chip: number; message: string; traceback: string; line?: number }[];
}
```

## Testing

| What | How |
|---|---|
| `RunCore`: every example starts, rebuilds and breaks bit for bit as before it existed; a reset run repeats the first run exactly | Vitest |
| Anchors on every kind of body; a wire snapping at its length and staying snapped; stretch for drawing | Vitest, in `mechanics/chips/` |
| `ChipIO`: messages match the inspector's measurements; commands clamp; the fail-safe for snapped wires and crashes; a chip-driven motor behaves as a lever at the same torque | Vitest |
| `Sensors`: the PID controllers give the same motion bit for bit before and after the move | Vitest, every PID example |
| The gate: commands change only at ticks; a run with a fake program gives the same result twice; ticks carry across a rebuild and a bar breaking | Vitest with `FakeRuntime` |
| The manifest: the same wires give the same manifest; its order and version are stable | Vitest |
| Copying, deleting, breaking and normalising designs with chips and wires | Vitest, beside the existing fragment and fracture tests |
| The `rclpy` stand-in: the usual node template runs unchanged; timers, subscriptions and the clock; attachments; unsupported calls name themselves; `except Exception` cannot swallow `spin`; repeatable `random` | Vitest, with the `pyodide` npm package in Node |
| Block programs: each block's generated code runs; errors map to their block | Vitest (Blockly generates code headless in Node), phase C5 |
| The built page: upload a `.py` and see the motor move; a stuck program is stopped with a message; an error shows its line; a wire snaps in the base-station example; the editor and the block editor | Playwright, with Pyodide's files served from `node_modules` by route interception, so it runs offline |

## Phases

Each phase ships on its own, with the tests passing and the docs and journal brought up to date.

| Phase | Delivers |
|---|---|
| **C0. Spike** (a day or two, nothing merged) | Pyodide in an inline worker on a page opened from disk, in Chrome and Safari, loaded from a CDN and inlined; the round trip of a tick with a small Python callback; start-up time and memory; terminating and restarting; removing the network from the worker. Results go in the journal and settle the loading decision. |
| **C1. Chips and wires** | The data, normalising, the Chip and Wire tools, hit testing, drawing (sag, tension), inspector sections, deleting, copying, breaking bars with chips on them, right-click entries, sounds. Wires snap during a run, with the message and the sound. No programs yet. |
| **C2. The run, without Python** | `RunCore` and `controllerSpecs`, with `SimulationSession` moved onto them; `Sensors` moved out of `Controllers`; `ChipIO`, `topics` (the manifest, versioned), `WireMonitor` and `ChipBank`; the `StepGate` in the session; `ChipSession`; `FakeRuntime`; the fail-safe; the status lights. All tested in Node. (Done; the real-time factor in the status bar moved to C3, where a runtime first takes real time.) |
| **C3. Python, uploaded** | `PyodideRuntime`, the worker, the `rclpy` stand-in and messages, upload and download, attachments, the console, errors with their line, the time limit, parameters, asking before running a file's programs, the chips' real-time factor in the status bar. Examples: a robot arm whose chip sets its PID target to a sine; a car driven by a chip on the ground until its wire snaps. |
| **C4. The code editor** | `ProgramPanel`, `EditorView`, `CodeEditorView` (CodeMirror 6): completion of topics and fields, error markers, new programs from a template, undo when committed. |
| **C5. The block editor** | Blockly (`zelos`), the blocks and their generators, `BlockProgram` and `BlockCompiler`, dropdowns from the chip's wires, errors and running blocks shown on the blocks, the drawing styles' colours and fonts in its theme. Example: the robot arm again, as blocks. |

## Roadmap: chips, then training

The two plans in one order. Training's phases are described in the [training plan](training-plan.md#phases).

| # | Phase | Plan | Needs |
|---|---|---|---|
| 1 | C0. Spike: Pyodide from a file | chips | — |
| 2 | C1. Chips and wires | chips | — |
| 3 | C2. The run without Python (`RunCore`, `ChipBank`, the manifest) | chips | C1 |
| 4 | C3. Python, uploaded (with attachments) | chips | C0, C2 |
| 5 | C4. The code editor | chips | C3 |
| 6 | C5. The block editor | chips | C3 |
| 7 | T1. The mechanism package | training | C2 |
| 8 | T2. Training on the Node engine; run folders | training | T1 |
| 9 | T3. The viewer, from files; replays | training | T2 |
| 10 | T4. Policies on chips | training | C3, T2 |
| 11 | T5. The local server; live training | training | T3 |
| 12 | T6. The spec editor (reward blocks with C5) | training | T5 (C5 for blocks) |
| 13 | T7. The C++ engine | training | T2 |
| 14 | T8. Compiled equations (if needed) | training | T7 |
| — | R1. A ROS 2 bridge (tier 2) | not planned | C3 |

- **Order by dependency, then by priority.** After C3, the editors (C4, C5) and training (T1 onwards) don't depend on each other. The order above follows the priority set: programs and their editors first, then training. T7 can move earlier when training speed starts to matter, since it only needs T2.
- **The first complete training loop** is at T4: describe a training by hand, train on the command line, look back in the browser, deploy to a chip. Everything after it makes the loop live (T5), easier (T6) or faster (T7, T8).
- **The ROS 2 bridge, when it comes,** is one more `ChipRuntime`. It could connect the browser to `rosbridge`, or it could be part of the training plan's local Python server, which can use the real `rclpy` where ROS 2 is installed (a [decision](#decisions-needed)).

## Risks

| Risk | Mitigation |
|---|---|
| Pyodide may not load inside an inline worker on a page opened from disk, or may differ in Safari | Phase C0 settles it before anything is built on it. |
| The download (about 10 MB, to be measured) | Loaded only for designs with programs; the loading decision; a progress line while it loads. |
| Programs too slow for real time | Slow motion shown honestly; the rate is per chip; the time limit catches runaway code. |
| Lockstep makes `advance` partly asynchronous, and the frame loop assumed it was not | The gate is the only asynchronous point; drawing always shows the latest state; the fake runtime keeps unit tests synchronous; the smoke test covers pausing and resetting at a gate. |
| Moving the run's setup into `RunCore` changing behaviour | Moved without changes, then checked bit for bit on every example, as the refactoring was. |
| Code in a shared design file | The worker has no page access and no network, and the app asks before running a file's programs. |
| Readings or commands meaning something different from the inspector's | One `Sensors` class for PID controllers and chips; tests compare chip messages with the inspector's values. |
| Users expecting full ROS 2 | The inspector and the docs list what the stand-in supports, and unsupported calls name themselves. |
| Blockly's size and look in the blueprint and pencil styles | It loads only with the block editor; colours and fonts follow the style through its theme, without the pencil's wobble. |

## Decisions needed

Each has a recommendation; the plan assumes it until decided. The training plan has [its own](training-plan.md#decisions-needed).

1. **Where Python loads from:** from a CDN the first time a design with a program runs *(recommended: the app stays 1.2 MB)*, inlined in `dist/index.html` (fully offline, about 10 MB more for everyone), or a second file beside it (offline, but no longer one file). The final word comes after the phase C0 measurements.
2. **A motor whose wire snaps, or whose program crashes:** goes to zero torque *(recommended: fail-safe)*, or holds its last command.
3. **One worker for all chips** *(recommended: one Python to load and keep in memory)*, or one each (a stuck chip stops only itself, but each costs its own start-up and memory).
4. **Units:** SI for Python, as ROS uses, and the app's display units for blocks *(recommended)*; or display units everywhere.
5. **Program edits during a run** apply at the next Play *(recommended: runs stay repeatable)*, or restart the chip at once.
6. **Sensor wires** give the whole state of the part (x, y, θ and rates) *(recommended: one wire per part)*, or one quantity each, like a PID sensor.
7. **Defaults:** 100 Hz per chip (10–1,000 Hz), 5 m per wire, 50 ms time limit per tick; tool keys H (chip) and T (wire).
8. **Asking before running programs** from opened design files, but not from the examples or the user's own gallery projects *(recommended)*; or never asking.
9. **The ROS 2 bridge, when it comes:** through the training plan's local Python server, using the real `rclpy` *(recommended: one companion program for everything outside the browser)*, or the browser talking to `rosbridge` directly.
