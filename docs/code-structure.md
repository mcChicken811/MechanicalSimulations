# Code structure

How the source in `src/` fits together: which modules exist, what each one is for, and how they depend on each other. It reflects the code as of 28 November 2026: 32 modules (about 21,000 lines) plus 12 test files (about 2,900 lines).

The diagrams are written in Mermaid, which GitHub renders. In VS Code they need a Mermaid preview extension.

Contents: [The big picture](#the-big-picture) · [Layers](#layers) · [The physics pipeline](#the-physics-pipeline) · [One frame](#one-frame) · [The background](#the-background) · [Module reference](#module-reference) · [Inside main.ts](#inside-maints) · [API reference](#api-reference) · [Where it is tangled](#where-it-is-tangled)

## The big picture

`main.ts` is the hub: it owns the app's state and calls into everything else. Below it, the code falls into three layers: the user interface (`ui/`), the physics (`mechanics/`) and a small computer-algebra kernel (`cas/`). Arrows point from a module to what it imports; dashed arrows are imports of types only.

```mermaid
flowchart TB
  main["<b>main.ts</b><br/>app controller · 6,478 lines<br/>state, tools, input, inspector, side panel, graphs, frame loop"]

  subgraph CHROME["ui · page chrome"]
    direction LR
    palette["palette<br/>right-click search"]
    messages["messages<br/>message bar"] --> autohide["autohide<br/>sliding panels"]
    dialog["dialog"]
    files["files<br/>save, open, pick"]
    scrub["scrub<br/>drag number boxes"]
    gallery["gallery"]
    eomPanel["eomPanel<br/>equations panel"] --> eomLatex["eomLatex"]
  end

  subgraph DRAW["ui · drawing the machine"]
    direction LR
    render["render<br/>draws the scene"] --> inkstyle["inkstyle<br/>blueprint / pencil"]
    measure["measure<br/>quantities to graph"]
  end

  subgraph BG["ui · background"]
    direction LR
    bgeditor["bgeditor"] --> background["background<br/>Backdrop: scenes, sky, birds"]
    background --> weather["weather"]
    background --> painter["painter<br/>drawing interface, 2D"]
    backdropgl["backdropgl<br/>WebGL painter"] --> painter
  end

  sound["ui/sound<br/>Web Audio"]
  presets["ui/presets<br/>example mechanisms"]

  subgraph MECH["mechanics · physics (no DOM)"]
    direction LR
    model["model<br/>Design: the drawing as data"]
    derive["derive<br/>Lagrange's equations"]
    simulate["simulate<br/>NumericSystem, Simulator"]
    forces["forces<br/>joint forces"]
    beam["beam<br/>N, V, M, deflection"]
    fracture["fracture<br/>breaking bars"]
    initial["initial<br/>pose editor"]
    fragment["fragment<br/>copy and paste"]
    linalg["linalg"]
  end

  subgraph CAS["cas · computer algebra"]
    direction LR
    poly["poly<br/>symbolic polynomials"]
    codegen["codegen<br/>compile to JS"] --> poly
    latex["latex<br/>typeset"] --> poly
  end

  main --> CHROME
  main --> DRAW
  main --> BG
  main --> sound
  main --> presets
  main --> MECH

  derive --> poly
  simulate --> codegen
  eomLatex --> latex
  render -.-> MECH
  gallery --> render
  background --> render
  measure --> model
  presets --> model
  eomPanel --> model
  sound -.-> simulate
  bgeditor --> files
```

## Layers

Imports flow one way, from the top of this list to the bottom:

| Layer | Folder | Knows about | Never imports |
|---|---|---|---|
| App controller | `main.ts` | everything | (nothing imports it) |
| User interface | `ui/` | `mechanics/` (mostly types), `cas/` (typesetting only) | `main.ts` |
| Physics | `mechanics/` | `cas/` | `ui/`, the DOM |
| Algebra | `cas/` | nothing | anything else |

- **The physics has no DOM.** Everything in `mechanics/` runs in Node, which is why most of the tests live there.
- **The UI reads the physics through types.** `render`, `sound` and `measure` import `simulate` and `model` mostly for their types; `main.ts` passes the data in.
- **One type-only cycle:** `render` and `inkstyle` import each other. `inkstyle` uses `render`'s `Vec` type and `render` uses `inkstyle`'s functions, so it is harmless.

## The physics pipeline

How a drawing becomes motion, and how results feed back. Each box is a module; the labels on the arrows are the data that passes.

```mermaid
flowchart LR
  design["<b>Design</b><br/>mechanics/model<br/>points, bars, springs, gears,<br/>motors, joins, ground"]
  derivation["<b>Derivation</b><br/>mechanics/derive<br/>coordinates, T and V,<br/>constraints, as cas/poly"]
  system["<b>NumericSystem</b><br/>mechanics/simulate<br/>M(q), f(q,q̇), Φ, compiled<br/>to JS by cas/codegen"]
  sim["<b>Simulator</b><br/>mechanics/simulate<br/>integrators, contact, friction,<br/>motors, PID, propellers"]
  history["history<br/>main.ts<br/>q, q̇, q̈ and loads<br/>at every frame"]
  forces["<b>jointForces</b><br/>mechanics/forces<br/>inverse dynamics"]
  beam["<b>barDiagram</b>, deflection<br/>mechanics/beam"]
  fracture["<b>breakBars</b><br/>mechanics/fracture"]
  panel["equations panel<br/>ui/eomPanel, eomLatex,<br/>cas/latex, KaTeX"]

  design -- deriveEquations --> derivation
  derivation -- new NumericSystem --> system
  system -- new Simulator --> sim
  sim -- state each step --> history
  history --> forces
  forces -- loads along a bar --> beam
  beam -- bending past the threshold --> fracture
  fracture -- new Design, state carried over --> design
  derivation --> panel
```

- **Deriving** (`derive.ts`) walks the Design, picks generalized coordinates (a spanning tree of the joints, with joined bodies sharing one set), and builds the kinetic and potential energy as symbolic polynomials (`cas/poly`). Loops, rails, gear meshes and pins on bars become constraints.
- **Compiling** (`NumericSystem`) turns those symbols into plain JavaScript functions with `cas/codegen`, so a step costs no algebra.
- **Simulating** (`Simulator`) solves M·q̈ = f + Q + Φ_qᵀλ each step with the chosen integrator. It adds the generalized forces: ground contact, friction and heating, motors and their housings, PID controllers, propeller thrust and drag, and the user's pull.
- **Analysing** is done afterwards from the recorded history. `forces.ts` reconstructs every joint force by inverse dynamics, `beam.ts` turns a bar's loads into axial force, shear, bending moment and deflection, and `fracture.ts` cuts bars whose bending passes the threshold. A cut produces a new Design, which is derived again, with the motion carried across.
- **Around the pipeline:** `initial.ts` (the Initial state tool) drives a NumericSystem with the mouse. `fragment.ts` extracts and pastes parts of a Design for copy, paste, duplicate and import.

## One frame

`drawFrame` in `main.ts` runs once per animation frame, in this order:

```mermaid
flowchart TB
  A["advance the simulation<br/>Simulator.step × n, paced by real time"] --> B["record the state<br/>history for graphs and forces"]
  B --> C["check for breaking bars<br/>beam + fracture"]
  C --> D["sound<br/>machine voices, then the background's soundscape"]
  D --> E["measurements and the open graph<br/>measure, forces, beam"]
  E --> F["background<br/>Backdrop.drawGL on the WebGL canvas"]
  F --> G["the machine<br/>render.drawScene on the 2D canvas,<br/>through inkstyle when a drawing style is on"]
  G --> H["status bar and block summaries"]
```

Two canvases are stacked: `#bg-gl` (the background, WebGL) behind `#canvas` (the machine, 2D). Without WebGL the background is drawn on `#canvas` first, by the 2D painter.

## The background

`ui/background.ts` describes each frame once, and either painter draws it.

```mermaid
flowchart LR
  state["BackgroundState<br/>scene, custom images,<br/>animation, weather, style"]
  backdrop["<b>Backdrop</b><br/>ui/background<br/>time of day, birds (boids),<br/>layers sorted by distance"]
  weather["<b>Weather</b><br/>ui/weather<br/>spells, levels, lightning,<br/>rain, hail and snow"]
  painter{{"Painter interface<br/>ui/painter<br/>fill, tile, screen, image,<br/>shapes, fall"}}
  gl["<b>GLPainter</b><br/>ui/backdropgl<br/>textures, shaders,<br/>instanced drops"]
  p2d["<b>Painter2D</b><br/>ui/painter<br/>canvas fallback"]
  sound["SoundEngine.ambient<br/>ui/sound"]

  state --> backdrop
  weather --> backdrop
  backdrop --> painter
  painter --> gl
  painter --> p2d
  backdrop -- soundscape --> sound
  weather -- thunder --> sound
```

`ui/bgeditor.ts` is the editor for custom backgrounds. It changes the BackgroundState and draws its handles over the scene.

## Module reference

Sizes are lines of code. *Imports* lists project modules only; "(type)" marks imports of types alone.

### `cas/`: computer algebra

| Module | Lines | Role | Imports | Imported by |
|---|---:|---|---|---|
| `poly.ts` | 391 | Symbolic polynomials in coordinates, rates and trig atoms; time derivatives; trig simplification | — | derive, codegen, latex, simulate (type), eomLatex (type) |
| `codegen.ts` | 116 | Compiles polynomials to JavaScript functions, with shared subexpressions | poly | simulate |
| `latex.ts` | 134 | Polynomials as LaTeX | poly | eomLatex |

### `mechanics/`: physics

| Module | Lines | Role | Imports | Imported by |
|---|---:|---|---|---|
| `model.ts` | 593 | The Design: every part as plain data, with labels, defaults and helpers | — | main, derive, simulate, forces, fracture, fragment, render, presets, measure, eomPanel, gallery (type) |
| `derive.ts` | 1,123 | Lagrange's equations: coordinates, energies, constraints, the Derivation | poly, model | main, simulate (type), eomPanel (type), eomLatex (type) |
| `simulate.ts` | 1,946 | `NumericSystem` (compiled equations) and `Simulator` (integrators, contact, friction, motors, PID, propellers, energy bookkeeping) | codegen, poly (type), derive (type), model, linalg | main, forces (type), fracture (type), initial (type), measure (type), render (type), sound (type) |
| `forces.ts` | 576 | Joint forces and all loads on a body, by inverse dynamics | linalg, model, simulate (type) | main, beam (type) |
| `beam.ts` | 168 | Axial force, shear and bending moment along a bar; Euler–Bernoulli deflection | forces (type) | main, fracture (type) |
| `fracture.ts` | 242 | Where bars break, cutting them, carrying the motion across | linalg, model, beam (type), simulate (type) | main |
| `initial.ts` | 387 | `PoseEditor`: the Initial state tool's pull, integrated | linalg, simulate (type) | main |
| `fragment.ts` | 148 | Parts of a Design: box selection, extract, paste | model | main, render (type) |
| `linalg.ts` | 42 | Small dense linear algebra | — | simulate, forces, fracture, initial |

### `ui/`: user interface

| Module | Lines | Role | Imports | Imported by |
|---|---:|---|---|---|
| `render.ts` | 2,002 | Draws the machine, dimensions, forces, previews and selections on the 2D canvas | inkstyle, model, fragment (type), simulate (type) | main, background, gallery, bgeditor (type), inkstyle (type) |
| `inkstyle.ts` | 383 | Blueprint and pencil styles: a stand-in canvas that re-inks colours and redraws lines | render (type) | main, render, background (type), gallery (type) |
| `measure.ts` | 290 | What can be measured on a part, its value at any recorded frame, and values in engineering units at a fixed width | model, simulate (type) | main |
| `eomPanel.ts` | 199 | The equations panel, typeset in slices behind a progress bar | model, derive (type), eomLatex | main |
| `eomLatex.ts` | 147 | A Derivation as LaTeX | latex, poly (type), derive (type) | eomPanel |
| `presets.ts` | 1,176 | The example mechanisms and their descriptions | model | main |
| `gallery.ts` | 406 | The gallery: cards, previews, saved projects | render, model (type), inkstyle (type) | main |
| `palette.ts` | 244 | The right-click search list | — | main |
| `messages.ts` | 74 | The message bar: instructions and notices | autohide | main |
| `autohide.ts` | 126 | Panels that slide away and come back | — | main, messages |
| `dialog.ts` | 47 | Questions with buttons, and "don't show again" | — | main |
| `files.ts` | 117 | File formats, saving, and the file picker | — | main, bgeditor |
| `scrub.ts` | 142 | Number boxes changed by dragging | — | main |
| `background.ts` | 1,016 | `Backdrop`: scenes, sky, birds, layers by distance, soundscape | render, weather, painter, backdropgl (type), sound (type), inkstyle (type) | main, bgeditor |
| `bgeditor.ts` | 266 | The custom background editor | files, background, render (type) | main |
| `weather.ts` | 355 | `Weather`: spells, levels, lightning, falling drops | painter (type) | main, background |
| `painter.ts` | 298 | The drawing interface for backgrounds, and its 2D implementation | — | background, backdropgl, weather (type), main (type) |
| `backdropgl.ts` | 501 | `GLPainter`: the background in WebGL 2 | painter | main, background (type) |
| `sound.ts` | 790 | `SoundEngine`: cues, machine voices, thunder, the soundscape | simulate (type) | main, background (type) |

### Tests

| Test | Lines | Covers |
|---|---:|---|
| `mechanics/derive.test.ts` | 1,740 | Derivation and simulation of every kind of part and example |
| `mechanics/beam.test.ts` | 176 | Internal forces and deflection against exact answers |
| `mechanics/forces.test.ts` | 163 | Joint forces |
| `mechanics/fracture.test.ts` | 131 | Breaking and carrying the motion across |
| `mechanics/fragment.test.ts` | 126 | Copy and paste |
| `mechanics/integrators.test.ts` | 75 | Each integrator's order and energy behaviour |
| `cas/poly.test.ts` | 57 | Symbolic algebra |
| `ui/weather.test.ts` | 159 | Weather spells, triggers, snow |
| `ui/inkstyle.test.ts` | 130 | Drawing styles and joined-body hover, propellers included |
| `ui/measure.test.ts` | 53 | Engineering units: prefixes, rounding, fixed width |
| `ui/soundscape.test.ts` | 57 | Background sounds |
| `ui/eomLatex.test.ts` | 33 | Typesetting |

## Inside main.ts

`main.ts` has about 45 sections marked by `// ----` banners, 214 top-level functions and 228 top-level variables. Grouped by purpose:

| Lines | Group | Sections |
|---|---|---|
| 1–275 | Setup | imports and DOM handles; state; persistence and undo; number boxes; sound wiring |
| 275–572 | Physics lifecycle | derivation (when to re-derive), simulation (start, step, reset), the selected joint's trail |
| 572–1894 | Editing | geometry helpers; grid mode; editing operations; joined bodies; ground; box selection, copy and paste; initial state; duplicating; pins and rails |
| 1894–2376 | Input | pointer (one large handler for every tool), keyboard |
| 2376–3199 | Side panel | save and load; background; integrator; right-click palette; toolbar; foldable blocks |
| 3199–3648 | Gallery | the gallery's hooks: items, open, import, saved projects, unsaved-work warning |
| 3648–4215 | Inspector | PID controllers and sensors; the inspector for each kind of part; the lever dock |
| 4215–5133 | Measurement and analysis | measuring; joint forces over the history; internal forces; deflection; beam colouring; breaking bars |
| 5133–6251 | Graphs | the graph panel: time graphs, beam diagrams, phase plots, their mouse handling |
| 6251–6478 | Frame | status bar, view (pan and zoom), the frame loop |

## API reference

`npm run docs` generates an HTML reference of every module, class, function and type from the code's `/** … */` doc comments, with [TypeDoc](https://typedoc.org). It writes to `docs/api/` (not committed); open `docs/api/index.html`.

- **Configuration:** `typedoc.json` at the root.
- **Its own TypeScript:** TypeDoc needs TypeScript 6, while the app builds with TypeScript 7, so TypeDoc lives in its own small package, `tools/docs/`, which `npm run docs` installs on first use.
- **Module descriptions:** a file's opening doc comment describes the module only if it ends with an `@module` tag. Every file has one; give new files one too, or the comment attaches to the first export instead.

## Where it is tangled

What makes the code hard to follow today:

- **`main.ts` holds a third of the code.** It holds the state and the wiring, and also whole features that have no module of their own: the history and joint-force cache, beam colouring and breaking, graphs and phase plots, the inspector, the PID and lever UI, and the gallery hooks.
- **The state is module-level variables in `main.ts`** (228 of them): the design, the simulator, the selection, the current tool, the drag in progress, settings. Most functions read and write them directly, so they can't be tested or reused alone.
- **One pointer handler serves every tool.** `pointer input` (lines 1894–2301) branches on the tool and on several in-progress operations (drawing, pinning, duplicating, the initial-state pull, dragging the ground).
- **Two very large modules besides main.ts.** `render.ts` (2,002 lines) draws every kind of part; `simulate.ts` (1,946 lines) holds the integrators together with contact, motors, PID and propellers.
- **`ui/` mixes kinds of code.** It holds DOM widgets (palette, dialog), canvas drawing (render), a physics-like model (weather), audio (sound) and data (presets).

The layering itself is sound. `cas/` and `mechanics/` are independent of the page, and that is where most tests already are. Splitting `main.ts` by the groups above, each with its own slice of the state, would be the natural next step.
