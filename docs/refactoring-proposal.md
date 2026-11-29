# Refactoring proposal: giving each part of the code one job

*Proposal, 28 November 2026; carried out the same day through phase 6. See [Status](#status) for what was done, what differs from the plan, and what is left.*

How to reorganise the code so that each class or module has one clear responsibility, owns its own state, and is reached through a small interface. It covers `main.ts` first, then `render.ts`, `simulate.ts` and `derive.ts`. Each phase below can be shipped on its own, with the app behaving the same and the tests passing.

Contents: [Status](#status) · [What is wrong today](#what-is-wrong-today) · [What to keep](#what-to-keep) · [Principles](#principles) · [Target design](#target-design) · [Phases](#phases) · [Risks](#risks) · [Decisions needed](#decisions-needed)

## Status

Carried out on 28 November 2026, phase by phase, with the unit tests and the smoke test passing after every step. [code-structure.md](code-structure.md) describes the result.

| Phase | Done | Notes |
|---|---|---|
| 0. Safety net | yes | `e2e/smoke.spec.ts` (Playwright 1.61), `npm run test:e2e`. |
| 1. Features out of `main.ts` | yes | `GraphPanel` and `Plotter`, `LeverDock`, `StatusBar`, `GalleryController`, `CommandPalette`, `ForceAnalysis`, `BeamAnalysis`. Breaking moved in phase 2, with the run. |
| 2. Core state | yes | `DesignDocument`, `SimulationSession` (with breaking), `Deriver`, `History`, `Viewport`, `SelectionModel`, `JointTrail`, `FrameLoop`; events for the run and the record. |
| 3. Tools | yes | `Tool`, `ToolController` with its ordered modes, a class per tool, `RunTool` for working the running mechanism; `PartLocator`, `PartEditor`, `Snapper`, `GroundEditor`. |
| 4. Inspector and blocks | yes | Inspector sections for joints, bars, springs, gears, the ground and groups; side-panel blocks; `CommandRegistry`. The lever, PID and propeller inspectors are still methods of `Inspector`. |
| 5. Rendering | mostly | `RenderContext` replaces `render.ts`'s module state; a renderer per kind of part in `render/parts/`. Every example draws identically, pixel for pixel, in all three styles. The part-kind registry was not built: shapes are shared with the hatching for propellers (where the bug was), and a registry over the existing per-kind hit tests and inspector sections would mostly add indirection. |
| 6. Simulator | yes | Force elements in `mechanics/simulate/` (`GroundContact`, `SliderStops`, `MotorDrive`, `Controllers`, `Propellers`, `FrictionHeat`, `GrabSpring`) and `Stepper`. Checked bit for bit against the simulator before: every example, and every integrator on nine of them, gives exactly the same motion. The integrators stay together in `Stepper` (they share their stage buffers) rather than one strategy object each. |
| 7. Derivation | yes | Done on 29 November 2026 to bring every function under a CRAP score of 10: the shared locals became the state of classes with one job each, in `mechanics/derive/` (`Topology`, `Parameters`, `Groups`, `Placement`, `Couplings`, `Equations`), which `deriveSteps` puts together. Checked against the generator before on every example, with gravity on and off: the same coordinates, parameters, warnings and equations, value for value. |

**Folders:** the layout below, except that `ui/` remains for small widgets, the equations panel and the examples.

**Dependencies:** each class names what it uses as an interface, `<Class>App`, which `main.ts` fills with getters; this keeps dependencies explicit but makes `main.ts` long (about 740 lines, most of it this wiring).

## What is wrong today

Measured on the code as of commit `dd7068f`, before the refactoring.

| Problem | Evidence | What it costs |
|---|---|---|
| **`main.ts` holds the whole app** | 6,478 lines; 69 `let` and 159 `const` at module level; 214 functions. `design` is referenced 324 times, `sim` 186. | Any function can change any state, so nothing in it can be tested or reused on its own, and a change in one feature can break another. |
| **One pointer handler serves every tool** | `pointerdown` alone is about 400 lines. It checks about a dozen modes in a fixed order (panning, background editor, initial-state pull, duplicate placement, PID sensor pick, pause-press, grab, drawing, rails, box selection, dragging, ground drag). | Adding a tool means editing this handler, and the order of the checks decides behaviour. |
| **Whole features live in `main.ts`** | Graphs and phase plots (1,118 lines), the gallery hooks (449), breaking and beam colouring (423 + 121), the lever dock (356), the right-click commands (312), the initial-state tool (277). | The biggest features have no module, no interface and no tests. |
| **Part-kind logic is spread across modules** | `kind === 'link' / 'gear' / …` checks: 72 in `main.ts`, 31 in `render.ts`, 9 to 4 in five more. A propeller is a special case (`.propeller`) in all 8 of those modules, 28 times in `main.ts`. | Adding or changing a part kind touches about 8 files. The propeller hatching bug fixed in `a24cd85` came from geometry written twice, once for drawing and once for hatching. |
| **`render.ts` keeps hidden state** | Module-level variables set at the start of each frame and read deep inside: `showLabels`, `inkName`, `groupColors`, `bendOf`. 2,002 lines draw every kind of part. | Drawing functions depend on state no one passes them, so they only work when called through `drawScene`, which sets it first; none can be reused or tested on its own. |
| **`Simulator` does everything** | 1,946 lines: integrators, ground contact, slider stops, friction, motors and their stiffness limiter, PID controllers, propellers, the grab spring and energy bookkeeping, in one class. `accelerations()` calls each `apply…` in a fixed list. | Every new force means editing the class, and its parts can't be tested apart. |
| **`deriveSteps` is one function** | About 920 lines in one generator, in sections for parameters, coordinates, joined bodies, gears, racks, pins, stops, energies, springs, motors and constraints. | Each component's contribution to the Lagrangian is mixed with the rest. |

## What to keep

- **The layering.** `cas/` and `mechanics/` don't know about the page, and that's where most tests are. Keep it.
- **The design as plain data.** `Design` is plain JSON: it's saved to files, cloned for undo and brought up to date by `normaliseDesign`. Don't turn parts into class instances. Behaviour goes in objects that act *on* the data (below).
- **Pure functions stay functions.** Geometry, `cas/`, `beam.ts`, `linalg.ts` and `engineering()` have no state; making them classes would add nothing.
- **The hot loops stay allocation-free.** `Simulator` works in preallocated `Float64Array` buffers. New interfaces in it must do the same.

## Principles

1. **Single responsibility.** A class has one reason to change: the lever dock changes when the dock changes, not when graphs do.
2. **State has one owner.** Each piece of state belongs to one class, which is the only one that changes it. Others read it through methods or hear about changes through events.
3. **Dependencies come in through the constructor.** No class imports `main.ts` or reaches for a module-level variable. What it needs is passed in, which is also what makes it testable.
4. **Program to small interfaces.** `Tool`, `ForceElement`, `Contribution`, `PartRenderer`: callers loop over a list instead of switching on a kind.
5. **Composition over inheritance.** Use inheritance only for a shared base that really is shared, such as a `Panel` that owns a DOM element and hides itself.
6. **Behaviour by part kind, in one place per kind.** Everything about propellers that isn't physics (hit testing, its shapes, drawing, label, inspector) sits in one propeller module.

## Target design

```mermaid
flowchart TB
  main["<b>main.ts</b><br/>composition root: builds everything, wires events, starts the loop"]

  subgraph APP["app · state and lifecycle"]
    doc["<b>DesignDocument</b><br/>design, undo, persistence,<br/>unsaved flag, normalise"]
    session["<b>SimulationSession</b><br/>derive, run, pause, reset,<br/>history, breaking, energy offset"]
    viewport["<b>Viewport</b><br/>pan, zoom, fit, follow, grid snap"]
    selection["<b>SelectionModel</b><br/>selection, hover, multi"]
    loop["<b>FrameLoop</b><br/>ordered frame participants"]
    events["events<br/>typed, batched per frame"]
  end

  subgraph TOOLS["tools · one class per tool"]
    tc["<b>ToolController</b><br/>routes input to the active tool;<br/>a stack for transient modes"]
    tools["SelectTool · DrawTool(kind) · PinTool · SliderTool · JoinTool ·<br/>InitialStateTool · DimensionTool · DuplicatePlacement · SensorPick · Pan"]
  end

  subgraph PANELS["panels · each owns its DOM"]
    insp["<b>Inspector</b><br/>one section per part kind; MeasureView"]
    graphs["<b>GraphPanel</b><br/>TimeGraph · PhaseGraph · BeamGraph"]
    dock["LeverDock"]
    side["SidePanel blocks<br/>Simulation · View · Beam · Friction · Background · Sound"]
    status["StatusBar"]
    cmds["CommandRegistry<br/>(the right-click list)"]
  end

  subgraph PARTS["parts · behaviour by kind, design stays data"]
    reg["<b>PartKinds</b> registry<br/>hit test, shapes, label, inspector, measures"]
  end

  subgraph RENDER["render"]
    renderer["<b>Renderer</b><br/>RenderContext passed in; PartRenderer per kind"]
  end

  subgraph MECH["mechanics"]
    derive["deriveSteps<br/>runs the <b>Contribution</b>s"]
    simulator["<b>Simulator</b><br/>an Integrator + ForceElements"]
  end

  main --> APP
  main --> TOOLS
  main --> PANELS
  tc --> tools
  tools --> doc
  tools --> selection
  tools --> reg
  session --> derive
  session --> simulator
  insp --> reg
  renderer --> reg
  PANELS -. listen .-> events
  doc -. emits .-> events
  session -. emits .-> events
```

### The app: state and lifecycle (`src/app/`)

| Class | Owns | Taken from `main.ts` |
|---|---|---|
| `DesignDocument` | the design, the undo stack, saving to the browser, the unsaved flag, `normaliseDesign` | persistence and undo; `designChanged`; file load and save |
| `SimulationSession` | the derivation and when to redo it, the `Simulator`, running or paused, the error, the unbroken design and the energy offset across breaks | derivation; simulation; breaking bars |
| `History` | the recorded frames (q, q̇, q̈, loads), and the joint-force cache over them | `recordState`, `forcesAt`, the force cache |
| `Viewport` | the view (scale, origin), fit, follow, `toScreen`/`toWorld`, grid snapping | view; grid mode |
| `SelectionModel` | selection, hover, the box-selected group, the clipboard | state; groups |
| `FrameLoop` | the order of each frame's work, as `drawFrame` has it now | main loop |

Changes are announced as typed events (`designChanged`, `selectionChanged`, `simStarted`, `simStepped`, `barsBroke`, …). Panels listen and redraw themselves, instead of every edit calling `renderInspector()`, `renderLevers()` and `refreshControls()` by hand. Events raised during a frame are batched and delivered once, so a burst of edits redraws a panel once.

### Tools (`src/tools/`)

```ts
interface Tool {
  readonly name: ToolName;
  hint(): string;                                  // the message bar's instruction
  pointerDown(e: ToolPointer): void;
  pointerMove(e: ToolPointer): void;
  pointerUp(e: ToolPointer): void;
  key?(e: KeyboardEvent): boolean;                 // true if handled
  cancel(): void;                                  // Esc, switching tool, Play
  preview?(scene: ScenePreview): void;             // what it adds to the drawing
}
```

- `ToolController` routes input to the active tool. Transient modes (placing a duplicate, picking a PID sensor, the background editor, a pan, the initial-state pull) are pushed on a stack above it and popped when done, so their checks no longer sit at the top of one handler.
- Each tool keeps its own in-progress state. `drawing`, `dragging`, `constrain`, `boxSel` and `groundDrag` stop being module variables.
- The 400-line handler becomes about 15 small classes, each testable with fake pointer events.

### Panels (`src/panels/`)

- A small `Panel` base owns a DOM element, its auto-hide and its theme class.
- `Inspector` picks a section by the selection's kind (`BarSection`, `GearSection`, `PropellerSection`, `SpringSection`, `JointSection`, `PidSection`, `LeverSection`), and `MeasureView` while it runs. Today these are branches of one function.
- `GraphPanel` holds the graph's view, its lazy loading (`GraphWindow`) and its mouse handling, and draws one of `TimeGraph`, `PhaseGraph` or `BeamGraph`: the 1,118 lines now in `main.ts`.
- `LeverDock`, `StatusBar` and `GalleryController` each take their section of `main.ts`.
- **Side-panel blocks** (`SimulationBlock`, `BeamBlock`, `BackgroundBlock`, …) each bind their own controls, and register their entries with a `CommandRegistry`. The right-click list is built from the registry, so its 312 lines in `main.ts` go away, and a new setting appears in the list by being registered.

### Part kinds (`src/parts/`)

```ts
interface PartKind<P> {
  readonly kind: PartKindName;                     // 'bar' | 'rack' | 'gear' | 'wheel' | 'propeller' | …
  label(d: Design, p: P): string;
  hitTest(d: Design, p: P, at: Vec, pos: Positions): number | null;   // distance, if hit
  shapes(p: P, frame: PartFrame): Shape[];         // outline, shared by drawing, hatching and hit testing
  inspector?: InspectorSectionFactory<P>;
  measures?(d: Design, p: P): Measure[];
}
```

- One registry maps each kind to its handler. `hitTest` in `main.ts`, `joinedWith` and `hatchJoined` in `render.ts`, and the inspector all ask the registry instead of switching on the kind.
- **Shapes are written once.** Drawing, joined-body hatching and hit testing use the same `shapes()`, which removes the class of bug fixed in `a24cd85`.
- The physics of each kind stays in `mechanics/` (below); the registry is for the app's side.

### Rendering (`src/render/`)

- A `RenderContext` (ink style, labels on or off, group colours, bends, hover group) is built once per frame and passed down. The module variables `showLabels`, `inkName`, `groupColors` and `bendOf` go away.
- `Renderer.drawScene` keeps its order of layers, and loops over a `PartRenderer` per kind for the parts. The gallery's previews build their own context and call the same renderer.
- Dimensions, force arrows, rails and the grid become their own small modules.

### The simulator (`src/mechanics/simulate/`)

```ts
interface ForceElement {
  /** Adds its generalized force to f; `stage` is the integrator's stage, for energy bookkeeping (-1: not in a step). */
  apply(q: Float64Array, qd: Float64Array, f: Float64Array, stage: number): void;
  /** After a step: update internal state (contacts, stops, heat) with the stage weights. */
  finish?(h: number, w: readonly number[]): void;
  /** Energy it holds or has dissipated, for the budget. */
  energy?(): number;
}

interface Integrator {
  step(sim: Simulator, h: number): boolean;        // RK tableaux, partitioned (symplectic, Verlet), adaptive RK45
}
```

- `Simulator` keeps the state (q, q̇), the KKT solve and the list of `ForceElement`s, and calls each in turn: `Friction`, `AirDrag`, `MotorDrive` (with its stiffness limiter), `GrabSpring`, `Propellers`, `GroundContact`, `SliderStops`. `Controllers` run once per step, before it.
- **Integrators become strategy objects.** `INTEGRATORS` already describes each; the code for each moves out of the class.
- Every element is preallocated and allocates nothing per step.

### The derivation (`src/mechanics/derive/`)

```ts
interface Contribution {
  /** Adds parameters, coordinates, kinetic and potential energy terms, constraints and generalized forces. */
  contribute(b: DerivationBuilder): void;
}
```

- `deriveSteps` keeps its order and its yields for the progress bar, but each section becomes a `Contribution`: `Bodies` (coordinates and joined groups), `Springs`, `Gears`, `Racks`, `Pins and rails`, `SliderStops`, `Motors`, `Propellers`, `Constraints`.
- `DerivationBuilder` holds what is being built (the coordinate map, T, V, constraints), which today are local variables of the one function.
- Order matters (coordinates before energies, constraints last), so it stays a fixed list, not something each contribution chooses.

### Folders after the refactor

```
src/
  main.ts            composition root (about 200 lines)
  app/               DesignDocument, SimulationSession, History, Viewport, SelectionModel, FrameLoop, events
  tools/             Tool, ToolController, one file per tool
  panels/            Panel, inspector/, graphs/, LeverDock, StatusBar, side/ blocks, CommandRegistry, GalleryController
  parts/             PartKind registry, one file per kind
  render/            Renderer, RenderContext, part renderers, dimensions, inkstyle
  background/        backdrop, weather, painters, WebGL, editor
  audio/             sound
  mechanics/         model, derive/, simulate/, forces, beam, fracture, initial, fragment, linalg
  cas/               unchanged
```

## Phases

Each phase is a series of commits that leave the app working and the tests green. Each commit comes with its journal entry and documentation update, as [the rule](introduction.md#keeping-the-documentation-current) requires. The order starts where the gain is biggest and the risk lowest, and leaves the well-tested physics for last.

| # | Phase | Moves | Size | Risk |
|---|---|---|---|---|
| 0 | **Safety net.** A browser smoke test in the repo (Playwright): load every example, run it for 2 s, measure a part, open a graph, check for no errors. | — | S | none |
| 1 | **Self-contained features out of `main.ts`:** `GraphPanel`, `LeverDock`, `StatusBar`, `GalleryController`, breaking and beam colouring, `CommandRegistry`. Each gets an `AppContext` interface in its constructor for what it still needs from `main.ts`. | about 2,800 lines | L | low |
| 2 | **Core state:** `DesignDocument`, `SimulationSession` with `History`, `Viewport`, `SelectionModel`, and the events. `AppContext` shrinks to these objects. | about 1,200 lines | L | medium: everything uses them |
| 3 | **Tools:** the `Tool` interface and `ToolController`, then one tool at a time out of the pointer and key handlers. | about 1,500 lines | L | medium: input is subtle |
| 4 | **Inspector sections and side-panel blocks.** | about 900 lines | M | low |
| 5 | **Part kinds and rendering:** the registry, `RenderContext` in place of `render.ts`'s module state, a renderer per kind with shared shapes. | `render.ts` and parts of `main.ts` | L | medium: visual |
| 6 | **Simulator:** `ForceElement`s and integrator strategies. Guarded by `derive.test.ts` and `integrators.test.ts`, with a check that every example's trajectory is unchanged to round-off. | `simulate.ts` | M | low: well tested |
| 7 | **Derivation:** `Contribution`s and `DerivationBuilder`. Same guard: every example's equations unchanged. | `derive.ts` | M | low: well tested |

After phase 3, `main.ts` is the composition root. Phases 4 to 7 can then be done in any order.

**How each extraction goes:**
1. Write the class with its constructor dependencies, moving code without changing it.
2. Replace the old code with a call to the class.
3. Add tests for the class on its own.
4. Check in the browser that nothing changed, and run the smoke test.
5. Update `code-structure.md` and the journal.

## Risks

- **Behaviour drifting during moves.** Mitigated by moving before improving (no fixes mixed into a move), the smoke test, and the physics tests comparing results to round-off.
- **Speed.** Events must not fire per step or per joint. Panels update at most once a frame, and `ForceElement`s allocate nothing. Measure the frame time on the 30-link ring chain and the human hand before and after phases 2, 5 and 6.
- **Too much structure.** Not everything needs a class. Small stateless helpers stay functions, and a class needs a state to own or an interface to implement.
- **A long period of half-done work.** Each phase is useful on its own, and `AppContext` lets moved and unmoved code live side by side, so the work can stop after any phase.

## Decisions taken

1. **Folders:** the layout above, keeping `ui/` for small widgets, the equations panel and the examples.
2. **The smoke test:** Playwright, pinned to 1.61 (whose Chromium was already installed).
3. **Where to start:** phase 0, then `GraphPanel`.
4. **Phase 7** (the derivation's contributions) was left open, then done with the CRAP work (29 November 2026).
