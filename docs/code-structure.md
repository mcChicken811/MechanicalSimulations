# Code structure

How the whole project fits together: the web app (`web/src/`), the app without the page (`web/src/headless/`), the chips' program runtimes, the training server and trainer (`python/`) and the C++ engine (`cpp/`). Diagrams first, then a reference of every module with its job. It reflects the code as of 29 November 2026: 196 modules in `web/src/` (about 36,000 lines), 66 unit-test files and 9 browser-test files, the Python package and the C++ engine.

The diagrams are written in Mermaid, which GitHub renders. In VS Code they need a Mermaid preview extension.

Contents: [The whole system](#the-whole-system) · [The big picture](#the-big-picture) · [Chips: a program at each tick](#chips-a-program-at-each-tick) · [Training: one run](#training-one-run) · [Layers](#layers) · [How the objects talk](#how-the-objects-talk) · [The physics pipeline](#the-physics-pipeline) · [One frame](#one-frame) · [Input](#input) · [Panels in the drawing](#panels-in-the-drawing) · [The background](#the-background) · [Module reference](#module-reference) · [main.ts](#maints) · [Tests](#tests) · [API reference](#api-reference) · [Where it is still tangled](#where-it-is-still-tangled)

## The whole system

Three programs, of which only the first is needed: the **app** in the browser (one HTML file), the **training server** with its trainer (Python, `linkage-lab serve`), and an **engine** the trainer steps (the app's own physics in Node, or the C++ port). The app and the trainer share one description of a mechanism, the **package** (`.llpkg`: the design, its derived equations as tables, its chips' manifests), so a mechanism behaves the same in training as in the app.

```mermaid
flowchart LR
  subgraph BROWSER["Browser: web/dist/index.html"]
    app["the app<br/>(main.ts and web/src/)"]
    chipw["chips' worker<br/>Pyodide + rclpy stand-in<br/>(programs/worker/)"]
    assist["editor's worker<br/>Jedi (programs/language/)"]
  end
  subgraph SERVER["linkage-lab serve (python/linkage_lab/server/)"]
    api["FastAPI: page, API, live WebSocket"]
    runs["RunManager: one run at a time"]
  end
  subgraph TRAINER["a run's process (python/linkage_lab/)"]
    train["TrainingRun: LinkageVecEnv,<br/>RewardModel, Sb3Trainer (PPO / SAC)"]
  end
  subgraph ENGINES["engine (one of)"]
    node["Node: web/dist/headless.mjs serve<br/>EngineServer → HeadlessEnv"]
    cpp["C++: linkage_engine.Batch<br/>(cpp/, threads)"]
  end
  folder[("run folder<br/>run.json, metrics.jsonl,<br/>episodes/*.npz, checkpoints/")]

  app -- "readings ⇄ commands, each tick" --> chipw
  app -- "code, cursor ⇄ completions" --> assist
  app -- "spec + package (start), stop / pause" --> api
  api -- "metrics, episodes, status (live)" --> app
  api --> runs --> train
  train -- "reset, step: actions ⇄ observations, probes" --> node
  train -- "same, in-process" --> cpp
  train -- "writes" --> folder
  folder -- "read over HTTP, or as a folder / zip" --> app
```

- **The app alone** designs, derives and simulates; chips run their programs in the chips' worker, in step with the simulation (next section).
- **Training** starts from the app (Training block, *Start training…*) or the command line (`linkage-lab train SPEC PACKAGE`). The trainer steps many copies of the mechanism on an engine; `RewardModel` scores each step from the chip's readings and *probes* (any part's quantity, energies, contacts).
- **Back in the app,** a run's folder is read (`training/RunSource`): its learning curve, its recorded episodes to replay (`app/ReplayDriver`), and its checkpoints to put on a chip, where `programs/PolicyRuntime` runs the network in the page.

## The big picture

`main.ts` is the composition root: it makes every object, hands each one what it needs, and starts the frame loop. Each object has one job and owns its own state. Arrows point from a folder to what it uses.

```mermaid
flowchart TB
  main["<b>main.ts</b><br/>composition root"]

  subgraph APP["app/ · state and lifecycle"]
    direction LR
    doc["DesignDocument<br/>design, undo, saving"]
    session["SimulationSession<br/>run, breaking"]
    deriver["Deriver<br/>equations"]
    history["History"]
    view["Viewport"]
    sel["SelectionModel"]
    loop["FrameLoop"]
    analysis["ForceAnalysis · BeamAnalysis"]
    chips["ChipSession<br/>programs, runtimes, keys"]
  end

  subgraph TOOLS["tools/ · input"]
    direction LR
    tc["ToolController"]
    tools["SelectTool · DrawTool · JoinTool · ConstrainTool ·<br/>DimensionTool · InitialStateTool · PartTools · RunTool ·<br/>DuplicatePlacement · PidControllers"]
    helpers["PartLocator · PartEditor · Snapper · GroundEditor"]
  end

  subgraph PANELS["panels/ · the page"]
    direction LR
    insp["inspector/ (a section per part)"]
    graphs["graphs/ (GraphPanels, GraphPanel, Plotter)"]
    canvas["canvas/ (CanvasPanels, CanvasPanel):<br/>panels in the drawing"]
    side["side/ (blocks, SideBar)"]
    misc["LeverDock · StatusBar · GalleryController ·<br/>CommandPalette · CommandRegistry"]
    tp["training/ (TrainingPanel, SpecEditor)<br/>program/ (code and block editors)"]
  end

  subgraph DRAW["render/ · background/ · audio/"]
    direction LR
    render["render/ (scene, part renderers, ink styles)"]
    bg["background/ (scenes, weather, WebGL)"]
    audio["audio/sound"]
  end

  subgraph MECH["mechanics/ · physics, no DOM"]
    direction LR
    model["model"]
    derive["derive"]
    sim["simulate + simulate/ (force elements, Stepper)"]
    fb["forces · beam · fracture · initial · fragment"]
    mchips["chips/ (ChipBank, wires, topics)<br/>run/ (RunCore, package)"]
  end

  PROGS["programs/ · chips' runtimes<br/>Pyodide worker, policies, blocks"]
  TRAIN["training/ · runs and specs<br/>folder, zip, server"]
  HEAD["headless/ · the app in Node<br/>(training engine, export)"]

  CAS["cas/ · computer algebra"]

  main --> APP
  main --> TOOLS
  main --> PANELS
  main --> DRAW
  TOOLS --> APP
  PANELS --> APP
  APP --> MECH
  APP --> DRAW
  PANELS --> DRAW
  MECH --> CAS
  APP --> PROGS
  PROGS --> MECH
  PANELS --> TRAIN
  TRAIN --> MECH
  HEAD --> MECH
  HEAD --> PROGS
  ui["ui/ · widgets and data: palette, dialog, messages, files, gallery, measure, presets, equations panel"]
  PANELS --> ui
```

## Chips: a program at each tick

A chip is a massless part wired to motors, PID controllers and sensors. Its program sees the wires as ROS 2 topics. The run's step gate makes the simulation wait for each chip's tick, so a program sees the same thing at the same moment on every run, however fast the computer is.

```mermaid
flowchart LR
  sim["Simulator<br/>(mechanics/simulate)"]
  bank["ChipBank: the StepGate<br/>(mechanics/chips/)"]
  route["RoutingRuntime<br/>(programs/)"]
  py["PyodideRuntime → chips' worker<br/>Python and block programs"]
  pol["PolicyRuntime<br/>trained networks, in the page"]

  sim -- "before every step" --> bank
  bank -- "readings at the chip's ticks<br/>(TickInputs: topics, keys)" --> route
  route --> py
  route --> pol
  py -- "commands (TickResult)" --> bank
  pol -- "commands" --> bank
  bank -- "torques, PID targets;<br/>wires stretched or snapped" --> sim
```

- **Before every step,** `ChipBank` measures the wires (`WireMonitor`: a wire stretched past its length snaps for the rest of the run). At a chip's tick (every 1/rate of simulated time) it reads the sensors into topics (`ChipIO`, `topics`), hands them to the runtime and applies the commands it gets back, held until the next tick.
- **Runtimes** implement `ChipRuntime` (`mechanics/chips/runtime.ts`): `load`, `tick` (a synchronous answer lets the run carry on at once, a promise makes it wait), `reset`, `dispose`. `app/ChipSession` compiles each chip's program (`programs/ChipProgram`: block programs compile to Python) and routes it by kind: Python and blocks to the chips' worker (50 ms per tick, 5 s to load, else stopped and the run paused), policies to `PolicyRuntime`. In training, `headless/AgentRuntime` stands in for the program: each tick waits for the trainer's action.
- **The same `ChipBank`** runs in the app (`app/ChipSession`), in the Node engine (`headless/HeadlessEnv`) and, ported, in the C++ engine (`cpp/src/engine.cpp`), which is why a policy trained on an engine drives the chip in the app the same way.

User guide: [chip-programs-guide.md](chip-programs-guide.md). Design: [programmable-chips-plan.md](programmable-chips-plan.md).

## Training: one run

```mermaid
sequenceDiagram
  participant A as App (SpecEditor, TrainingPanel)
  participant S as Server (server/app.py, RunManager)
  participant T as TrainingRun (train.py)
  participant E as Engine (Node or C++)
  A->>S: POST spec + package (token)
  S->>T: start a process for the run
  T->>E: open the package, reset N environments
  loop until the spec's steps are done
    T->>E: step(actions)
    E-->>T: observations, probes, endings
    T->>T: reward (RewardModel), learn (Sb3Trainer)
    T-->>S: metrics, episodes, checkpoints, status
    S-->>A: live events over the WebSocket
  end
  A->>S: read the run's files (curve, episodes, checkpoints)
  A->>A: replay an episode, or put a checkpoint on the chip
```

- **The spec** (`training/TrainingSpec.ts` writes it, `python/linkage_lab/spec.py` checks it) names what the policy observes (the chip's readings) and commands (its writes), the reward and endings as expression trees, the episodes, the algorithm and the engine.
- **The package** (`mechanics/run/package.ts`, read by `python/linkage_lab/package.py`) carries the equations as tables, so the engine needs no algebra; the Node engine checks its fingerprint by deriving again.
- **Evaluation** runs every so often without randomness and saves a checkpoint (`checkpoints/<step>.json` + `.npz`, the network in NumPy form); the best is kept as `best`. The app can check a checkpoint against its recorded episode (`training/checkInBrowser.ts`).

User guide: [training-guide.md](training-guide.md). Design: [training-plan.md](training-plan.md).

## Layers

Imports flow one way, from the top of this list to the bottom:

| Layer | Folders | Knows about | Never imports |
|---|---|---|---|
| Composition root | `main.ts` | everything | (nothing imports it) |
| Node composition root | `headless/` | `mechanics/`, `programs/`, `app/DesignDocument` (normalising), `ui/presets`, `ui/files` | the DOM, `panels/`, `tools/`, `render/` |
| Input and the page | `tools/`, `panels/` | `app/`, `render/`, `ui/`, `mechanics/` | `main.ts` |
| State and lifecycle | `app/` | `mechanics/`, `render/` (types), `audio/` (types), `ui/` | `tools/`, `panels/` (except types of what it is given) |
| Drawing and sound | `render/`, `background/`, `audio/` | `mechanics/` (mostly types) | `app/`, `tools/`, `panels/` |
| Widgets and data | `ui/` | `mechanics/`, `cas/` (typesetting) | `app/`, `tools/`, `panels/` |
| Training runs | `training/` | `mechanics/` (episodes, npz) | `app/`, `tools/`, `panels/`, `render/`; the DOM (`File` and `fetch` at most) |
| Chip programs | `programs/` | `mechanics/` (the runtime contract, manifests) | `app/`, `tools/`, `panels/`, `render/`; the DOM (a `Worker` at most) |
| Physics | `mechanics/` | `cas/` | anything with a DOM |
| Algebra | `cas/` | nothing | anything else |

- **The physics has no DOM.** Everything in `mechanics/` runs in Node, which is why most of the tests live there.
- **No module-level state outside `main.ts`.** What used to be module variables are fields of the object that owns them. Two caches remain at module level, keyed by what they hold: the drawing styles' hatch patterns in `render/`.
- **Type-only cycles are fine.** Some classes take each other's types in their interfaces (the session's and the document's, say). Runtime imports form no cycles that matter: the part renderers and `render/render` import each other, but only call each other while drawing.

## How the objects talk

- **Dependencies come in through the constructor.** Each class declares what it uses from the rest of the app as a small interface, `<Class>App` (for example `GraphPanelApp`, `SimulationSessionApp`). `main.ts` passes an object of getters for it, so each class names exactly what it depends on, and a test can pass a fake.
- **Events for what happens to the run and the record.** `SimulationSession` announces `started`, `stopped` and `toggled`; `History` announces when it is cleared or trimmed. Whoever keeps state tied to them listens (the graph panel resets its series; `main.ts` ends what editing was under way when a run starts).
- **Tools behind one interface.** Every tool has `press(w, sp)`; `ToolController` routes input to the tool in use, or to what is under way first (see [Input](#input)).
- **The right-click list is gathered.** Each side-panel block adds its own entries to the `CommandRegistry`; `CommandPalette` adds the generic ones it finds in the side panel and those of the part under the mouse.
- **Drawing takes a `RenderContext`.** `drawScene` builds it from the scene each frame (labels, drawing style, joined bodies' colours, bent bars) and passes it to the part renderers, instead of setting module variables they read.

## The physics pipeline

How a drawing becomes motion, and how results feed back. Each box is a module or class; the labels on the arrows are what passes.

```mermaid
flowchart LR
  design["<b>Design</b><br/>mechanics/model<br/>held by app/DesignDocument"]
  derivation["<b>Derivation</b><br/>mechanics/derive<br/>run by app/Deriver"]
  system["<b>NumericSystem</b><br/>mechanics/simulate<br/>compiled by cas/codegen"]
  sim["<b>Simulator</b><br/>mechanics/simulate<br/>owned by app/SimulationSession"]
  elements["force elements<br/>mechanics/simulate/<br/>GroundContact · SliderStops · MotorDrive ·<br/>Controllers · Propellers · FrictionHeat · GrabSpring"]
  stepper["Stepper<br/>the integrators"]
  history["<b>History</b><br/>app/History"]
  forces["<b>ForceAnalysis</b><br/>app/, mechanics/forces"]
  beam["<b>BeamAnalysis</b><br/>app/, mechanics/beam"]
  fracture["breaking<br/>app/SimulationSession,<br/>mechanics/fracture"]
  panel["equations panel<br/>ui/eomPanel, eomLatex"]

  design -- deriveSteps --> derivation
  derivation -- new NumericSystem --> system
  system -- new Simulator --> sim
  sim --> elements
  sim --> stepper
  sim -- state each frame --> history
  history --> forces
  forces -- loads along a bar --> beam
  beam -- bending past the threshold --> fracture
  fracture -- new Design, state carried over --> design
  derivation --> panel
```

- **Deriving** (`mechanics/derive.ts`, run by `Deriver`) picks generalized coordinates, builds T and V as symbolic polynomials, and adds the constraints, each step a class of `mechanics/derive/`: the parts (`Topology`), their `Parameters`, joined `Groups`, the `Placement` of every joint in the coordinates, the `Couplings` added on top, and the `Equations`. `Deriver` runs it in slices behind the equations panel's progress fill, then typesets the result.
- **Compiling** (`NumericSystem`) turns the symbols into plain JavaScript with `cas/codegen`, so a step costs no algebra.
- **Simulating** (`Simulator`) solves M·q̈ = f + Q + Φ_qᵀλ. Each kind of generalized force is a class of its own in `mechanics/simulate/`, which the simulator calls in turn; `Stepper` holds the integrators (Runge–Kutta tableaux, symplectic Euler and Verlet, adaptive RK45). The simulator keeps the state, the KKT solve, the energy bookkeeping and its public API. Stepping makes no garbage (its buffers are reused): it runs a thousand times a second.
- **Setting up** (`RunCore`): the simulator from the derivation, with the run's settings, the initial rates and the PID controllers; the same for the app and a run without the page. Its reset puts the parameters back (commands change them), so a run can start over without compiling again.
- **Chips** (`ChipBank`, the run's step gate): before every step, the wires are measured; at each chip's ticks its readings go to its runtime and its commands come back, and the run does not step past a tick until they have.
- **Pacing** (`SimulationSession.advance`): each frame runs the whole steps of real time since the last (at most 0.1 s of them) and keeps the remainder; the parts are drawn at the frame's own time, the state carried on by q̇ over that remainder (`Simulator.drawnState`). The real time a frame stands for comes from `FrameClock`: the display's refresh period, learned, in whole periods locked to the clock, not the frame callback's stamp (which wanders by milliseconds in Safari). Starting a run reuses the background derivation when it is of the design as it is (`Deriver.now`).
- **Analysing** is done from the record. `ForceAnalysis` reconstructs every joint force by inverse dynamics at any recorded frame; `BeamAnalysis` turns a bar's loads into axial force, shear, bending moment and deflection; `SimulationSession` breaks bars past the threshold and carries the run on with the pieces.

## One frame

`FrameLoop.drawFrame` runs once per animation frame, in this order:

```mermaid
flowchart TB
  A["advance the run<br/>SimulationSession.advance, paced by real time"] --> B["record it<br/>History.record"]
  B --> C["check for breaking bars<br/>SimulationSession.checkBreaks"]
  C --> C2["the view follows<br/>Follower.update: the mechanism, or locked to a body"]
  C2 --> D["sound<br/>the machine, then the background's soundscape"]
  D --> E["measurements and the graphs<br/>Inspector.updateMeasures, GraphPanels.update<br/>(the graphs after the run too)"]
  E --> F["background<br/>Backdrop.drawGL on the WebGL canvas"]
  F --> G["the machine<br/>render.drawScene on the 2D canvas"]
  G --> H["StatusBar.render and the side bar's summaries"]
```

Two canvases are stacked: `#bg-gl` (the background, WebGL) behind `#canvas` (the machine, 2D). Without WebGL the background is drawn on `#canvas` first, by the 2D painter.

**A turned view** (`View.rot`, only while a body is followed). `toScreen` and `toWorld` have the turn, so presses, hit testing, panels and links need nothing more. Drawing does not have it:

```mermaid
flowchart LR
  f["Follower.lock<br/>view.rot = base − body's turn;<br/>body's middle placed"] --> v["viewport.view (rot)"]
  v --> dt["drawTurned: turnedArea<br/>an upright view on a square<br/>as wide as the screen's diagonal"]
  dt -- "canvas turned about the middle" --> parts["parts, ground, grid, overlays<br/>(know of no turn); text turned back"]
  v --> gl["Backdrop.drawGL: the same area,<br/>GLPainter.setTurn"] -- "u_turn in every vertex shader" --> bg["background layers,<br/>turned on the framebuffer"]
  f -- "frame()" --> jt["JointTrail: points in the body's frame"] -- "drawn at the frame now" --> parts
```

What is drawn in screen pixels on the upright drawing (levers, PID boxes, chips) is hit-tested on an upright view (`PartLocator.upright`). The cursor's label, the scale bar and the background editor's overlay are drawn straight.

## Input

`ToolController` owns the pointer and keys on the drawing:

1. A right or middle press pans (a right click that does not move opens the right-click list); the wheel zooms.
2. A left press goes to the first thing under way that takes it, in this order: editing the background, choosing what the view follows, settling the initial state, closing its menu, placing a copy, choosing a PID controller's sensor.
3. Otherwise, while a run exists, to `RunTool` (pull a part, measure it, select a lever or controller).
4. Otherwise, to the tool in use, looked up by name: `SelectTool`, `DrawTool` (bar, rack, spring, gear, wheel, propeller), `JoinTool`, `ConstrainTool` (pin, slider), `DimensionTool`, `InitialStateTool`, or one of `PartTools` (delete, mass, motor, lever, PID, lock gear, free).

**The cursor** is the browser's, from a set of SVG cursors, one per form (`panels/cursor/cursorSet`, drawn by `cursorArt`): CSS custom properties (`--cursor-tool-bar`, `--cursor-grab`, …), redefined under each drawing style's page class, as tldraw does. The code in charge names a form, and the `Cursor` sets the canvas's `cursor` to it: `ToolController` sets the form `CursorPolicy` gives for what a press at the pointer would do, on every pointer event, key and tool change, and each frame (`FrameLoop`, as parts move under a still pointer); `ChipSession` sets it busy while a run waits for the chips' Python to load (`Cursor.busy`): the wheel over the whole page (`html.cursor-busy`), its eight frames named in turn through `--cursor-loading`. The rest of the page names its forms too: style.css gives the set's arrow by default, the pointing hand on buttons, menus and checkboxes, the text bar on fields, and a form in place of every keyword cursor (number boxes, graph axes, the program windows' title bars); the code and block editors' few cursor rules are overridden with forms (their styles come later on the page); the graph panel sets forms from its code. The images are decoded at start, so none waits when first shown. `CursorLayer` adds only words beside the cursor: the tool's name when the tool changes between two frames while editing (the right-click list's one-click use of a tool, given back within the task, is never seen by a frame), and "Loading Python script…" while busy.

Moves and releases go to the tools with something under way (a part being drawn, a drag, a selection box, a rail's direction, a dimension being dragged).

Keys go first to `app/ChipKeyboard` (listening on the window in the capture phase, ahead of the shortcuts): while a run goes and a chip's program listens to `/keyboard`, it gives each key's press and release to the chips and stops it there, so the shortcuts then take Option (Alt), which `ToolController` reads by the physical key (`shortcutKey`). Keys in fields and editors, and with Ctrl/⌘, are never taken.

The tools share `PartLocator` (where parts are, and which is under the mouse), `PartEditor` (edits to the design), `Snapper` (grid mode) and `GroundEditor`.

## Panels in the drawing

The chips' program windows, the graphs, and what is pinned (inspectors, the side bar's blocks, the equations, the status bar) are `CanvasPanel`s: panels that are part of the drawing. One layer, `CanvasPanels`, places them every frame and keeps which one is selected; their owners open and close them.

```mermaid
flowchart LR
  loop["FrameLoop"] -- "every frame" --> layer["<b>CanvasPanels</b><br/>place (corner in the world, scale --k),<br/>detail, pointers, the selected one"]
  layer --> panel["<b>CanvasPanel</b><br/>title bar: drag / click to collapse,<br/>enlarge / shrink back, ×; title drawn small"]
  panel --> pw["ProgramWindow<br/>(editor, console)"]
  panel --> gp["GraphPanel<br/>(one graph, its mouse, stamp)"]
  panel --> pi["PinnedInspector<br/>(an Inspector of its own)"]
  pws["ProgramWindows<br/>one per chip"] -- "add / remove" --> layer
  pins["PinnedInspectors<br/>one per part"] -- "add / remove" --> layer
  pp["PinnablePanel<br/>side bar's blocks,<br/>equations, status bar"] -- "moves the side panel's contents<br/>into one and back" --> layer
  gps["GraphPanels"] -- "add / remove;<br/>the selected one" --> layer
  ins["Inspector · StatusBar ·<br/>BeamAnalysis · partCommands"] -- "open, addSeries, openBeam:<br/>the selected graph or a new one" --> gps
  hist["History<br/>(kept after the run)"] -- "cleared, trimmed" --> gps
  sess["SimulationSession"] -- "started: work out afresh;<br/>stopped: note the record" --> gps
  main["main.ts designChanged"] -- "check: deprecated?" --> gps
  canvas["#canvas press"] -- "select none" --> layer
```

- **A panel's place:** its corner is a point of the world; it is drawn at `--k`, the zoom now over the zoom it opened (or was enlarged) at, so it opens at its CSS size. `detailAt(k)`: everything from 0.6, its title from 0.25, blank below. Its corner (`.cp-grip`, not the browser's resize) sets its size at its scale; past its CSS minimum, `resized` scales it down (a larger `openedAt`) instead, keeping the zoom it had (`own`, in its `Placement`) to scale back up to. Drawn at `title` detail, a click pops it up (`popUp`: its CSS size at the zoom now) until `CanvasPanels.select` moves away from it (`deselected`), unless `keep` (its ✓, or a drag or resize). Enlarged (`before` set), `rect` puts it in the middle of the screen and `scale` is 1, whatever the view; a primary press outside it (a capture listener on the window) shrinks it back. The layer writes only what changed and never reads the layout.
- **Links:** `targets()` are the world points a panel is linked to (its chip; its part; the parts it graphs), from `PartLocator.place`.
- **Pinned inspectors:** each is an `Inspector` given the app with its own `inspectorEl` and a `selModel` whose `current` is its part (`Object.create` over the app's), so every section works in it as it is; a part picked in one goes to the real selection. It is drawn again at the next frame after a change, once no press or typing in it is under way. Boxes of the same id are told apart by `.inspector-body` (`ui/scrub`).
- **The same part?** `PartWatch` says whether a pinned part is gone: its own data is not in the drawing, another has taken its number (it comes back only as it was), or `DesignDocument.drawing` is another (`open` makes a new one unless `designSignature` says it is the same, Undo goes back to the old).
- **The selected panel** is the last pressed or opened (outlined; a press on a quantity, `.m-row` or `[data-q]`, leaves it); `GraphPanels` sends a clicked quantity to the selected graph panel, or opens a new one when the selected panel is not a graph.
- **The record:** `SimulationSession.record` says what `History`'s frames are of: the simulator, the design it simulated and its friction. During a run they are the run's own; `stop` keeps the simulator with *copies* of the design (broken bars and all) and the friction until the next `start`. `ForceAnalysis`, `BeamAnalysis.now` and the graphs go by it, never by the drawing, so edits after a run do not reach its graphs. `GraphPanels` compares the design (as JSON, without dimensions, an empty list the same as none) after each edit and the settings every frame with those the run ended with, and stamps a graph that no longer fits. A `stop` while editing notes nothing. On `rebuilt` (bars broke, a setting changed) the quantities are found again, as a measure keeps its part's joints and mass.
- **Away:** during a run `CanvasPanels.place` sends a panel that has `onAway` away (`setAway`: hidden, its place and size kept) while it is wholly outside `AWAY` (2) times the view, until within `BACK` (1.5) times, unless `busy`. `PinnablePanel` then moves its contents back to the side, its pin disabled; `PinnedInspectors.shown` is false, so the side inspector shows the part.
- **The side bar's blocks:** `sideBlocks` makes each a `Pinnable`. Their controls move with them, so whoever looks for them (`ProjectFiles`' settings, `CommandPalette`) does so by `inSide` (`#toolbar` or `.pinned-side`).
- **Every kind in a project:** `SavedPanels` has each kind (`graphs`, `pins`, `sidePanels`, `programs`: its key in the file) save its panels' `Placement`s and what they are of, and restore them, checked, in place of those open; then `restack` puts them in front of one another by `Placement.z`, over all kinds. A new kind of panel is saved by adding one to that list in `main.ts`.
- **A run in a project:** only the run is saved, never what a graph shows of it; the graphs work it out again.

```mermaid
flowchart LR
  rec["SimulationSession.record<br/>+ History"] -- "packRun: frames, the design that ran<br/>(null: the project's own), params, joints" --> file[("project file<br/>run, graphs")]
  gps["GraphPanels.saved()<br/>places, quantities"] --> file
  file -- "readRun: every part checked" --> re["rebuildRun: derived again,<br/>refused if the joints differ"]
  re -- "setRecord" --> rec2["record + History"]
  file -- "validGraphs" --> gps2["GraphPanels.restore"]
  rec2 -- "remeasure, then values as looked at" --> gps2
```

  `q` is kept in 64 bits (a propeller's turn runs into thousands), `q̇` and `q̈` in 32, loads to 9 figures. `ForceAnalysis.byKey` finds a force that does not act at the last frame. The graphs take turns, one a frame, at `GRAPH_FILL_MS`.

### The project open

`DesignDocument.project` is the id of the gallery project the drawing is of, null for none. `DesignDocument.save` writes it beside the drawing (`linkage-lab:project`), so that two tabs never leave one project's id with another's drawing.

```mermaid
flowchart LR
  key["Ctrl/⌘+S · Save button<br/>Save first"] --> save["GalleryController.save"]
  save -- "project in the gallery" --> over["saveOver: buildProject<br/>into linkage-lab:projects"]
  save -- "none" --> as["saveAs: askDialog (name),<br/>a new StoredProject"]
  over --> saved["DesignDocument.savedAs(id, name)"]
  as --> saved
  opened["gallery project · New project"] -- "applyProject(…, { project, title })" --> become["DesignDocument.become"]
  none["example · project file · run's design"] -- "become(null, title)" --> become
  boot["page load"] -- "GalleryController.resume" --> resume["ProjectFiles.resume: the view, FORGOTTEN<br/>settings, graphs, run, pins"]
```

- **Undo past an opening:** each undo step has the opening it was of; going back past one makes the project null, as the settings are still the other project's.
- **`ProjectFiles.resume`** leaves the drawing and what the browser keeps alone. The run saved is of the project's own design, not of the drawing edited since.


### A graph's spectrum

```mermaid
flowchart LR
  rec["History.t, the graph's values<br/>(every one in the window: GraphPanel.fill)"] -- "graphWindow i0…i1" --> res["resample: evenly at the mean<br/>frame interval, cubic Hermite"]
  res --> det["detrend: mean, or a line"]
  det -- "Spectrum" --> sp["spectrum: window, FFT (×2 zero-padded),<br/>or Welch's average; amplitude, PSD"]
  sp --> pk["findPeaks: past the window's sidelobes,<br/>refined between bins; halfPower: ζ"]
  det -- "Spectrogram" --> gr["spectrogram: stretches every quarter,<br/>a picture of the columns"]
  pk --> draw["Plotter.drawSpectrum / drawSpectrogram<br/>(spectrumPlot)"]
  gr --> draw
```

`SpectrumView` (one per graph panel) keeps the settings, works the analysis out again when the window or a setting changes (a moving window at most every `ANALYSE_MS`, 200 ms), and takes the mouse over a spectrum and over a spectrogram's frequency axis; `GraphPanel` keeps the time window and its mouse.
## The background

`background/background.ts` describes each frame once, and either painter draws it.

```mermaid
flowchart LR
  state["BackgroundState<br/>scene, custom images,<br/>animation, weather, style"]
  block["panels/side/BackgroundBlock<br/>its controls"]
  backdrop["<b>Backdrop</b><br/>background/background<br/>time of day, birds (boids),<br/>layers sorted by distance"]
  weather["<b>Weather</b><br/>background/weather"]
  painter{{"Painter interface<br/>background/painter"}}
  gl["<b>GLPainter</b><br/>background/backdropgl"]
  p2d["<b>Painter2D</b><br/>background/painter"]
  sound["SoundEngine.ambient<br/>audio/sound"]

  block --> state
  state --> backdrop
  weather --> backdrop
  backdrop --> painter
  painter --> gl
  painter --> p2d
  backdrop -- soundscape --> sound
  weather -- thunder --> sound
```

`background/bgeditor.ts` is the editor for custom backgrounds. It changes the BackgroundState and draws its handles over the scene.

## Module reference

Sizes are lines of code.

### `app/`: state and lifecycle

| Module | Lines | Role |
|---|---:|---|
| `DesignDocument.ts` | 242 | The design as a document: kept in the browser, brought up to date when read (`normaliseDesign`), its undo history, whether it is saved, its title, the gallery project open |
| `SimulationSession.ts` | 430 | A run: start, play and pause, step in real time through its step gate (the chips' ticks), or replay a recorded episode in its place; rebuild on a setting change, break bars and carry on, stop (keeping `record`, what the frames are of, until the next start); its events. The run's setup is its `RunCore` |
| `ChipSession.ts`, `ChipKeyboard.ts` | 285, 78 | The page's side of the chips: compiles their programs, makes the run's `ChipBank` with each chip on the runtime for its kind (policies in TypeScript, Python in the worker) and puts it in as the step gate, follows rebuilds; asks before running programs that came in a file; whether a program listens to the keyboard, and the keys for the run's chips; each chip's ROS graph as its program reports it (a policy's made here: one node); each chip's console; telling the cursor when the run starts and stops waiting for the chips' Python to load (not while asking whether to run a file's programs); what happens (snapped wires, errors with their line, a stuck program pausing the run), the status lights and the chips' real-time factor. `ChipKeyboard`: the keyboard as the chips' teleop node (see [Input](#input)); a key still held when the page loses the keyboard is released |
| `ReplayDriver.ts` | 57 | Replaying a recorded episode: the simulator set to the recorded state (between ticks, linearly, for drawing), each frame recorded as it passes |
| `Deriver.ts` | 183 | The current derivation, worked out after each edit (or at once for Play), and typesetting it into the equations panel |
| `History.ts` | 93 | The run's record, frame by frame, for graphs and the joint forces (a replay's frames recorded as they pass); kept after the run, cleared when the next starts |
| `ForceAnalysis.ts` | 277 | Joint forces and loads at any recorded frame, their names and measures, the free-body diagram's arrows |
| `BeamAnalysis.ts` | 325 | Internal forces and deflection along a bar, bars drawn bent, the beam colouring and its controls |
| `Viewport.ts` | 156 | The view's scale, origin and turn, the window's size, fitting (or fitting what a mechanism can reach), following the mechanism, turning back upright |
| `Follower.ts` | 210 | What the view follows: the mechanism, or a body (picked, its frame, the view locked to it, as a project keeps it) |
| `SelectionModel.ts` | 35 | The selected part, the hover, the parts chosen together, the clipboard |
| `JointTrail.ts` | 100 | The selected joint's path while it runs, in the world or in the followed body's frame |
| `FrameLoop.ts` | 315 | The frame loop and the scene it draws |
| `FrameClock.ts` | 95 | The time each frame stands for: whole refresh periods, locked to the clock |
| `savedRun.ts` | 195 | `RunRecord`, what History's frames are of; a run's record packed into a project (`packRun`), read back with every part checked (`readRun`), and its simulator rebuilt from the design that ran, refused if its joints would be elsewhere (`rebuildRun`) |

### `tools/`: input

| Module | Lines | Role |
|---|---:|---|
| `Tool.ts` | 13 | The interface every tool has: `press(w, sp)` |
| `types.ts` | 16 | `ToolName`, `DrawingKind`, `MeshTarget` |
| `ToolController.ts` | 253 | Routes pointer and key input (see [Input](#input)); in charge of the drawing's cursor form (`updateCursor`, from `CursorPolicy`) |
| `Shortcuts.ts` | 149 | The keyboard on the drawing: an ordered list of shortcuts, each with when it applies and what it does (undo, play, reset, copy, cut, duplicate, paste, save, select all, a rail's ends, a waypoint, Esc, Delete, the tool keys); the first that applies runs |
| `CursorPolicy.ts` | 64 | Which cursor form fits a point, now: what a press there would do (the tool's own while editing; a copy being placed, a dimension to drag; while running, what `RunTool.press` does: pull, select, or only measure in a replay); `ToolController` sets the cursor to it |
| `SelectTool.ts` | 201 | Picking (stepping through stacked parts), dragging joints, groups and waypoints, box selection |
| `DrawTool.ts` | 257 | Drawing bars, racks, springs, gears, wheels and propellers, snapping into mesh |
| `JoinTool.ts` | 62 | Joining two bodies into one, or separating them |
| `ConstrainTool.ts` | 207 | The Pin and Slider tools in steps, and Free joint |
| `DimensionTool.ts` | 168 | Showing and dragging dimensions, and their decimals |
| `InitialStateTool.ts` | 338 | Setting the initial pose and rates through the equations of motion |
| `PartTools.ts` | 152 | The one-click tools: delete, mass, motor, lever, PID, lock gear, free (a chip-driven motor takes no lever or controller) |
| `RunTool.ts` | 124 | Pulling parts and choosing what to measure while it runs or is paused (a replay: measured, not pulled); a chip clicked is selected (its console and ROS graph) |
| `DuplicatePlacement.ts` | 84 | A copy (duplicate or import) following the mouse until placed |
| `PidControllers.ts` | 160 | Choosing a controller's sensor; the live text the inspector shows (the specs the simulator runs are `mechanics/run/controllerSpecs`) |
| `ChipTool.ts` | 56 | Putting a chip on the body clicked (a bar, gear, wheel, propeller, motor housing) or on the ground |
| `WireTool.ts` | 201 | Running wires from a chip to a motor, a PID controller or a part to sense; one driver per motor and per controller |
| `PartLocator.ts` | 346 | Where parts are now (and the pose chips are placed at), and hit testing, chips and wires included |
| `PartEditor.ts` | 281 | Edits the tools share: joints, removing parts, rack meshes, joins, copy, paste, delete, masses |
| `Snapper.ts` | 60 | Grid mode (Alt / Option) and snapping |
| `GroundEditor.ts` | 223 | The ground's waypoints and block, and the contact settings it gives the run |

### `panels/`: the page

| Module | Lines | Role |
|---|---:|---|
| `inspector/Inspector.ts` | 606 | Which section shows; a lever's, PID controller's and propeller's inspector; the measurements while it runs |
| `inspector/JointSection.ts`, `BarSection.ts`, `SpringSection.ts`, `GearSection.ts`, `GroundSection.ts`, `GroupSection.ts`, `ChipSection.ts`, `WireSection.ts` | 38–223 | A section of the inspector per kind of part (a chip's with its program: new, upload, download, files, parameters, its ROS graph while it runs, console; and its wires; a wire's with its name and length) |
| `inspector/rosGraph.ts` | 173 | A chip's ROS graph as SVG, as `rqt_graph` draws one: nodes as ovals, topics as boxes, arrows publisher → topic → subscriber; in layers top to bottom (what comes in, each node below what it reads, the commands last; cycles allowed), each layer ordered to cross less and wrapped to the width; each wire's topic with what it comes from or goes to, a snapped one broken, an unused one faint |
| `program/BlockEditorView.ts` | 104 | The block editor (Blockly, `zelos`): the toolbox, the chip's wires in its dropdowns, the page's colours, the failed block marked; the window's CSS scale undone on Blockly's element (Blockly reads pointer moves as its own pixels) and given to Blockly as its zoom instead (`setScale`), its toolbox zoomed by it |
| `program/ProgramWindows.ts`, `program/ProgramWindow.ts` | 121, 190 | The chips' program windows, one per chip, on the layer of canvas panels (see [Panels in the drawing](#panels-in-the-drawing)): opened beside their chip at 560 × 440 px, pointing at it; edits committed (one undo step) on Ctrl/⌘+S, on leaving it, on collapsing it and on closing; the line or block where the program stopped; following undo; which are open, in a project |
| `canvas/CanvasPanel.ts`, `canvas/CanvasPanels.ts` | 374, 161 | `CanvasPanel`, a panel in the drawing: its corner a point of the world, drawn at the zoom now over the zoom it opened at; drawn small, only its title (`detailAt`: below 0.6), then nothing (below 0.25), its size kept; its title bar (all of it, collapsed or drawn small) dragged past 0.3 cm to move it, clicked to collapse it or open it out; resized from its corner; ⤢ enlarged in the middle of the screen at its own scale, ⤡ back; × closed. `CanvasPanels`, their layer: placed and scaled every frame, each linked to its targets, one selected (outlined), none after a press on the drawing |
| `canvas/PinnablePanel.ts`, `canvas/pinIcon.ts` | 129, 14 | `PinnablePanel`, a side panel that can be pinned on the drawing (the side bar's blocks, the equations, the status bar): its contents moved into a canvas panel and back, and to the side while that is away; the pin button |
| `canvas/PinnedPanels.ts`, `canvas/savedPanels.ts`, `side/sideBlocks.ts` | 49, 45, 44 | The pinnable side panels by name, as a project keeps them and in the right-click list; every kind of panel in the drawing saved in and restored from a project (`SavedPanels`); the side bar's blocks as pinnables, and `inSide`, their controls wherever they are |
| `inspector/PinnedInspectors.ts` | 275 | Inspectors of parts pinned on the drawing (see [Panels in the drawing](#panels-in-the-drawing)), deprecated when their part goes; `PartWatch`, whether it has; saved in projects and restored (`saved`, `restore`) |
| `inspector/savedPins.ts`, `canvas/savedPlacement.ts` | 30, 30 | The pinned inspectors as a project file keeps them, and a canvas panel's place (the graphs' too), read back safely |
| `program/ProgramEditor.ts`, `program/CodeEditorView.ts` | 31, 103 | `ProgramEditor`, what a program window holds (named so as not to clash with CodeMirror's `EditorView`), told the window's scale if it needs it (`setScale`; CodeMirror copes with a CSS scale); the Python editor (CodeMirror 6): highlighting, Tab taking a suggestion or indenting by four spaces, long lines scrolled sideways, suggestions at once and on the page (not cut off by the window), the chip's topics completed in strings (and its own completions of fields and methods until Jedi is ready), the error's line marked |
| `program/pythonHelp.ts` | 198 | Jedi's help in the code editor, as VS Code gives it: completions with their docs beside the list; signature help on `(` and `,` (above the line, the parameter being typed in bold with its description, following the cursor through the call; Esc, leaving the call or the editor closes it; Ctrl/⌘+Shift+Space opens it); hover (300 ms) |
| `graphs/GraphPanels.ts`, `graphs/GraphPanel.ts` | 252, 552 | `GraphPanels`: the graphs, several at once: a quantity clicked shown in the selected graph panel or a new one, shift-clicked into the selected one's phase plot; kept after the run, each deprecated (stamped) when a part it graphs is removed or the design or settings differ from the run's; found again at the next run (closed if its part is gone) and when bars break; saved in projects and restored from them (`saved`, `restore`); the status bar's energy figures. `GraphPanel` (a canvas panel): one graph's state, lazy loading, mouse, its canvas's resolution following its scale |
| `graphs/spectrum.ts`, `graphs/SpectrumView.ts`, `graphs/spectrumPlot.ts` | 323, 316, 285 | Fourier analysis: the record resampled evenly, detrended, windowed, FFT (radix 2), amplitude and PSD, Welch averaging, peaks refined, damping from half power, spectrograms; a graph panel's analysis and its row of controls and mouse; drawing a spectrum and a spectrogram |
| `graphs/savedGraphs.ts` | 78 | The graph panels as a project file keeps them (place and quantities), read back safely: bad ones dropped, sizes and counts bounded, no markup in symbols but `<sub>` and `<sup>` |
| `graphs/Plotter.ts` | 495 | Drawing a time graph, a phase plot or a beam diagram on a canvas, each from steps (axes, the curve, the cursor and its tooltip; a phase plot's 2D axes or turnable box, its fading path) |
| `graphs/plotting.ts` | 181 | What graphs are drawn from: a plot box and its scales, gridlines with labelled ticks, a range fitted to the data, a line through points with holes, the cursor and its tooltip |
| `side/SideBar.ts` | 322 | The top block, tool buttons, foldable blocks, the equations panel's fold, sliding panels, the message bar's instruction; keeps the run strip current |
| `side/RunStrip.ts` | 60 | The run strip: whether the simulation runs (a light and a word), Play / Pause and Reset as icons, at the top left while the side bar is away (shown by the stylesheet, clear of the edge that brings the side bar back and of the message bar) |
| `side/SimulationBlock.ts` | 129 | Integrator, step, tolerance, drag, pull stiffness, speed, friction, gravity |
| `side/BackgroundBlock.ts` | 270 | The background, its animation and weather, and the drawing style it gives |
| `side/validBackground.ts` | 70 | A background read from storage or a project made safe: the animation's settings, the image layers that can be drawn, the drawing style by paper, the earlier single image |
| `side/ViewBlock.ts`, `side/SoundBlock.ts` | 51, 44 | Labels, following and what is followed; sound and volume |
| `side/ProjectFiles.ts` | 378 | Exporting designs and projects, opening projects, importing designs; what a project opened or resumed sets; exporting a mechanism package for training |
| `LeverDock.ts` | 203 | The lever dock |
| `cursor/Cursor.ts` | 66 | The drawing's cursor form, set by the code in charge (the input; the chips while Python loads: busy, the wheel page-wide, turned frame by frame); it decides nothing itself |
| `cursor/cursorSet.ts` | 76 | The cursor set: every form's SVG as a CSS custom property, one block per drawing style, with its hotspot and a system cursor of the same meaning as fallback; installed and decoded at start; `cursorValue(form)`. The whole page names its forms from it (style.css; the graph panel from its code) |
| `cursor/CursorLayer.ts` | 127 | Words beside the cursor, following the pointer: the tool's name when the tool changes while editing (out 3 s, then back in), what the page is busy with while it is; the toolbar's icons, names and keys |
| `cursor/cursorArt.ts` | 178 | The cursors' pictures (32 px SVG) with where the click lands: each tool's (arrow or crosshair, its toolbar icon on a plate) and the shapes (arrow, pointing, open and closed hands, move, copy, text bar, two-headed arrows, crosshair, the loading wheel in eight frames), in the page's drawing style (plain, blueprint, pencil) |
| `StatusBar.ts` | 165 | The status bar (a replay: which episode, how far through; the chips' real-time factor when their programs hold the run back) |
| `GalleryController.ts` | 288 | The user's saved projects and the examples, as the gallery shows them; saving to the project open, or as a new one; making one; going on with one after a reload |
| `CommandPalette.ts` | 192 | The right-click list's generic entries, and opening it (on a part: its own entries first) |
| `partCommands.ts` | 241 | A part's own entries (`PartCommands`): editing, what the tools do to it and its numbers, by kind of part; running, measuring and graphing it, a bar's internal forces |
| `CommandRegistry.ts` | 25 | The sources of the right-click list's other entries |

### `render/`: drawing the machine

| Module | Lines | Role |
|---|---:|---|
| `render.ts` | 461 | The scene and its types, `RenderContext`, `drawScene` (the order of layers), joined bodies' colours and hatching |
| `parts/bar.ts`, `rack.ts`, `spring.ts`, `gear.ts`, `propeller.ts`, `joint.ts`, `controls.ts`, `chip.ts` | 70–282 | A renderer per kind of part (gears with wheels, motors and housings; joints with rails, stops and the ground's pins; levers, PID controllers and sensors; chips and their wires, sagging with their slack) |
| `dimensions.ts` | 205 | Dimensions, and which one is under the mouse |
| `turned.ts` | 79 | A drawing on a turned view: the square area it is drawn on, the canvas turned, its text turned back to be read |
| `overlays.ts` | 281 | The grid, scale bar, ground line, selection box, trail (in the world or a body's frame), copy being placed, force arrows, the pull |
| `heat.ts` | 89 | Friction heat glowing |
| `draw.ts` | 68 | Canvas primitives |
| `inkstyle.ts` | 403 | Blueprint and pencil styles: a stand-in canvas that re-inks colours and redraws lines |

### `background/` and `audio/`

| Module | Lines | Role |
|---|---:|---|
| `background/background.ts` | 1,154 | `Backdrop`: scenes, sky, birds, layers by distance, soundscape |
| `background/weather.ts` | 353 | `Weather`: spells, levels, lightning, falling drops |
| `background/painter.ts` | 300 | The drawing interface for backgrounds, and its 2D implementation |
| `background/backdropgl.ts` | 548 | `GLPainter`: the background in WebGL 2 |
| `background/bgeditor.ts` | 268 | The custom background editor |
| `audio/sound.ts` | 854 | `SoundEngine`: cues, machine voices, thunder, the soundscape |

### `mechanics/`: physics

| Module | Lines | Role |
|---|---:|---|
| `model.ts` | 706 | The Design: every part as plain data (chips and wires too), with labels, defaults and helpers |
| `derive.ts` | 277 | Lagrange's equations: the Derivation's types, and `deriveSteps` putting the steps in `derive/` together |
| `derive/Topology.ts` | 103 | The parts the derivation uses and how they connect: bars and springs between joints that exist, gears with their joints, joins, the joints that take part |
| `derive/Parameters.ts` | 81 | Every mass, length, radius and constant as a symbol with its value, defined once each in order |
| `derive/Groups.ts` | 58 | Bodies joined into one, found by union-find, each placed as a single rigid body |
| `derive/Placement.ts` | 386 | The coordinates and every joint's position in them, placed through bars, gears and groups (a spanning forest), loops closed by constraints; any body's frame afterwards |
| `derive/Couplings.ts` | 248 | The constraints added once every joint is placed: gears in mesh, gears on racks, joints pinned to or sliding on a body; the slider stops' travel |
| `derive/Equations.ts` | 304 | The energies body by body, springs, Lagrange's equations, motors, and the independent constraints with Φ_q and γ, yielding progress |
| `simulate.ts` | 1,064 | `equationSets` (the equations a run evaluates, shared with mechanism packages), `NumericSystem` (compiled equations) and `Simulator` (state, KKT solve, bookkeeping, public API) |
| `simulate/GroundContact.ts` | 498 | Ground contact: joints, rims and bars on terrain peaks, friction, impacts |
| `simulate/SliderStops.ts` | 105 | Slider end stops |
| `simulate/MotorDrive.ts` | 61 | Motor torque along the speed–torque line, and its stiffness limit |
| `simulate/Controllers.ts` | 69 | Running the PID controllers, reading what they measure through `Sensors` |
| `simulate/Sensors.ts` | 128 | Reading quantities on parts (positions, angles, rates, spin) with ∂/∂q, evaluated once per state; shared by the PID controllers and the chips, allocation-free |
| `simulate/Propellers.ts` | 72 | Propeller thrust, torque and rotor drag |
| `simulate/FrictionHeat.ts` | 129 | Rayleigh friction and the heat it makes |
| `simulate/GrabSpring.ts` | 58 | The user's pull |
| `simulate/Stepper.ts` | 156 | The integrators |
| `forces.ts` | 112 | Joint forces and all loads on a body, by inverse dynamics: the result types, and `jointForces` putting `forces/` together |
| `forces/Kinematics.ts` | 109 | Joints' positions, velocities and accelerations at a state; gears' and housings' turns and rates |
| `forces/Bodies.ts` | 112 | The rigid bodies for Newton–Euler: bars, gears (a propeller as its rotor), free motor housings; each bar's motion |
| `forces/Knowns.ts` | 176 | The right-hand side: m a less the known loads (weight, drag, springs, motors, friction, point loads), listed |
| `forces/Unknowns.ts` | 192 | The joint forces to find, column by column, and readers that turn the solution into force items |
| `forces/leastSquares.ts` | 95 | A x = b by regularised least squares, with the residual and rank deficiency |
| `beam.ts` | 176 | Axial force, shear and bending moment along a bar; Euler–Bernoulli deflection |
| `fracture.ts` | 323 | Where bars break, cutting them, carrying the motion across |
| `initial.ts` | 396 | `PoseEditor`: the Initial state tool's pull, integrated |
| `fragment.ts` | 233 | Parts of a Design: box selection, extract, paste (chips go with their body) |
| `linalg.ts` | 48 | Small dense linear algebra |
| `UnionFind.ts` | 28 | Disjoint sets with path compression: which bodies are joined, directly or through others (the derivation's groups, the drawing's join colours and hatching) |
| `chips/anchors.ts` | 121 | Where chips and wire ends are: points fixed on bars, gears, housings or the ground, placed at any pose without allocating |
| `chips/wiring.ts` | 46 | Dropping chips and wires whose parts are gone; one driver per motor and per PID controller |
| `chips/WireMonitor.ts` | 106 | Wires during a run: their stretch, and snapping, checked every step |
| `chips/topics.ts` | 83 | A chip's manifest: its topics from its wires, their message types and fields, in a fixed, versioned order |
| `chips/runtime.ts` | 104 | The runtime contract: `ChipRuntime`, a tick's inputs (readings in manifest order) and outputs (commands), logs and errors |
| `chips/ChipIO.ts` | 176 | Chips' readings from the simulator (motor, PID and part states) and their commands applied (torques, targets); the fail-safe for snapped wires and crashed programs |
| `chips/ChipBank.ts` | 261 | The chips of a run without the page: the `StepGate` (wires every step, each chip's ticks, waiting on a runtime that answers by promise), statuses, events; the keys pressed and released since each chip's last tick, given at its next; the chips' ROS graphs, passed on as events |
| `run/RunCore.ts` | 153 | A run's setup without the page: the simulator with its settings, initial rates and controllers; reset (parameters varied); carrying the state into a rebuilt or broken mechanism |
| `run/controllerSpecs.ts` | 31 | The PID controllers' specs, and a part's sensor spec, from a design |
| `run/tables.ts` | 146 | The equations as tables (shared atoms, terms per output) and their reference evaluation, bit for bit the compiled functions' |
| `run/package.ts` | 160 | Mechanism packages (`.llpkg`): the design, settings, tables, initial state and chips, packed with a fingerprint |
| `run/episode.ts` | 89 | Recorded episodes from training runs (`.npz`): frames as History records them, with what the agent did; the state between frames |
| `io/npz.ts` | 237 | NumPy's `.npy` and `.npz` formats (zip archives), and the FNV-1a fingerprint hash |

### `programs/`: running chips' programs

| Module | Lines | Role |
|---|---:|---|
| `FakeRuntime.ts` | 59 | A runtime of TypeScript functions, answering at once or by promise, for tests |
| `PolicyNetwork.ts` | 118 | A trained policy's NumPy form read and evaluated (normalise, dense layers, squash, scale), and bound to a chip's manifest |
| `PolicyRuntime.ts` | 67 | Chips whose programs are policies: each tick, observations from the chip's readings, commands back, synchronously |
| `ChipProgram.ts` | 133 | Programs as the design keeps them (files as base64) and as a runtime runs them (a block program compiled as it loads); which runtime runs each kind; whether a program listens to the keyboard; a new Python program made for a chip's topics; the parameters a program declares |
| `blocks/blocks.ts`, `blocks/loadBlockly.ts` | 268, 65 | Block programs: the chip's blocks (events, keys, motors, PID, sensors, the chip) and their Python, the toolbox, compiling a workspace (each statement naming its block, `_b(id)`), a new block program, the parameters blocks name; on any Blockly (the page's, by script tag from `vendor/` or the CDN; npm's in tests) |
| `PythonHost.ts` | 133 | Chips' Python programs on a Pyodide interpreter: the stand-in written into its file system, programs loaded, ticks run (readings and commands as JSON lists); `PythonHostRuntime`, the same answering at once, in this thread (tests) |
| `PyodideRuntime.ts` | 128 | The chips' worker from the page: loading (with its stages), ticks with a 50 ms limit, Python stopped and restarted when a program does not answer |
| `worker/chipWorker.ts`, `worker/protocol.ts` | 32, 24 | The worker (a classic one, without `importScripts`, which Pyodide refuses): Pyodide loaded with `import()`, the network taken away before programs run; the messages between it and the page |
| `worker/ChipWorkerCore.ts` | 84 | What the chips' worker does with each message (`chipWorker.ts` only wires it): loading with the network there only while packages are fetched (`NetworkGuard` takes it away from the scope and its prototypes, and gives it back), ticks, resets |
| `RoutingRuntime.ts` | 46 | Several runtimes as one, each chip on the runtime for its kind (their results, graphs included, merged) |
| `ProgramTrust.ts` | 60 | Which programs this browser has run before (fingerprints in its storage), so those that came in a file are asked about first |
| `assets.ts` | 41 | Where Pyodide and Blockly load from: `vendor/` beside a served page, else the CDN; their versions |
| `language/PythonAssist.ts`, `language/assistWorker.ts`, `language/PythonAssistHost.ts`, `language/_linkage_assist.py` | 94, 34, 99, 198 (Python) | The code editor's help with Python (Jedi, on a Pyodide of its own): one worker for every code editor, started with the first, apart from the chips' worker; answers null until it is ready (or if it cannot load); the stand-in and its stubs written into its file system, the packages a program imports fetched for it to read; completions (private names only once `_` is typed) with each one's docs on request, the signature of the call at the cursor (its parameter's own description from the docstring: reST, Google or NumPy), what a name is (`def f(x)`, `x: float`), and a definition's `#` comment where it has no docstring |
| `language/AssistWorkerCore.ts` | 44 | What the editor's worker does with each message: starting Jedi once, a program's packages fetched before answering |
| `python/` | 1,325 (Python), 144 (stubs) | The `rclpy` stand-in: `_linkage_host.py` (each chip's program in a namespace of its own; subscriptions, then timers, at its ticks; console, simulated time, errors with their line, key events to `/keyboard`, the chip's ROS graph with a tick when it changed), `rclpy/` (`Node`, publishers, subscriptions, timers, clock, logger, parameters, executors; services and actions refused by name), the messages (`std_msgs`, `sensor_msgs`, `linkage_msgs`, `builtin_interfaces`, each with a `.pyi` stub giving the code editor its fields, types, defaults and units; only the editor's worker reads them), `linkage` (attached files), `linkage_blocks` (what block programs compile to: one node, handlers for the events, display units converted) |

### `training/` and `panels/training/`: training runs in the app

| Module | Lines | Role |
|---|---:|---|
| `training/RunSource.ts` | 120 | `RunSource`: a run's record (run.json, metrics, episodes, package, checkpoints), and `FileBackedRun`, the record read from a run's files |
| `training/FileSource.ts` | 62 | `FolderRun` (a picked folder) and `ZipRun` (a zip of one) |
| `training/ServerSource.ts` | 135 | The training server the app was opened from (`ServerConnection`): runs listed, started (as the open project's), controlled, followed live over a WebSocket; `ServerRun`, a run's files fetched as a folder's are read |
| `training/TrainingSpec.ts` | 123 | The training spec as the app writes it; parts by name, value shaping for rewards, a spec to start from for a chip, the checks made before sending |
| `training/checkInBrowser.ts` | 56 | Check in browser: a checkpoint's policy run in the app from a recorded episode's start, and how far the two runs part |
| `panels/training/TrainingPanel.ts` | 302 | The Training panel: the run in brief, its learning curve (growing live on the server), its episodes to replay or check, its checkpoints to load onto the chip; on the server, the runs list (the open project's, or every project's), starting a run, Stop, Pause and Resume; the Training block's buttons |
| `panels/training/SpecEditor.ts` | 309 | The spec editor: observations, commands, reward terms and endings (templates or expressions), episodes, variation, engine, algorithm and network, in forms; started on the server or saved; the spec of what is open (`keptSpec`, `keepSpec`: saved in projects) |
| `panels/training/specForm.ts` | 250 | The spec editor's form: reward terms and endings read from a spec's expressions (templates in order, else custom), each section's HTML (`SpecForm`), and a setter per plain control |
| `panels/training/LearningCurve.ts` | 127 | The learning curve on a canvas: training returns by step, evaluations as dots |

### `headless/`: the app without the page (Node)

Built into `web/dist/headless.mjs` by `npm run build` (`vite.headless.config.ts`), so the training tools run the very physics the app runs.

| Module | Lines | Role |
|---|---:|---|
| `main.ts` | 38 | The command line: `examples`, `design` (an example's design as JSON), `export` (a design, project or example to a `.llpkg`; a project with its own Simulation block settings, flags over them), `serve` (the engine), `policy` (a policy's commands, to check against Python) |
| `commands.ts` | 132 | The commands (examples, design, export with its package settings, policy, serve), given what they read and write so tests can run them; `main.ts` only wires them to Node |
| `EngineServer.ts` | 218 | The training engine over a byte stream: frames, OPEN (checking the package's fingerprint by deriving again), RESET, STEP, STATE, CLOSE |
| `HeadlessEnv.ts` | 134 | One training environment: a `RunCore` and its `ChipBank`, one chip driven by an agent; reset to the chip's first tick, step to its next |
| `AgentRuntime.ts` | 46 | The chip's runtime whose program is an agent's actions: each tick waits on a promise the next action settles |
| `probes.ts` | 91 | Values beyond what the chip senses, for rewards: any part's quantity, energies, contacts, a wire's stretch, the time |
| `node.d.ts` | 52 | The few Node APIs used, declared without @types/node (whose globals would change the browser code's types) |

### `ui/` and `cas/`

| Module | Lines | Role |
|---|---:|---|
| `ui/presets.ts` | 1,347 | The example mechanisms and their descriptions (two with chips' Python programs, one with a block program) |
| `ui/measure.ts` | 316 | What can be measured on a part, and values in engineering units |
| `ui/gallery.ts` | 402 | The gallery panel |
| `ui/palette.ts` | 246 | The right-click search list |
| `ui/eomPanel.ts`, `ui/eomLatex.ts` | 254, 165 | The equations panel, typeset in slices; a Derivation as LaTeX |
| `ui/autohide.ts` | 195 | Panels that slide away and come back; reports when the user leaves and truly comes back |
| `ui/hideTiming.ts` | 198 | When a panel goes: `HideTiming`, fixed or `AdaptiveHideTiming` (rent-or-buy over the user's recent away times, kept by an `AwayStore`) |
| `ui/messages.ts`, `ui/dialog.ts`, `ui/files.ts` (with folder picking), `ui/scrub.ts`, `ui/dom.ts` | 11–144 | The message bar, dialogs, files, number boxes, DOM helpers |
| `cas/poly.ts`, `cas/codegen.ts`, `cas/latex.ts` | 377, 121, 138 | Symbolic polynomials; compiling them to JavaScript; typesetting them |

`npm run docs` lists every module with its members.

## python/: training controllers

`linkage_lab`, installed with `pip install -e python`. It reads packages, opens environments on an engine, evaluates the spec's rewards, trains, and writes run folders (see [training-plan.md](training-plan.md)).

| Module | Lines | Role |
|---|---:|---|
| `package.py` | 141 | Reading a package's header: the chips' manifests, parameters, coordinates, parts by name |
| `spec.py` | 198 | `TrainingSpec`: the JSON spec, checked alone and against a package (and, for the C++ engine, that it runs the package) |
| `reward.py` | 232 | `RewardModel`: rewards and endings as expression trees, compiled to NumPy over all environments; the probes they need |
| `engines/base.py`, `engines/node.py` | 72, 172 | The `Engine` interface; `NodeEngine`, the headless app in Node processes (environments shared out, stepped in parallel) |
| `engines/cpp.py` | 366 | `CppEngine`, the C++ engine in threads; `build_config`, the package as the engine's plain arrays (the chips' bindings, sensors and wires worked out as the app's TypeScript does; the ground, friction, the joints' bodies, slider stops, propellers, rims and bars as point indices and coordinates) |
| `env.py` | 204 | `LinkageVecEnv`, a Stable-Baselines3 vectorised environment: observations and scaled actions from the spec, rewards and endings, episodes recorded |
| `trainers/sb3.py` | 56 | `Sb3Trainer`: PPO or SAC on normalised observations and rewards; the policy as arrays |
| `train.py` | 189 | `TrainingRun`: environments, trainer, run folder, evaluations with checkpoints, the best kept |
| `recorder.py` | 136 | `RunStore`: `run.json`, `metrics.jsonl`, episodes as `.npz`, checkpoints |
| `policy.py` | 133 | Exporting policies (NumPy form, `policy.json`, ONNX) and evaluating the NumPy form |
| `server/app.py`, `server/runs.py` | 180, 256 | The local server (FastAPI): the app's page, the API (token, `Host` and `Origin` checked; specs and packages, never code), a run's files, the live WebSocket; `RunManager` (a run's project in its `project.json`, listed by it), runs trained one at a time each in a process of its own |
| `cli.py` | 131 | `linkage-lab train` (with `--engine`), `export`, `examples`, `serve` |

Its tests (`python/tests/`, pytest) cover the package header, specs and rewards, the engine (the same results split over one or several processes; parameters and rates at reset; its errors), the environment (scaling, endings, recording), policies (the NumPy form against ONNX, and against the app's own evaluation), a short run of PPO and SAC writing its folder, the C++ engine against the Node engine on every example, as drawn and again with friction and RK45, the frames recorded too (skipped if it is not built), a project packaged with its own settings, and a short run on it, the server (its guards, a run started and followed live to its end, its files kept in its folder, a bad spec refused, a run stopped), and (marked slow) PPO learning to swing the pendulum up.

## cpp/: the C++ training engine

`linkage_engine`, a Python extension (nanobind, scikit-build-core), built with `pip install --no-build-isolation -e cpp` into `python/.venv`. A port of the app's numeric half, compiled without fused multiply-add or fast-math so it computes as V8 does; `python/linkage_lab/engines/cpp.py` drives it.

| File | Lines | Role |
|---|---:|---|
| `include/linkage/engine.hpp` | 317 | The configuration (tables, springs, motors, controllers, anchors, wires, reads, writes, probes, the terrain, friction, joints' bodies, stops, propellers, rims) and the classes: `System` (the equations from their tables), `Simulator`, `Env`, `Batch` |
| `src/engine.cpp` | 964 | Table evaluation, mass and force, the KKT solve, projection, the fixed-step integrators, motors, PID controllers, sensors, wires, chip ticks and probes (ported from `simulate.ts`, `Stepper.ts`, `Controllers.ts`, `Sensors.ts`, `ChipIO.ts`, `WireMonitor.ts`, `HeadlessEnv.ts`, `probes.ts`, in their order of operations); `Batch` steps environments in threads; the step split near the ground or a stop |
| `src/forces.cpp` | 779 | What the simulator adds to the equations' forces, and RK45: friction and its heat, propellers, ground contact (joints, rims, bars across peaks; the terrain; impacts and sliding), slider end stops, Dormand–Prince sub-steps (ported from `FrictionHeat.ts`, `Propellers.ts`, `GroundContact.ts`, `SliderStops.ts`, `Stepper.ts`); `jsHypot`, V8's `Math.hypot` |
| `src/bindings.cpp` | 271 | `Batch(config, envs, threads)`: `reset`, `step` (the global lock released), `state` (a frame as `History` records it, with its loads: contacts, air, stops) |
| `CMakeLists.txt`, `pyproject.toml` | | The build |

## main.ts

`main.ts` (995 lines) makes the objects in an order where each one's constructor only uses what exists already; everything else is reached through getters, when it is first used. Most of its length is these getters, one per dependency, which keep each class's dependencies explicit. Its own functions coordinate several objects at once:

- `designChanged`: after any edit, the design is marked unsaved, the ground gives way under what moved, the design is kept, the equations are derived again and the inspector redrawn.
- `undo`, `openPreset` (an example), `togglePlay` (ending what editing was under way first).
- What editing does when a run starts and stops (`session.on('started' | 'stopped')`).
- `window.linkageLab`, for the console and the smoke test.

## Tests

Unit tests (Vitest) sit beside the code. The browser tests (Playwright) share `web/e2e/lab.ts` (the page, `test` with coverage for `npm run crap`, helpers); `web/e2e/tools.spec.ts` drives every editing tool from designs of its own (`window.linkageLab.loadDesign`): drawing each kind of part (meshing with gears and racks, a rack turned tangent), pins and rails with and without stops, the one-click tools (mass, motor, lever, PID controller and its sensor, lock, delete), joining and dimensions, selecting (dragging joints and groups, cycling, copy, cut, paste, duplicate, select all, delete), the initial state (a pose pulled, a rate set, cleared), the ground's waypoints, and wiring a chip. `web/e2e/leftovers.spec.ts` covers what the rest leave out (a chip's program files and parameters, renaming wires, deflection settings, lightning, waypoints, an initial state on a rail with stops, a pull as a bar breaks, the right-click list by mouse); `web/e2e/files.spec.ts` works the file dialogs (projects, designs, imports, a package), the gallery and the background editor; `web/e2e/panels.spec.ts` the smaller controls (settings kept in the browser, number boxes dragged, levers, a PID controller's sensor, the right-click list by keyboard, the beam colouring). `web/e2e/graphs.spec.ts` works the graph's mouse (each axis and the plot, phase plots, a bar's diagram) and the status bar's energy figures. `web/e2e/inspector.spec.ts` works every control of the inspector for each kind of part in examples that have them, editing and while it runs. `web/e2e/run.spec.ts` runs mechanisms of its own: bars breaking while it runs (and Reset putting them back), a setting changed mid-run rebuilding it in place, and the forces on welded bodies, a joint and a gear measured where they are drawn. The smoke test, `web/e2e/smoke.spec.ts`, opens every example and runs it, and works the inspector (every kind of part), the side bar learning when to hide, the run strip while it is away (Play, Pause, Reset, the keyboard; clear of the edge and the message bar), graphs, phase plots, a beam diagram, drawing, undo, pulling, the right-click list (every block's entries), the gallery, the drawing styles, the cursor (each tool's from the set, at once for a tool key and Play, the blueprint style's by the stylesheet alone; the set on the panels, a button, a menu, a number box and a field, in the code editor and on blocks), the tool's name beside it (and not for the right-click list's one-click use of a tool), a run's cursors (arrow, open and closed hand), a replay's (a pointing hand over a part), the loading wheel while the chips' Python loads (on the panels too, turning, with its text, gone once the program runs), a chip wired to a joint whose wire snaps, a program window (opened at its size after zooming out, selected and outlined, dragged and collapsed by its title bar, enlarged and back, scaled with the zoom, its program's name only and then blank when drawn small, dragged by any part then, none selected after a press on the drawing), the block editor in a zoomed window (a block and the workspace dragged follow the pointer), the code editor (Tab, suggestions, errors) and its Python help (signatures while typing a call, hover, suggestions' docs), a chip driven by the keyboard (and Option for the shortcuts meanwhile), a running chip's ROS graph (and its wire snapping; a chip clicked while it runs), exporting a mechanism package, opening a training run, replaying its episode and loading its checkpoint onto the chip, describing a training run in the spec editor and saving its spec, and (with the Python environment) training on the local server through the editor, followed live, on the built page. It reaches the app through `window.linkageLab`, set at the end of `main.ts`.

Test helpers live in `web/src/testing/` (left out of coverage): `canvas.ts`, a canvas 2D context recording every call (and jsdom's canvases made to hand them out); `audio.ts`, a Web Audio context whose nodes accept anything; `scenes.ts`, every example in every drawing style, editing and running, with each selection, preview and overlay; `backdrops.ts`, every background scene at times of day and in every weather, drawn frame after frame; `plots.ts`, every kind of plot (a graph, phase plots in 2D and 3D, a bar's diagram) following and scrolled back, with holes, flat and hovered, in each style, and canvases that record what is drawn on them.

| Test | Lines | Covers |
|---|---:|---|
| `mechanics/derive.test.ts` | 1,740 | Derivation and simulation of every kind of part and example |
| `mechanics/beam.test.ts` | 176 | Internal forces and deflection against exact answers |
| `mechanics/forces.test.ts` | 211 | Joint forces; a load on a bar named by its ends; friction and drag among the loads; a singular system reported |
| `mechanics/fracture.test.ts` | 131 | Breaking and carrying the motion across |
| `mechanics/fragment.test.ts` | 149 | Copy and paste; chips, wires and dimensions going with their parts |
| `mechanics/chips/chips.test.ts` | 138 | Anchors, wires snapping, names, pruning, normalising, copying and breaking with chips |
| `mechanics/chips/bank.test.ts` | 242 | The manifest; ticks at the chip's rate with commands held and clamped; keys given once, at each chip's next tick; readings against the simulator; the same run twice and with a runtime answering by promise; snapping and crashes cutting a motor off; rebuilds and restarts; RunCore's reset and varied parameters; chips riding on a gear or a housing, their wires snapping; a runtime whose loading or ticks fail |
| `mechanics/run/package.test.ts` | 79 | Tables against the compiled functions, bit for bit, for every example; packages read back exactly; starting where the app starts; a changed file refused |
| `headless/headless.test.ts` | 78 | An engine episode against the app's run of the same commands, bit for bit; frames split across chunks; a package from other physics refused |
| `training/training.test.ts` | 61 | Recorded episodes read back and interpolated; runs from a zip: paths below the run's folder, a metrics line still being written, checkpoints |
| `programs/python.test.ts`, `programs/programs.test.ts` | 406, 50 | The `rclpy` stand-in on a real Pyodide (in Node): the usual node template unchanged, timers and clocks, errors with their lines, what is refused, wire status, the keyboard (`/keyboard`, and the key blocks), the guide's example programs as written (`docs/chip-programs-guide.md`), the ROS graph reported at the first tick and when it changes, parameters and attached files, repeatable randomness; a Python controller moving the pendulum bit for bit as the same one in TypeScript; both examples' programs; a new program as made; block programs compiled with Blockly in Node and run (the arm's sweep, variables shared between events, loose blocks idle, errors on their blocks, a wire gone); trust, routing, the libraries' versions |
| `panels/inspector/rosGraph.test.ts` | 56 | The graph's layers (what comes in, then each node below what it reads, the commands last), what the wires' topics connect to, snapped and unused topics, a cycle; a wide layer wrapped; the SVG drawn the same (snapshots) |
| `app/ChipKeyboard.test.ts` | 23 | Keys named for programs; shortcuts with Option read by the physical key; which programs listen to the keyboard |
| `programs/language/assist.test.ts` | 131 | Jedi's help on a real Pyodide (in Node; skipped if Jedi cannot be fetched): signatures with the parameter being typed and its description, messages' fields as signatures, hover on fields, variables, functions and modules, doc comments, completions with docs and private names hidden, the stubs matching the messages' modules |
| `panels/program/program.test.ts` | 24 | Completing a chip's program: its topics in strings, fields and methods after a dot |
| `app/Follower.test.ts` | 202 | What is followed and picked; the view kept with a body, from one to another, upright after; a body's frame; a joint's path in it |
| `app/savedRun.test.ts` | 119 | Every example run, saved and opened: the same frames, and joint forces to the rates' 7 figures; bars broken; parameters changed while it ran; records refused; files that are not a run |
| `panels/graphs/spectrum.test.ts` | 150 | The FFT against the DFT; resampling uneven frames and holes; detrending; windows; a sine's frequency and amplitude, white noise's PSD (Parseval); Welch; peaks, not sidelobes; damping from half power; a spectrogram following a change |
| `panels/graphs/SpectrumView.test.ts` | 209 | A graph's spectrum worked out from its window (again for a new one at most every 200 ms), its controls, its mouse; a spectrogram's; drawing both in every style; in a project |
| `panels/graphs/savedGraphs.test.ts` | 31 | Graphs in a project file: read back as saved, bad ones left out, bounded, markup kept out |
| `app/drawing.test.ts` | 84 | Every example saved and opened again is the same drawing, and another when changed; Undo; a design's signature; the project open, kept beside the drawing |
| `panels/canvas/PinnedPanels.test.ts` | 34 | Side panels and program windows in a project file: read back as saved, bad ones left out; a place's order; when a panel is away and back |
| `panels/inspector/savedPins.test.ts` | 21 | Pinned inspectors and panels' places in a project file: read back as saved, bad ones left out, bounded |
| `panels/inspector/PinnedInspectors.test.ts` | 44 | A pinned part's own data by kind; when it is gone, and when it is back; where a pinned panel opens |
| `panels/canvas/CanvasPanel.test.ts` | 42 | How much of a canvas panel shows at each scale; its pointer from its nearest edge |
| `programs/policy.test.ts` | 89 | A policy's evaluation against the formula; binding to a chip; programs as attachments; a policy driving the chip, and a run checked against its own record parting by nothing |
| `mechanics/integrators.test.ts` | 92 | Each integrator's order and energy behaviour |
| `cas/poly.test.ts` | 60 | Symbolic algebra |
| `background/weather.test.ts` | 176 | Weather spells, triggers, snow |
| `background/soundscape.test.ts` | 57 | Background sounds |
| `render/inkstyle.test.ts` | 130 | Drawing styles and joined-body hover, propellers included |
| `panels/cursor/cursorArt.test.ts` | 72 | A picture per form in each drawing style, where its click lands, the wheel's frames, the icon's classes made attributes; the set: a custom property per form and frame in each style, hotspots and fallbacks |
| `tools/CursorPolicy.test.ts` | 52 | The cursor for what a press does: editing (the tool, a copy, the background), running (pull, select, arrow, pulling), replaying (measure) |
| `ui/measure.test.ts` | 53 | Engineering units: prefixes, rounding, fixed width |
| `ui/hideTiming.test.ts` | 88 | The best delay for given away times; learning, bounds, memory, the cap |
| `ui/eomLatex.test.ts` | 33 | Typesetting |
| `e2e/smoke.spec.ts` | 1,114 | The built page in Chromium (above), with Pyodide served from `node_modules` in place of the CDN |
| `mechanics/derive.examples.test.ts` | 78 | Every example derives: sizes, a symmetric mass matrix with no negative inertia, the drawing satisfying every constraint; progress reported in order; joints riding on gears and housings, groups without a bar |
| `mechanics/initial.test.ts` | 73 | Setting the initial state: material points on joints, bars and gears; pulling a four-bar's crank with the loop kept closed; rates set by the mouse |
| `mechanics/model.test.ts` | 46 | What a chip is wired to; what a sensor measures and its names; a waypoint's share of the ground's height |
| `mechanics/io/npz.test.ts` | 50 | `.npy` round trips of every type, 64-bit integers and version-2 headers as NumPy writes them, what it refuses; `.npz` archives |
| `mechanics/run/RunCore.test.ts` | 24 | A run carrying on with a bar broken, time and energy kept |
| `mechanics/simulate/GrabSpring.test.ts` | 59 | The mouse's pull on a gear and along a bar; sensing a gear's turn and rate |
| `render/turned.test.ts` | 60 | A turned view both ways; the area it is drawn on; its text turned to be read |
| `render/render.test.ts` | 19 | Every example drawn in every style, still and running, with every selection, preview and overlay (no throw, no infinite coordinate) |
| `render/dimensions.test.ts` | 40 | Picking a dimension up by its line or its text; lengths upright, on the bar's upper side |
| `render/inkedContext.test.ts` | 52 | Every path method drawn in each style; colours in every notation; where a sensor sits |
| `background/background.test.ts` | 78 | Every scene at every time of day, in every weather, frame after frame; custom images loading and drawn; an image file kept or redrawn smaller; shooting stars |
| `audio/sound.test.ts` | 87 | Every cue sounds (once if fired twice at once); settings kept; the machine's voices and the background's sounds, steady and occasional, on a fake audio context |
| `headless/commands.test.ts` | 66 | The headless commands: examples, a design, export (by name, from a project with its settings, a design file, refused ones), serve, the usage |
| `programs/worker/ChipWorkerCore.test.ts` | 65 | The network taken away from a scope and its prototypes and given back; loading, ticks and resets; failures answered |
| `programs/language/AssistWorkerCore.test.ts` | 26 | Jedi started once, a program's packages fetched, requests answered or refused before it starts |
| `training/TrainingSpec.test.ts` | 46 | Reward shapes, the default spec, the spec's problems in order, parts named as the trainer names them |
| `e2e/leftovers.spec.ts` | 247 | What the other browser tests leave out: a chip's Python program uploaded with parameters, files attached and removed, downloaded, its wires renamed, a policy's files asked for; deflection settings, lightning with thunder, a waypoint added and edited; an initial state on a rail with stops, everything deleted, a bar pulled as it breaks; the right-click list by mouse |
| `e2e/follow.spec.ts` | 221 | The view following a body in the browser: picked, from the right-click list, lost when deleted; kept and turned with, worked where it shows, zoomed and panned, upright after; the background turning (WebGL and 2D); in a project |
| `e2e/files.spec.ts` | 409 | Files and the gallery in the browser: a project exported and opened again, designs exported, imported (added, or in place of the drawing) and refused, a package exported; saving to the project open or as a new one (each way none is open), a new project, a reload with one open; the gallery's projects opened (asked about unsaved changes), updated, renamed, imported and deleted; the background editor with images |
| `e2e/panels.spec.ts` | 159 | Settings kept in the browser read back (good and odd ones); number boxes dragged; levers dragged and centred; a PID controller's sensor picked; deleting a gear with its lever and controller; the right-click list by keyboard and its sliders; the beam colouring; panning |
| `e2e/panelsize.spec.ts` | 187 | Panels in the drawing in the browser: resized by the corner, scaled down past their smallest and back; drawn small, popped up and back, kept or moved; drawn smaller, a click doing nothing; enlarged, in the middle whatever the view does, shrunk back by a click elsewhere |
| `e2e/spectrum.spec.ts` | 98 | A pendulum's spectrum in the browser: its frequency as theory has it (to 0.01 Hz), every setting, the mouse, a spectrogram while it runs, none for a phase plot, in a project |
| `e2e/graphs.spec.ts` | 417 | The graph's mouse in the browser: the wheel, drags and double clicks on each axis and the plot, enlarged, phase plots built, turned and taken apart, a bar's diagram, while running; every energy figure on the status bar; graph panels in the drawing (a second one opened when none is selected, a phase plot into the selected one, a click replacing what the selected one shows, the record kept after Reset, deprecated by a dragged joint and a deleted bar and back on Undo, the deleted bar's graph closed at the next run, enlarged and back, scaled with the zoom); graph panels saved in a project with their run, their plots back pixel for pixel, stamps too; a contact's graph over two runs; bars breaking under a graph, saved and opened; the gallery with no room for a run |
| `e2e/pins.spec.ts` | 613 | Panels pinned on the drawing in the browser: the equations and the status bar (not at the side, live, back when closed), inspectors (each edited on its own, number boxes dragged, a press just after typing in another, links moving with parts), quantities graphed from them, deprecated and back, every kind of part, saved in a project and opened again; the side bar's blocks; away during a run and back; every kind of panel in a project |
| `panels/graphs/GraphPanel.test.ts` | 15 | Which part of a graph a point is over; the place along a bar under the mouse |
| `panels/side/RunStrip.test.ts` | 30 | The run strip's Play button: its icon from the first render; Pause, Resume and the state in words; its buttons |
| `ui/palette.test.ts` | 51 | The right-click list's rows: hovered, clicked (not on their own control); a row's slider and number box moved, set with Enter, up and down from a slider, Esc |
| `panels/side/ProjectFiles.test.ts` | 25 | A project's settings put back on the side panel as if by hand (events only for those that change; the wrong kind of value, settings kept elsewhere and controls elsewhere left alone); its beam colouring |
| `panels/training/LearningCurve.test.ts` | 29 | A training run's curve: no metrics, the returns as a line and evaluations as dots (not a number: none), steps shortened, the legend; a flat curve |
| `panels/side/validBackground.test.ts` | 118 | A background made safe: scenes, strength and animation checked, good layers kept and bad ones dropped, the drawing style by paper, the earlier single image |
| `ui/eomPanel.test.ts` | 51 | The equations panel: an error, nothing drawn, progress slice by slice, every section, a long equation shown on demand |
| `panels/inspector/JointSection.test.ts` | 28 | A rail's stops: each end's side of zero, blank for none, restitution clamped; set from text on a rail only |
| `e2e/inspector.spec.ts` | 114 | The inspector worked control by control in the browser (every field, box, list and button of each kind of part, editing and while it runs; the measurements graphed) |
| `panels/StatusBar.test.ts` | 112 | The status bar's words editing, on an error (told once), running with every figure, replaying; rewritten only on a change; its energy buttons |
| `panels/CommandPalette.test.ts` | 136 | Every kind of part's own entries editing and running, each run and each number set (a snapshot); the general entries from the side panel; opening on a part, a chip, nothing |
| `panels/training/SpecEditor.test.ts` | 235 | Terms and endings read as rows; every kind of term and ending edited into the spec; observations, commands, rates, varied parameters and learning settings; saving, starting and problems; another chip, starting over, loading, reopening; no chip |
| `panels/graphs/Plotter.test.ts` | 150 | Ticks, labels and fitted ranges; a graph's window, layout, curve through holes, cursor and tooltip (the nearest value known), notes, a range set by hand; phase plots in 2D and 3D, hovered near and far; a bar's diagram, its loads' places and hovered value; every plot in every style |
| `app/normaliseDesign.test.ts` | 57 | Designs from older versions brought up to date, step by step |
| `tools/GroundEditor.test.ts` | 8 | Where a new waypoint goes along the ground, and not on one already there |
| `e2e/run.spec.ts` | 85 | Running mechanisms of the tests' own in the browser (above) |
| `panels/training/TrainingPanel.test.ts` | 49 | The server's runs listed: the open project's, those of none, every project's with whose each is; a server not answering |
| `training/ServerSource.test.ts` | 51 | The server's calls with the token and JSON, what it says went wrong, a run's files through it |

## API reference

`npm run docs` generates an HTML reference of every module, class, function and type from the code's `/** … */` doc comments, with [TypeDoc](https://typedoc.org). It writes to `docs/api/` (not committed); open `docs/api/index.html`.

- **Configuration:** `web/typedoc.json`.
- **Its own TypeScript:** TypeDoc needs TypeScript 6, while the app builds with TypeScript 7, so TypeDoc lives in its own small package, `web/tools/docs/`, which `npm run docs` installs on first use. TypeScript 6 is stricter about types inferred in a cycle, which is why the objects in `main.ts` have their types written out.
- **Module descriptions:** a file's opening doc comment describes the module only if it ends with an `@module` tag. Every file has one; give new files one too, or the comment attaches to the first export instead.

## Where it is still tangled

- **`main.ts`'s getters are long.** Each class's dependencies are explicit, at the cost of about 600 lines of wiring. A class with many dependencies (`FrameLoop`, `CommandPalette`, `Inspector`) is a sign it still does several things.
- **The inspector's lever, PID and propeller sections are still methods of `Inspector`**, not sections of their own like the others.
- **Hit testing is not shared with drawing** except for propellers; each kind's hit test is in `PartLocator`, its shape in its renderer.
- **`ui/presets.ts` and `background/background.ts` are large**, but each is one kind of thing (example data, scene drawing).
