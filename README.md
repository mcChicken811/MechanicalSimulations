# MechanicalSimulations

**Linkage Lab** is a browser app for building planar mechanisms out of bars, springs, gears and racks. It derives their equations of motion automatically with Lagrangian mechanics and simulates them in real time.

- **Build** mechanisms from bars, springs, gears, racks, wheels, propellers, motors, levers and PID controllers, with joints, sliders and joined bodies.
- **Equations of motion** are derived symbolically and shown as typeset math while you draw.
- **Simulate** with RK4 or another integrator of your choice, pull on any part, and measure forces, energies, beam stresses and deflection as it runs.
- **Examples** range from Theo Jansen's Strandbeest to Tower Bridge and a human hand.

## How to run

You only need Git and a web browser:

```bash
git clone https://github.com/mcChicken811/MechanicalSimulations.git
```

Then open `MechanicalSimulations/web/dist/index.html` in your browser, for example by double-clicking it. That's all: the page is one self-contained file and needs no install, server or internet connection (chips' Python programs load Python from the internet the first time they run, unless the page is served with `web/dist/vendor/` beside it).

To change the code, follow the installation steps below.

## Installation

You need [Node.js](https://nodejs.org/) **22.12 or newer**, which includes npm.

```bash
git clone https://github.com/mcChicken811/MechanicalSimulations.git
cd MechanicalSimulations/web
npm install
```

The web app lives in `web/`; run every `npm` command below from there.

### Open it as a single file

```bash
npm run build
```

This writes one self-contained file, `web/dist/index.html`, which is committed to the repository so that it works straight after cloning. The scripts, styles and math fonts are all inside it. Open it directly in a browser by double-clicking it; it needs no server and no internet connection, so you can copy it anywhere. Run `npm run build` again after changing the source.

`web/src/index.html` is the source page and won't work if you open it directly, because browsers can't run the TypeScript it loads.

### Development server

```bash
npm run dev
```

Open the address it prints (usually http://localhost:5173). The page reloads when you edit files in `web/src/`.

### Other scripts

| Command | What it does |
|---|---|
| `npm test` | Runs the unit tests (Vitest). |
| `npm run crap:changed` | The CRAP scores (complexity against coverage) of the files changed since the last full run, from only the tests that reach them: before every commit that changes code. |
| `npm run crap` | Runs every test with coverage, then lists the riskiest functions by CRAP score; `python/.venv/bin/python python/tools/crap.py` does the same for the Python. When to run which: [project-rule.md](docs/project-rule.md). See [introduction.md](docs/introduction.md#test-coverage-and-crap-scores). |
| `npm run test:e2e` | Builds, then runs the browser smoke test (Playwright). |
| `npm run typecheck` | Type-checks the project without building. |
| `npm run preview` | Serves the built `web/dist/` folder locally. |
| `npm run docs` | Generates the API reference from the code's doc comments (TypeDoc) into `docs/api/`; open `docs/api/index.html`. |

## Training controllers (optional)

The app can be the start of training a neural network to control a mechanism: **Export package** (in Save & load) writes the design for a Python trainer that runs the app's own physics. You need Python 3.11 or newer and the built app (`npm run build` in `web/`):

```bash
python3 -m venv python/.venv && python/.venv/bin/pip install -e python
cd python
.venv/bin/linkage-lab export --example "Pendulum to swing up" swing.llpkg
.venv/bin/linkage-lab train examples/swing_up.json swing.llpkg --workers 2
```

For a faster engine, build the C++ one (`python/.venv/bin/pip install nanobind scikit-build-core && python/.venv/bin/pip install --no-build-isolation -e cpp`) and train with `--engine cpp`. The run is written to a folder under `python/runs/`: its metrics, recorded episodes and the trained policies. Or run `.venv/bin/linkage-lab serve`, which opens the app from a local server: training is then started, followed live and its policies put on the chip from the app's Training block. See the [training guide](docs/training-guide.md) for the whole way through, and the [training plan](docs/training-plan.md) for how it is built.

## Documentation

- **[Introduction](docs/introduction.md):** start here: what the project is, where everything is, every documentation file, the commands, and the rule that every code change comes with a journal entry and a documentation update.
- **[Project description](docs/project-description.md):** every feature, tool and setting, and how to use them.
- **[Writing chip programs](docs/chip-programs-guide.md):** how to program a chip as a ROS 2 node in Python: its topics and messages, when the code runs, the keyboard, and taking a program to a real ROS 2 system.
- **[Training a controller](docs/training-guide.md):** how to train a neural network to control a mechanism, from the app or the command line, and put it on a chip.
- **[Project journal](docs/project-journal.md):** how the project was built, newest first, with key findings and the bugs resolved.
- **[Code structure](docs/code-structure.md):** how the modules connect, with block diagrams.
- **[Code style](docs/code-style.md):** the coding style rules.
- **[Equation generation report](docs/eom-automation-report.md):** the method behind the automatic equations of motion.
- **[Refactoring proposal](docs/refactoring-proposal.md):** the plan that gave each part of the code one job, and how far it has been carried out.
- **[Programmable chips plan](docs/programmable-chips-plan.md):** the plan for chips that run Python programs (ROS 2-style) to drive motors and PID controllers through wires that can snap, with a code editor (with Python help: suggestions with docs, signatures while typing a call, hover) and a block editor, and the roadmap shared with training.
- **[Training plan](docs/training-plan.md):** the plan for training neural networks to control mechanisms: described and watched in the browser, trained by a local Python server on a C++ engine, and run on a chip.

## Project layout

```
web/              the web app (TypeScript): everything the browser runs
  src/
    main.ts       the composition root: makes the objects, connects them, starts the frame loop
    app/          the app's state and lifecycle: document and undo, the run, equations, view, selection, frame loop
    tools/        input on the drawing: one class per tool, and what routes input to them
    panels/       the page: inspector, graphs, side-panel blocks, lever dock, status bar, gallery, right-click list
    render/       drawing the machine: the scene, a renderer per kind of part, blueprint and pencil styles
    background/   scenes, weather and the WebGL painter
    audio/        sound effects and the soundscape
    ui/           small widgets, the equations panel and the example mechanisms
    mechanics/    design model, equation derivation, simulator (force elements, integrators), beam analysis, tests
    cas/          small computer-algebra kernel: trig polynomials, LaTeX, code generation
  e2e/            the browser smoke test (Playwright)
  dist/           the built app: one self-contained index.html, and headless.mjs (the app without the page, for Node)
python/           training controllers (Python): linkage_lab, example specs, tests
docs/             introduction, project description, code structure, journal, plans, reports
```

## License

[MIT](LICENSE)
