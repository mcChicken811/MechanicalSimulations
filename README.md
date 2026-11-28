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

Then open `MechanicalSimulations/dist/index.html` in your browser, for example by double-clicking it. That's all: the page is one self-contained file and needs no install, server or internet connection.

To change the code, follow the installation steps below.

## Installation

You need [Node.js](https://nodejs.org/) **22.12 or newer**, which includes npm.

```bash
git clone https://github.com/mcChicken811/MechanicalSimulations.git
cd MechanicalSimulations
npm install
```

### Open it as a single file

```bash
npm run build
```

This writes one self-contained file, `dist/index.html`, which is committed to the repository so that it works straight after cloning. The scripts, styles and math fonts are all inside it. Open it directly in a browser by double-clicking it; it needs no server and no internet connection, so you can copy it anywhere. Run `npm run build` again after changing the source.

`src/index.html` is the source page and won't work if you open it directly, because browsers can't run the TypeScript it loads.

### Development server

```bash
npm run dev
```

Open the address it prints (usually http://localhost:5173). The page reloads when you edit files in `src/`.

### Other scripts

| Command | What it does |
|---|---|
| `npm test` | Runs the test suite (Vitest). |
| `npm run typecheck` | Type-checks the project without building. |
| `npm run preview` | Serves the built `dist/` folder locally. |
| `npm run docs` | Generates the API reference from the code's doc comments (TypeDoc) into `docs/api/`; open `docs/api/index.html`. |

## Documentation

- **[Introduction](docs/introduction.md):** start here: what the project is, where everything is, every documentation file, the commands, and the rule that every code change comes with a journal entry and a documentation update.
- **[Project description](docs/project-description.md):** every feature, tool and setting, and how to use them.
- **[Project journal](docs/project-journal.md):** how the project was built, newest first, with key findings and the bugs resolved.
- **[Code structure](docs/code-structure.md):** how the modules connect, with block diagrams.
- **[Code style](docs/code-style.md):** the coding style rules.
- **[Equation generation report](docs/eom-automation-report.md):** the method behind the automatic equations of motion.
- **[Refactoring proposal](docs/refactoring-proposal.md):** a phased plan, not yet built, to give each part of the code one job.

## Project layout

```
src/
  cas/          small computer-algebra kernel: trig polynomials, LaTeX, code generation
  mechanics/    design model, equation derivation, simulator and integrators, beam analysis, tests
  ui/           canvas rendering, panels, backgrounds (WebGL), sound, example mechanisms
  main.ts       app controller (tools, input, inspector)
docs/           project description, project journal, equation generation report
dist/           the built app: one self-contained index.html
```

## License

[MIT](LICENSE)
