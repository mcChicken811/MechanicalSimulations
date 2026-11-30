# Introduction

**Linkage Lab** is a browser app for designing planar mechanisms and simulating them. You draw a mechanism from bars, springs, gears, racks, wheels, propellers, motors and controllers. The app derives its equations of motion symbolically with Lagrangian mechanics, integrates them in real time, and analyses the results: joint forces, energies, beam stresses and deflection.

- **Language and tools:** TypeScript, built with Vite into one self-contained HTML file, tested with Vitest. Training controllers (optional) is Python, with PyTorch and Stable-Baselines3, tested with pytest.
- **No server:** the app runs entirely in the browser. Its only runtime dependency is KaTeX, for typesetting the equations. Training runs outside it, on the same computer, only when asked for.
- **Licence:** MIT ([LICENSE](../LICENSE)).

> **Before changing anything** (people and agents): read [project-rule.md](project-rule.md). Every code change comes with a journal entry and documentation updates in the same commit, and the documentation is explicit, precise and concise, with block diagrams first. Then read [code-style.md](code-style.md) and the part of [code-structure.md](code-structure.md) you will change.

## Where things are

| Path | What it holds |
|---|---|
| `web/` | The web app, the whole of what the browser runs; every `npm` command runs from here. |
| `web/src/` | All of its source code, one job per class (see [code-structure.md](code-structure.md)). `app/` holds the app's state and lifecycle (the document, the run, the view), `tools/` the input on the drawing, `panels/` the page's panels, `render/` the drawing of the machine, `background/` the backgrounds, `audio/` the sound, `ui/` small widgets and the examples, `mechanics/` the physics, `cas/` the algebra kernel; `main.ts` puts them together. Tests sit beside the code as `*.test.ts`. |
| `web/dist/index.html` | The built app, one file with everything inside. It is committed, so it runs straight after cloning. |
| `web/dist/vendor/` | Pyodide and Blockly, copied there by the build for chips' programs when the page is served (not committed: a page opened from disk loads them from the CDN). |
| `web/src/headless/` | The app without the page, for Node (`web/dist/headless.mjs`): exporting packages and the training engine. |
| `python/` | Training controllers (`linkage_lab`): reading packages, the engines, environments, rewards, trainers, run folders, exporting policies; `examples/` training specs, `tests/` its tests. |
| `docs/` | The documentation listed below. |
| `docs/api/` | The generated API reference (made by `npm run docs`, not committed). |
| `cpp/` | The C++ training engine (`linkage_engine`, a Python extension): the app's numeric physics ported, stepped in threads by the trainer. |
| `web/e2e/` | The browser tests (Playwright) on the built page: every example opens and runs (`smoke.spec.ts`), every editing tool, the inspector, graphs, files and the gallery, runs, and training on the local server. |
| `web/tools/docs/` | The TypeDoc package used by `npm run docs` (kept apart because it needs TypeScript 6). |
| `web/tools/crap.mjs`, `crap-e2e.mjs`, `crap-changed.mjs`, `e2eCoverage.mjs`, `python/tools/crap.py` | The CRAP reports, from the tests' coverage (see [below](#test-coverage-and-crap-scores)); they write `web/coverage/`, `web/coverage-e2e/`, `web/coverage-e2e-changed/` and `python/coverage/` (not committed). |
| `web/tools/crap-full-run.json` | The commit of the last full CRAP run, which `npm run crap:changed` counts the lines changed since (committed). |
| `tools/linecounts.py` | Refreshes the line counts in [code-structure.md](code-structure.md)'s tables (`python3 tools/linecounts.py`, from the repository root). |
| `web/package.json`, `tsconfig.json`, `vite.config.ts`, `playwright.config.ts`, `typedoc.json` | Scripts and dependencies; compiler, build and test settings; smoke test settings; API reference settings. |

## Documentation

| File | Read it for |
|---|---|
| [README](../README.md) | The short version: how to run the app and how to install it for development. |
| [introduction.md](introduction.md) | This page: what the project is, where everything is, the commands. |
| [project-rule.md](project-rule.md) | **The project's rules:** a journal entry and documentation updates with every code change (what to update where), and how to write the documentation. |
| [project-description.md](project-description.md) | The user guide: every feature, tool and setting, and how each one works. |
| [chip-programs-guide.md](chip-programs-guide.md) | How to write a chip's program, a ROS 2 node in Python: the chip's topics and messages with their units, when the code runs, the `rclpy` supported, the keyboard, parameters and files, errors, the code editor's help, and what changes on a real ROS 2 system (with the `linkage_msgs` message definitions). |
| [training-guide.md](training-guide.md) | How to train a controller and put it on a chip: setting up, preparing the mechanism, training from the app (`linkage-lab serve`) or the command line, describing the training (observations, actions, reward, episodes, the algorithm), following and replaying a run, putting the policy on the chip and checking it, what to try when it does not learn, and the spec, reward expressions and run folder for reference. |
| [code-structure.md](code-structure.md) | How the code is organised: block diagrams of the whole system (app, chips' workers, training server, trainer, engines), of the modules and how they connect, of a chip's tick, a training run, the physics pipeline and the frame loop; a reference of every module. |
| [code-style.md](code-style.md) | The coding style rules to follow in new and changed code. |
| [crap-exceptions.md](crap-exceptions.md) | The functions allowed a CRAP score above 10, and why: the larger change each one waits for, with its object-oriented analysis. |
| [project-journal.md](project-journal.md) | The project's history, newest first: key findings, bugs resolved with their causes, and every change by date. |
| [refactoring-proposal.md](refactoring-proposal.md) | The plan that split `main.ts` and the other large modules into classes with one job each, and how far it has been carried out. |
| [gpu-acceleration-design.md](gpu-acceleration-design.md) | The design for simulating large structures with a GPU backend and a GPU acceleration setting: built, then set aside as not worth it (kept on the branch `gpu-acceleration`), with the measurements that decided it. |
| [programmable-chips-plan.md](programmable-chips-plan.md) | The plan for chips that run programs: a massless part wired to motors, PID controllers and sensors, with wires that snap, running Python against a ROS 2-style API in the browser, then a code editor (with Python help from Jedi: suggestions with docs, signatures while typing a call, hover) and a block editor; and the roadmap shared with the training plan. Phases C1 to C5 done. |
| [training-plan.md](training-plan.md) | The plan for training neural networks to control a mechanism: the browser describes the training and shows it, a local Python server trains, a C++ engine simulates from the equations the browser derived, and the trained network runs on a chip. Phases T1 to T6 done: packages, training on the Node engine, the viewer and replays, policies on chips, the local server, the spec editor. |
| [eom-automation-report.md](eom-automation-report.md) | The research behind the automatic equations of motion: the method, the tools that use it, and how it was validated. |
| `api/index.html` | The API reference: every module, class, function and type, generated from the code's doc comments. Run `npm run docs` first. |

## Commands

To just use the app, open `web/dist/index.html` in a browser; nothing else is needed.

To work on the code you need [Node.js](https://nodejs.org/) 22.12 or newer. Install once:

```bash
git clone https://github.com/mcChicken811/MechanicalSimulations.git
cd MechanicalSimulations/web
npm install
```

Run these from `web/`:

| Command | What it does |
|---|---|
| `npm run dev` | Starts a development server (usually http://localhost:5173) that reloads on every change in `web/src/`. |
| `npm run build` | Type-checks, then builds `web/dist/index.html` (and `web/dist/vendor/`, the libraries chips' programs load). Run it after changing the source, before committing. |
| `npm test` | Runs all the unit tests once (Vitest). |
| `npm run test:e2e` | Builds, then runs the browser smoke test (Playwright, in Chromium). Run it before committing a change to the app. |
| `npm run typecheck` | Type-checks without building. |
| `npm run preview` | Serves the built `web/dist/` locally. |
| `npm run docs` | Generates the API reference into `docs/api/`. The first run installs TypeDoc into `web/tools/docs/`. |
| `npm run crap:changed` | The CRAP scores of the files changed since the last full run, from only the tests that reach them (about 40 s); run before every commit that changes code (see [below](#test-coverage-and-crap-scores)). |
| `npm run crap` | Runs every test with coverage, then lists the functions riskiest to change by CRAP score (about 5 minutes; when: [project-rule.md](project-rule.md) section 2). |

**Running some tests:** Vitest runs from `web/src/`, so name test files relative to it, for example `npx vitest run mechanics/beam`. Use `npx vitest` to rerun tests as files change.

**The smoke test** opens `web/dist/index.html` from disk, so build first (`npm run test:e2e` does). Playwright is pinned to 1.61, whose Chromium is revision 1228; if that browser isn't installed, `npx playwright install chromium` fetches it. `npx playwright test -g "Tower Bridge"` runs the tests whose names match.

**Training controllers** (optional; how to train: [training-guide.md](training-guide.md); how it is built: [code-structure.md](code-structure.md#training-one-run)) needs Python 3.11 or newer and the built headless app (`npm run build` makes it). Install once, from the repository's top folder:

```bash
python3 -m venv python/.venv
python/.venv/bin/pip install -e python
```

The C++ engine (optional: the same physics ported, faster) needs CMake and a C++20 compiler: `python/.venv/bin/pip install nanobind scikit-build-core && python/.venv/bin/pip install --no-build-isolation -e cpp`. A spec then chooses it with `"engine": "cpp"` (the spec editor's **Engine**), or `linkage-lab train --engine cpp`.

| Command (from `python/`) | What it does |
|---|---|
| `.venv/bin/linkage-lab examples` | The app's examples, by name. |
| `.venv/bin/linkage-lab export --example "Pendulum to swing up" swing.llpkg` | Packages a design for training, as the app's **Export package** does (or give a design or project file). |
| `.venv/bin/linkage-lab train examples/swing_up.json swing.llpkg --workers 2` | Trains a policy for the package's chip, into a run folder under `runs/`. |
| `.venv/bin/linkage-lab serve` | Starts the local training server and opens the app from it: training is then started and followed from the app's Training block. |
| `.venv/bin/python -m pytest -m "not slow"` | Runs the Python tests; `-m slow` runs the one that trains for real (a few minutes). |
| `.venv/bin/python tools/crap.py` | Runs the Python tests (not the slow ones) under coverage, then lists the riskiest functions by CRAP score (see below). Needs `pip install coverage` once (or `pip install -e "python[test]"`). |

**Opening the source page directly won't work:** `web/src/index.html` loads TypeScript, which only the dev server or the build can compile. Use `npm run dev`, or build and open `web/dist/index.html`.

### Test coverage and CRAP scores

A function's **CRAP score** (Change Risk Anti-Patterns) says how risky it is to change, from how complex it is and how much of it the tests run:

```
CRAP = c² · (1 − cov)³ + c
```

- **c** is its cyclomatic complexity: 1, plus 1 for each `if`, `?:`, loop, `case`, `catch`, `&&`, `||` and `??` (`and`/`or`, comprehension and `except` in Python). A callback has its own; a Python lambda counts in its function.
- **cov** is the fraction of its statements the tests ran.

A fully tested function scores just its complexity; an untested one c² + c, so complexity costs more the less it is tested. **This project's limit is 10** (crap4j, the tool that introduced the measure, used 30): a function above it is too complex for its tests, so test it more or split it ([code-style.md](code-style.md) rule 2). A function of complexity 5 needs 42 % of its statements run, one of 8 needs 69 %, one of 10 all of them, and one above 10 must be split.

| Command | What it does |
|---|---|
| `npm run crap` (from `web/`) | Runs the unit tests with coverage (Vitest, V8), then the browser tests on a build of the page with a source map (`tools/crap-e2e.mjs`, about 3 minutes), then prints the 25 worst functions and a summary per folder of `src/`: the functions, how many score above 10, the statements run, the worst. A statement counts as run if either kind of test ran it. Every function goes to `web/coverage/crap.json`; `web/coverage/index.html` shows the unit tests' coverage line by line. |
| `npm run crap:unit` | The same from the unit tests alone (20 seconds). |
| `npm run crap:changed` | The same for the files changed since the last full run (`web/tools/crap-full-run.json`), from the tests that reach them (`tools/crap-changed.mjs`): the unit tests that import a changed file (`vitest related`), and the browser tests that called one of its functions in the last full run, those in a changed spec file and those new since (every browser test if `e2e/lab.ts` or the Playwright settings changed, or the full run's coverage is not on this computer), on a coverage build in `web/coverage-e2e-changed/`; then `python/tools/crap.py` for changed Python modules. 38 s for one file of the program windows (1 unit-test file, 6 browser tests), against about 5 minutes for `npm run crap`. It stops with exit 3 once 2000 lines of code have changed since the last full run; takes `--base REF` (changed since another commit) and `--max S` (10). |
| `python/.venv/bin/python python/tools/crap.py` | The same for `linkage_lab`, per module, after running its tests (not the slow ones) under coverage.py; into `python/coverage/` (`crap.json`, `html/index.html`). |

Both take `--top N` (how many to list), `--only TEXT` (files whose path contains it, such as `mechanics/`), `--threshold S` (the score counted as too high, 10) and `--max S` (exit with 1 if a function scores above S, for a check before committing); `npm run crap -- --only mechanics/` passes them on. `tools/crap.mjs` also takes `--files LIST` (these files, relative to `src/`), `--e2e DIR` (the browser coverage from DIR) and `--record-full` (`npm run crap` notes its commit in `tools/crap-full-run.json`). The Python one also takes `--no-run` (reuse the last coverage) and `--slow` (run the slow tests too).

**How the browser tests are measured:** `tools/crap-e2e.mjs` builds the page unminified with a source map into `web/coverage-e2e/build/` and runs every browser test on it with `E2E_PAGE` and `E2E_COVERAGE` set (the live training test serves that build in place of the server's page, with Chromium's local network checks off so its WebSocket is let through); each test then saves Chromium's V8 coverage of the page's script into `web/coverage-e2e/raw/`. `tools/e2eCoverage.mjs` maps each statement of the source to the built script and counts it as run if the innermost range V8 reports around it ran. A file changed since that run counts from the unit tests alone (the report says how many), until the browser tests run again. For `crap:changed`, a test called a file's code if V8 counts a call of a function starting in it; the page's top-level code (imports, class definitions) runs for every test as the page loads, so it does not count. Code run every frame (`ProgramWindows.place`, the weather) is called by every test, and a change to it reruns them all. Code in workers (Python, the chips' runtime) and the C++ engine are not measured.

## Keeping the documentation current

**Every code change comes with a new journal entry and the documentation it affects, in the same commit.** What to update for each kind of change, and how to write it, is in [project-rule.md](project-rule.md).
