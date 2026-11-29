# Training controllers: plan

*Plan, 28 November 2026. **Phases T1 to T6 (the package, training on the Node engine, the viewer from files, policies on chips, the local server, the spec editor) done 29 November**, with the chips plan's C1 and C2 before them; the rest not started. [As built](#as-built-so-far) lists where the building differs from the plan. It builds on the [programmable chips plan](programmable-chips-plan.md); the two share one [roadmap](programmable-chips-plan.md#roadmap-chips-then-training), and this plan's phases (T1–T8) come after the chips' (C0–C5).*

How to train neural networks to control a mechanism, and run the trained network on a chip. The **browser** defines the training (what the controller sees and drives, the reward, the network, the algorithm) and shows it as it runs. A **Python program** on the same computer trains, serving the browser through a local server. A **C++ engine** runs the simulation, from equations the browser derived, so it moves the mechanism exactly as the browser does. The trained network then runs on a chip in the browser, as a program of its own kind.

Contents: [What the user gets](#what-the-user-gets) · [Scope](#scope) · [Principles](#principles) · [Overview](#overview) · [The mechanism package](#the-mechanism-package) · [The training spec](#the-training-spec) · [Run folders](#run-folders) · [The engines](#the-engines) · [The Python package](#the-python-package) · [The local server](#the-local-server) · [In the browser](#in-the-browser) · [Policy programs on the chip](#policy-programs-on-the-chip) · [Modules](#modules) · [Interfaces](#interfaces) · [Testing](#testing) · [Phases](#phases) · [Risks](#risks) · [Decisions needed](#decisions-needed)

## Where the work stands

The branch `training` has the chips plan's C1–C2 and the training plan's T1–T7 done, each with its tests and docs; the C++ engine runs everything the app simulates (on the branch `chip-programs`). Next:

1. **T8** (compiled equations, if needed). The chips plan's C3–C5 (Python programs on chips, the code editor, the block editor) are done, on the branch `chip-programs`; its reward blocks for the spec editor are not built.

How to run everything: `cd web && npm run build && npx vitest run && npx playwright test`; `cd python && .venv/bin/python -m pytest -m "not slow"` (`-m slow` trains the swing-up for real, under a minute). The Python environment is `python/.venv` (git-ignored); recreate it with `python3 -m venv python/.venv && python/.venv/bin/pip install -e "python[server,onnx,test]"`, and build the C++ engine into it with `python/.venv/bin/pip install nanobind scikit-build-core && python/.venv/bin/pip install --no-build-isolation -e cpp` (CMake and a C++20 compiler; its tests are skipped without it).

## As built so far

What phases T1 and T2 built differently from the text below, and why:

- **Episodes recorded:** every evaluation's episodes (deterministic policy, on an environment of their own), and every Nth training episode of environment 0 (`record.episodes.every`, 0 for none). Choosing the *best* episodes in advance cannot be done, so the best *policy* is kept instead (`checkpoints/best.*`), with its evaluation episodes. Evaluations come every `evaluation.every` steps, with `evaluation.episodes` episodes each.
- **Episode files** are named `eval-00003.npz` or `train-00004.npz` (in the order stored), and carry `obs` (the chip's full readings) as well as what History records.
- **The engine's OPEN** takes the package's path (or bytes) and lists the probes, the parameters RESET may vary and the coordinates whose initial rates it may set; the engine derives the design again and refuses the package if its fingerprint differs, so a package from an older version of the physics is never run silently.
- **Recurrent networks** are not supported yet (a spec asking for one is refused): they need sb3-contrib, and the NumPy form would need the recurrent cell.
- **ONNX** is exported in one file (weights inside); its outputs are checked against the NumPy form with ONNX's reference evaluator.
- **Speed, measured** (Apple M2, the swing-up example: 1 coordinate, 50 Hz chip, 1 ms steps): the Node engine runs about 17,000 environment steps a second in one process with 8 environments (each step 20 integration steps); PPO with 8 environments on 2 processes trains 300,000 steps in under a minute, and the policy swings the pendulum up (evaluation return from −300 hanging to +74 after 300,000 steps).
- **The viewer** reads a run through `RunSource` (one run; the server's list of runs will come with it in T5): `FolderRun` and `ZipRun` so far. A replay records each frame into History as it passes, so the latest frame is always the one shown, as in a live run. The design replayed is set up from the package's own settings (gravity included), not the app's.
- **Policies run in TypeScript, not in Python on the chip** (`programs/PolicyRuntime.ts`), ahead of the chips plan's Pyodide runtime (C3), which policies no longer wait for: the NumPy form is a few dense layers, evaluated synchronously, offline, with no download. Its results match Python's `NumpyPolicy` to 10⁻¹² (a test runs both). The chip session will route each chip to its runtime once Python programs run too.
- **Episodes record the parameters they were varied to and their initial rates** (in the episode's meta), so **Check in browser** starts the app's run exactly where the recorded one started. For the example, the two part by at most 5 × 10⁻⁶ rad over 6 s: the policy's arithmetic (float32 in training, float64 in the app).
- **Loading a policy** puts it on the chip it was trained for, in the drawing if that chip's topics fit, else in the run's design; from a chip's inspector, on that chip if its topics fit.
- **The server's API, as built:** runs are started with JSON (the spec, and the package in base64: no form uploads, so no extra dependency); a run's files are served as they are (`GET /api/runs/{id}/files/…`), so the app's `ServerRun` is a `FileBackedRun` that fetches them, and everything built for folders works on the server unchanged. Events come over the WebSocket (metrics, episodes, checkpoints, status); environment 0's state at frame rate is not streamed yet (replays of recorded episodes show the motion instead). The server prints its address, and opens the browser, only once it is listening.
- **The spec editor** builds reward terms and endings from templates (a reading or any part's quantity, shaped; the effort; an energy; an event) or takes an expression as JSON; reward blocks (with the chips plan's C5) are not built. The spec is kept in the browser and in files, not in the project file (a design's copy and undo keep only its own parts). A spec loaded from a file has what it leaves out filled as for a new one.
- **The example** is in the app's gallery: *Pendulum to swing up, with a chip for training* (Basics); its spec is `python/examples/swing_up.json`.
- **The C++ engine (T7)** is one module, not the files listed under Modules: `cpp/include/linkage/engine.hpp` and `cpp/src/engine.cpp` (tables, simulator, motors, PID, springs, the fixed-step integrators, sensors, wires, chip I/O, environments, the thread pool), and `cpp/src/bindings.cpp`. `python/linkage_lab/engines/cpp.py` works out the chips' bindings, sensors and wires from the package as the app's TypeScript does, and hands the engine plain arrays. It does not run ground contact, slider end stops, propellers, friction or RK45 yet; a spec for the C++ engine on a package that uses them is refused before the run starts, saying which. The spec's `engine` (`"node"` or `"cpp"`; the editor's **Engine**; `linkage-lab train --engine`) chooses; `--workers` is then the number of threads.
- **The whole of the app's physics in C++ (29 Nov):** ground contact (joints, gear and wheel rims, bars resting across the terrain's peaks), slider end stops, propellers, friction and its heat, and RK45 are in `cpp/src/forces.cpp`, ported in the TypeScript's order of operations; nothing is refused any more. `Math.hypot` is V8's own algorithm (a scaled sum with Kahan compensation): the C library's differs in the last bit on 38 % of inputs. The command line's `export` packages a project with its own Simulation block settings, as the app's Export package does. Speed, as measured (8 environments, 100 Hz chip): the car over hills 1,050 environment steps a second on Node, 1,860 on C++ in one thread (1.8×), 6,290 in four; the box dropped 1.2×, the drone 1.1×, the bead with end stops 1.5× in one thread, three to four times that in four.
- **Agreement with RK45:** RK45 takes a sub-step when its error estimate is at most 1; where the estimate is that close to 1, the last-bit differences of sine and cosine (below) take one sub-step in one engine and two in the other, and the runs then part by about the tolerance (10⁻⁶): the rimless wheel is identical to 4 × 10⁻¹⁶ until 0.8 s, then 8 × 10⁻⁷. Both runs are equally right; they are not the same run. Using V8's own sine and cosine (fdlibm) in the C++ engine would make every run bit for bit the same; it is not done yet.
- **Agreement, as measured:** the C++ engine uses the C library's sine and cosine, not fdlibm: they round a few inputs differently from V8's in the last bit. Every example the engine runs agrees with the Node engine within 10⁻¹² for its first 0.1 s and within 10⁻⁹ over 2 s, except two chaotic ones, where that last bit grows exponentially (the hand's differences from 10⁻¹⁵ to 3 × 10⁻¹⁰ in 0.6 s and 0.7 rad in 2 s, the ring chain's to 3 × 10⁻⁸ in 2 s): they are compared over 0.5 s. A PPO run of the swing-up from the same seed reached the same best evaluation return (−55.58 after 100,000 steps) on both engines. The conformance suite is pytest (`python/tests/test_cpp_engine.py`), against the headless app, not CTest against stored trajectories.
- **Speed, as measured** (Apple M2, 8 cores, the swing-up: 20 steps of 1 ms per chip tick): the Node engine 33,000 environment steps a second in one process, 70,000 in four; the C++ engine 58,000–60,000 in one thread (1.8× Node), 140,000 in four, 181,000 in eight. Training gains less, as PPO's updates take most of the time: 100,000 steps took 12.2 s on Node (2 processes) and 10.1 s on C++ (2 threads). The engine pays off for bigger mechanisms and for many environments.

## What the user gets

1. **Wire a chip** as the chips plan describes. Its sensor wires are what the controller can see; its motor and PID wires are what it can drive.
2. **Open the Training panel** and describe the training:
   - **What it sees and drives:** a tick list of the chip's topics and fields, and the range of each action.
   - **The reward:** a list of terms, such as "+ speed of bar 2 along x", "− 0.01 × torque²", "− 10 if a wire snaps". Each term is built from any quantity in the design, not only what the chip senses.
   - **Episodes:** their length, what ends one, how the start varies, and how the mechanism varies (masses, lengths, gravity, within ranges).
   - **The network and algorithm:** its layers (sizes, activations, optionally a recurrent layer), the algorithm (PPO or SAC) and its settings, how many environments, the seed and the budget.
   - **What to record:** which metrics, which episodes in full, and how finely.
3. **Train.** With the local server running (`linkage-lab serve`), **Start** sends the description and the mechanism to it. The panel then shows learning curves as they grow, and can show one training environment live. Without the server, **Export for training…** writes the same description and mechanism to files, for `linkage-lab train` on the command line.
4. **Look back:** pick a recorded episode and it replays on the drawing. Every graph, phase plot, joint force, beam diagram and free-body diagram works on it, as on a run in the app. A finished run is a folder that opens without the server, on any computer.
5. **Deploy:** **Load onto chip…** puts a trained network (the best, the last, or any checkpoint) on the chip as a **policy program**. It then drives the mechanism in the browser, in Python, through the same wires it was trained on. **Check in browser** runs it from a recorded episode's start and compares the two runs.

## Scope

| In | Out (for now) |
|---|---|
| Reinforcement learning with Stable-Baselines3 (PPO, SAC; recurrent PPO from sb3-contrib) | Training in the browser; differentiable physics (contact is not differentiable); learning from images |
| Networks described in the browser (layers, activations, a recurrent layer); custom networks and algorithms as Python plugins on the server, chosen by name | Code sent from the browser |
| Rewards and endings described as terms and expressions, built in forms or from blocks | Several agents in one mechanism; training across several computers |
| A C++ engine for the simulation; a Node engine before it, with no port | Changing what is connected to what during training (bars breaking is off) |
| Run folders as the record; a local server for live training and viewing | A server anywhere but the user's own computer |
| Policy programs on chips; ONNX export for use elsewhere | Running custom (plugin) networks on chips, unless they provide the NumPy form |

## Principles

1. **TypeScript is the reference physics.** The browser derives the equations; the engines only evaluate them and run the numeric parts. What a mechanism does is defined by the TypeScript simulator, and every engine is tested against it.
2. **The browser sends descriptions, never code.** The training spec is data: layer sizes, term lists, expression trees. The server builds the network and evaluates the reward itself. Anything that needs code is a plugin the user installs on the server.
3. **Files are the record.** A run is a folder (spec, package, metrics, episodes, checkpoints). The server writes and serves folders; the browser reads them through the server or straight from disk. Nothing exists only in a running process.
4. **One contract from chip to policy.** The chip's manifest (its topics, fields and their order) defines the observations and actions in training and on the chip. A policy records the manifest it was trained on and is refused by a chip whose wires differ.
5. **One interface, several implementations, on both sides.** In the browser, `TrainingSource` (the server, or files) and `RunDriver` (simulating, or replaying). In Python, `Engine` (Node, or C++) and `Trainer` (Stable-Baselines3, or a plugin). Callers never know which they have.
6. **Training is optional.** The app is still one file that runs offline with no server; everything here is reached only when the user asks for it.
7. **The existing rules hold:** one job per class, dependencies through the constructor, no garbage in hot loops, plain data in the design, [code style](code-style.md), and a journal entry plus a documentation update with every change.

## Overview

```mermaid
flowchart LR
  subgraph BROWSER["Browser: Linkage Lab"]
    design["design, chip, wires"]
    export["exportPackage<br/>(mechanics/run)"]
    tpanel["Training panel<br/>spec editor · viewer"]
    source{{"TrainingSource"}}
    replay["ReplayDriver<br/>episodes through History"]
    policy["PolicyProgram<br/>on the chip"]
  end

  subgraph PY["Python: linkage_lab (local)"]
    server["server (FastAPI)<br/>token, runs, live channel"]
    trainer["trainer process<br/>Trainer: SB3 · plugins"]
    env["Env · VectorEnv<br/>(Gymnasium)"]
    store[("run folders")]
    engineIf{{"Engine"}}
  end

  subgraph ENG["Engines"]
    node["NodeEngine<br/>the TypeScript RunCore"]
    cpp["CppEngine<br/>C++ extension, threads"]
  end

  design --> export
  export -- package --> tpanel
  tpanel -- spec + package --> source
  source -- HTTP / WebSocket --> server
  source -. files .-> store
  server --> trainer
  server --> store
  trainer --> env
  trainer -- metrics, episodes, checkpoints --> store
  env --> engineIf
  node -. implements .-> engineIf
  cpp -. implements .-> engineIf
  source --> replay
  source -- policy --> policy
```

- **Three processes when live:** the browser; the server; a trainer process per run (so the server stays responsive). The C++ engine is a Python extension inside the trainer process, stepping environments in its own threads with Python's global lock released.
- **Offline:** `linkage-lab train spec.json package.llpkg` runs the same trainer without a server, writing the same run folder.

## The mechanism package

What an engine needs to run a design, written by the browser (`exportPackage`, DOM-free, so a Node command does the same): the [chips plan's](programmable-chips-plan.md) `RunCore` setup, frozen.

| Part | Contents |
|---|---|
| **Header** | format version, app version, a fingerprint (a 64-bit hash of the rest; it detects mismatches, it is not security), the design itself (for replays and for the record) |
| **Equations** | the coordinates and parameters (names, values, units); M (upper triangle), f, Φ, Φ_q, γ; joint positions and their Jacobians; T and V; spring lengths and gradients; gear and housing angles; slider-stop travels and gradients |
| **Force elements** | motors (their terms, τ and b parameters), PID controllers (`ControllerSpec`s), propellers (aerodynamic coefficients), gear disks and the ground (contact), friction topology (joints, meshes) |
| **Settings** | integrator, step, tolerance, gravity, air drag, friction, ground; the initial state (q, q̇ after the initial rates are applied and projected) |
| **Chips** | each chip's manifest, anchors, wires (ends, lengths) and sensor specs |

- **Equations as tables.** Every equation is stored the way [codegen.ts](../web/src/cas/codegen.ts) already reduces it: a list of atoms (sin, cos or a power of a linear combination of coordinates), computed once per evaluation, then each output as a sum of terms (a coefficient, parameter indices, atom indices). An engine evaluates the tables directly. No compiler is needed, so the Python package installs like any other.
- **Parameters stay adjustable.** Masses, bar lengths, gear radii, spring stiffnesses, gravity and motor torques are symbolic parameters of the derivation ([derive.ts](../web/src/mechanics/derive.ts)), so an engine can vary them per episode without deriving again. A change of topology needs a new package.
- **The container:** an uncompressed zip (`.llpkg`) of a JSON header and `.npy` arrays: the same container as recorded episodes, written and read by one small module in TypeScript and by NumPy in Python. An 80-link ring (93,000 terms) is a few MB.

## The training spec

A versioned JSON document, saved with the project and sent with each run:

```json
{
  "version": 1,
  "chip": "C1",
  "package": "a3f9…",
  "observations": [
    { "topic": "bar_2/state", "fields": ["theta", "omega"] },
    { "topic": "motor_g3/state", "fields": ["velocity"] }
  ],
  "actions": [{ "topic": "motor_g3/command", "low": -2.0, "high": 2.0 }],
  "reward": [
    { "weight": 1.0, "expr": ["neg", ["abs", ["sub", ["q", "bar 2", "angle"], 1.57]]] },
    { "weight": -0.01, "expr": ["square", ["action", 0]] },
    { "weight": -10.0, "on": "wire-snapped" }
  ],
  "termination": [{ "when": ["gt", ["abs", ["q", "bar 2", "omega"]], 30] }, { "on": "wire-snapped" }],
  "episode": { "seconds": 10, "start": { "rates": { "th2_d": [-0.5, 0.5] } } },
  "randomise": { "m2": [0.8, 1.2], "g": [9.6, 10.0] },
  "algorithm": { "name": "ppo", "steps": 2000000, "settings": { "learning_rate": 0.0003, "n_steps": 2048 } },
  "network": { "layers": [64, 64], "activation": "tanh", "recurrent": null },
  "envs": 16,
  "seed": 1,
  "record": { "metrics": ["return", "length", "loss"], "episodes": { "every": 50, "best": 5 }, "frameStride": 2, "precision": "float32" }
}
```

- **Observations and actions** name topics and fields of the chip's manifest, in the order the vector takes. A run whose chip's manifest lacks one is refused before it starts.
- **Rewards and endings** are expression trees over: numbers; any quantity of any part (`["q", part, quantity]`, the same quantities as the measurements); energies; contact count; wire stretch; actions; and events (a wire snapping, the solver failing). The operators are arithmetic, `abs`, `square`, `min`, `max`, `clamp` and comparisons. The server evaluates the tree. It runs no code.
- **Episodes** start from the drawing, with the initial rates (and parameters, under `randomise`) drawn from their ranges. An episode ends at its length, when an ending holds, or when the solver fails (counted as an ending with the reward so far).
- **Bars do not break** during training: breaking changes the mechanism, and with it the coordinates.

## Run folders

```
runs/2026-11-30-arm-ppo/
  run.json            spec, package fingerprint, versions, status, start and end times, the trainer's own settings
  package.llpkg       the mechanism, as sent
  metrics.jsonl       one line per update (step, wall time, the metrics asked for); appended as it trains
  episodes/
    index.json        each recorded episode: number, step, return, length, why it ended, file
    000150.npz        one episode: t, q, q̇, q̈, point loads and stop pushes, actions, rewards, events
  checkpoints/
    001000000.onnx    the network, for use anywhere
    001000000.npz     the network for chips: weights, normalisation, action scaling
    001000000.json    policy.json: the manifest, observation and action order, rate, step, package fingerprint
    best.*            copies of the best by evaluation return
```

- **Episodes carry what `History` records** (q, q̇, q̈, the point loads and slider-stop pushes), so a replay gives exact joint forces and beam diagrams, not estimates.
- **Size:** 30 coordinates in float32 at 60 frames a second, with q, q̇ and q̈, is about 22 KB per second of episode. Recording every 50th episode of 10 s, plus the 5 best, over a long run is tens of MB. `frameStride` and `precision` trade detail for size.
- **Opening without the server:** the browser opens a folder (`<input webkitdirectory>`, in Chrome, Safari and Firefox) or a zip of one.

## The engines

The Python side talks to an `Engine`; two implement it.

**`NodeEngine` (phase T2): no port.** A Node process runs the TypeScript `RunCore` and `ChipBank` headless, many environments per process, several processes for parallel environments. It speaks a small binary protocol over its standard input and output: one message per batch of environments per step, so messaging is paid once per batch. Identical physics, by construction; about 8,000 steps a second per process for a small mechanism at 100 Hz control (the journal's 12 µs per 1 ms step for the Strandbeest leg), before messaging.

**`CppEngine` (phase T7): the speed.** A C++20 port of the numeric half, with no dependencies beyond the standard library:

| Part | Ported from |
|---|---|
| Table evaluation (atoms once, then terms) | `cas/codegen.ts`'s output, as data |
| The simulator: state, KKT solve, projection, energy bookkeeping | `mechanics/simulate.ts` |
| Force elements: ground contact, slider stops, motors (with the stiffness limit), PID controllers, propellers, friction and heat | `mechanics/simulate/` |
| The integrators | `mechanics/simulate/Stepper.ts` |
| Sensors, wires, chip I/O, the tick schedule | `mechanics/simulate/Sensors.ts`, `mechanics/chips/` |
| `BatchEnv`: many environments stepped in a thread pool | new |

- **Agreeing with TypeScript.** The engine computes sin, cos and the other functions with the same fdlibm-derived code V8 uses, and is compiled without fast-math or fused multiply-add, evaluating terms in the same order. The aim is the same results bit for bit; the requirement is agreement within 10⁻⁹ over 2 s on every example (chaotic mechanisms may drift apart later, which training tolerates and replays avoid by playing recorded states).
- **The cost that stays:** every change to the simulator's numeric code is made twice. The conformance suite (below) runs on every change and catches what is missed.
- **Speed:** measured at 1.8× V8 per thread for the swing-up, with threads on top (see [As built so far](#as-built-so-far)). Compiling a design's equations to C++ (phase T8) is a later option for big mechanisms.
- **Bindings and packaging:** nanobind, built with scikit-build-core into wheels for macOS, Linux and Windows.

## The Python package

`linkage_lab`, installed with `pip`. Python 3.11 or newer, PyTorch, Stable-Baselines3 (and sb3-contrib for recurrent PPO), Gymnasium, FastAPI.

| Module | Job |
|---|---|
| `package.py` | `MechanismPackage`: reading `.llpkg`, the fingerprint, the manifest |
| `engines/` | `Engine` (the interface), `NodeEngine`, `CppEngine` |
| `env.py` | `LinkageEnv`, a Gymnasium environment: observations and actions from the spec and the manifest, reward and endings from `RewardModel`, episodes, randomising |
| `vec_env.py` | `LinkageVecEnv`, a Stable-Baselines3 vectorised environment over an engine's batch |
| `spec.py` | `TrainingSpec`: validating the JSON against its schema and the package |
| `reward.py` | `RewardModel`: expression trees compiled to evaluators over the engine's state; `Term` and the operators |
| `trainers/` | `Trainer` (the interface), `Sb3Trainer`, and plugin loading from the server's plugin folder |
| `recorder.py` | `RunStore` and `Recorder`: the run folder, metrics, chosen episodes, checkpoints |
| `policy.py` | `PolicyExporter`: ONNX, the NumPy form (weights, normalisation, action scaling) and `policy.json` |
| `server/` | the FastAPI app, authentication, `RunManager` (trainer processes), the live channel |
| `cli.py` | `linkage-lab serve`, `linkage-lab train`, `linkage-lab export` (calls Node) |

## The local server

`linkage-lab serve` starts it on `127.0.0.1` at a free port, prints and opens `http://127.0.0.1:<port>/?token=…`, and serves the app's own `index.html` there.

- **Why it serves the app:** the page and the server share an origin, so no cross-origin rules apply, and browsers' rules on pages reaching the local computer do not come up. The app opened from disk still works for everything else, and can open run folders.
- **Who may talk to it:** only `127.0.0.1`; every request carries the token (as Jupyter does); the `Host` and `Origin` headers must name the server itself, which stops other web pages reaching it through DNS rebinding. The token changes each time it starts.
- **What it accepts:** specs and packages, checked against their schemas. Never code.

| Request | Answer |
|---|---|
| `GET /api/info` | server and package versions, formats accepted, algorithms, plugins, devices (CPU, CUDA, Apple's GPU), engines |
| `POST /api/runs` | start a run from a spec and a package; its id |
| `GET /api/runs` · `GET /api/runs/{id}` | runs and their status |
| `POST /api/runs/{id}/stop` · `pause` · `resume` | control a run |
| `GET /api/runs/{id}/metrics?since=n` | metrics since update n |
| `GET /api/runs/{id}/episodes` · `/episodes/{n}` | the episode index; one episode (binary) |
| `GET /api/runs/{id}/checkpoints` · `/checkpoints/{c}` | checkpoints; one policy (its NumPy form and `policy.json`) |
| WebSocket `/api/runs/{id}/live` | metric lines, status, log lines, and, when asked, environment 0's state at frame rate |

- **Runs outlive the page.** Closing the browser leaves training running; reopening shows it again. One run trains at a time by default; others wait in a queue.
- **A device for the network:** PyTorch on CPU by default (small networks train fastest there when the simulation is the bottleneck), CUDA or Apple's GPU when chosen.

## In the browser

- **`TrainingSource`** is how the panel reaches runs: `ServerSource` (HTTP and WebSocket, with the token from the address) and `FileSource` (a folder or zip from disk). The viewer works with either.
- **The spec editor** (Training panel): forms for observations and actions (from the chip's manifest), episodes, randomising, algorithm and network (a list of layers, drawn as a small network diagram), recording. Reward terms and endings are built in forms first; with the block editor (chips phase C5), also from blocks, which produce the same expression trees (no Python is generated for them).
- **The viewer:** learning curves (the graph plotter, with steps on the x-axis), the episode list sorted by step or return, the live environment.
- **Replays: a second way to drive a run.** `SimulationSession` gets a `RunDriver`: `SimulatedDriver` steps the simulator as now; `ReplayDriver` sets the recorded state for each frame (interpolated between recorded frames) and supplies the recorded loads. The simulator object still exists (derived from the package's design, its fingerprint checked), so everything that reads the run (drawing, measurements, graphs, joint forces, beam diagrams) works on a replay unchanged.
- **Loading a policy:** **Load onto chip…** fetches a checkpoint, checks that the chip's manifest matches the policy's (names and types: refused if not; a different mechanism fingerprint only warns, since training may have varied the mechanism on purpose), and makes a policy program with the policy files attached.

## Policy programs on the chip

A third program kind, beside Python and blocks: `PolicyProgram` implements `ChipProgram`.

- **What it holds:** the policy's NumPy form (weights, observation normalisation, action scaling) and its `policy.json`, as program attachments.
- **How it runs:** `compile()` gives a short Python program for the `rclpy` stand-in. It subscribes to the observation topics, builds the vector in the recorded order, normalises it, evaluates the network in NumPy (dense layers and activations; the recurrent layer's state kept between ticks), scales the action and publishes it, at the rate it was trained at. NumPy is one of Pyodide's own packages, loaded the first time a program imports it.
- **Why NumPy, not an ONNX runtime:** evaluation stays synchronous inside the tick, needs no second runtime in the worker, and covers every network the spec can describe. ONNX is exported too, for robots and other tools. A plugin network runs on a chip only if its plugin writes the NumPy form.
- **Deterministic:** the policy acts on its mean action, with no sampling.
- **Check in browser:** runs the policy from a recorded evaluation episode's starting state and shows both returns and how far the trajectories part, a direct measure of any difference between the engine and the browser.

## Modules

**Browser (TypeScript), new:**

| Module | Job |
|---|---|
| `mechanics/run/exportPackage.ts` | A design and settings → `MechanismPackage` (through `RunCore`), the fingerprint |
| `mechanics/io/npz.ts` | Reading and writing uncompressed zips of `.npy` arrays and JSON |
| `mechanics/run/headless.ts` | The Node entry for `NodeEngine`: the binary protocol over many `RunCore` + `ChipBank` environments |
| `training/TrainingSpec.ts` | The spec as plain data, its schema version, validation against a manifest |
| `training/TrainingSource.ts`, `ServerSource.ts`, `FileSource.ts` | Reaching runs |
| `training/expr.ts` | Reward and ending expression trees: types, validation, display |
| `app/RunDriver.ts`, `app/ReplayDriver.ts` | Driving a run by simulating or replaying |
| `panels/training/TrainingPanel.ts`, `SpecEditor.ts`, `TrainingViewer.ts` | The Training panel |
| `programs/PolicyProgram.ts` | Policy programs |

**Browser, changed:** `app/SimulationSession.ts` (a `RunDriver`; `SimulatedDriver` is today's stepping); `panels/graphs/Plotter.ts` (a step axis); `programs/ChipProgram.ts` (the policy kind); the chip's inspector (Load onto chip…); `panels/side/ProjectFiles.ts` (Export for training…).

**Layers:** `training/` sits beside `programs/`: it knows `mechanics/` and nothing above it; it uses `fetch` and `WebSocket` and no other DOM.

**C++ (`cpp/`, new):** `tables.hpp` (evaluation), `simulator.hpp` (state, KKT, projection, bookkeeping), `elements/` (one file per force element), `stepper.hpp`, `chips.hpp` (sensors, wires, I/O, ticks), `batch.hpp` (`BatchEnv`, the thread pool), `fdlibm/`, `bindings.cpp` (nanobind), `tests/`.

**Python (`python/linkage_lab/`, new):** as in [The Python package](#the-python-package).

**Repository:** three top-level folders, one per language: `web/` (the app), `python/` and `cpp/`. Their builds are separate; the app's build needs neither of the others.

## Interfaces

Sketches; names may change in the building.

```ts
/** What an engine needs to run a design, frozen (see The mechanism package). */
interface MechanismPackage {
  version: 1;
  fingerprint: string;
  design: Design;
  coords: string[];
  params: { sym: string; value: number; unit: string }[];
  equations: Record<string, EquationTable>;   // 'M', 'f', 'phi', 'phiQ', 'gamma', 'pos', 'jac', 'energy', …
  elements: { motors: unknown[]; controllers: ControllerSpec[]; propellers: unknown[]; contact: unknown; friction: unknown };
  settings: RunSettings;
  initial: { q: Float64Array; qd: Float64Array };
  chips: ChipManifest[];
}
interface EquationTable { atoms: Float64Array; terms: Float64Array; outputs: Uint32Array } // packed; layout in npz.ts

/** Where runs come from: the local server, or folders on disk. */
interface TrainingSource {
  runs(): Promise<RunSummary[]>;
  run(id: string): Promise<RunDetail>;
  metrics(id: string, since: number): Promise<MetricRow[]>;
  episode(id: string, n: number): Promise<RecordedEpisode>;
  policy(id: string, checkpoint: string): Promise<PolicyFiles>;
  /** Live updates; null for files. */
  live(id: string): LiveChannel | null;
  /** Start a run; only the server can. */
  start?(spec: TrainingSpec, pkg: Uint8Array): Promise<string>;
}

/** How a run moves on each frame. */
interface RunDriver {
  advance(session: SimulationSession, seconds: number): void;
}
```

```python
class Engine(Protocol):
    """Runs environments of one mechanism package (Node or C++)."""
    def open(self, package: MechanismPackage, envs: int, seed: int) -> None: ...
    def reset(self, which: np.ndarray, params: np.ndarray, rates: np.ndarray) -> Observation: ...
    def step(self, actions: np.ndarray) -> StepResult:   # one chip tick for every environment
        ...
    def state(self, env: int) -> FrameRecord: ...         # q, qd, qdd, loads, for recording and the live view
    def close(self) -> None: ...

class Trainer(Protocol):
    """Trains a policy on a vectorised environment (Stable-Baselines3, or a plugin)."""
    def build(self, spec: TrainingSpec, env: LinkageVecEnv) -> None: ...
    def train(self, steps: int, callback: TrainingCallback) -> None: ...
    def export(self, out: Path) -> None: ...   # ONNX + NumPy form + policy.json
```

## Testing

| What | How |
|---|---|
| The package: every example exports, reads back identically, and its fingerprint is stable | Vitest |
| `RunCore` from a package behaves bit for bit as the app's run | Vitest, every example |
| `NodeEngine`: an episode in the engine equals the same episode in the app | Vitest + pytest |
| **Conformance:** every example, from the same state, on the C++ engine and on TypeScript: within 10⁻⁹ over 2 s (and bit for bit where it holds); with friction, ground, stops, motors, PID and chips | Reference trajectories made by Node; checked by CTest and pytest on every change |
| Expression trees: each operator and quantity; the browser's and the server's evaluations agree | Vitest + pytest |
| Training end to end: PPO learns a pendulum swing-up within a set budget on both engines | pytest (slow, marked) |
| Run folders: written by the recorder, read by `FileSource` | pytest + Vitest |
| The server: the token, `Host` and `Origin` checks; refusing malformed specs; runs surviving a closed page | pytest |
| The browser: a run started and watched live; an episode replayed with a joint force graph; a policy loaded onto a chip and driving the mechanism | Playwright, against the server started by the test |

## Phases

Numbered after the chips plan's phases; the [roadmap](programmable-chips-plan.md#roadmap-chips-then-training) gives the order of both. Each phase ships on its own, with the tests passing and the docs and journal brought up to date.

| Phase | Delivers |
|---|---|
| **T1. The package** | `exportPackage`, `npz.ts`, the fingerprint; Export for training… in the app and `npm run export` for scripts. |
| **T2. Training on the Node engine** | `headless.ts` and `NodeEngine`; the Python package's `package`, `env`, `vec_env`, `spec`, `reward`, `Sb3Trainer`, `recorder`, `policy`; `linkage-lab train` writing run folders. Specs written by hand. Example: a pendulum swing-up. |
| **T3. The viewer, from files** | `TrainingSource` with `FileSource`; learning curves; `RunDriver` and `ReplayDriver`; replays with every analysis. |
| **T4. Policies on chips** | `PolicyProgram`, Load onto chip…, manifest checks, Check in browser. The offline loop is complete: describe, train, look back, deploy. |
| **T5. The local server** | `linkage-lab serve` serving the app; authentication; `RunManager`; the API and the live channel; `ServerSource`; Start, Stop, Pause in the panel; the live environment. |
| **T6. The spec editor** | The Training panel's forms; reward terms and endings from blocks (with chips phase C5 done). |
| **T7. The C++ engine** | `cpp/`, the conformance suite, `BatchEnv` with threads, `CppEngine`, wheels. Measured against Node; the numbers go in the journal. |
| **T8. Compiled equations** (if needed) | Generating and compiling C++ for a design's equations, for big mechanisms. |

## Risks

| Risk | Mitigation |
|---|---|
| The C++ engine drifting from TypeScript as the simulator changes | TypeScript as reference; the conformance suite on every change; the Node engine kept working as a check; Check in browser for policies |
| A local server being reached by other web pages | `127.0.0.1` only, a token, `Host` and `Origin` checks, specs and never code |
| Policies exploiting quirks of the simulation (soft contact, the motor stiffness limit) | The same quirks exist in the browser, so a policy behaves the same there; randomising the mechanism; the docs say what is simplified |
| A policy meeting a chip whose wires differ | The manifest check on loading; the observation and action order recorded in `policy.json` |
| Version skew between the app, the package format and the server | Versions in every format; `GET /api/info` checked when connecting; clear messages |
| Big mechanisms training slowly | Deriving and stepping grow fast with size (journal); C++ and compiled equations help; the docs set expectations |
| Run folders growing large | Recording is configurable; float32 and frame strides; only chosen episodes in full |
| Packaging C++ wheels for three systems | scikit-build-core and a CI build matrix; the Node engine needs no build |

## Decisions needed

Each has a recommendation; the plan assumes it until decided.

1. **Training library:** Stable-Baselines3 *(recommended: well documented, PPO and SAC for continuous torques, simple to build from a spec)*, or a lighter one such as CleanRL's single-file algorithms.
2. **The Node engine first** *(recommended: identical physics with no port, so everything else is built and proven before C++)*, or C++ from the start.
3. **Policies on chips in NumPy** *(recommended: synchronous in the tick, no second runtime)*, or an ONNX runtime in the worker (any network, a few MB more, asynchronous).
4. **The server serves the app** *(recommended)*, or the app opened from disk connects to it (needs the server to accept the "null" origin, and may meet browser prompts).
5. **One run at a time** *(recommended for a laptop)*, or several at once.
6. **Rewards as expression trees** built in forms, then blocks *(recommended)*; or also Python reward files as server plugins from the start.
7. **Where the C++ and Python code live:** in this repository *(recommended: the package format and the conformance suite change with the app)*, or in a repository of their own.
