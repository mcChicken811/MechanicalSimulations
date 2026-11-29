# GPU acceleration: design

*Design, 28 November 2026; revised the same day after a survey of industry practice, and the open decisions taken. Built the same day, then **set aside**: the implementation is kept on the branch `gpu-acceleration` (commit `baf98e7`), not on `main`. See [Set aside](#set-aside-why-this-path-is-not-worth-it) for why.*

How to add GPU-accelerated simulation for large structures, such as a bridge of thousands to millions of beams, as a module of its own, with a setting that chooses between the GPU and the CPU. It covers what is accelerated and why, the modules and their interfaces, how a frame runs, the setting, precision and testing, and the order of the work.

Contents: [Set aside](#set-aside-why-this-path-is-not-worth-it) · [What is accelerated, and why](#what-is-accelerated-and-why) · [Industry practice](#industry-practice) · [Principles](#principles) · [Overview](#overview) · [Modules](#modules) · [Interfaces](#interfaces) · [One frame](#one-frame) · [The model](#the-model) · [The setting](#the-setting) · [The design file](#the-design-file) · [Drawing](#drawing) · [Precision](#precision) · [Testing](#testing) · [Phases](#phases) · [Risks](#risks) · [Decisions taken](#decisions-taken)

## Set aside: why this path is not worth it

The design was built in full (phases 0 to 4) and works, and then the path was abandoned. Measured, both what it achieved and what it would cost; the figures are on the M2 unless noted, and the details are in the [project journal](project-journal.md)'s key findings for 28 November.

**What was built** (branch `gpu-acceleration`, 55 source files, about 4,000 lines added): the model choice with Auto, the structure engine (truss bars, co-rotational beam-columns, springs, pins, rollers, clamps) with a 64-bit CPU backend and a WebGPU backend in `src/gpu/`, the GPU acceleration setting, mass scaling, linear statics, modes, Check on CPU, a truss-bridge generator, one-pass drawing and picking for large designs, three examples and their tests (237 unit, 54 in the browser). A 99,999-element bridge ran in real time at 60 frames a second on the GPU, and the GPU agreed with the CPU within micrometres.

**Why it is not worth it:**

1. **It does not accelerate this app's simulator.** Linkage Lab derives Lagrange's equations of rigid mechanisms and integrates them; the GPU's gain came only from a second, different engine (elastic finite elements, explicit, no equations derived). Measured for the rigid simulator itself:
   - *One mechanism on the GPU is slower:* the whole RK4 step in one workgroup, nothing read back between steps, took 109 µs a step for the Strandbeest leg (CPU 12 µs, 9× slower), 1,029 µs for a 40-link ring (CPU 546 µs) and 2,621 µs for a 20-cell ladder (CPU 1,190 µs). A step is a chain of dependent stages with a dense solve: one GPU core at a lower clock, waiting at barriers.
   - *32-bit is not enough for it:* rounding the state to 32-bit alone raised the energy drift over 10 s from 5 × 10⁻¹³ to 4 × 10⁻⁶ (simple pendulum) and from 2 × 10⁻⁹ to 10⁻⁴ (double pendulum), and the constraint error from 10⁻¹² to 10⁻⁷: the energy check and the integrator comparison, which the app shows, would read noise. WGSL has no 64-bit floats; emulating them costs 10–20×.
   - *Only many copies at once gain* (8.7–20× per mechanism with 512 at once): a feature the app does not have.
2. **Multi-threading the CPU does not either.** The app ships as one file opened from disk, where browsers give no shared memory (Chrome and WebKit, measured); threads could only message each other, at 12–33 µs a round trip. With shared memory (a served page) and the real simulator, its equations shared out bit for bit: a 40-link ring gained 1.53× with 2 threads and 1.73× with 4, an 80-link ring 1.24× and 1.22×, and 8 threads were slower than one. The KKT solve, the projection and the bookkeeping stay serial (42 % of an 80-link step), and each thread recomputes the sines and cosines its share needs.
3. **The mechanisms it would matter for are not practical anyway.** Deriving grows about 14× and the equations about 7× for every doubling of a ring: 0.5 s and 15,000 terms at 40 links, 6 s and 93,000 at 80, 86 s and 630,000 at 160; 320 links would take about 20 minutes, 640 hours. Every example already runs in under a quarter of real time.
4. **The cost is a second application inside this one.** A second physics model with its own UI (model choice, Structure block, inspector section, status lines), analyses, drawing paths (2D canvas, one-pass canvas, WebGPU canvas), asynchronous GPU readback, device loss and fallback, 32-bit results that need a 64-bit check, WebGPU only in recent browsers (Safari 26), and every existing tool and panel taught to tell a mechanism's run from a structure's (95 places read the run). That is more to maintain than the app's purpose, mechanisms, justifies.

**What would be worth doing instead,** for large mechanisms, all on one CPU thread and keeping 64-bit: compute each sine and cosine once per state (741 of them took 7.2 µs, by angle addition 1.3 µs); one compiled function per stage instead of five; and warming the compiled code before Play, since V8 needs seconds to optimise big generated code (the 80-link ring stepped in 43 ms after 1.5 s, 2.4 ms after 10 s).

**When to come back to it:** if the app is to simulate structures (bridges, trusses) as a goal of its own, or to run many copies of a mechanism at once (sweeps, Monte Carlo, chaos fans). The branch is the starting point; it also has fixes for very large designs (join colours and normalising without quadratic time or deep recursion, zooming out to 100 km, bounds without spreading arrays) that `main` does not need at its sizes.

## What is accelerated, and why

Two measurements from 28 November decide the scope (see the journal's *Key findings*):

| | Mechanisms (today's simulator) | Large structures (new) |
|---|---|---|
| **Model** | Rigid bars, exact constraints, equations derived symbolically in few coordinates | Elastic bars: every joint a node, every bar an element, sparse |
| **Size** | Up to about 40 bars | Thousands to millions of bars |
| **Cost per step** | Grows with the cube of the coordinates; 75 % is evaluating the equations | Grows with the number of bars; every bar independent within a step |
| **Precision needed** | 64-bit (projection to 1e-12, KKT regularised at 1e-10) | 32-bit works for explicit dynamics, if positions are stored as displacements |
| **Measured on the GPU** | Not worth it: 4 dependent stages × 1,000 steps a second, steps of 5–50 µs, no 64-bit floats in WGSL | 12× the CPU at 9,000 bars, 25× at 3.6 million (3 × 10⁹ bar-steps a second on the M2) |

So:

- **The mechanism simulator stays on the CPU.** The setting does not touch it. Its own speed-ups (shared trigonometry, one compiled function per stage, warming up before Play) are separate work.
- **Large structures get a new solver, the structure engine.** It has two backends that run the same model: a CPU backend in JavaScript (64-bit, the reference and the fallback) and a GPU backend in WebGPU (32-bit). The setting chooses the backend, never the physics.
- **Drawing large structures moves to the GPU as well.** The 2D canvas cannot draw a million lines a frame.
- **Static and modal analysis stay on the CPU.** Deflections and member forces under a load, and the natural frequencies and mode shapes, come from sparse 64-bit solves; a long, stiff bridge is too poorly conditioned for 32-bit iterative solvers on the GPU.

**How big, in real time.** The aim is real-time dynamics for about 10⁴–10⁵ elements on a laptop GPU like the M2, with larger models running in slow motion or analysed statically. A bridge designed in practice has thousands to a few hundred thousand elements. Millions arise when members are split into many short elements, and that shrinks the explicit step in proportion (the shortest element sets it for all): splitting every member in n multiplies the cost by about n². A million-element bridge of 0.1 m pieces needs steps of about 20 µs and cannot run in real time on any GPU.

## Industry practice

Surveyed on 28 November 2026; the sources are listed in the journal entry of that date. Three groups do this, each in its own way:

| | Bridge and structural design (CSiBridge and SAP2000, midas Civil, OpenSees; SkyCiv in the browser) | General engineering analysis (Ansys, Abaqus, LS-DYNA, Radioss) | Real-time and interactive (bridge games, XPBD, Ansys Discovery) |
|---|---|---|---|
| **Analyses** | Linear static, modal, response spectrum, time history, P-Delta and large-deflection nonlinear | Implicit static and dynamic; explicit dynamics for crash, impact and collapse | Dynamics at frame rate |
| **Members** | Beam-column (frame) elements, with co-rotational or P-Delta geometry for large deflections; shells for decks | Beams, shells, solids | Rigid bodies with breakable joints, or distance constraints |
| **Solver** | 64-bit sparse direct, on a multi-core CPU | Implicit: 64-bit sparse direct or PCG. Explicit: central differences, lumped mass, often 32-bit builds (LS-DYNA ships both) | Explicit, or position-based (XPBD) parallelised by graph colouring |
| **GPU** | Rare and optional (OpenSees's cuDSS solver, which its own documentation says can be slower than the CPU for small models) | Implicit solvers need GPUs strong in 64-bit (data-centre cards). Explicit on the GPU is new: Abaqus/Explicit from 2026 FD01; LS-DYNA explicit has none; Radioss dropped it | Native: Discovery's solvers are written for the GPU and add detail with more GPU memory; results are checked with traditional solvers afterwards |
| **Explicit time step** | — | Set by the smallest element; mass scaling lengthens it, reported to the user; for beams, the rotational inertia is scaled | Fixed by the frame rate |

What this design takes from them:

- **Explicit dynamics in 32-bit on the GPU** follows Abaqus/Explicit and current research (GPU explicit analysis of buildings in earthquakes, 2026). **Statics and modal analysis in 64-bit on the CPU** follow every structural design code; in the browser there is no 64-bit GPU arithmetic, so the CPU is also the only choice.
- **Beam-column elements with co-rotational geometry,** as in OpenSees and Abaqus, rather than springs: they carry bending, and they stay right under large rotations (a collapsing span), where small-rotation elements give spurious stresses. Axial-only trusses are a special case of the same element.
- **Mass scaling, shown.** Lengthening the step by adding mass is how explicit codes keep short members from dictating the step; they report how much mass was added. Here it is a setting, and the status bar and inspector say how much it adds.
- **Interactive results, then a check.** As with Discovery, the GPU run is for exploring; "Check on CPU" reruns the same model on the 64-bit reference and reports the difference.
- **Modal analysis** is the second analysis every bridge tool offers after statics. It uses the same sparse stiffness matrix.
- **Breaking** works like element erosion in explicit codes: an element past its limit is removed and the run carries on.
- **No WebGPU structural solver was found,** so there is no library to build on; the kernels are our own.

## Principles

1. **WebGPU lives in one folder.** Only `src/gpu/` uses WebGPU types or `navigator.gpu`. Everything else talks to it through interfaces defined outside it, so the app builds, runs and tests without it.
2. **One model, interchangeable backends.** Both backends take the same `StructureModel` and give the same `StructureFrame`. Switching between them mid-run carries the state across.
3. **The CPU backend is the reference.** Every behaviour is defined by it and tested on it first; the GPU backend is tested against it.
4. **Nothing asynchronous reaches the frame loop.** The frame loop stays synchronous. The GPU backend's results arrive later; the engine publishes the latest complete frame, at most one frame old.
5. **Fall back, never fail.** No WebGPU, a lost device or a failed shader: the run carries on on the CPU, with a message.
6. **The existing rules hold.** One job per class, dependencies through the constructor as a `<Class>App` interface, no garbage in hot loops, the design as plain data.

## Overview

```mermaid
flowchart TB
  subgraph APP["app/"]
    session["SimulationSession<br/>starts the engine the design asks for"]
    accel["Acceleration<br/>the setting: Auto · On · Off,<br/>and which backend it picks"]
    loop["FrameLoop"]
  end

  subgraph MECH["mechanics/ (no DOM, no WebGPU)"]
    sim["Simulator<br/>mechanisms, unchanged"]
    subgraph STRUCT["structure/"]
      model["StructureModel<br/>built from the design"]
      engine["StructureEngine<br/>pacing, breaking, publishing"]
      iface["StructureBackend<br/>interface"]
      cpu["CpuStructureBackend<br/>64-bit, reference"]
      elems["elements · massScaling<br/>truss, co-rotational beam-column"]
      statics["StaticSolver · ModalSolver<br/>sparse, 64-bit"]
    end
  end

  subgraph GPU["gpu/ (the only WebGPU code)"]
    ctx["GpuContext<br/>adapter, device, loss"]
    gback["GpuStructureBackend<br/>WGSL kernels, 32-bit"]
    glayer["GpuStructureLayer<br/>draws from the GPU's buffers"]
  end

  subgraph DRAW["render/"]
    layer["StructureLayer<br/>interface"]
    clayer["CanvasStructureLayer"]
  end

  session --> sim
  session --> engine
  session --> accel
  engine --> model
  engine --> iface
  model --> elems
  cpu -. implements .-> iface
  gback -. implements .-> iface
  gback --> ctx
  glayer --> ctx
  glayer -. implements .-> layer
  clayer -. implements .-> layer
  loop --> session
  loop --> layer
  accel -. probes, lazily .-> ctx
```

`main.ts` makes `Acceleration` and hands it to the session. The session gives the engine a backend factory, `(kind: 'cpu' | 'gpu') => Promise<StructureBackend>`, which makes the CPU backend directly and the GPU one from `gpu/`. The `gpu/` folder is loaded with a dynamic `import()` the first time the GPU is wanted, so a session that never uses it never runs its code. (The single-file build still contains it.)

## Modules

| Module | Job |
|---|---|
| `mechanics/structure/model.ts` | `StructureModel`: nodes, elements and supports as flat typed arrays (rest positions and angles, masses and rotational inertias, which freedoms are fixed, each element's ends, kind, EA, EI and end releases, and each node's elements as a compressed adjacency list). `buildStructure(design, options)` makes it from a design. |
| `mechanics/structure/elements.ts` | The element formulations, written once as plain functions both backends follow: the axial truss element, and the 2D co-rotational beam-column (Euler–Bernoulli in the element's own rotating frame: its internal forces from the change in length and the two end rotations relative to the chord). |
| `mechanics/structure/massScaling.ts` | The stable step of each element (axial wave across it; bending and rotation for beams), and the mass to add to reach a target step: rotational inertia first (selective scaling, which barely changes the low modes), then translational. Reports the added mass as a share of the total. |
| `mechanics/structure/backend.ts` | The `StructureBackend` interface, `StructureFrame` (what a backend publishes), `StructureState` (what is carried between backends). Types only. |
| `mechanics/structure/cpu.ts` | `CpuStructureBackend`: explicit central differences (symplectic Euler) with lumped masses over the model, each node summing its own elements' forces (the same order as the GPU kernel), 64-bit. |
| `mechanics/structure/StructureEngine.ts` | Owns one backend at a time, made by a factory the session passes in (so `mechanics/` never imports `gpu/`): paces it in real time (like `SimulationSession.advance`), checks for breaking on the published frame, swaps backends when the setting changes or the GPU is lost. |
| `mechanics/structure/static.ts` | `StaticSolver` (phase 4): assembles the sparse stiffness matrix and solves K u = F by sparse Cholesky with a fill-reducing ordering, 64-bit. Linear first; P-Delta (stiffness with the axial forces' geometric part) after. |
| `mechanics/structure/modal.ts` | `ModalSolver` (phase 4): the lowest natural frequencies and mode shapes, K φ = ω² M φ, by shift-and-invert Lanczos on the same factorisation, 64-bit. |
| `mechanics/structure/check.ts` | "Check on CPU": runs the model from the same state on the CPU backend over the same time, alongside, and compares positions and element forces. |
| `mechanics/structure/chooseModel.ts` | `chooseModel(design)` → `{ model: 'mechanism' \| 'structure', reason }`: the Auto rule (see [The model](#the-model)), from counts alone, so it is instant even for a million bars. |
| `app/Acceleration.ts` | The setting: its mode (remembered), the GPU's availability and name once probed, and `choose(model)` → `'cpu'` or `'gpu'` with the reason. Emits `'changed'`. |
| `gpu/GpuContext.ts` | Requests the adapter and device once, reports what it is (`info.vendor`, `info.architecture`, whether it is a software fallback), watches for device loss, and hands out the device. |
| `gpu/structure/GpuStructureBackend.ts` | Uploads the model, encodes a frame's steps into one command buffer, reads back only what was asked for (double-buffered, never waiting). |
| `gpu/structure/truss.wgsl`, `beam.wgsl` | The kernels: one node per invocation, gathering its elements' forces and integrating (truss: axial; beam: the co-rotational beam-column, with the node's rotation as a third freedom). Imported as text (`?raw`). |
| `gpu/render/GpuStructureLayer.ts` | Draws the bars straight from the GPU backend's position buffer (instanced lines, coloured by stress), on a WebGPU canvas of its own. No readback. |
| `render/structure.ts` | `CanvasStructureLayer`: draws a structure on the 2D canvas from a published frame, for the CPU backend and small structures. |
| `panels/side/SimulationBlock.ts` | Gains the Model control (Auto, Mechanism, Structure) and the GPU acceleration control, each with a line saying what is in use and why. |
| `panels/inspector/StructureSection.ts` | An element's axial force, shear, end moments, stress and how near it is to breaking; a node's displacement and rotation; the mass scaling's share at the element. |
| `panels/side/StructureBlock.ts` | Shown for structures: the material and section defaults, mass scaling, Solve static, Find modes (and which mode to show), Check on CPU. |

Nothing in today's `Simulator`, `Stepper` or force elements changes. Features built on the `Simulator` (equations, joint forces, graphs of coordinates, sound, PID) are not offered for structures at first; they already check `session.sim` before doing anything.

## Interfaces

Sketches; names may change in the building.

```ts
/** A structure as flat arrays (built once per run; SI units). */
interface StructureModel {
  readonly nodes: number;
  readonly rest: Float64Array;       // x, y of each node at rest (m)
  readonly invMass: Float64Array;    // 1/m of each node (1/kg), mass scaling included; 0 if x and y are fixed
  readonly invInertia: Float64Array; // 1/J of each node (1/(kg·m²)), scaling included; 0 if its rotation is fixed or it has no beams
  readonly elements: number;
  readonly ends: Uint32Array;        // a, b of each element
  readonly kind: Uint8Array;         // 0 truss (axial only), 1 beam-column
  readonly releases: Uint8Array;     // bit 0: pinned at a, bit 1: pinned at b (no moment carried)
  readonly EA: Float64Array;         // axial stiffness (N)
  readonly EI: Float64Array;         // bending stiffness (N·m²)
  readonly adjStart: Uint32Array;    // node i's elements are adjElem[adjStart[i] … adjStart[i + 1])
  readonly adjElem: Uint32Array;
  readonly step: number;             // the step it runs at (s), after mass scaling
  readonly addedMass: number;        // mass scaling's addition, as a share of the total mass
  readonly designIds: { node: Int32Array; element: Int32Array }; // back to the design's points and links
}

/** What a backend publishes: the latest complete state the app may read. */
interface StructureFrame {
  readonly t: number;                    // simulated time (s)
  readonly positions: Float64Array | null;  // only when a canvas layer needs them
  readonly watched: ReadonlyMap<number, { axial: number; shear: number; moments: readonly [number, number]; stress: number }>; // elements the inspector or graphs follow
  readonly maxStress: number;            // for breaking and the status bar
  readonly overStressed: Uint32Array;    // elements past the breaking threshold, this frame
  readonly source: 'cpu' | 'gpu';        // GPU results are shown as interactive
}

/** "Check on CPU": how far the GPU run is from the 64-bit reference over the same time. */
interface CheckResult {
  readonly seconds: number;                 // simulated time compared
  readonly maxDisplacementError: number;    // m
  readonly maxStressError: number;          // as a share of the largest stress
  readonly worstElement: number;
}

/** Steps a structure; the CPU and GPU versions are interchangeable. */
interface StructureBackend {
  readonly kind: 'cpu' | 'gpu';
  /** Ready to step; a GPU backend compiles its kernels and uploads the model here. */
  init(model: StructureModel, from?: StructureState): Promise<void>;
  /** Queue `steps` steps of h (s); the CPU runs them now, the GPU submits them. */
  advance(steps: number, h: number): void;
  /** What the app should read now (never waits; the GPU's may be a frame old). */
  frame(): StructureFrame;
  /** Choose what `frame()` includes, so the GPU reads back no more than is shown. */
  watch(wants: { positions: boolean; elements: readonly number[] }): void;
  breakElements(elements: readonly number[]): void; // erosion: removed, the run carries on
  setLoad(node: number, force: readonly [number, number] | null): void; // the user's pull, point loads
  /** The full state, to carry to the other backend. */
  exportState(): Promise<StructureState>;
  /** Steps it can take per second at this size (measured as it runs), for pacing. */
  readonly throughput: number;
  dispose(): void;
}

/** The GPU acceleration setting. */
interface Acceleration {
  mode: 'auto' | 'on' | 'off';
  readonly gpu: { available: boolean; name: string; software: boolean } | null; // null until probed
  choose(model: StructureModel): { backend: 'cpu' | 'gpu'; reason: string };
  on(event: 'changed', f: () => void): void;
}
```

## One frame

```mermaid
sequenceDiagram
  participant L as FrameLoop
  participant E as StructureEngine
  participant B as Backend (GPU)
  participant G as GPU
  participant D as StructureLayer

  L->>E: advance(dt)
  E->>E: steps = (dt + debt) / h, capped by throughput
  E->>B: advance(steps, h)
  B->>G: one command buffer: steps × dispatch, then copy watched values
  E->>B: frame()
  B-->>E: last complete frame (readback finished since last time)
  E->>E: break over-stressed bars, if breaking is on
  L->>D: draw
  D->>G: draw bars from the position buffer (GPU layer)
  G-->>B: readback done (later): becomes the next frame()
```

- **Pacing.** The step is the model's (`massScaling.ts`), not the integrator setting: without scaling, about 0.1 ms for 1 m steel members and 1 ms for 10 m ones, set by the shortest. The engine carries the remainder from frame to frame, as `SimulationSession` does.
- **Too slow for real time.** When the backend cannot take all the steps in a frame, the engine takes what fits (measured `throughput`) and runs in slow motion, shown in the status bar ("0.4× real time"), rather than dropping time silently.
- **Back-pressure.** The GPU backend never has more than two frames' work in flight, and never more than one readback; if one is still pending, `frame()` gives the previous one.
- **Breaking** acts on the published frame, so on the GPU an element breaks up to a frame (about 17 ms) late. The kernel can also erode elements itself, for a future "collapse" mode.

## The model

Each design says which model simulates it: **Auto** (the default), **Mechanism** (rigid bars, exact equations: today's simulator) or **Structure** (elastic elements: the structure engine). The control is in the Simulation block, with a line under it giving what Auto chose and why, for example "Auto: Structure (1,240 bars, nothing left free to move)" or "Auto: Mechanism (it has a motor)".

**Auto's rule,** in order, the first that applies:

| | When | Model | Why |
|---|---|---|---|
| 1 | It has a part the structure engine does not have: a gear, rack, motor, propeller, wheel, slider rail or the ground | Mechanism | Only the mechanism model can simulate it |
| 2 | Its bars leave nothing free to move: 2 × (free joints) − (bars not between two fixed joints) ≤ 0 (Maxwell's count) | Structure | The rigid model would not move at all ("Nothing can move yet"); elastically it sags, vibrates and carries load |
| 3 | It has more than 60 bars | Structure | The symbolic derivation becomes slow (90 bars took 6.6 s) and the run falls behind real time |
| 4 | Otherwise | Mechanism | A linkage that moves: what today's simulator is for |

- **Decided at Play, never mid-run.** Editing a stopped design may change what Auto chooses; the line under the control updates at once, and a run keeps its model until Reset.
- **Counts, not equations.** The rule reads the design, not a derivation, so it costs nothing for a large structure; the derivation is never started for a design Auto sends to the structure engine.
- **Choosing explicitly overrides it,** and is saved with the design. Mechanism on a design with rule 2's count shows today's message; Structure on a design with mechanism-only parts lists what will be left out before running.
- **Every saved design and example stays a mechanism:** an absent `model` means Auto, and Auto picks Mechanism for every built-in example (a test checks this). Saved designs that could not move before (rule 2) now run as structures instead of giving an error.

## The setting

**Where:** the Simulation block of the side panel, as "GPU acceleration", with a line under it saying what is in use. The command palette gets the three choices too. Remembered under `linkage-lab:acceleration`.

| Mode | Uses the GPU when | Otherwise |
|---|---|---|
| **Auto** (default) | WebGPU works, the adapter is not a software fallback, and the structure has at least 2,000 bars | The CPU |
| **On** | WebGPU works (even a software adapter, for testing) | The CPU, with a message saying why |
| **Off** | Never | The CPU |

The 2,000-bar threshold is where the GPU overtook one CPU thread in the measurement (1.8× at 877 bars, 12× at 9,000).

**The status line** reads, for example: "In use: GPU (Apple, Metal 3)", "In use: CPU (fewer than 2,000 bars)", "In use: CPU (WebGPU is not available in this browser)", "In use: CPU (the GPU was lost; switched back)".

**Changing it while a structure runs** swaps the backend without restarting: the engine pauses stepping for that frame, takes the state from the old backend (`exportState`), starts the new one from it (`init(model, state)`), and carries on.

**Interactive results and the check.** While the GPU runs, the status bar marks the results "interactive (GPU, 32-bit)". **Check on CPU**, in the Structure block, runs the same model from the same state on the 64-bit CPU backend over a few seconds of simulated time, alongside, and reports the largest difference in displacement and stress ("within 0.2 mm and 0.4 % over 3 s"). It is offered whatever the setting, and for a large model it runs slower than real time.

**Probing** happens the first time it is needed (a structure starts in Auto or On, or the block is opened), not at page load, so pages that never use it never touch WebGPU.

## The design file

- `Design.model?: 'auto' | 'mechanism' | 'structure'`: absent means Auto (see [The model](#the-model)). `normaliseDesign` keeps it.
- In a structure, bars are elastic beam-columns. They use their existing `E` and `I` and gain `A?: number` (cross-section area, m²) for axial stiffness, and `pinned?: { a?: boolean; b?: boolean }` for ends that carry no moment (a truss bar is pinned at both). Missing values come from a material and section chosen in the side panel (steel and a default section).
- `Design.structure?: { massScaling: 'off' | { step: number } }`: saved with the design, since it changes the results. Absent means off.
- Fixed joints are supports; the joints are nodes, and a bar's mass is shared between its two ends.
- Gears, racks, motors, propellers, wheels, sliders and the ground are not part of a structure at first. Auto never sends a design with them to the structure engine; choosing Structure for one explicitly lists what will be left out.
- Large structures are made with a generator (Pratt, Warren, Howe trusses; span, panels, depth), not drawn bar by bar, and saved as ordinary designs.

## Drawing

The page has a WebGL background canvas behind the 2D canvas. A GPU-drawn structure adds a WebGPU canvas between them:

```
#bg-gl (WebGL)  →  #structure-gpu (WebGPU, only while a GPU structure runs)  →  #canvas (2D: overlays, selection, labels)
```

- With the GPU backend, `GpuStructureLayer` draws from the same buffers the kernels write: nothing is read back to draw.
- With the CPU backend, `CanvasStructureLayer` draws from `StructureFrame.positions`, simplified when zoomed out (bars under a pixel are merged), up to about 50,000 bars at 60 Hz.
- Selection and hit testing use the CPU's copy of the rest positions plus the last positions read back, through a spatial grid, so picking one bar among a million stays fast.
- The ink styles (plain, pencil, blueprint) apply to the canvas layer first; the GPU layer starts with plain and stress colours.

## Precision

- **CPU:** 64-bit throughout.
- **GPU:** 32-bit. In the benchmark, storing absolute positions lost up to 5 cm over a 31 km structure after 2,000 steps (32-bit spacing there is 2 mm). So the GPU stores each node's **displacement from rest** and each bar's **rest vector**, which keeps the numbers small and the error relative to the bar, not to the whole structure.
- **Between backends:** results agree to a tolerance, not bit for bit. The conformance tests set the tolerances.
- **Statics:** CPU, 64-bit only (see above).

## Testing

| What | How |
|---|---|
| Model building, stable step, the CPU backend's physics: a cantilever's tip deflection against EI theory, a truss's member forces against hand calculation, energy with no damping | Vitest |
| The co-rotational beam under large rotation: a cantilever bent by an end moment into a full circle (M = 2πEI/L), and a rotating beam showing no stress from rigid rotation alone | Vitest |
| Modal analysis: a simply supported beam's frequencies against fₙ = (nπ/L)² √(EI/m) / 2π, a cantilever's against its known roots | Vitest |
| The Auto rule: each of its four cases; every built-in example chooses Mechanism; a rigid truss and a 61-bar linkage choose Structure | Vitest |
| Mass scaling: the step it reaches, the added mass it reports, and that the lowest modes move less than 1 % when only rotational inertia is scaled | Vitest |
| Static analysis against the explicit run settled with damping, and against hand calculations | Vitest |
| A conformance suite every backend must pass, written once against `StructureBackend` | Vitest for the CPU; Playwright for the GPU |
| The GPU backend against the CPU one: the same truss, 2,000 steps, positions within tolerance | Playwright. Headless Chromium gets a software adapter (SwiftShader), slow but correct, so it runs in the normal test run. |
| The setting: Auto picks CPU below the threshold and GPU above; Off never uses the GPU; a lost device falls back and says so; Check on CPU reports a difference within tolerance | Playwright, with `navigator.gpu` removed or the device destroyed |
| Speed | A benchmark page run headed (the real GPU), not part of the test run; results go in the journal |

## Phases

Each phase ships on its own, with the tests passing and the docs and journal brought up to date.

| Phase | Delivers |
|---|---|
| **0. Seam** | `Design.model` with Auto and `chooseModel`, the Model control, `mechanics/structure/` with the model (laid out for both element kinds from the start), the truss element, the backend interface, the stable step and the CPU backend; `StructureEngine`; the session starts a structure when the design is one. Drawn on the 2D canvas. One example: a small truss bridge. No GPU yet. |
| **1. The setting and the GPU backend** | `app/Acceleration.ts`, the side-panel control and status line, `gpu/GpuContext.ts`, `GpuStructureBackend` with the truss kernel, switching mid-run, falling back, results marked interactive, Check on CPU. The conformance suite on both backends. |
| **2. Large structures** | The truss generator; mass scaling with its report; `GpuStructureLayer`; the canvas layer's simplification; picking through a spatial grid; the inspector's structure section; erosion on the GPU. A 100,000-element example running in real time on the M2. |
| **3. Beam-columns** | The co-rotational beam-column on both backends (three freedoms per node: x, y, rotation), end releases, selective rotational mass scaling. |
| **4. Statics and modes** | `StaticSolver` (linear, then P-Delta) and `ModalSolver`: deflections and member forces under load, natural frequencies and animated mode shapes, the beam colouring and deflection drawing for structures. |

## Risks

| Risk | Mitigation |
|---|---|
| WebGPU missing or limited (older Safari, Firefox on some systems, locked-down machines) | The CPU backend is complete on its own; Auto never depends on the GPU. |
| GPU and CPU results differing visibly | Displacement storage, the conformance suite, and the CPU as reference. |
| Steel is stiff: tiny stable steps (0.1 ms) for short members, set by the shortest | Mass scaling (rotational first), shown with how much it adds; slow motion shown honestly; statics and modes for what does not need dynamics. |
| Expecting millions of elements in real time | The real-time target is 10⁴–10⁵ elements; the docs and the status bar say when a model runs in slow motion and why (its step, its size). |
| Small-rotation elements giving false stresses when a span swings or collapses | Co-rotational beam-columns; a test that rigid rotation alone gives no stress. |
| A frame's readback stalls on unrelated GPU work (WebKit bug 272804) | Never wait on a readback; publish the last complete one. |
| Drawing a million bars with the 2D canvas | GPU drawing for the GPU backend; simplification on the canvas. |
| Two physics models confusing users | The model is a property of the design, Auto's choice and its reason are shown in the Simulation block, it never changes during a run, and it can be fixed by choosing explicitly. |
| Auto choosing the "wrong" model for an unusual design (a count can miss a redundant region) | The reason is shown; the explicit choice overrides it; the rule's cases are tested. |

## Decisions taken

Taken on 28 November 2026.

1. **How a design becomes a structure:** a choice per design, Auto (the default), Mechanism or Structure, saved with it. Auto follows the rule in [The model](#the-model), decides at Play and shows its reason. *(The user's decision.)*
2. **Trusses first:** axial-only trusses in phases 0–2, co-rotational beam-columns in phase 3, with the model laid out for both from phase 0. Pinned trusses are how bridges are first analysed, the kernel is simpler, and it reaches large-structure performance sooner.
3. **The GPU threshold:** a fixed 2,000 elements, from the M2 measurement, measured again with the real kernels at the end of phase 2 and changed in one place if they differ. A per-machine calibration adds a start-up cost and a stored value for a choice the On setting already covers.
4. **Statics and modes are in scope,** as phase 4: deflection and member forces under load, and the natural frequencies, are what a bridge designer asks first.
5. **Mass scaling is off by default.** The Structure block offers a target step and says, for each, how much mass it would add; scaling automatically to keep real time would change the results without asking. Saved with the design when on.
