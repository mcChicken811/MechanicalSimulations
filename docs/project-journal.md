# Linkage Lab: project journal

A record of how Linkage Lab was built, from the first research question to the current version: what was found, what broke and why, and what changed with each request. It was compiled from the full chat history of the project and its git log.

**Newest first.** Every section starts with the latest entry, and the oldest come last.

- **Times** are local time (UTC−5), as in the git log. Change-log entries give the time of the request.
- **Commits** are listed where a commit matches the work. Everything built on the morning of 24 Nov is in the first commit (15:07), so those entries have no separate hash.
- **Tests** gives the size of the automated test suite after a change, where it was reported. It grew from 28 to 304.
- The [project description](project-description.md) describes how each feature works today. This journal records when and why it arrived.

Contents: [At a glance](#at-a-glance) · [Key findings](#key-findings) · [Bugs resolved](#bugs-resolved) · [Change log](#change-log) · [Decisions that recur](#decisions-that-recur)

## At a glance

| Day | Theme | Commits |
|---|---|---|
| Fri 28 Nov | Command palette, panels, files and gallery, integrators, animated backgrounds, weather, drawing styles, WebGL | `a58a221` … `3f9ecf5` |
| Thu 27 Nov | Editing tools, measurement and graphs, joint forces, beam analysis, breaking, deflection | `7e4d59e` … `ac08211` |
| Wed 26 Nov | Ground contact, motors, sliders with stops, terrain, wheels, levers, propellers, sound, PID | `ff50e75` … `fed67de` |
| Tue 25 Nov | Joined bodies, box selection and copy/paste, human leg and hand models | `b8b39a0` … `091238d` |
| Mon 24 Nov | Research, the simulator itself, springs, gears, friction, racks, first examples | `a7fef88` … `acd045c` |

---

## Key findings

Research conclusions, measurements, and things learned about the physics or the platform that shaped the design.

**3 Dec · `reduce` with a closure in an inner loop cost V8 several times over plain loops**
- The joint forces' normal equations written with `Array.prototype.reduce` and a closure for each pair of columns ran 3 to 6.5 times slower than the same sums as plain `for` loops (the four-leg Strandbeest's solve: 56 ms against 18 ms). The same lesson as the garbage findings of 28 Nov: in code that runs every frame or every step, plain loops over typed arrays.
- The force matrix is sparse (a few entries a column), so summing AᵀA row by row over each row's entries cuts the solve to 2.1 ms, with the very same sums in the same order: the results are identical to the last bit.

**30 Nov · Fourier analysis of the record: resample, mind the frame rate, refine the peaks**
- The record's frames are at whole integrator steps, 16 and 17 ms apart at 1 ms steps, so it is resampled onto even times first. With only a step of jitter, that and an FFT match Lomb-Scargle, which is meant for real gaps. Cubic Hermite with second-order slopes (three-point, for uneven spacing) is within 2·10⁻⁵ of a 1.3 Hz sine at 60 frames/s; linear interpolation would damp 15 Hz by 19 %.
- One value per drawn frame means nothing above 30 Hz of simulated time at speed 1 (300 Hz at 0.1×): gear teeth and stiff contacts fold back as false low peaks. The panel says so rather than hide it.
- A peak refined by a parabola through the logarithms of three bins: a sine's frequency to a twentieth of a bin with Hann, a fifth with the flat-top; its height to 2 % with Hann, 0.3 % with the flat-top. A window's sidelobes are local maxima too, so peaks are kept only above the window's sidelobe level and beyond its first sidelobes (Hann 4 %, 3 bins; flat-top 1 %, 6; none 25 %, 2).
- Sources: Heinzel, Rüdiger, Schilling (2002), *Spectrum and spectral density estimation by the DFT*; VanderPlas (2018), *Understanding the Lomb-Scargle periodogram*; Gasior (CERN), interpolated FFT peaks.

**30 Nov · Turning a drawing: turn the canvas, not the drawing code**
- Each part's drawing works angles out in the screen's axes (a label to the right, hatching below the ground, a lever's stick, a propeller's blades), so a turn given to each is a change to nearly every file of `render/`. An upright drawing on a square as wide as the screen's diagonal, put on a canvas turned about its middle, is the same picture, and leaves them alone.
- Only text must be turned back. Turned about its own middle it keeps its distance from its part at any turn; about its anchor it would cross the part.
- The square must not change size with the turn: the background's tiles and stars are cached by the size they are drawn at.

**29 Nov · A second inspector is the first, given another selection**
- Every inspector section writes into `app.inspectorEl` and reads `app.selModel.current`, so a pinned inspector needs no section of its own: an `Inspector` on an object inheriting the app, with those two its own. What broke was what assumed one inspector on the page: a dragged number box was found again by its id anywhere (dragging one part's mass would have changed another's); a press on a quantity selected its panel, taking the selection from the graph it was for; a panel drawn again under a press lost the click; a box losing the keyboard as its panel was frozen changed a part of a drawing no longer open, and took an undo step in the new one. Each has a test that fails without its guard.

**29 Nov · Keep the run, not the graphs**
- Saving each graph's values (tried first) put the cost on the save: a joint force takes a solve per frame, about 38 ms for the hand, so four of its graphs just opened over 40 s kept 64 to 103 of 2,400 frames in the 2 s allowed. Saving the run's frames and working the graphs out as they are looked at keeps every frame: saves of 40 s take 27 ms (Strandbeest leg, hand) to 80 ms (Tower Bridge), files of 0.5 to 1.2 MB; the full 20,000 frames 86 and 193 ms in Node, 4.7 and 9.0 MB. Opening one held the page 101 ms at most.
- Several graphs each solving a frame's force took the paused hand from 60 to 6 frames a second; a panel's turn a frame, 19 or 20.

**29 Nov · A graph inside a scaled panel, and a design written two ways**
- Inside a CSS-scaled panel, Chromium gives a pointer event's `offsetX` and `offsetY` in the element's own (unscaled) pixels: the graph's axes and plot were told apart correctly at 1×, 1.08× and 1.57× with no change to its mouse code. Its canvas is drawn at its layout size, so it is drawn at a resolution multiplied by the panel's scale (0.5–3×) to stay sharp.
- The design a run ended with and the same design read back after Reset differed as JSON: one had `"joins": []`, the other no `joins` at all. Comparing them for the Deprecated stamp needs empty lists taken as none.

**29 Nov · Choosing browser tests by what they called: the page's top-level code runs for all of them**
- Selecting the browser tests that ran any statement of a changed file picked all 103 for any file: the bundle's top-level code (each module's imports, class and constant definitions) runs as the page loads, in every test. Counting only calls of functions that start in the file picks 6 for `ProgramWindow.ts`, 14 for `mechanics/beam.ts` and 2 for `SpecEditor.ts`; code run every frame (`ProgramWindows.place`, the weather) is still called by all 103, rightly.
- The industry's ways of checking only changed code, surveyed: gating on new code alone (SonarQube's "clean as you code", 80 % coverage on new code; `diff-cover` over a coverage report and `git diff`); choosing tests by the import graph (`vitest --changed` and `related`, Playwright's `--only-changed`), which misses dynamic imports, and here every browser test, as they load the built page and import no source; choosing tests by per-test coverage (test impact analysis: Martin Fowler's article, Datadog's Test Impact Analysis), safer as it uses what each test ran; and a full run kept as the safety net.

**29 Nov · A program window under a CSS scale: CodeMirror copes, Blockly does not**
- CodeMirror 6.44 measures its own scale (its box on screen over its laid-out size), so clicks and selections land on the right character inside a window drawn at 0.8×.
- Blockly 13 turns pointer moves (screen pixels) into workspace units by its own zoom alone (`Dragger.pixelsToWorkspaceUnits`, `WorkspaceDragger.drag`, the scrollbars): at 0.8× a dragged block moved 24 px for the pointer's 30, at 1.8× 55 px. Its text fields also size their font from its zoom. Undoing the window's scale on Blockly's own element and zooming Blockly by it instead (`WorkspaceSvg.zoom` about its corner) makes block drags and panning follow the pointer exactly at 0.8×, 1× and 1.8×.

**29 Nov · Custom cursors elsewhere: a set given to the browser, chosen by what is in charge**
- tldraw's static cursors are prerendered SVGs as CSS custom properties (`--tl-cursor-default`, `--tl-cursor-grab`, …); a tool sets the type when its state is entered (`editor.setCursor({ type: 'cross' })`), and the canvas reads `--tl-cursor`; only its rotated resize cursors are made at run time ([tldraw: cursors](https://tldraw.dev/sdk-features/cursors)). Excalidraw makes its eraser cursor a data URL and caches it.
- What a CSS cursor still cannot do: WebKit fixed a cursor style change waiting for the mouse to move in 2011, but not a change while a button is held, nor content moving under a still pointer ([WebKit bug 14344](https://bugs.webkit.org/show_bug.cgi?id=14344), split into 53340 to 53342). Browsers take cursors up to 128 px (32 px is safe); Safari draws SVG cursors a little soft (WebKit bug 254197).
- A page that draws its own cursor and hides the system's (as tried at 13:10) loses to the browser: the system's cursor comes back wherever the page's `cursor: none` does not reach in time, over the drawn one.

**29 Nov · A CSS image cursor is the browser's, not the page's**
- A `cursor: url(…)` image is decoded by the browser in the background, and the cursor is redrawn at the next mouse event; until both, it shows nothing or the fallback named after it. So switching to a cursor not shown before, with the mouse still (Play, a tool key), can leave none until the mouse moves. Changing it is also up to the page's code to do at the right moments, mouse moves included.
- Drawing the cursor in the page (the system's hidden with `cursor: none`, an element moved in the `pointermove` handler) shows every change at the next frame, but trails the pointer, and the system's cursor came back over it: given up at 13:40 for a set of SVG cursors decoded at start and set at once by what is in charge (the finding above). Automated browsers (Playwright) show no cursor at all, so such bugs can only be tested through the page's own record of what it drew.

**29 Nov · Swinging up is not balancing: the example's reward, and SAC**
- The example's spec (PPO, the height as the reward) swings the pendulum up in about 2.5 s but never holds it: near the top only 40 % of an episode, its height over the last 2 s +0.17 m against +0.30 upright. Going round and round scores almost as well as balancing.
- Rewarding stillness only near the top (−0.02 ω² while y > 0.2 m), a small torque cost and 8 s episodes, with SAC: every evaluation swings up in 2.2 to 2.9 s and holds within 1 cm of upright, for three seeds of three, by 40,000 steps (about 2 minutes, the C++ engine in four threads).
- SAC with four environments took one gradient step per four transitions (Stable-Baselines3's default, one per call): at 60,000 steps it had barely begun. `gradient_steps: 4` learns from every transition.

**29 Nov · The C++ engine against V8: whose arithmetic, to the last bit**
- Compared with V8 on 20,000 to 300,000 random inputs: the C library's `hypot` rounds 38 % of them differently (V8 scales by the largest and sums with Kahan compensation; written so in C++, it matches every one), `sin` and `cos` about 3 % (V8 uses fdlibm's), `exp` 5 % (used only for joint temperatures), `pow` none.
- With the fixed-step integrators those last bits stay last bits: every example agrees within 10⁻¹² for 0.1 s and 10⁻⁹ over 2 s, ground contact, rims, peaks, propellers, end stops and friction included (the two chaotic ones over 0.5 s). With RK45 they do not: it takes a sub-step when its error estimate is at most 1, and where the estimate is that close to 1 a last bit decides, so one engine takes one sub-step and the other two. The runs then part by about the tolerance, 10⁻⁶: the rimless wheel is identical to 4 × 10⁻¹⁶ until 0.8 s, then 8 × 10⁻⁷. Bit-for-bit runs with RK45 would need V8's own sine and cosine in C++.
- The human hand with friction on blows up at 3 ms on both engines alike (light finger bones, stiff joint friction, the 1 ms RK4 step): physics, not the port.

**29 Nov · Keyboard input in robotics: a teleop node and a topic**
- In ROS, the controller never reads the keyboard. A teleop node does (`teleop_twist_keyboard` reads its own terminal; `joy` reads a gamepad and publishes `sensor_msgs/Joy`) and publishes on a topic; any node may subscribe, and a mux often chooses between a person's commands and the autonomous ones, stopping the robot if they go quiet. Reading the keyboard is local to one node; what it publishes is global.
- A terminal gives no key releases (teleop nodes lean on the keyboard's repeats); the browser does, so the page can give each press and release, and the keys held.

**29 Nov · Python help in the browser: Jedi on Pyodide**
- Pyodide ships Jedi 0.19.2 (1.6 MB) and parso (0.1 MB), the analysis VS Code's Python extension used before Pylance. In Node: Pyodide loads in 1.1 s, Jedi's packages in 0.5 s from the CDN, `import jedi` 0.4 s. Its first answer takes 0.2–0.3 s (it reads the builtins' stubs); after that, signatures take 1–6 ms, hover 2–13 ms, completions 8–25 ms, well within a frame, and in a worker, so typing never waits for them.
- Jedi reads the stand-in as source, so rclpy's methods came with their signatures at once, but without docs (the stand-in had few docstrings). Messages are classes made by `type()` at run time, which Jedi cannot see into: a `.pyi` stub beside each message module fixes that, field docstrings included. A callback's `msg` is unknown without an annotation, as it is to Pylance.

**29 Nov · Typing in the code editor: what the app's frames cost it**
- Measured with the browser's Event Timing (from a key to the frame showing it), typing in Chromium on screen, as the mean of three runs: CodeMirror on a page of its own 35 ms; the app 49–61 ms; the app with its frame loop stopped 37 ms. Bisecting the loop: redrawing the drawing's canvas every frame cost the most, the animated background's WebGL canvas about 7 ms more, and the status bar rewriting its HTML and the program windows reading the layout every frame made the page lay itself out again each frame. The JavaScript itself took 0.5 ms a frame: the cost was the browser's, not the script's. Headless Chromium showed a smaller gap (32 against 16 ms), and its bisection pointed the wrong way: frame costs must be measured on screen.
- CodeMirror waits 100 ms after typing before it looks for suggestions (`activateOnTypingDelay`): the list came 103–131 ms after the key. VS Code shows its own almost at once.
- With the drawing held still while typing in an editor (and nothing running), the status bar and windows writing only what changed, and suggestions looked for at once: typing 40–42 ms, suggestions 5–23 ms after the key.

**29 Nov · Python on chips: Pyodide, its worker, and its cost**
- *Speed:* Pyodide 314 (CPython 3.14) loads in 1.2 s in Node from disk; a call into Python with readings and commands as JSON costs about 4 µs, so a chip at 100 Hz costs well under 1 % of a frame in Python's own overhead. In the browser test, uploading a program and running it to its first logged line took under 5 s, Pyodide's load included.
- *The worker:* Pyodide 314 no longer loads in a classic worker (it checks for `importScripts`), and a module worker made from a blob fails to start on a page opened from disk (Chromium and WebKit: its origin is opaque); a data-URL module worker starts, but then cannot read files beside a served page. A classic worker that deletes `importScripts` and loads Pyodide with `import()` works everywhere. Pyodide's own error was hidden at first: a cross-origin script's error inside `importScripts` is reported only as "failed to load".
- *Exactness:* a PD controller written in Python and the same one in TypeScript move the pendulum identically, bit for bit, over 1.5 s: the chips' lockstep makes a program's language invisible to the run.

**29 Nov · The C++ engine: 1.8× V8 per thread, and identical training**
- Ported from the TypeScript in its order of operations and compiled without fused multiply-add, the engine agrees with the app within 10⁻¹² for 0.1 s and 10⁻⁹ over 2 s on every example it runs. The only differences are the C library's sine and cosine rounding a few inputs differently from V8's in the last bit, which chaotic mechanisms amplify exponentially: the hand's differences grow from 10⁻¹⁵ to 3 × 10⁻¹⁰ in 0.6 s and 0.7 rad in 2 s, the ring chain's to 3 × 10⁻⁸ in 2 s. Training does not notice: PPO on the swing-up from the same seed reached the same best evaluation return on both engines (−55.58 after 100,000 steps).
- Speed (M2, swing-up, 20 steps of 1 ms per tick): Node 33,000 environment steps a second in one process, 70,000 in four; C++ 58,000–60,000 in one thread, 140,000 in four, 181,000 in eight. For the whole run less: 100,000 steps of PPO took 12.2 s on Node and 10.1 s on C++, as the network's updates take most of it. Evaluating the tables, not the solve, is most of a step, which is what compiled equations (T8) would speed up.

**29 Nov · Training on the app's own physics is fast enough for small mechanisms**
- The Node engine (the TypeScript simulator, headless) runs about 17,000 environment steps a second in one process with 8 environments of the swing-up pendulum (each step a 20 ms chip tick, 20 RK4 steps of 1 ms). PPO with 8 environments on 2 processes trains 300,000 steps in under a minute; the evaluation return went from −300 (hanging) to +74 (6 s episodes, reward the bar centre's height in units of its highest).
- Exporting ONNX with PyTorch's new exporter costs seconds a checkpoint, more than the training between checkpoints for a small network; its weights must be kept inside the file (`external_data=False`), or copying a checkpoint leaves them behind.

**28 Nov · Neither the GPU nor threads speed up the rigid simulator**
- *GPU, one mechanism:* the whole RK4 step in one WebGPU workgroup (sines and cosines, the polynomial terms, the KKT matrix and its Gaussian elimination in workgroup memory, 200 steps a dispatch, no readback between): 109 µs a step for the Strandbeest leg against the CPU's 12, 1,029 against 546 for a 40-link ring, 2,621 against 1,190 for a 20-cell ladder. Many copies at once: 1.0, 28 and 137 µs per mechanism-step with 512 (12×, 20× and 8.7× the CPU).
- *32-bit:* the state rounded to 32-bit after each 1 ms step: energy drift over 10 s 5 × 10⁻¹³ → 4 × 10⁻⁶ (simple pendulum), 2 × 10⁻⁹ → 10⁻⁴ (double pendulum), 6 × 10⁻¹⁰ → 6 × 10⁻⁶ (Strandbeest leg); constraint error 10⁻¹² → 10⁻⁷. The motion still looks right; the energy and integrator readouts would not.
- *Threads:* from a file (how the app ships) neither Chrome nor WebKit gives shared memory; a message round trip to a worker is 12 µs (Chrome) or 33 µs (WebKit). Served with cross-origin isolation, a barrier costs 2 µs (sleeping) or 0.1–0.2 µs (spinning). The real simulator with its equations shared out to threads (Node, same results bit for bit): 40-link ring 1.53× (2 threads), 1.73× (4), 1.08× (8); 80-link ring 1.24×, 1.22×, 0.68×. The rest of a step is serial (42 % at 80 links, 18 % at 160), and each thread recomputes the sines and cosines its share needs.
- *Size:* deriving and the equations grow about 14× and 7× per doubling of a ring (40 links: 0.5 s, 15,000 terms; 80: 6 s, 93,000; 160: 86 s, 630,000, 37 ms a step). And V8 needs seconds to optimise big generated code: the 80-link ring stepped in 43 ms after 1.5 s of running, 2.4 ms after 10 s.

**28 Nov · The structure engine, as built on the branch `gpu-acceleration`**
- A 99,999-element truss bridge ran in real time at 60 frames a second on the M2's GPU (0.61 ms step), and editing it held 60. Check on CPU: 32-bit on the GPU and 64-bit on the CPU agreed within 2–5 µm and 0.3–0.4 % in stress. It needed a second physics engine and its own UI, drawing and tests (about 4,000 lines); see [gpu-acceleration-design.md](gpu-acceleration-design.md#set-aside-why-this-path-is-not-worth-it) for why it was set aside.

**28 Nov · Where a GPU pays off here, and where it does not**
- *The mechanism simulator:* even a 40-link chain is only about 15,000 terms per evaluation, its 4 stages × 1,000 steps a second depend on each other, a step takes 5–50 µs against about 4 µs of GPU overhead per dispatch, and WGSL has no 64-bit floats. 75 % of its time is evaluating the equations (a quarter of it sines and cosines recomputed by each function), and big mechanisms run at half speed for their first seconds while V8 optimises the generated code.
- *Large elastic structures:* a truss stepped explicitly, each node summing its bars, ran at 1.3 × 10⁸ bar-steps a second on one CPU thread and 3 × 10⁹ on the M2's GPU (WebGPU, Chromium, headed; headless falls back to a software adapter). The GPU wins from about 2,000 bars. In 32-bit, absolute positions lost 5 cm over a 31 km truss: store displacements instead.

**28 Nov · A frame's timestamp is not when it is shown**
- Chrome stamps an animation frame with its vsync, so the gaps between stamps are the display's period. WebKit (Safari) stamps it with when its callback ran, rounded to 1 ms: at 60 Hz the gaps were 15–18 ms, and now and then 4 or 27 ms, while the frames still appeared every 16.7 ms (the stamps stayed within ±1.5 ms of a 60 Hz grid). Measured in Playwright's WebKit, headed, on the M2.
- Stepping by those gaps puts the error in position, so it grows with speed: a part turning 54° a frame lands up to 10° off.

**28 Nov · When to hide a panel is a rent-or-buy decision**
- Keeping a panel out costs a little all the time; hiding it costs once if the user comes back. With no knowledge, waiting the one-off cost's worth (3 s) is never worse than twice the best (Karlin et al., 1994); knowing the distribution of away times, the threshold with the least expected cost is best (Krishnan, Long and Vitter, 1995), and weighting recent times follows changing habits (Douglis et al., 1995; Helmbold et al. learn over fixed timeouts as experts instead).
- The one knob is the cost of a return in seconds of panel in the way (5 s). With 3 s, the model hid a panel early even for a user back in 5 s, which felt wrong.

**28 Nov · Smoothness is about garbage and timing, not frame rate**
- At 60 fps the app spent only 1–2 ms of each 16.7 ms frame; the jumps were collector pauses from garbage made 60 to 1,000 times a second in small hot loops, where V8 did not optimise away array destructuring (`[a, b] = [x, y]`) or per-call closures.
- Measuring what is drawn, not what is simulated, showed the stutter: the simulated time was even, the drawn positions were not.

**28 Nov · The refactoring changed nothing a user can see, checked two ways**
- *Motion:* every example run for 2 s with the simulator before the refactoring (from git) and after gives the same state bit for bit, with friction and ground contact on; so does every integrator on nine examples.
- *Drawing:* every example in editing view, drawn by the build before and the build after, gives the same canvas pixel for pixel in plain, pencil and blueprint styles. The only differences were the PID sensors' lights, which blink with time.

**28 Nov · Two TypeScript traps met while splitting classes**
- A class field's initializer runs before a constructor parameter property is set, so `x = new Thing(this.app)` as a field sees no `app` (TS2729). Such fields are set in the constructor instead.
- TypeScript 6 (used by TypeDoc) reports types inferred in a cycle that TypeScript 7 (the build) accepts: objects in `main.ts` whose getters return one another. Writing their types out fixes both.

**28 Nov · Rain was slow because of canvas copies, not raindrops**
- A CPU profile on a 2× screen (Apple M2) showed drawing the drops cost about 0.3 ms a frame. Nearly all the time was `drawImage`: each lit layer was copied through a scratch canvas, then the composite to the screen.
- Scene tiles were made at twice the intended size on high-density screens (4800 × 3200, about 61 MB each). Capping them at their on-screen size was most of the gain.
- WebGL on its own is only a little faster than the corrected 2D path: 151 vs 140 fps in rain, and 189 vs 174 in a night thunderstorm in the city. Its value is in keeping the background off the drawing's canvas.
- Measured frame rates on a 2× screen, before → after: clear 47 → 160, rain 22 → 151, storm 21 → 152, snow 15 (with half-second stalls) → 143.

**28 Nov · Safari can discard a file input while its picker is open**
- An `<input type="file">` that isn't on the page, with nothing holding it, may be garbage-collected in Safari, so `change` never fires. Chrome keeps it alive.
- Playwright's WebKit can't show this, because it supplies files without the real picker. Everything after the picker (reading, scaling, drawing any image type) was confirmed to work in WebKit.

**28 Nov · A lit layer has to be lit on its own**
- Applying night and dawn light once over the whole background let lit windows show through nearer buildings. Each layer must be tinted separately, then drawn in distance order.

**27 Nov · One shared colour scale is dominated by peaks**
- With red set to the largest bending moment of the whole run, a brief spike after Play (1.79 N·m against a normal 0.3–0.6 N·m) left every bar nearly solid green. This is why the scale can follow *Now*, *Run peak* or a *Set* value.

**27 Nov · A motor can be too stiff for the time step**
- A DC motor's speed–torque line acts like a damper b on the inertia it drives. When b is large against that inertia, the motor's response time drops below the 1 ms step and RK4 diverges.
- The stable limit is s = 2m/(b·h), with the effective inertia m = 1/(gᵀA g) from the mass matrix and constraints. The simulator now softens the line just enough to stay within it.

**27 Nov · Potential energy needs a correction after a break**
- When a bar breaks, the mechanism's equations are rebuilt and their constant terms in V change, so the energy readout jumped although the motion was right. An offset is now carried across each break; the energy budget then holds through six breaks in a row.

**27 Nov · Beam results checked against exact answers**
- Inertia is part of the distributed load: a bar spinning about a pivot with no gravity has tension mω²(L² − s²)/(2L), and the code matches it.
- Deflection integrates EI·w″ = M exactly, using the shear as the slope of M. The textbook PL³/48EI (centre load) and 5wL⁴/384EI (own weight) come out to 1e-9.

**27 Nov · Constraint forces have to be reconstructed**
- The solver's Lagrange multipliers λ only exist for joints that are constraints: loops, rails, gear meshes, pins on bars.
- Most joints are built into the coordinates (a spanning tree of the mechanism), so they have no multiplier. Joint forces are therefore recovered by inverse dynamics, as a least-squares solve over each body's balance.

**27 Nov · PID: whether the motor can move the quantity**
- At the start of a run the controller checks which way a small torque would move the measured quantity. It can't move it if the quantity is fixed, belongs to a part the motor doesn't reach, or is a free joint. Then it switches off, which is why *Forward* and *Reverse* overrides were added.

**26 Nov · Ground contact: compliant contact with mass-scaled stiffness**
- Compared three approaches: penalty springs and dampers, complementarity solvers (LCP), and impulses. Penalty contact fits the existing RK4 integrator.
- Following MuJoCo, softness is set as a response time, so stiffness scales with the effective mass a contact pushes against. Every contact then responds at 250 rad/s whatever the mass, and resting penetration is g/ω² ≈ 0.16 mm.
- On flat or sloped ground only joints and gear rims need testing, since a straight bar can't enter the ground before one of its ends.
- Checks: a drop with restitution e = 0.5 rebounds to 0.244 of its height (ideal e² = 0.25; the shortfall is gravity during the 17 ms contact). A bar on a 20° slope holds still with μ = 0.5.

**26 Nov · A two-bladed rotor is hard on a fixed step**
- A free two-blade propeller that yaws has bursts that the 1 ms step follows only to about 1e-3 in yaw momentum. Joined to a frame, as in the drone example, the bursts are damped out.

**26 Nov · Joined bodies can share coordinates**
- Bodies welded together need at most 3 coordinates as a group, not 3 each plus weld constraints. Placing the whole group from one origin and angle removes those constraints entirely.

**25 Nov · The pull arrow's direction**
- The grab force is a spring towards the cursor plus a damper that steadies the point. The damper tilts the total off the cursor line: up to 32° on a simple pendulum and 116° on a double pendulum. (See the bugs: the arrow first showed the spring alone, and from 28 Nov the true total.)

**24 Nov · Stiff springs and the fixed step**
- A fixed 1 ms step diverges when √(k/m) exceeds roughly 2000 s⁻¹; the simulation then stops with the solver's message. This is one reason the integrator became selectable, including adaptive RK45, on 28 Nov.

**24 Nov · Large mechanisms behave**
- The 30-link ring has 28 degrees of freedom: 29 bar angles and one loop closure. In a 10 s run the constraint error stayed near 1e-12, link lengths held to 1e-15, and energy drifted by 0.04%.
- The trapezoid steering linkage keeps the outer wheel within 0.4° of the ideal Ackermann angle.

**24 Nov · How to automate equations of motion** ([full report](eom-automation-report.md))
- Treat q and q̇ as independent symbols, so d/dt(∂L/∂q̇) becomes partial derivatives only.
- Build the mass matrix from position Jacobians, write M(q)·q̈ = f(q, q̇), eliminate common subexpressions, and solve the linear system numerically each step. Constraints add Lagrange multipliers.
- This is the pattern every serious tool follows, symbolic or numeric. It matched SymPy's `LagrangesMethod` exactly on a double pendulum.

---

## Bugs resolved

**3 Dec · The frame rate fell when a part was selected while it ran** (`mechanics/forces/leastSquares.ts`)
- *Symptom:* selecting a part during a run slowed larger mechanisms badly: the four-leg Strandbeest from 19.7 to 3.5 fps, the 30-link chain from 17 to 9 (CPU throttled 4× in Chromium; nothing selected, unaffected).
- *Cause:* a part being measured has its joint forces worked out for the newest frame, every frame (`Inspector.updateMeasures` → `ForceAnalysis.signature` → `jointForces`). The rewrite of `jointForces` into classes on 29 Nov (`cad6c66`, for CRAP) built its normal equations with `reduce` and a closure for each of the U² pairs of columns, and its residual likewise; the old code had plain loops. Each solve became 3 to 6.5 times slower: 56 ms instead of 18 ms on the Strandbeest. Found by measuring the main thread with and without a selection, bisecting the panel commits since (no change), then profiling: `jointForces`' least squares took about 80 % of each frame.
- *Fix:* AᵀA, Aᵀb and the residual summed row by row over each row's few entries, in plain loops: 2.1 ms a solve (from 18 ms before the rewrite), the same values to the last bit for every example. The Strandbeest now runs at 18.9 fps with a bar selected, against 19.7 without.

**29 Nov · Pinned inspectors deprecated when their project was opened again**
- *Symptom:* a project saved and opened again (a design, or from the gallery too) left its pinned inspectors stamped "in another drawing"; after a reload they were gone.
- *Cause:* opening any file made a new drawing (`DesignDocument.open`), the same one included, and a project did not keep what was pinned, so the panels left over were all there was. Only opening a *different* drawing had been tested.
- *Fix:* a project keeps the pinned inspectors and puts them back; a drawing the same as the one open (`designSignature`) is not another. Tested with every example.

**29 Nov · A graph went on following the whole bar after it broke** — a bar's x_G read 0.489 m where its piece was at −0.201 m. A measure keeps the bar's end joints and mass from when it was made. The graphs now find their quantities again when the run is rebuilt.

**29 Nov · Forces and diagrams after a run were worked out with the drawing as edited since** — which is why deprecated graphs were frozen, and an undeprecated one was right only because nothing had changed. They go by a copy of the design that ran; graphs need no freezing.

**29 Nov · A Deprecated stamp wiped by R while editing** — changing gravity stamped the graphs, and R then took the stamp off. `GraphPanels.runStopped` noted the record again at every `stop`, with the settings as they were then, though no run had ended. It now notes it only as a run ends.

**29 Nov · A contact's graph closed at the next Play** — its part was said to be gone. Quantities are found again at a run's first frame, where a contact (or a pull) does not act yet. Only a missing part closes a graph now; a quantity not found waits and is looked for every 200 ms.

**29 Nov · `crap.mjs` did not parse (commit `da0195b`)** — the local-date fix put a `//` comment in the middle of a line, and it was committed without being run. Fixed; `--files` matching nothing is now an error (exit 2) rather than a pass of 0 functions.

**29 Nov · The design-import browser test failed about one time in twelve** — it clicked to place the import before the file had been read (3 of 40 on the committed code; earlier put down to the coverage build). It waits for the placing cursor; 40 of 40 since.

**29 Nov · The run strip's Play button blank after a reload** — after loading the page, the strip's Play / Pause button showed no icon until the first Play. The strip redraws the button only when its action changes, and it checked that against the button's `aria-label`; the page's markup already labels the button "Play" (with no icon), so the first render, editing, saw nothing to change. It now remembers what it drew itself.

**29 Nov · "Failed to fetch" while following a training run** — the browser test of training on the local server failed about one time in three: a live event reloaded the run without catching a failed read, an unhandled rejection. Now caught, and the run read again at its next event.

**29 Nov · Blockly missing beside the built page** — two block-program browser tests failed: the build copied `vendor/` relative to `web/` instead of the build's root (`src/`), so it landed outside `dist/`. Fixed by resolving the output folder against the root.

**29 Nov · `parseColor` looping on a colour name** — found by the new drawing tests in jsdom, which keeps a named colour as given: reading it back sent `parseColor` round for ever. A name read back unchanged is now black.

Each bug with its symptom, its cause and the fix.

**29 Nov · The cursor vanished on Play, and sometimes went back to the system's arrow**
- *Symptom:* pressing Play, the cursor disappeared until the mouse moved; now and then the tools' cursors showed as the plain system arrow instead.
- *Cause:* the cursors were CSS `url()` images on the canvas. A browser decodes such an image in the background and redraws the cursor at the next mouse event, so a cursor not shown before (the run's, on Play) showed nothing until a move; meanwhile, and whenever the image was not ready (first use of each cursor and style, or after the browser let it go), the fallback named after the image, `default`, showed. The cursor was also only worked out on mouse moves, so it went stale as parts moved under a still mouse. (macOS also hides the system's cursor while keys are pressed.) Not seen in Playwright, which shows no cursor; found from how the code set it.
- *Fix:* the cursor layer (Change log, 13:10): the page draws the cursor itself over the drawing, as inline SVG, worked out every frame.

**29 Nov · Esc did not leave the Join tool after a first body was picked**
- *Symptom:* with Join bodies, after clicking a first body, Esc did nothing: the tool stayed Join (and the pick half done) however often it was pressed.
- *Cause:* Esc counted the half-done join as under way, so it did not go back to Select, but never cancelled it, unlike every other thing under way.
- *Fix:* Esc clears the join's first body; a second Esc goes back to Select. Found by the cursor's browser test.

**29 Nov · Right-clicking the drawing selected the whole page (Safari)**
- *Symptom:* with a Python program window open, a right-click on empty space in the drawing sometimes selected the whole page, in Safari.
- *Cause:* on a right-click, WebKit selects the word under the mouse when the target is text, or when the page's selection is in editable content, whatever the target. Pressing the canvas took the focus from the code editor but left the selection in it, so a right-click on the canvas made WebKit select from there, over the page. Playwright's WebKit did not show it, but the selection was still there when its right-click arrived.
- *Fix:* a press on the drawing clears the page's text selection first, and the drawing starts none (`selectstart` cancelled, `user-select: none` with Safari's `-webkit-` prefix). A browser test checks that no selection remains when a right-click on the drawing arrives with the editor open.

**29 Nov · A chip could not be opened while running**
- *Symptom:* the ROS graph never showed unless the chip was selected before Play: clicking the chip during the run left the inspector at "Select a joint, bar, …".
- *Cause:* while a run goes, a click on the drawing goes to the run tool, which pulls parts and picks levers, PID controllers, springs and gears, but had no case for chips; the browser test selected the chip through the test hook, so it never clicked one.
- *Fix:* the run tool selects a chip first (it is drawn over everything); the run's hint says so; a browser test clicks the chip while it runs, clear of the side panel (a first try clicked the panel sliding over it).

**29 Nov · `linkage-lab export --example` refused**
- *Symptom:* `linkage-lab export --example "Pendulum to swing up" swing.llpkg`, as the README and the training guide give it, stopped with "unrecognized arguments: --example".
- *Cause:* the command passed its arguments on with argparse's REMAINDER, which cannot start with an option.
- *Fix:* `export`'s arguments go to the headless app as they are; a test runs the command with `--example`.

**29 Nov · The command line packaged a project without its settings**
- *Symptom:* `linkage-lab export` of a saved project wrote a package with friction off, RK4, a 1 ms step and no air drag, whatever the project's Simulation block said; the app's own Export package used them.
- *Cause:* the headless export took only `--gravity`, `--damping`, `--step` and `--integrator`, each defaulting to the app's default, and never read the project's saved controls.
- *Fix:* a project is packaged with its Simulation block's settings (gravity, air drag, integrator, step, tolerance, friction and its coefficients); each flag given (now also `--tolerance` and `--friction on|off`) overrides its setting.

**29 Nov · The chip's inspector not showing a removed program**
- *Symptom:* pressing Remove on a chip's program took the program off the chip, but the inspector still showed it (its Edit, Download and Files buttons, its console) until something else redrew it. Uploading a program, attaching or removing a file, and deleting a wire with its × did the same.
- *Cause:* each passed `keepInspector: true` to `designChanged`, which skips redrawing the inspector. That option is for edits typed into the inspector's own fields, where redrawing would take the focus away; these were buttons.
- *Fix:* they redraw the inspector; only a program parameter typed into its field still does not.

**29 Nov · Code suggestions cut off by the program window**
- *Symptom:* the list of suggestions in a program window was cut off at the window's edge.
- *Cause:* CodeMirror puts its pop-ups inside the editor, and the window hides what overflows it (it must, to resize).
- *Fix:* the pop-ups go on the page (`tooltips({ parent: document.body })`). On the way: the editor's theme set its height and background on `&`, which CodeMirror also gives the pop-ups' container, so that container covered the page and took every click; the theme now sets them on `&.cm-editor`.

**29 Nov · Tab in the code editor left it**
- *Symptom:* pressing Tab in a chip's Python program moved the focus away (in Safari, to its search field) instead of indenting.
- *Cause:* CodeMirror binds Tab only when asked, so that keyboard users can always leave an editor.
- *Fix:* the editor binds `indentWithTab` (Tab indents, Shift+Tab unindents, four spaces); Esc, then Tab, still leaves it.

**29 Nov · A chip's angle readings carried over from the last episode**
- *Symptom:* found porting the chips to C++: after a reset, a bar's angle as a chip read it could start a whole turn (2π) away from where it was.
- *Cause:* chips read angles unwrapped (counting whole turns), each relative to the last reading; `ChipBank.restart` rebound the chips but kept the last readings, so the first reading of an episode was unwrapped against the previous episode's last.
- *Fix:* `ChipIO.forgetAngles`, called on restart, so each episode's first reading is taken as it is.

**29 Nov · A policy's weights read as garbage in Node**
- *Symptom:* the headless app's `policy` command gave NaN for a policy the browser evaluated correctly.
- *Cause:* `readNpy` copied an array's bytes with `.slice()`, which copies a `Uint8Array` but returns a view of a Node `Buffer` (into a shared memory pool); the typed array was then made from the pool's start.
- *Fix:* an explicit copy (`new Uint8Array(bytes.subarray(…))`). Found by the test comparing the app's evaluation with Python's.

**28 Nov · The machine still teleported in Safari, more the faster it went**
- *Cause:* each frame advanced the run by the gap between the browser's frame timestamps, and WebKit's wander by milliseconds while the frames appear evenly (see *Key findings*). A frame then moved the machine 10 % too far and the next 10 % too short, now and then 60 % too far; at speed that is a visible jump.
- *Fix:* a frame clock (`app/FrameClock.ts`) learns the refresh period and gives each frame a whole number of periods (two after a skipped frame), closing 5 % of any gap to real time per frame so it never drifts; after a stall it jumps to real time, at most 50 ms a frame as before.
- *Measured,* the crank of the motor-driven Strandbeest leg in headed WebKit, frame-to-frame change in its turn per frame: at 120 rpm median 6.8 → 3.7 %, worst 27 → 16 % (what remains is the crank's real speed change through the leg's cycle); at 600 rpm the worst frame went from 219 % to 56 %.
- *Left:* at 600 rpm the crank turns 54° a frame, so it cannot look continuous at 60 Hz whatever the timing.

**28 Nov · The machine jumped now and then while running, more since the WebGL background**
- *Symptom:* every so often the drawing froze for a few frames, then the machine leapt ahead; and its motion had a fine stutter.
- *Causes,* measured in Chromium on the M2's GPU:
  - **Garbage-collector pauses.** About 18 MB of garbage a second, half of it from the background's per-frame geometry: the birds' flocking (array destructuring for every pair of birds, every frame), their wing shapes, and the WebGL painter's rings and lines (a new array per segment and colour). The rest came from stepping (start-of-step copies, scratch arrays, closures, 1,000 steps a second). Major collections paused the page 18–64 ms, longer as the run went on; a minute of running had 3–6 visible jumps, with frames up to 67 ms apart.
  - **Whole steps per frame.** A frame showed the state after a whole number of 1 ms steps, so the drawn motion stuttered by up to a step a frame: 6 % at 60 Hz, 12 % at 120 Hz. Faster frames since the WebGL background made it worse on fast displays.
  - **Deriving again at Play.** Starting a run derived and typeset the equations again, though they were already derived (a quarter of a second for the 30-link chain).
- *Fix:* the hot paths make no garbage (scalars, reused buffers and scratch colours): 18.5 → 8.7 MB/s. Parts are drawn at the frame's own time (`Simulator.drawnState`). A run reuses a derivation of the design as it is. After: no tasks over 16 ms in 100 s, no dropped frames in a minute, and the drawn stutter of a steady car went from 2.7 % to 0.0 % (median). The physics is bit for bit the same.
- *Also fixed on the way:* the WebGL painter's thin lines (under a pixel) compounded their fade along the line, as each segment faded the caller's own colour again.
- *Left:* the first click or key press of a visit sets up the audio (about 200 ms, once, as browsers require a gesture for it).

**28 Nov · Measured quantities' names jumped between lines while running**
- *Cause:* the inspector's number column was as wide as its number, and numbers had no limit (three decimals at any size). A longer value squeezed the name's column, and the name rewrapped, moving the rows below it.
- *Fix:* values are written in engineering units, at most eight characters, in a fixed-width column beside a fixed unit column, and the name's column can no longer grow past its share. The inspector is 40 px wider (300 px) to give the names room. Checked in Chromium over 60 frames in all three styles: every name keeps its height, and every row's number and unit edges stay in place and line up.

**28 Nov · Hovering a propeller with a motor hatched a large rectangle** (pencil and blueprint styles, `a24cd85`)
- *Cause:* two flaws. The joined-body hatching drew a propeller's motor as a gear's motor housing, sized from the blade radius, so it covered about 1.8R × 3.5R; a propeller draws its motor as a small box under the hub. And a propeller's motor, though treated as one body with the propeller, was still counted as a second one, so a propeller joined to nothing was hatched.
- *Fix:* a propeller's motor no longer counts as a body of its own. A propeller is hatched over the shapes it is drawn with (motor box, hub and blades), which `drawPropeller` and the hatching now share. A test covers a lone propeller and one joined to a bar.

**28 Nov · The docs gave two different contact softness figures** (`c26ce83`)
- *Cause:* this journal said about 200 rad/s and 0.25 mm; the code (`CONTACT_OMEGA`) has been 250 rad/s, 0.16 mm, since ground contact was added. The code-style example's sink depth was also wrong for its own stiffness.
- *Fix:* the journal now matches the code, and the example says about 5 mm (1 kg on 2000 N/m).

**28 Nov · Adding an image did nothing in Safari** (`3f9ecf5`)
- *Cause:* the file input was created in memory and never put on the page, so Safari could discard it while the picker was open.
- *Fix:* a shared `pickFile` puts the input on the page, out of sight, until it is answered. This also fixed Load and Import of designs, which had the same flaw.

**28 Nov · WebGL background silently fell back to 2D** (found during development, before it shipped)
- *Cause:* a uniform was declared with different precisions in the vertex and fragment shaders, so the program failed to link and the error was swallowed.
- *Fix:* matching precision, and setup failures are now logged to the console.

**28 Nov · Rain and storms halved the frame rate; snow stalled** (`cb352e2`)
- *Cause:* oversized scene tiles (4800 × 3200 on 2× screens) and a full-screen canvas copy per lit layer. Weather lights every layer.
- *Fix:* tiles sized to the screen, and the background moved to WebGL. See *Key findings*.

**28 Nov · Hovering a gear hatched an unjoined gear** (found by a test, before it shipped)
- *Cause:* a gear and its motor housing were treated as one hover target, so the gear was hatched along with the housing's group.
- *Fix:* each is hatched only if it is itself joined to something.

**28 Nov · Drawing styles: gears looked see-through, pencil bars looked bent** (`4409d8d`, `89720e7`)
- *Cause:* a gear's faint body tint was mistaken for a highlight and kept its colour. The pencil wobble on long bars had too long a wavelength.
- *Fix:* faint fills are treated as bodies; the wobble is smaller and finer.

**28 Nov · "Weather sounds" checkbox showed on blueprint, graph paper and plain** (`8484d2c`)
- *Cause:* the code hid the row, but no CSS rule honoured `hidden` for it, so it stayed visible.
- *Fix:* the missing rule. The checkbox became *Background sounds*.

**28 Nov · Weather clouds showed seams; the moon showed through a storm** (`28105fb`)
- *Cause:* overlapping cloud shapes drawn separately left visible edges, and the overcast sky was never fully opaque.
- *Fix:* each cloud tile is one shape in one shading, and a fully overcast sky covers the sun, moon and stars.

**28 Nov · Snow caps overhung steep mountains; a sliver peak at the tile seam** (`a7e0cff`)
- *Cause:* caps had a fixed width whatever the slope, and the last peak of a tile could land almost on the first peak of the next.
- *Fix:* caps follow each peak's own slopes; peaks stop short of the seam.

**28 Nov · Background layers drawn out of order** (`b39ce52`)
- *Cause:* the sky, birds, lit windows and lighting were drawn in fixed passes outside the distance order, and images at the same distance stacked opposite to the editor's list.
- *Fix:* one list sorted by distance with a fixed order for ties, each layer lit on its own.

**28 Nov · Background layers bled through each other; clouds clipped** (`15ddc6b` … `e0ebeae`)
- *Cause:* each layer was drawn at the background's strength, so nearer layers didn't hide farther ones, and clouds near a tile's top edge were cut off.
- *Fix:* the layers are put together at full strength, then shown at the background's strength; clouds stay inside their tile.

**28 Nov · Time-of-day slider froze after dragging**
- *Cause:* it stopped following the clock while it had focus, and kept focus after a drag.
- *Fix:* it pauses only while the pointer is actually held on it.

**28 Nov · Pull arrow disagreed with the free-body diagram** (`ad3f4eb`)
- *Cause:* the diagram showed the force actually applied (spring plus damper); the arrow showed only the spring part, a choice made on 25 Nov.
- *Fix:* the arrow shows the applied force read from the same recorded moment as the diagram, so they agree by construction.

**28 Nov · Couldn't pull parts while paused** (`b860102`)
- *Cause:* the paused-measurement click handling, added on 27 Nov, only selected parts, which removed grabbing.
- *Fix:* a press can again grab, while a click still selects.

**28 Nov · Gallery: double-click missed; Esc stopped working** (`e7e8ec7`)
- *Cause:* the first click opened the detail panel, which moved the cards, so the second click landed elsewhere. Esc listened on the gallery, so it failed once focus left it.
- *Fix:* the detail panel always keeps its place; Esc is heard from the whole window.

**28 Nov · Safari: right-drag in the gallery preview opened the browser menu** (`87066ed`)
- *Fix:* the preview blocks the context menu, so the drag pans as intended.

**28 Nov · Command palette quirks** (`630f276` … `8168d9b`)
- A right-press on the palette itself didn't pan, because the palette took the event; it now passes the drag on.
- Search terms matched too much, for example "verlet" matched everything, because keywords were too broad; they were narrowed.

**28 Nov · A stale notice hid a new instruction** (`45886a2`)
- *Fix:* a new instruction ends any notice older than half a second.

**28 Nov · Kept landing on Draw bar after Reset** (`5410287`)
- *Cause:* the app started on the bar tool, and Reset restored the tool from before Play.
- *Fix:* Select is the default and the tool the app returns to.

**28 Nov · Force graphs took long to open after a long run** (`a58a221`)
- *Cause:* opening a graph computed the value at every recorded frame, and each force value needs its own inverse-dynamics solve.
- *Fix:* only the visible window is computed, coarse to fine, with margins filled in spare moments.

**27 Nov · Tower Bridge froze on start**
- *Cause:* with breaking on (left on in saved settings), the first frame snapped both leaves. Each motor was then left driving a 5 cm stub; its 0.1 ms response was faster than the 1 ms step, RK4 blew up, and NaN reached the sound engine. The resulting error stopped the animation loop.
- *Fix:* motor stiffness is limited to what the step can follow (see *Key findings*). The first attempt limited only the damping, which raised the no-load speed to 1500 rad/s. Torque and damping are now scaled together without a PID, and only damping under a PID. The frame loop always schedules its next frame, and an unstable run stops cleanly.

**27 Nov · Energy readout jumped at each beam break** (`05a528b`)
- *Cause:* rebuilding the equations after a break changes the constant terms in V.
- *Fix:* an energy offset carried across breaks.

**27 Nov · Constraint-error graph flattened to zero** (`7372233`)
- *Cause:* the automatic range padded any nearly flat curve to ±0.001, swamping values around 1e-13.
- *Fix:* padding relative to the values' own size, and scientific notation for the readout.

**26 Nov · A clockwise motor ran away** (`26aa8d3`)
- *Cause:* the speed falloff used b = τ/Ω, which is negative for negative torque, so torque grew with speed. No example drove clockwise until the motor car.
- *Fix:* b = |τ|/Ω, with a test that a clockwise motor settles at −Ω.

**25 Nov · Pull arrow pointed away from the cursor** (`44e9349`)
- *Cause:* the arrow showed the grab's total force, whose damping part tilts it off the cursor line (up to 116°).
- *Fix (then):* show the spring's pull, along the line to the cursor. Revised on 28 Nov to show the true applied force, to match the free-body diagram.

**24 Nov · The page froze while large mechanisms derived** (`befc5b9`)
- *Cause:* deriving and typesetting ran in one go on the main thread.
- *Fix:* both run in 12 ms slices behind a green progress fill, and the new equations appear only when done.

**24 Nov · The chain example "wasn't there"**
- *Cause:* not a code bug. The open page had been loaded before the rebuild; a reload showed it.

**24 Nov · Opening `index.html` showed a broken page**
- *Cause:* `src/index.html` loads TypeScript and modules that only Vite can serve, and the normal build used absolute paths.
- *Fix:* a single-file build: `dist/index.html` holds the script, styles and fonts and opens from disk.

---

## Change log

### Wednesday 3 December

**16:43 · The frame rate kept up when a part is selected during a run** → [Bugs resolved](#bugs-resolved), [docs/code-style.md](code-style.md)
- Asked why the frame rate drops a lot when a part is selected while it runs. Cause and fix under *Bugs resolved*: the joint forces' least squares, rewritten on 29 Nov with `reduce` and closures, became 3 to 6.5 times slower; now summed over the force matrix's sparse rows in plain loops, 8.5 times faster than before the rewrite, results identical.
- New style rule 3: plain loops in code that runs every frame or every step.
- Tests: 620 unit, unchanged.

### Sunday 30 November: panels, the view

**02:42 · Training kept per project** → [docs/training-guide.md](training-guide.md), [docs/project-description.md](project-description.md#training-controllers)
- Asked: the training data stored per project instead of globally, after investigating the server and client. Answered before starting: the spec, and the server's runs listed per project (not per-project folders on the server, nor reopening the last run).
- Found: the spec editor kept one spec per browser (`linkage-lab:training-spec`); the server kept every run in one `runs/` folder and listed them all; a run's folder may exist before its `run.json` (the trainer only refuses one that already holds a run), so the server can tag a run as it starts.
- The spec is that of what is open: saved in projects (`training.spec`), replaced when a project or example opens, still kept in the browser over a reload; keeping a changed one is an unsaved change. The app sends the open gallery project's id and name with a run (`ServerConnection.start`); the server checks them (`project_of`), writes `project.json` in the run's folder, reports `project` in summaries and filters `GET /api/runs?project=`. The Runs list shows the open project's runs, or those of none with none open; *every project's* lists all. Runs from before have no project.
- Not done: runs started with no project open stay of none after the drawing is saved as a project.
- Tests: `TrainingPanel.test.ts`, `SpecEditor.test.ts`, `ServerSource.test.ts`, `test_server.py` (2), `files.spec.ts`. A full CRAP run, 2,244 lines since the last: one function above 10 (`showRuns`, 10.06), split; none of 5,829 now. Python: none above 10. 620 unit, 131 in the browser, 127 Python.

**02:21 · An enlarged panel stays in the middle of the screen** → [docs/project-description.md](project-description.md#building-a-mechanism)
- Asked: the enlarge button to become a shrink button while enlarged; enlarged, the panel to stick to the centre rather than the drawing; a click anywhere else to undo it (answered before starting: shrink it back).
- The button was a ⤢ that became ⤡, too alike to tell apart: now icons of corners out and corners in, titled Enlarge and Shrink back. `CanvasPanel.rect` and `scale` place an enlarged panel on the screen, not in the world; a primary press outside it shrinks it back (the middle and right buttons still pan, as the view still moves about it).
- Tests: `panelsize.spec.ts` (timing made to hold under load: the panel is placed at the next frame). `crap:changed`: 1,954 lines since the full run, none above 10. 617 unit, 130 in the browser.

**02:04 · A panel drawn small pops up at its own size when clicked** → [docs/project-description.md](project-description.md#building-a-mechanism)
- Asked: a panel showing only its name, or nothing, no longer to collapse or open out on a click; showing its name, a click to scale it to the size and scale it would open at for the zoom now, collapsed or not, for as long as it stays selected, with a button beside Enlarge to keep it. Answered before starting: moving or resizing it keeps it too.
- `CanvasPanel.popUp`, `keep`, `deselected` (from `CanvasPanels.select`); `placement` saves it as it was while it is up.
- Tests: `panelsize.spec.ts`. `crap:changed`: none above 10. 617 unit, 129 in the browser.

**01:55 · A panel shrunk past its smallest scales down** → [docs/project-description.md](project-description.md#building-a-mechanism)
- Asked: resizing a canvas panel to keep changing its size, not its contents' scale; but past its minimum size, shrinking on to scale the contents with it. Answered before starting: dragged bigger again, it scales back up first.
- The browser's `resize: both` can't be told the pointer went past `min-width`, so panels have a grip of their own (`CanvasPanel.startResize`, `resized`). The grip stays when the panel is drawn too small to show more than its title, else it could not be grown again.
- Tests: `CanvasPanel.test.ts`, `panelsize.spec.ts`. `crap:changed`: none above 10. 617 unit, 128 in the browser.

**01:32 · Spectra and spectrograms in the graph panels** → [docs/project-description.md](project-description.md#measuring-while-it-runs), [docs/code-structure.md](code-structure.md#a-graphs-spectrum)
- Asked: research numerical Fourier analysis for the graph panels, then implement it. Built the plan's first two stages: a spectrum (amplitude, dB or PSD; Hann, flat-top or no window; the mean or a line taken off; Welch averaging; peaks refined, damping from half power) and a spectrogram. Order analysis (against a gear's turn) is not built.
- The record is one value per drawn frame at whole integrator steps, so it is resampled evenly first, and holds nothing above half the frame rate (in simulated time: 30 Hz at speed 1), said on every spectrum.
- `spectrum.ts` (our own radix-2 FFT: no dependency), `SpectrumView.ts`, `spectrumPlot.ts`; `GraphPanel` fills every value in the window for them; projects keep each graph's choices.
- Tests: `spectrum.test.ts`, `SpectrumView.test.ts`, `spectrum.spec.ts` (a pendulum's 0.863 Hz read to 0.01 Hz). `crap:changed`: 1,556 lines since the full run, 902 functions, none above 10. 615 unit, 127 in the browser.

**00:41 · The view follows a rigid body, turning with it** → [docs/project-description.md](project-description.md#building-a-mechanism), [docs/code-structure.md](code-structure.md#one-frame)
- Asked: *Follow the mechanism* to act on individual rigid bodies, the component chosen by clicking the option's choice and then the component (blank: the mechanism), or from a body's right-click list; following a body, the viewport and the background turn with it, and a selected joint's path is the one seen in the viewport.
- `Follower`; `View.rot` in `toScreen` and `toWorld`; `render/turned` draws everything upright through a turned canvas, so no part's drawing changed, with text turned back; `GLPainter.setTurn` turns the background in its vertex shaders; `JointTrail` keeps its points in the body's frame. A project keeps the body followed.
- Tests: `turned.test.ts`, `Follower.test.ts`, `follow.spec.ts` (the background's turn by its pixels, WebGL and 2D). `savedRun.test.ts` given 30 s (the ring chain took over 5 s on a busy machine). A full CRAP run, as over 2,000 lines had changed since the last: none of 5,689 functions above 10. 596 unit, 126 in the browser.

**00:14 · The side bar's blocks pinned; every panel in the drawing saved in projects; pinned panels far away during a run back at the side** → [docs/project-description.md](project-description.md#building-a-mechanism), [docs/code-structure.md](code-structure.md#panels-in-the-drawing)
- Asked: each left side panel pinnable (taken from the side, back on close); saving canvas panels in the project to be general; a pinned equations, status, left side panel or inspector at two times the viewport's range during runtime to come back as a side panel, not to be pinned again.
- Read as: during a run (going or paused), wholly outside twice the view about its middle; back on the drawing within 1.5 times (nearer, so that it does not come and go at the edge) or when the run ends.
- `sideBlocks`, `PinnedPanels`; `CanvasPanel.setAway`, `CanvasPanels` (`AWAY`, `BACK`); `SavedPanels`: the graphs and pinned inspectors, now with the side panels and the program windows, in front of one another as they were. The blocks' controls are found by `inSide`, so a pinned block's settings are still saved and in the right-click list. A block editor closed while it loads no longer goes on loading.
- Tests: `PinnedPanels.test.ts`, three in `pins.spec.ts`. `crap:changed`: none above 10. 583 unit, 121 in the browser.

### Saturday 29 November: chips and training

**23:39 · The gallery's project open: saved to by Ctrl/⌘+S; designs exported and imported, projects opened from files** → [docs/project-description.md](project-description.md#using-the-simulation), [docs/code-structure.md](code-structure.md#the-project-open)
- Asked: the gallery to keep track of the project open; Ctrl/⌘+S and the Save button to save to it, or ask to save as a new project if none is open (an example, a first visit, a file); *Save current project* in the gallery to be *New project*; the design's Save renamed Export, its Load removed, an option to override the current design when importing (off by default); the project's Load renamed Open.
- The option was asked for inside the file dialog (the Finder): a browser gives a page no way to add to it, so the app asks once the file is chosen. Writing a project to a file, which Save no longer does, is a button of its own, Export.
- `DesignDocument.project`, kept beside the drawing; Undo back past an opening makes it none. A reload goes on with it, bringing back what the browser forgets (gravity, friction, the view, the graphs, the pins…): otherwise Ctrl/⌘+S after a reload would have saved the defaults over the project. Ctrl/⌘+S works from a field too. `askDialog` can ask a text and a tick.
- Tests: `drawing.test.ts`; `files.spec.ts` (saving with and without a project open, a new project, a reload). `crap:changed`: none above 10. 579 unit, 118 in the browser.

**23:05 · Pinned inspectors kept in projects, not deprecated when one is opened again** → [docs/project-description.md](project-description.md#building-a-mechanism)
- Reported: the inspection panel deprecated whenever the project was saved and reopened. Cause and fix under [Bugs resolved](#bugs-resolved). `savedPins.ts`, `savedPlacement.ts` (the graphs' places read by it too); `designSignature` moved to `DesignDocument`, whatever order a design's data is in.
- Tests: `savedPins.test.ts`, `drawing.test.ts`; `pins.spec.ts`, failing without either half of the fix. `inspector.spec.ts` no longer presses the pin (it opens the same example again, which no longer unpins). Two tests made to hold under load: the gallery's room (a slow run is small enough to fit what was left), and measuring a bar (its rows pressed as the inspector slid away).
- `crap:changed`: 302 lines since the full run, 813 functions, none above 10. 577 unit, 115 in the browser.

**22:38 · The equations, the status bar and inspectors pinned on the drawing; links from inspectors and graphs to their parts** → [docs/project-description.md](project-description.md#building-a-mechanism), [docs/code-structure.md](code-structure.md#panels-in-the-drawing)
- Asked: the equations of motion pinnable as a canvas panel, the side panel not showing meanwhile and back when it is closed; the same for the bottom data panel (the status bar); an inspector pinnable for its part, the side inspector staying, deprecated on the part's removal; a dashed link from it to the part, and from graphs.
- `PinnablePanel` moves a side panel's contents to the drawing and back (`#status` is now inside `#status-bar`, which has its pin); `PinnedInspectors`, each an `Inspector` of its own. `CanvasPanel` has the stamp (from the graphs) and `targets()`, several links; `PartLocator.place`. `DesignDocument.open` tells one drawing from another, so a pinned part is not mistaken for one with its number.
- Tests: `PinnedInspectors.test.ts`, `pins.spec.ts`; `eomPanel.test.ts` given 30 s (5 s was not enough under coverage). A full CRAP run, as 2,256 lines had changed since the last: none of 5,508 functions above 10, 94 % of statements run. 528 unit, 114 in the browser.

**22:00 · The run saved in projects, and its graphs worked out from it** → [docs/project-description.md](project-description.md#building-a-mechanism), [docs/code-structure.md](code-structure.md#panels-in-the-drawing)
- Asked: the graphs' history saved; then, in place of each graph's values (built first, not committed), the simulation's data saved and the graphs reconstructed from it, for performance, minding bars that break.
- `app/savedRun.ts`: the frames with the design that ran, its settings and parameters, in the project (file or gallery) when graphs are open; opened, the design is derived again and checked against the joints saved. `SimulationSession.record` (copies, in place of `lastSim` and `lastDesign`) is what all analysis of the frames goes by. With bars broken, the record is of the pieces since the last break and the project keeps the broken design beside the whole drawing.
- Graphs no longer freeze when deprecated, and a stamp comes back from the file by itself (the design that ran against the drawing). A force not acting now is found by its key, so nothing waits to be looked for. The gallery keeps a project without its run if there is no room.
- Tests: `savedRun.test.ts` (every example); `graphs.spec.ts`: plots back pixel for pixel, stamps, broken bars, the gallery out of room. Checked to fail without the rebuild hook and with forces worked out by the drawing. `crap:changed`: 1,098 lines since the full run, 1,138 functions, none above 10. 525 unit, 108 in the browser.

**21:21 · Graph panels saved in projects** → [docs/project-description.md](project-description.md#building-a-mechanism)
- Asked: the graph panels' placement saved with the project. A project (file or gallery) now has `graphs`: each panel's corner, zoom, size, collapsed state and stacking (`CanvasPanel.placement`), and its quantities, since a place alone could not bring a graph back. Loading a project closes the open graphs, forgets the last run's record and restores its own, waiting for Play (the record is not saved). What a file holds is checked (`savedGraphs.validGraphs`), as symbols are shown as HTML.
- Found on the way and fixed (*Bugs resolved*): R wiping a Deprecated stamp, a contact's graph closing at the next Play, `crap.mjs` broken, the import test's race.
- Tests: `savedGraphs.test.ts`; `graphs.spec.ts`: a project saved and loaded with a phase plot moved and resized, a force collapsed and a bar's diagram enlarged, filled by the next run; a contact's graph over two runs. `crap:changed`: 378 lines since the full run, 8 files, 829 functions, none above 10, all 106 browser tests (`main.ts` changed). 476 unit, 106 in the browser.

**20:54 · Graph panels in the drawing, several at once; canvas panels for program windows and graphs; the record kept after Reset, stamped Deprecated when it no longer fits** → [docs/code-structure.md](code-structure.md#panels-in-the-drawing), [docs/project-description.md](project-description.md#measuring-while-it-runs)
- Asked: the graph panel to work as the program windows do, through a new module for panels on the canvas; Shift-click to put a quantity into the phase plot of the selected graph panel, and with none selected to act as a click and open a new graph panel, selected; several graph panels; Enlarge kept and made general (program windows too); in editing, a graph to show the last run's results until stamped deprecated (top left, content still shown) when a part is removed or an edit changes what the data stand for.
- `panels/canvas/`: `CanvasPanel` (a panel in the drawing: corner in the world, scale, detail, title bar handle, resize, ⤢ enlarge in the middle of the screen at its own scale and ⤡ back, ×) and `CanvasPanels` (the layer: placing, pointers, the one selected), out of the program windows' code. `ProgramWindow` is a `CanvasPanel`; `ProgramWindows` keeps one per chip on the layer.
- `GraphPanels` (several `GraphPanel`s, each a `CanvasPanel`): a clicked quantity in the selected graph panel or a new one (left of the inspector, 340 × 230 px, each new one 28 px down and left); shift-click into the selected one's phase plot; a bar's diagram likewise, the bar coloured by the selected graph's diagram, else the last opened; the status bar closes the selected graph if it shows that figure alone.
- After the run: `SimulationSession.stop` keeps `History` and the run's simulator and design (`lastSim`, `lastDesign`), cleared by the next `start`; the graphs and `ForceAnalysis` work from them (a bar's diagram as last drawn). `GraphPanels` notes the design and the run's settings (gravity, air drag, friction, integrator, step, tolerance) as the run ended and compares them, the design after each edit and the settings every frame: a removed part or any difference stamps the graph **Deprecated** (its tooltip says why), and it works out nothing more; Undo back removes the stamp. The next run works every graph's quantities out afresh (measures rebuilt from the part and key, as they keep masses and stiffnesses from when they were made), and closes a graph whose part or quantity is gone, saying so.
- Tests: `CanvasPanel.test.ts` (from `ProgramWindow.test.ts`); `graphs.spec.ts` (the old tests on the new panels, and graph panels in the drawing: two at once, phase plots by selection, the record after Reset, deprecated by a dragged joint and a deleted bar, Undo, closed at the next run, enlarged, zoomed); the program window's test enlarges it; `StatusBar.test.ts` for the selected graph; `render.test.ts` given 30 s (it timed out at Vitest's 5 s under coverage in two full runs, over 10 s against about 2 s alone). A full CRAP run, as 2,481 lines had changed since the last (`crap:changed` said so): 0 of 5,314 functions above 10, 94 % of statements run. Tests: 472 unit, 104 in the browser.

**20:19 · `npm run crap:changed`: CRAP of the changed files from the tests that reach them; a full run every 2000 lines** → [docs/project-rule.md](project-rule.md#2-crap-the-changed-code-before-every-commit-the-whole-code-base-every-2000-lines)
- Asked why the CRAP report took so long (it runs every test under coverage, the browser tests too), what the industry does to check only changed code (*Key findings*), then to build it, with a rule: a full run only once 2000 lines of code have changed since the last one, or when asked.
- `tools/crap-changed.mjs` (`npm run crap:changed`): the lines changed since the last full run's commit (`tools/crap-full-run.json`), stopping with exit 3 at 2000; the files changed since; `vitest related` on them with coverage; the browser tests that called their functions in the last full run (`e2eCoverage.testsTouching`, from each test's saved coverage and the build's source map), those of changed spec files and those new since, on a coverage build of their own (`coverage-e2e-changed/`, so the full run's coverage stays); the report for those files; `python/tools/crap.py` per changed Python module (the tests run once, `--no-run` after). For a one-line change to `ProgramWindow.ts`: 1 of 68 unit-test files, 6 of 103 browser tests, 38 s, the same scores as the full run.
- `tools/crap.mjs`: `--files`, `--e2e DIR`, `--record-full` (`npm run crap` notes its commit, for the count); `tools/crap-e2e.mjs`: `--out DIR`.
- `project-rule.md` section 2: `crap:changed` before every commit that changes code; `npm run crap` at 2000 lines or when asked, committing `crap-full-run.json` with it. `code-style.md` rule 2, `introduction.md` and the README say which to run.

**20:13 · Program windows zoom with the drawing, show less drawn small, collapse by a click on the title bar, and are outlined when selected** → [docs/project-description.md](project-description.md#chips-and-wires)
- Asked: the block and Python program windows sat in the drawing but did not scale with it. They should scale with it; drawn small enough they keep their size but show only the program's title, and smaller still a blank panel; the collapse button replaced by pressing to drag and clicking to collapse or open out; a new window to open at its default size on the drawing; the selected window outlined.
- `ProgramWindow`: drawn at the zoom now over the zoom it opened at (CSS `scale`, open or collapsed, no limit; it was 1 open and 0.2–3× collapsed), so a new window opens at 560 × 440 px whatever the zoom. `detailAt(k)`: everything from 0.6, the program's name from 0.25 (centred, 13 px on screen, at most 60 % of the window's height), a blank panel below; the content hidden, not removed, so the size holds, and the keyboard taken out of it. The title bar, or all of the window while collapsed or drawn small, is its handle: moved past 0.3 cm (`DRAG_START`, as the Select tool) it drags, released before that it collapses or opens out. The ▾ button, the double click and the collapsed window's normal size under the mouse are gone.
- `ProgramWindows`: the window last pressed or opened is selected, outlined in `--primary` 2 px on screen at any zoom; a press on the drawing selects none (`main.ts`).
- The block editor under a scale: see *Key findings*. `ProgramEditor.setScale` (optional) tells an editor the window's scale; `BlockEditorView` undoes it on its element (`.pp-blockly`), zooms Blockly by it within its zoom range times the scale, and zooms its toolbox with CSS `zoom`.
- Seen, not changed: the robot arm's block program reads "changed" as soon as its window opens, on the code before this change too.
- Tests: `ProgramWindow.test.ts` (the detail levels, the pointer's edge); the program window's browser test rewritten (opened at its size after zooming out, selected, dragged, clicked to collapse and open out, scaled with the zoom, its name only and then blank, dragged by its middle, none selected after a press on the drawing); a new one for blocks in a zoomed window (a block and the workspace dragged follow the pointer at 1.8× and 0.7×). 472 unit, 103 in the browser.

**19:33 · The project's rules on their own page; the whole system, chips and training in code-structure.md** → [docs/project-rule.md](project-rule.md), [docs/code-structure.md](code-structure.md#the-whole-system)
- Asked whether code-structure.md and the other docs were out of date and missed the training setup and chips' programs. Found: the user guides ([training-guide.md](training-guide.md), [chip-programs-guide.md](chip-programs-guide.md), project-description's *Chips and wires* and *Training controllers*) and code-structure's module tables for `programs/`, `mechanics/chips/`, `training/`, `panels/training/`, `headless/`, `python/` and `cpp/` were there and current; but code-structure.md called itself the web app's only, its big picture left out chips, training, `headless/`, the server, the trainer and the C++ engine, no diagram showed a chip's tick or a training run, and the Python table's line counts were stale (the count script skipped that section). `project-rule.md` was empty.
- `docs/project-rule.md`: a journal entry and documentation updates with every code change, in the same commit, with a table of what to update for each kind of change; the documentation explicit, precise and concise, block diagrams and high-level explanations first. `introduction.md` points to it at the top for people and agents, lists it, and its own section on keeping the documentation current now refers to it.
- `code-structure.md`: new *The whole system* (the app, its two workers, the server, a run's process, the two engines, the run folder, and what passes between them), *Chips: a program at each tick* and *Training: one run* (a sequence diagram); chips, programs, training and `headless/` added to the big picture; scope and counts brought up to date (186 modules, about 35,500 lines; 60 unit-test files, 8 browser-test files). The training and chip guides got block diagrams. `introduction.md` also lists `cpp/` and the browser tests as they now are.
- `tools/linecounts.py` (new, from the repository root): refreshes code-structure.md's line counts in the `web/src`, Python, C++ and test tables; it put 9 stale Python rows right.

**19:20 · The run strip's Play button drawn from the start**
- Reported: the Play / Pause button on the run strip (shown at the top left while the side bar is away) had no icon after reloading the page until it was first used. Cause and fix under [Bugs resolved](#bugs-resolved). `RunStrip.test.ts` (fails on the code before), and the browser test checks the icon right after the page opens.
- Tests: 470 unit, 102 in the browser.

**19:12 · Every function at a CRAP score of 10 or under** → [docs/crap-exceptions.md](crap-exceptions.md)
- The last ones: a wire's refusal, a measure's row, a joint's trail, moving a joint with what is pinned round it, a dimension's place, a number box's press, a graph's zones and a bar's place under the mouse, and the Training panel's live events (a table of handlers) and run controls, each split; `GraphPanel.test.ts` and `palette.test.ts` added; the browser tests reach a PID controller's box with the Lever tool, a sensor on a gear, its live line, rain and snow in WebGL, the ground's sliders, an initial state chosen from its menu on a rail with stops, deleting springs with the rest, a training run paused and resumed (waiting up to 30 s for it to start under load) and an evaluation checked in the browser.
- `npm run crap`: 0 of the app's 5,243 functions above 10, 94 % of statements run; the Python's none either. No exceptions were needed ([crap-exceptions.md](crap-exceptions.md)).
- Seen once in a full parallel run and not again (the next full run, and each alone, passed): the ROS graph and replay tests timing out while the live training test trained alongside.
- Tests: 468 unit, 102 in the browser, 123 Python.

**18:43 · The live training test measured too; every inspector control on the part as it was; the stragglers tested**
- The live training test (a run on the local Python server, followed live) now loads the coverage build when `npm run crap` measures: the page's own files are served from it by Playwright, the server's API left as it is. Chromium's local network checks then took the page for another site's and blocked the run's live WebSocket (the run started but never finished on the page), so those checks are off in the browser while coverage is measured (`playwright.config.ts`).
- `e2e/inspector.spec.ts` opened each example once and worked every control in turn, so an early one (Free, the motor off, a rack) changed the part and later ones were never reached (a rail's angle, a lever's settings); while editing, the example is now opened again before each control.
- `e2e/leftovers.spec.ts`: a chip's Python program uploaded with parameters, files attached (one large) and removed, a parameter set and cleared, downloaded; its wires renamed (a bad name, a name taken, a good one); a policy's files asked for; deflection settings; lightning with its thunder; a waypoint added by double click and edited; an initial state on a rail with stops; everything chosen and deleted; a bar pulled as it breaks; the right-click list by mouse.
- The app: 22 functions over 10, from 42; 93 % of statements run. Tests: 464 unit, 101 in the browser.

**18:28 · The page's untested features driven in the browser: files, the gallery, the background editor, the smaller controls**
- `e2e/files.spec.ts`: a project saved (as a download) and loaded back with other settings, beam colouring, view and background; designs loaded (a design file, a bare design, a project's drawing), refused (not a design, not JSON, a design as a project) and imported with a click; a mechanism package exported; the gallery's own projects saved, previewed (dragged, zoomed, labels), renamed, updated, imported, opened with unsaved changes (cancelled, then opened and not asked again), an example opened after saving to the gallery first, deleted; the background editor with images added (one refused), moved, resized, set nearer and farther, filled, reordered, deleted by key and by button. Files are chosen through Playwright's file chooser with contents of the test's own.
- `e2e/panels.spec.ts`: settings kept in the browser (deflection, beam colouring, integrator, breaking, background) read back, good and odd; number boxes dragged sideways with and without Alt and Shift, put back with Esc, clicked to type; levers dragged and centred, editing and running, and a PID controller's; a PID controller's sensor picked on a bar, a joint and a gear; a lever, a controller and a gear deleted; the right-click list by keyboard with a slider set in its row; every beam colouring switch and a scale by hand; panning with a right drag.
- The app: 42 functions over 10, from 105; 92 % of statements run. Tests: 464 unit, 97 in the browser.

**18:13 · Every function's complexity at 10 or under**
- The last above 10 by complexity alone: `ProjectFiles.applyControls` (15) and `applyProject` (13), into setting a select or an input as if by hand, a project's beam colouring (`beamColourFrom`) and whether its view can be shown, the first two tested in `ProjectFiles.test.ts`; `GalleryController.confirmReplace` (11), asking apart from going ahead after the answer; `LeverDock.setPosition` (11), the torque set and the position shown apart; a background layer's checks (`goodPlace`, 11) each a function.
- No function in the app is above 10 by complexity now; the 105 still over 10 are so for want of tests (a run of `npm run crap`: 88 % of statements run).
- Bug found (in a test): the smoke test clicked the side bar's Gallery button for real, and under a load of tests in parallel the side bar had sometimes slid away first; it now presses the button itself and checks the gallery opened.
- Tests: 464 unit, 88 in the browser.

**18:06 · CRAP under 10 in the ROS graph, the measures, the cursors' pictures, the constraints' LaTeX and the learning curve**
- `rosGraphSvg` (17): the topics shown, a topic's and a node's item, ranking the layers, laying out rows (wrapped lines, each placed) and the SVG of an item and an arrow, each a function; snapshots of two graphs taken first.
- `measuresOf` (16): a function per kind (a joint, a spring, a bar's or a gear's body), a rigid body's quantities shared. Checked against the code before: every quantity of every part of every example, its name, unit and value at a state after a short run, identical.
- `cursorArt` (12): the arrow, the copy and the wheel in a table, then the line forms and the hands by lookup; `constraintLatex` (11): a function per kind of constraint (a loop, gears, a rack), the shared factor and aligned lines apart; `drawLearningCurve` (14): the range, the axes, the curves and the legend. Checked against before: every cursor form in every style (and the wheel's frames), the equations panel of every example, and the curve's canvas calls, identical. `LearningCurve.test.ts` added.
- Tests: 462 unit, 88 in the browser.

**18:00 · CRAP under 10 in the background block, the side bar and the equations panel**
- `validBackground` (23, with `okLayer` 14) moved to `panels/side/validBackground.ts`: the animation's settings, a layer's image and place, and the drawing style each checked apart; tested first against the code before (`validBackground.test.ts`). `setBackground` (17) into the animation's rows (a table of each row and what the scene needs for it), the drawing style, the day's length and keeping it.
- `SideBar.refreshControls` (24): the instruction is the first that applies of an ordered list of what is under way (the background editor, a run, the initial state, a copy, a PID's sensor, a rail, a wire, a join), else the tool's hint; the run strip's state a function. `blockSummaries` (14): the tool's name and the background's words apart.
- `eomPanelSteps` (26): a function per section (coordinates, the forces' note, friction, ground contact, propellers, slider stops, springs, parameters and warnings), the generator yielding only around the equations, springs and constraints. Checked against the panel before for every example, with and without friction and ground: identical HTML and progress. `eomPanel.test.ts` added.
- Tests: 458 unit, 88 in the browser.

**17:53 · CRAP under 10 in the graph panel; its mouse driven in the browser**
- `GraphPanel`: the canvas's handlers (the wheel, 14; the press, the move, 11; the double click, 10) are methods (zooming the values or the time, turning a 3D phase plot, back to now), the cursor's form a function; `energySeries` (12) a table of the history's energy records with the budget's symbol apart; `zone` (12) from two tests, across and down; `update` (18) into filling a phase plot's path or a graph's window, and the readout.
- `e2e/graphs.spec.ts`: the wheel both ways, a drag and a double click on each axis and the plot, enlarged, running and paused; phase plots in 2D and 3D built, turned and taken apart; a bar's diagram; every energy figure on the status bar graphed, added with shift and closed. Its clicks on the inspector are dispatched: the inspector slides away when the mouse leaves it, and a real click then missed.
- Tests: 450 unit, 89 in the browser.

**17:45 · CRAP under 10 in the inspector; every control of it worked in the browser** → [docs/code-structure.md](code-structure.md#panels-the-page)
- `Inspector.renderPanel` (28): a lever's or PID controller's panel, the ground's or a group's while editing, then a table of each kind of part's section; `render` (12) into coming out for a new part and choosing what to measure; `renderMeasure` (16) with the bar's and the forces' notes apart; the propeller's motor HTML apart. `GearSection.render` (21) into its motor, its meshes and their bindings, the motor's torque line shared with the propeller's; `JointSection` (how a joint is held, its rail's stops: `setStop`, `setStops`, tested), `BarSection` (stiffness, rack), `ChipSection` (its program's sections, a wire's row, the bindings) likewise.
- Checked against the page before: the inspector's HTML for every part of every example, editing and while running (measurements and settings, chips, wires, levers and controllers), 1,518 states recorded in the browser from a build of the code before and after, identical (measured values blanked).
- `e2e/inspector.spec.ts`: for eight examples with every kind of part, each control of the inspector worked in turn, editing and while it runs, and the measurements clicked; nothing may fail.
- Tests: 450 unit, 87 in the browser (from 78). The app: 124 functions over 10, from 155; 87 % of statements run.

**17:30 · CRAP under 10 in the status bar and the right-click list**
- `StatusBar.render` (28) into the editing words (a count per kind of part), the running words (a list of figures, each shown when it applies) and the replay's head; `energyText` (17) into the hottest place (a list of heat sources, each naming its own) and a table of work terms. `CommandPalette.partCommands` (29): a `PartCommands` class in the new `panels/partCommands.ts`, a method per kind of part editing and for running, sharing its entries, number fields, dimensions and tool clicks; `open` split into what is under the mouse and selecting it.
- Checked by tests written first against the code before, as snapshots: every status line, and every part's entries editing and running, with what running each does and setting each number (`StatusBar.test.ts`, `CommandPalette.test.ts`).
- Tests: 448 unit.

**17:25 · CRAP under 10 in the spec editor** → [docs/code-structure.md](code-structure.md#panels-the-page)
- `SpecEditor.change` (complexity 49) is a table of setters, one per plain control, beside a method per ticked box (observed, commanded, started moving, varied) and per row control; its form's HTML (`render`, 14) is built section by section by `SpecForm` in the new `panels/training/specForm.ts`, and reading a spec's reward terms into rows (15) is a list of templates tried in order. Checked against the editor before: a scripted session of 79 edits, saves, loads and reopenings, the form's HTML and the spec built identical after each.
- Tests: `SpecEditor.test.ts` (9); 438 unit.

**16:41 · CRAP under 10 in the app's objects and the graphs' drawing; runs driven in the browser** → [docs/code-structure.md](code-structure.md#panels-the-page)
- `app/`: bringing an old design up to date (`normaliseDesign`) is now a list of steps, each one change of format, in the order they were made; the frame's drawing (`FrameLoop.drawFrame`) is the step (the run, the sounds, the measures), then the scene from its parts (the machine, what editing adds, the look, the pull); the run's stepping, replaying, blowing up and breaking in `SimulationSession`, the chips' timing and policy graph in `ChipSession`, a force's name and quantities in `ForceAnalysis` (by prefix, as a table), the deflection and colour scale in `BeamAnalysis`, split the same way. The tools' last few (wiring, picking what a click is on, adding a waypoint) too.
- The plotter (`panels/graphs/Plotter`, its three drawings of complexity 52, 32 and 19) is drawn from shared pieces in the new `graphs/plotting.ts`: the plot box and its scales, gridlines with labelled ticks, a range fitted to the data, a pen that joins points across holes, the cursor and its tooltip; the phase plot's 2D axes and turnable box apart. Checked against the drawing before: every kind of plot (`testing/plots.ts`) in every style, hovered and not, the calls on a recording canvas identical.
- Tests: `Plotter.test.ts` (13), `normaliseDesign.test.ts` (6), `GroundEditor.test.ts`; `e2e/run.spec.ts` in the browser: bars breaking while it runs and Reset putting them back, gravity switched mid-run rebuilding it in place, the forces on welded bodies, a joint and a gear measured where they are drawn.
- Bug found: the training test checked the policy swinging the pendulum after a fixed 600 ms, which in a full parallel run under coverage was once too soon; it now waits for the swing (up to 10 s).
- Tests: 429 unit (from 409), 78 in the browser (from 76), 123 Python. The app: 155 functions over 10, from 177; 85 % of statements run.

**16:20 · CRAP under 10 in the tools; every editing tool driven in the browser** → [docs/code-structure.md](code-structure.md#tools-input)
- The keyboard (`ToolController`'s handler, complexity 71): now `tools/Shortcuts`, an ordered list of shortcuts, each when it applies and what it does (the command pattern), the first that applies running, as the `if … else if` chain did. Each tool split into its steps: drawing (a finisher per kind of part, meshing with a gear or a rack, the end following the mouse per kind), pins and rails (the joint, the body, the direction, the ends; the stops worked out apart), the one-click tools (the gear under the mouse and a new motor shared; a lever on a controller or on a motor), the PID sensor's pick, the initial state (coordinate names by prefix, the menu, settling a pose), dimensions, the Select tool (dragging a waypoint, a group, a joint; what a click picks), the run's press (an ordered list of what it can take hold of), wiring (the end that needs no question, the refusals, the lever a wire replaces), deleting (a remover per kind; orphans per kind), the locator (lookups in order, names by kind), the cursor.
- `e2e/tools.spec.ts`: every editing tool driven by keys, clicks and drags from designs of the tests' own (`window.linkageLab.loadDesign`, with `tool`, `selection` and `multi` to read back). The browser tests share `e2e/lab.ts`: the page, Playwright's `test` with coverage for `npm run crap`, helpers.
- Bugs found: a training run's live events reloaded it without catching a failed read (a file being written, the server busy), which surfaced as "Failed to fetch" now and then in the training test; such a read is now tried again at the next event. A double click on a waypoint already there pushed an undo step that did nothing; no longer.
- Tests: 409 unit, 76 in the browser (from 68), 123 Python. The app: 177 functions over 10, from 237; `tools/` 84 % of statements run, from 37 %.

**15:55 · CRAP under 10 in the drawing, the backgrounds, the sound, the workers and the headless app** → [docs/code-structure.md](code-structure.md)
- Drawing (`render/`): `drawScene` (46) into the paper, the machine, the part being drawn (a drawer per kind), the overlays (a list, each drawing what the scene has of it) and the cursor's label; each part's drawing split the same way: joints and rails (a function per kind of rail), gears (the tooth phases as a `ToothPhases` class, breadth first), housings, propellers, chips and wires, dimensions (one per kind, and the text hit by a table), heat, the grid and scale bar, the ground line, the ghost; colours parsed by a list of parsers. Checked against the drawing before: a fingerprint of every call made on a recording canvas, for every example in every style, still and running, with every selection, preview and overlay (over 900 scenes), identical throughout.
- Union–find was written out three times (the derivation's groups, the drawing's join colours and its hatching): now one `mechanics/UnionFind`.
- Backgrounds (`background/`): `Backdrop.render` (29) into the frame (time, scene, daylight, weather stepped, light) and an item list per kind of layer (sky, scenery, birds, weather, images); the soundscape, the flock, the city's buildings and windows, the weather's step and its falls (each kind's numbers far and near as a table) likewise. Checked the same way, every scene at four times of day in every weather over 30 frames, with seeded randomness: identical.
- Sound: `SoundEngine.cue` (42) a table of cues on a small voice interface; the machine's and the background's sounds into a method per group. Tested on a fake audio context (`testing/audio.ts`).
- The workers' logic moved into classes that tests can drive (`ChipWorkerCore` with its `NetworkGuard`, `AssistWorkerCore`); the worker files only wire them. The headless app's commands are `headless/commands.ts`, tested with what they read and write in memory. In `main.ts`, putting a policy on a chip split (`policyMisfit`, `adoptRunDesign`), undo kept where it was.
- Bugs found: a colour name the page keeps as it is (as jsdom does) sent `parseColor` round in a loop, now black; a status light's colours read before the module that defines them had loaded (a cycle), now read when drawn.
- Test helpers in `web/src/testing/`: a recording canvas, a fake audio context, scenes and backgrounds to draw. The equation-tables test given 60 s (it ran past 5 s under coverage).
- Tests: 407 unit (from 382), 68 in the browser, 123 Python.

**15:40 · Blockly beside the built page again** 
- Found by the browser tests (two block-program tests failing): since 14:30 the build copied `vendor/` relative to `web/` rather than to the build's root (`src/`), so `npm run build` put Pyodide and Blockly in a `dist/vendor/` above `web/`, and a page opened from disk found no Blockly beside it. The coverage build passed because it names its output folder in full. The copy now resolves the output folder against the build's root; the stray folder was removed.

**15:30 · CRAP under 10 in `cas/` and `training/`; the headless app's commands testable (work paused here)** → [docs/introduction.md](introduction.md#test-coverage-and-crap-scores)
- `cas/`: the trig simplifier's pass is a `TrigPass` class (Pythagoras, then angle addition through one `combine`), `shiftMono` by slicing, `polyLatex`'s factoring in two functions; every example's derivation checked again against the reference, value for value. `training/`: reward shapes and the spec's checks as tables (the problems in the same order), the server call split; tests for both, the server answered by a stubbed `fetch`.
- `headless/main.ts` ran on import, so nothing could test it: its commands moved to `headless/commands.ts` (`runCommand` with what it reads and writes passed in, commands in a table, `packageSettings` split), `main.ts` only the entry. Same usage, output and exit codes.
- Paused at the user's request: about 300 of the app's functions are still over 10, nearly all in the page code (`panels/`, `tools/`, `background/`, `render/`, `ui/`, `app/`, `audio/`), plus `headless/commands.ts`' tests still to write. `docs/crap-exceptions.md` has none yet.
- Tests: 382 unit, 68 in the browser, 123 Python.

**15:15 · CRAP under 10 in `mechanics/`: the derivation and the joint forces as classes** → [docs/code-structure.md](code-structure.md#mechanics-physics), [docs/refactoring-proposal.md](refactoring-proposal.md)
- The derivation, `deriveSteps` (complexity 172: one generator of 920 lines, 13 sections sharing about 30 maps through 25 closures), is now classes with one job each in `mechanics/derive/`: `Topology` (the parts and their links), `Parameters`, `Groups` (joined bodies, union-find), `Placement` (coordinates and positions, loops closed; any body's frame afterwards), `Couplings` (meshes, racks, joints on bodies, slider stops) and `Equations` (energies body by body, springs, Lagrange, motors, independent constraints), which `deriveSteps` puts together. Phase 7 of the refactoring proposal, left open until now, is so done. Checked against the old generator on every example with gravity on and off: the same coordinates, parameters, warnings and equations, value for value at a fixed point.
- Found on the way: the constraints for joined bodies (`joinBodies`) could never be reached, every join making a group placed as one body; removed, with `Constraint.joined`.
- `jointForces` (complexity 116) likewise, in `mechanics/forces/`: `Kinematics`, `Bodies`, `Knowns` (the loads), `Unknowns` (the joint forces, as columns and readers) and `leastSquares`; checked the same way, every example's forces and loads after a short run, with and without friction and drag. Smaller ones split or tabled: pasting (a `Paste` class), cutting a bar (`BarCut`), the sensors' reading, friction, ground contact at rims and peaks, the simulator's step, accelerations and projection, the stepper's error, chips' readings and ticks, the PID controllers, `.npy` reading, the pose editor. The C++ engine still agrees with the rebuilt Node engine (1e-12 over 0.1 s).
- New tests where nothing ran the code: every example derives (sizes, symmetric M, the drawing on every constraint), the pose editor, the model's lookups, `.npy`/`.npz`, breaking a bar in a run, the mouse's pull on a gear, sensing a gear, chips on gears and housings, failing runtimes, friction and drag in the joint forces, pasting chips and dimensions.
- `mechanics/`: 95 % of statements run, from 90; functions over 10 from 49 to 3 (friction's loads and a sensor branch, tested since). The whole app: 317 over 10, from 355.
- Tests: 375 unit (from 304), 68 in the browser, 123 Python.

**14:30 · CRAP limit 10; the browser tests measured too; the Python under it** → [docs/introduction.md](introduction.md#test-coverage-and-crap-scores), [docs/code-style.md](code-style.md)
- Asked for a CRAP limit of 10, and for the code and tests to be refactored until every function is under it; exceptions only where the larger structure is worth considering, with an object-oriented analysis (kept in the new [crap-exceptions.md](crap-exceptions.md)). The limit is the new style rule 2, and both reports' default threshold.
- At 10, 695 of the app's 4302 functions were over, 648 of them never run by a unit test; most of `panels/` and `tools/` is tested only in the browser. So the browser tests are measured too: `tools/crap-e2e.mjs` builds the page unminified with a source map into `web/coverage-e2e/build/` and runs the smoke test on it; each test saves Chromium's V8 coverage of the page's script (`E2E_COVERAGE`, in `e2e/smoke.spec.ts`), and `tools/e2eCoverage.mjs` maps each source statement to the built script through the source map (`@jridgewell/trace-mapping`), counting it as run if the innermost range around it ran. A file changed since that run is counted from the unit tests alone. `npm run crap` runs both; `npm run crap:unit` the unit tests alone. With both, the app runs 70 % of its statements and 355 functions are over 10.
- On the way: the build copied `vendor/` (Pyodide, Blockly) to `dist/` whatever the output folder, so a page built elsewhere had no Blockly beside it; the copy now follows the build's output folder.
- The Python, 18 over: `cli.main` split into a parser, a command table, training and its printing (`_show`), and the server's announcement; `build_config` (55) into a function per part of the configuration (the package's tables, the chip's manifest and wires, its topics as reads and writes, probes from a table, names checked, equations, controllers); `_forces` (21) into one per force with a `_Points` class for the joints' indices and gears' coordinates; the reward compiler (32) into tables, values read by methods and operators combined by `COMBINE`; the spec's checks into `_require`, `_one_of` and `_either`; `part` into a table of kinds and `_joint`; the run manager's event pump into draining, an event and a run's end; pausing into `_hold_while_paused`. Tests for the command line, the engine's configuration (refusals, probe kinds, sensors), every spec mistake, every value and operator, parts by name, pausing a run.
- Tests: 304 unit, 68 in the browser, 123 Python (from 107). The Python: no function over 10, 92 % of statements run.

**14:20 · CRAP scores: complexity against test coverage, for the app and the Python** → [docs/introduction.md](introduction.md#test-coverage-and-crap-scores)
- Asked for CRAP measurement in the project, to see test coverage against complexity. Each function scores c² · (1 − cov)³ + c: c its cyclomatic complexity, cov the fraction of its statements the tests ran; above 30 (crap4j's limit) it is too complex for its tests.
- `npm run crap` runs the unit tests with Vitest's V8 coverage (`@vitest/coverage-v8`, configured in `vite.config.ts`), then `web/tools/crap.mjs` parses every file with oxc (`oxc-parser`) for its functions and their complexity (counted as ESLint's `complexity` does), gives each statement to the innermost function holding it, and prints the worst functions and a summary per folder; all go to `web/coverage/crap.json`. A callback with no statement of its own counts as run if it was called.
- `python/tools/crap.py` does the same for `linkage_lab`: the tests (not the slow ones) under coverage.py (configured in `pyproject.toml`, the training workers' processes included), complexity from Python's `ast` as radon counts it, into `python/coverage/`. `--top`, `--only`, `--threshold` and `--max` (exit 1 above a score, for checks) in both.
- First readings: the app 33 % of statements run by the unit tests, 249 of 4302 functions above 30, nearly all in `panels/`, `tools/`, `render/`, `app/` (tested in the browser, which coverage does not see); `mechanics/` 90 % run, 4 above 30 (`deriveSteps` 183, complexity 172 at 93 %; `jointForces` 139). The Python 82 % run, 4 of 153 above 30 (`cli.main` 92, untested; `build_config` 64, complexity 55).
- Tests: 304 unit, 107 Python (unchanged); the complexity counts checked by hand on samples of every construct counted.

**14:10 · The run strip: Play, Pause and Reset at the top left while the side bar is away** → [docs/project-description.md](project-description.md#building-a-mechanism)
- Asked for Play / Pause and Reset at the top left even when the side bar is hidden, as users opened the side bar just to see whether the simulation was running. While the side bar is away, a strip shows the run's state (*Editing*, *Running* with a pulsing light, *Paused* with a hollow one; a replay's too) and Play / Pause and Reset, doing what the side bar's do. The stylesheet shows it (`#toolbar.away-left ~ #run-strip`): it comes as the side bar goes and goes when it comes back. It stands 32 px from the edge, clear of the 24 px that brings the side bar back, so using it leaves the side bar away.
- First with word buttons, it ran into the message bar, which starts where the side bar ends (236 px); icon buttons (▶, ❚❚, ■, named in their tooltips) keep it clear. In the drawing styles like the other panels.
- Tests: 304 unit, 68 in the browser (the strip while the side bar is away: Play, Pause, the keyboard, Reset; the side bar staying away while it is used; clear of the edge and the message bar; gone when the side bar comes back).

**14:00 · The cursor set everywhere** → [docs/project-description.md](project-description.md#building-a-mechanism), [docs/code-structure.md](code-structure.md#input)
- Asked why hovering on the inspector turned the cursor back to the system's: the set was given to the drawing alone, the panels kept the browser's. Then asked for the set everywhere.
- New forms: a text bar, two-headed arrows (sideways, up and down, diagonal) and a plain crosshair. The page defaults to the set's arrow; buttons, menus, checkboxes and links take the pointing hand, fields the text bar; every keyword cursor in style.css became its form (number boxes, graph axes, program windows' title bars, the scrubbing drag); the graph panel sets forms from its code; CodeMirror's text and pointer cursors and Blockly's (blocks to grab, fields, resize handle, the toolbox as a bin) are overridden with forms. Only the browser's own parts keep the system's: scroll bars and the resize corner of a program window.
- On the way: turning the keyword cursors into forms by script wrote `None` after 21 of them (an empty optional group), which would have dropped those rules; caught before running, fixed.
- Tests: 304 unit, 67 in the browser (the set's cursor on the inspector, a button, a menu, a number box and a field, the panels' in blueprint; the code editor's text bar; a block's open hand; Play's own form after Python loads).

**13:40 · The cursor as a set of SVG cursors, set by what is in charge; the layer for words only** → [docs/code-structure.md](code-structure.md#input), [docs/project-description.md](project-description.md#building-a-mechanism)
- Reported: the drawn cursor layer hid the system's cursor, but the system's came back over the drawn one, and it did not handle every situation. Asked to research how this is done elsewhere, and to provide a set of SVG cursors, one per form, with the layer only for text beside the cursor, and the form decided by the code in charge.
- Researched (see Key findings): tldraw gives the browser prerendered SVG cursors as CSS custom properties (`--tl-cursor-grab`, …), the tool in charge sets the cursor type (`editor.setCursor({ type })`) and the canvas reads one variable; Excalidraw makes its eraser cursor a data URL, cached. WebKit's own bugs say what a CSS cursor still cannot do.
- Built that way: `panels/cursor/cursorSet` puts every form's SVG (each tool's, the arrow, the hands, move, copy, the wheel's eight frames) on the page as custom properties, once per drawing style under its page class, and decodes them at start. `Cursor` holds the drawing's form: `ToolController` sets it from `CursorPolicy` on pointer events, keys, tool changes and each frame; `ChipSession` sets it busy while Python loads (the wheel over the whole page, turned by naming its frames in turn). `CursorLayer` keeps only the words: the tool's name, and *Loading Python script…*. No cursor is drawn by the page any more, so none can lag the pointer or show beside the system's.
- Tests: 304 unit (the set: a property per form and frame in each style, hotspots and fallbacks; the wheel's frames), 67 in the browser (the forms and the cursor the browser computes from the set: per tool, at once for keys and Play, the blueprint's by the stylesheet alone, pulling; the wheel on the panels, turning, then gone).

**13:25 · A loading wheel while the chips' Python loads** → [docs/project-description.md](project-description.md#building-a-mechanism)
- Asked for the cursor to be a loading wheel, with "Loading Python script", while the simulator loads the Python script before running. While a run waits for its chips' Python programs to load (Python itself the first time), the cursor layer draws a turning wheel over the whole page, panels included (the user has likely just pressed Play there), with *Loading Python script…* beside it in the tool's tag; it ends when the programs run. Not while the app asks whether to run a file's programs: then it waits on the user. In the drawing style, like the other cursors; slower, still turning, with reduced motion.
- Tests: 301 unit (the wheel's picture), 67 in the browser (Python held back 2 s: the wheel, its text, the panels' cursor hidden, all gone once the program runs).

**13:10 · The cursor as a layer of its own: drawn by the page, never gone or reverting** → [docs/code-structure.md](code-structure.md#input), [docs/project-description.md](project-description.md#building-a-mechanism)
- Reported: the cursor disappeared on Play until the mouse moved, and sometimes went back to the system's arrow; asked to investigate, and to build the cursor more fundamentally, as a separate layer (see Bugs resolved).
- The cursor is now a layer, `panels/cursor/`: over the drawing the system's cursor is hidden and the page draws its own at the pointer as inline SVG; `tools/CursorPolicy` says what it is at a point (what a press there does), and the layer asks it every frame, redrawing only when it changes. The tool's name rides in the same layer, beside the cursor, and a tool change is seen frame to frame (so the right-click list's one-click use of a tool, given back within the task, shows nothing without a hook in `setTool`). The input code no longer touches the cursor; `ToolCursor` and `ToolTag` are gone.
- On the way: Esc never left the Join tool once a first body was picked (see Bugs resolved).
- Tests: 301 unit (the art for every tool and shape in each style; the policy editing, running and replaying), 66 in the browser (the drawn cursor at the pointer, the system's hidden over the drawing and shown over a panel, redrawn without a move for a tool key, the style and Play; pulling; the replay's).

**12:55 · The run's and replays' cursors in the same style** → [docs/project-description.md](project-description.md#building-a-mechanism)
- Asked for the custom cursors during runs and training replays too. While it runs or is paused: an arrow over empty space, an open hand over a part to pull, a closed hand while pulling, a pointing hand over what a click selects (a spring, chip, lever or PID controller), all in the drawing style. In a replay, which only measures, a part under the mouse shows the pointing hand: before, it showed the grab hand, though a replay's parts cannot be pulled.
- Tests: 299 unit (the run's cursors in each style), 66 in the browser (a run's arrow, open and closed hand; a replay's pointing hand and arrow).

**12:30 · Each tool has its own cursor, and its name shows beside the cursor when chosen** → [docs/project-description.md](project-description.md#building-a-mechanism), [docs/code-structure.md](code-structure.md#input)
- Asked for: users often did not notice which tool was chosen and did something they did not expect. Each tool now has its own cursor on the drawing (an arrow, or a crosshair for the drawing tools, with the tool's toolbar icon on a plate), and choosing a tool shows its name and key to the right of the cursor for 3 s before it slides back left into it. Both take the blueprint and pencil styles.
- The cursors are SVG images made from the toolbar's own icons, so a tool's cursor and its button always match; made once per tool and style. The name shows only when a change lasts past the task that made it: the right-click list uses a tool for one click and goes back, which would otherwise flash two names. Esc and Reset back to Select show "Select". The cursor changes as soon as the tool does, not at the next mouse move.
- Tests: 298 unit (each tool's cursor in each style), 66 in the browser (cursors per tool, the name out and back after 3 s and following the mouse, the blueprint style, Esc, the right-click list's one-click use of a tool against one that keeps its tool).

**12:05 · Right-clicking the drawing no longer selects the page in Safari**
- Reported: with the Python editor open, a right-click on empty space sometimes selected the whole page, first seen in Safari. A selection left in the code editor was the cause (see Bugs resolved).
- Tests: 295 unit, 65 in the browser (the editor test right-clicks the drawing and checks that no selection is left).

**11:55 · Clicking a chip while it runs opens its inspector**
- Reported: the ROS graph did not show when the page was opened from `index.html`. Not the page from disk (the graph showed in Chromium and WebKit, Python from the CDN) but the way there: with Play pressed first, clicking the chip selected nothing (see Bugs resolved).
- Tests: 295 unit, 65 in the browser (a chip clicked while the arm runs: its inspector and graph).

**10:55 · The chip's inspector shows its ROS graph while it runs** → [docs/project-description.md](project-description.md#chips-and-wires), [docs/chip-programs-guide.md](chip-programs-guide.md#the-graph-errors-and-the-console)
- Asked for the ROS network as a diagram in the chip's inspector during a run. Drawn as `rqt_graph` does: nodes as ovals (their timers under the name), topics as boxes, arrows publisher → topic → subscriber, in layers from what comes into the chip to the commands to its wires; each wire's topic says what it comes from or goes to on the machine, a snapped wire's is drawn broken, an unused one faint.
- The Python host counts changes to the graph and sends it with a tick only when it changed (the first tick always); the run passes it on as an event; a trained policy is drawn as one node from what it observes to what it commands. A cycle between nodes is laid out without growing forever.
- Tests: 295 unit (the graph reported at the first tick, not again until a callback adds a timer; the layout's layers, captions, snapped and unused topics, a cycle), 64 in the browser (the car's graph while it runs, its wire snapping, gone at Reset).

**10:35 · A training setup for the swing-up that balances** → [docs/training-guide.md](training-guide.md#the-examples-two-specs)
- Asked for a training setup for the swing-up example that works. Trained the example's own spec: it swings up but never holds (see Key findings). `python/examples/swing_up_balance.json`: SAC, the height, the turn rate squared near the top only, a small torque cost, 8 s episodes, `gradient_steps` 4; swings up in 2.2 to 2.9 s and holds upright, three seeds of three, in about 2 minutes.
- On the way: `linkage-lab export --example` refused (see Bugs resolved).
- Tests: 291 unit, 63 in the browser; Python 107 (the export command; the balancing spec against the package) and, marked slow, the balancing spec trained for real and checked to hold the pendulum upright.

**10:20 · Training simulates everything the app does: the C++ engine complete** → [docs/training-plan.md](training-plan.md#as-built-so-far), [docs/code-structure.md](code-structure.md#cpp-the-c-training-engine)
- Asked whether training supports every physics setting of the project, and to make it so. Audited: the Node engine runs the app's own physics, so it did already (bars breaking aside, an app setting training leaves off on purpose); the C++ engine refused ground contact, slider end stops, propellers, friction and RK45; and the command line packaged a project without its Simulation block settings (see Bugs resolved).
- Ported the rest of the physics to C++ (`cpp/src/forces.cpp`, in the TypeScript's order of operations): ground contact on joints, gear and wheel rims and bars resting across the terrain's peaks, with static friction and sliding; slider end stops; propellers (thrust, rotor drag, air torque, the spin sensor); friction in pins, rails and gear teeth, with its heat; the step split near the ground or a stop; Dormand–Prince RK45. The probes' energy includes what contacts store, and the contact count is counted; a recorded frame carries its contact, air and stop loads, heat and air work, as the Node engine's does. `Math.hypot` as V8 computes it. Nothing is refused any more.
- Agreement: every example within 10⁻¹² for 0.1 s and 10⁻⁹ over 2 s with RK4, friction included; with RK45 over 0.5 s (see Key findings for why not further). Speed: 1.1 to 1.8 times Node per thread on the car, box, drone and bead, 3 to 6 times with four threads.
- Not done: bit-for-bit RK45 needs V8's own sine and cosine (fdlibm) in the C++ engine. Building V8's source for the comparison was stopped by a permission check, so it waits for a decision.
- Tests: 291 unit, 63 in the browser; Python 105 (the C++ engine against Node on every example as drawn and with friction and RK45, frames and loads included; a project packaged with its own settings).

**10:00 · A guide to training a controller and putting it on a chip** → [docs/training-guide.md](training-guide.md)
- Asked for a guide to training a model in Linkage Lab, and deploying it to the app. It goes from a wired chip to a trained policy driving it, on the swing-up example. It covers how training works, setting up (Python, Node, the C++ engine), preparing the mechanism, training from the app (`linkage-lab serve`) or the command line, each section of the spec editor with advice, following and replaying a run, putting a policy on its chip (from the Training panel or **Load policy files…**, the chip having to fit, the rate) and **Check in browser**, a table of what to try when it does not learn, and the spec, reward expressions and run folder for reference.
- Checked against the code on the way: the example senses the bar halfway along, not at its tip; `mp1` is the mass on the pendulum's end; a part's angle counts whole turns (so x and y make better observations). The guide's reward and ending expressions were compiled against the example's package.
- No code changed. Tests: 291 unit, 63 in the browser.

**09:40 · A guide to writing chip programs** → [docs/chip-programs-guide.md](chip-programs-guide.md)
- Asked for documentation on using Linkage Lab's ROS setup. A new guide for people writing chip programs: a quick start, the chip's topics and messages with their units, how a program runs (loading and `spin`, ticks and their order, simulated time, limits, packages), the `rclpy` supported and refused, the keyboard, parameters and attached files, errors and the console, the code editor's help, and what changes on a real ROS 2 system (the namespace, the `linkage_msgs` `.msg` definitions, who publishes the readings, the behaviour that differs). Linked from the introduction, the README and the project description.
- Its two example programs (a PD controller holding an arm; driving the car from the keyboard) are run by a unit test as the guide prints them.
- Tests: 291 unit, 63 in the browser.

**09:25 · The keyboard drives chips (`/keyboard`), and shortcuts take Option meanwhile** → [docs/project-description.md](project-description.md#chips-and-wires), [docs/programmable-chips-plan.md](programmable-chips-plan.md#as-built)
- Asked how robotics takes keyboard input (see Key findings), then for it here, with the shortcuts needing Option (Alt) while the keys go to the chips, and whether key events could be used rather than reading the keys' state at each tick.
- The page is the teleop node: `/keyboard` (`linkage_msgs/KeyEvent`: key, physical key, down or up, the keys held), one topic for every chip that subscribes. Key events from the browser, each press and release (not repeats), given at each chip's next tick, since Python runs only at ticks. While a run goes and a program listens, keys go to the chips and the status bar says so; the shortcuts then take Option (read by the physical key: Option+R types ® on a Mac). Keys in fields and editors, and Ctrl/⌘ keys, stay where they were; a key held when the page loses the keyboard is released.
- Blocks: *when key … pressed* and *key … held?*. The stand-in warns of `keyboard` without its slash, and `input()` now points to `/keyboard`. The code editor knows `KeyEvent` and offers `/keyboard` in strings.
- Tests: 289 unit (the keyboard in Python and in blocks, the run's queue, key names and shortcuts), 63 in the browser (a program logging its keys during a run, `r` going to it rather than resetting, Option+R resetting).

**09:05 · The chip's inspector updates when a program is removed**
- Remove on a chip's program, Upload, attaching or removing a file, and a wire's × now show in the inspector at once (see Bugs resolved).
- Tests: 282 unit, 62 in the browser (the editor test removes the program and deletes a wire, checking the inspector each time).

**08:45 · Python help in the code editor: signatures, docs on hover and beside suggestions** → [docs/project-description.md](project-description.md#chips-and-wires), [docs/code-structure.md](code-structure.md#programs-running-chips-programs)
- Asked for VS Code's help while typing a call and on hover. Investigated first: Jedi runs in Pyodide and answers in milliseconds (see Key findings), so it was built.
- A second Pyodide, in a worker of its own, runs Jedi for every code editor; it starts with the first editor (a few seconds) and reads programs without running them. Until it is ready, or without the network, the editor keeps its own simpler completions.
- Typing `(` or `,` in a call shows its signature above the line, the parameter being typed in bold with its own description (from the docstring's `Args:`, reST or NumPy sections), and the docstring; it follows the cursor through the call, and Esc, leaving the call or leaving the editor closes it (Ctrl/⌘+Shift+Space brings it back). Resting the mouse on a name shows what it is and its docs. Suggestions come from Jedi, each with its signature and docs beside the list; private names only once `_` is typed.
- Docs: docstrings for the rclpy stand-in's public API (Google style, so each parameter has its description), `.pyi` stubs for the messages (fields, types, defaults, units), and a definition's `#` comment when it has no docstring. New programs and the examples annotate each callback's message (`msg: BodyState`), so its fields are known.
- Tests: 282 unit (Jedi's answers on the real stand-in, the stubs against the modules), 62 in the browser (hover on a method and a field, signature help while typing a call, a suggestion's docs).

**03:45 · Smoother typing in the code editor, suggestions not cut off**
- Suggestions go on the page, so the window no longer cuts them off, and appear as soon as a key is typed rather than 100 ms after.
- Typing lagged behind CodeMirror on its own by one to two frames (see Key findings). While a key has been typed in a program window in the last 250 ms and nothing is running, the frame loop leaves the drawing and its background as they are (an animated background pauses for that long); the status bar rewrites itself only when its text changes; the program windows track their sizes with a `ResizeObserver` and write to the page only what moved, never reading its layout.
- Tests: 274 unit, 61 in the browser (the editor test checks the suggestions are on the page, outside the window).

**03:25 · The code editor: Tab takes a suggestion**
- With a suggestion showing, Tab now takes it (as Enter does) rather than indenting; with none, it indents as before. (CodeMirror ignores taking a suggestion within 75 ms of its showing, so a keystroke already on its way does not; the browser test waits past that.) Checked in WebKit as well.
- Tests: 274 unit, 61 in the browser (the editor test takes a topic's suggestion with Tab).

**03:18 · The code editor: Tab indents, long lines scroll sideways**
- Tab in the Python editor went to the browser (in Safari, to its search field): CodeMirror leaves Tab alone unless asked, so that the keyboard can always leave an editor. It now indents and Shift+Tab unindents, by four spaces as Python is written (`indentWithTab`; Esc, then Tab, still moves on). Checked in WebKit as well as Chromium.
- Long lines scroll sideways instead of wrapping, so the code's layout is as written.
- Tests: 274 unit, 61 in the browser (the editor test also tabs, and checks a long line stays one line and scrolls).

**03:10 · Collapsed program windows scale with the drawing**
- A collapsed program window now grows and shrinks with the zoom, as the drawing does (relative to the zoom it was opened at, kept between 0.2× and 3×), and comes back to its normal size under the mouse; its pointer follows the size it is drawn at. Open windows keep their size in pixels.
- Tests: 274 unit, 61 in the browser (the window test also zooms a collapsed window out and hovers it).

**03:02 · Program windows in the drawing** → [docs/project-description.md](project-description.md#chips-and-wires), [docs/code-structure.md](code-structure.md#panels-the-page)
- The program panel (Python and blocks alike) becomes a window per chip that is part of the drawing: its corner is a point of the world, so it pans and zooms with the machine (its size stays in pixels, for the editors' sake), and a dashed pointer runs from its nearest edge to the chip running its program, following the chip as it moves. It drags by its title bar, resizes from its corner, and collapses to a small rectangle with the program's name. The windows lie under the app's panels, as the drawing does.
- Tests: 274 unit, 61 in the browser (1 new: a window's pointer on its chip, following a zoom, a drag, collapsing and opening out).

**02:50 · The block editor (chips plan, phase C5)** → [docs/project-description.md](project-description.md#chips-and-wires), [docs/programmable-chips-plan.md](programmable-chips-plan.md#as-built)
- **New block program** and **Edit blocks…**: Blockly (`zelos`, Scratch-style) in the program panel, with the chip's blocks (events, motors, PID controllers, sensors, time, wires, the console, parameters) and Blockly's own. Block programs compile to Python as they run (calls of `linkage_blocks`), never shown or saved; blocks use degrees and rpm; an error marks the block it happened in, found from the statement prefix each block's code starts with. Blockly loads, by script tag, the first time it is needed.
- Example: *Robot-arm joint swept by a chip's block program*, the Python example's sweep as blocks.
- Fixed on the way: the program panel stopped keys from reaching the document, so Blockly's own (Delete, copy, paste) would not have worked; the app's shortcuts now skip elements marked `data-own-keys` instead. The panel showed "changed" as Blockly loaded, and the status bar showed the chips holding the run back while Python was still loading.
- Tests: 274 unit (4 new: block programs compiled with Blockly in Node and run), 60 in the browser (2 new: the block editor, its toolbox, the example's blocks running, a block whose wire has gone; the example).

**02:35 · The code editor (chips plan, phase C4)** → [docs/project-description.md](project-description.md#chips-and-wires), [docs/code-structure.md](code-structure.md#panels-the-page)
- **Edit program…** (and **New Python program**) opens the program panel: CodeMirror 6 with Python's highlighting and indentation, completion of the chip's topic names in strings and of message fields and node methods after a dot, and the chip's console under it. It floats, resizes, stays open while running, and keeps edits (one undo step each) on Ctrl/⌘+S, on leaving it and on closing; while running it says edits apply at the next Play. A program's error marks its line.
- The page grows to 1.8 MB with CodeMirror inside it (a page opened from disk cannot load module chunks from files beside it).
- Tests: 270 unit (2 new: completions), 58 in the browser (1 new: editing, saving, undo, completion, an error marked on its line).

**02:30 · Python programs on chips (chips plan, phase C3)** → [docs/project-description.md](project-description.md#chips-and-wires), [docs/programmable-chips-plan.md](programmable-chips-plan.md#as-built), [docs/code-structure.md](code-structure.md#programs-running-chips-programs)
- A chip's program can be Python: a ROS 2 node written with `rclpy`, uploaded (**Upload .py…**) or started from **New Python program** (a node wired to the chip's topics). It runs in Pyodide in a worker, loaded the first time a program runs, in lockstep with the run: subscriptions get the chip's readings at its ticks, then the timers due run, and what they publish drives the motors and PID controllers. The stand-in (`programs/python/`) has nodes, publishers, subscriptions, timers, the clock (simulated time), the logger, parameters, executors and the messages; services and actions say they are not supported.
- The chip's inspector shows its console (prints, logs, tracebacks), attached files and parameters; an error stops the chip with its line in the message bar; a program not answering within 50 ms is stopped and the run paused; programs that came in a design file are asked about before they first run; the status bar shows the chips' real-time factor when they slow the run.
- Python loads from `web/dist/vendor/` (copied by the build, not committed) when the page is served, and from the CDN when it is opened from disk; the training server serves `vendor/` too. Two examples: the robot arm swept by a program, and the motor car driven until its wire snaps.
- Tests: 268 unit (17 new: the stand-in on Pyodide in Node, a Python controller bit for bit against TypeScript, both examples, trust, routing), 57 in the browser (3 new: upload, run, errors, a stuck program, a program from a file, no network; and the two examples), 56 Python (1 new: the server's `vendor/`).

**02:01 · The C++ engine (training plan, phase T7)** → [docs/training-plan.md](training-plan.md#as-built-so-far), [docs/code-structure.md](code-structure.md#cpp-the-c-training-engine), [docs/introduction.md](introduction.md#commands)
- `cpp/`: `linkage_engine`, the app's numeric half in C++ (tables, mass and force, KKT solve, projection, the fixed-step integrators, motors, PID controllers, springs, sensors, wires, chip ticks, probes), environments stepped in threads with Python's lock released; built into `python/.venv` with nanobind and scikit-build-core. `CppEngine` (`python/linkage_lab/engines/cpp.py`) implements the same `Engine` as the Node engine; it refuses packages with ground contact, slider stops, propellers, friction or RK45, which it does not run yet.
- The spec's `engine` chooses (`"node"` or `"cpp"`): the editor's **Engine**, `linkage-lab train --engine`; the server lists `cpp` among its engines when it is built, and a spec for it on a package it cannot run is refused before the run starts. The headless app has a `design` command (an example's design as JSON), for the conformance tests to add a chip to each example.
- Found on the way: a chip's angle readings carried over from the last episode (see Bugs resolved). Measured: see Key findings.
- Tests: 251 unit, 54 in the browser, 54 Python (35 new: the C++ engine against the Node engine on the 33 examples it runs, from the same state with the same commands, every tick; a package it cannot run refused, alone and in a spec; a short PPO run on it), with 10 skipped (examples it does not run yet).

**01:48 · The spec editor (training plan, phase T6)** → [docs/project-description.md](project-description.md#training-controllers)
- **New training…** (and, on the server, **Start training…**) opens the spec editor for the drawing's chip: what the policy observes and commands, reward terms and endings from templates or expressions, episodes, variation, algorithm and network. It starts the run on the server, or saves the spec for `linkage-lab train`; the last spec is kept in the browser.
- The two browser tests left failing at 01:30: the editor's own looked for the wrong control, and the server test expected a run named after the spec file (runs started from the editor are named after the drawing). Behind them, a real fault: a spec loaded from a file without the optional `termination` and `network` crashed the editor; what a loaded spec leaves out is now filled as for a new one. The server test also had to bring the side bar back from the left edge, where it had slid while the run trained. (The training server itself was never at fault: the run trained and finished each time.)
- Tests: 251 unit, 54 in the browser (2 new: the editor building a spec from its templates and saving it; training on the server started through the editor), 19 Python.

**01:30 · Handover: the spec editor (T6) in progress** → [docs/training-plan.md](training-plan.md#where-the-work-stands)
- Work stopped here (usage limits). The spec editor (`panels/training/SpecEditor.ts`, `training/TrainingSpec.ts`) is in, behind **New training…** and the server's **Start training…**; it builds, but two browser tests fail, not yet diagnosed (the editor's own, and the server test now that it starts runs through the editor). Committed as work in progress; the training plan's handover section lists what comes next (finish T6, then T7, the C++ engine).

**01:20 · The local training server (training plan, phase T5)** → [docs/project-description.md](project-description.md#training-controllers), [docs/training-plan.md](training-plan.md#as-built-so-far)
- `linkage-lab serve`: a FastAPI server on `127.0.0.1` that serves the app's own page and an API. Every request carries the token from the address it prints; `Host` and `Origin` must name the server itself (no DNS rebinding); a run's files never leave its folder. `RunManager` trains each run in a process of its own (spawned), one at a time, others queued, with stop and pause as flags the run checks between steps, and passes its events (metrics, episodes, checkpoints, status) to the live WebSocket.
- In the app (opened from the server): the Training block's **Runs** and **Start training…** (a spec file, the drawing packaged), the panel following a run live (the curve growing, episodes and checkpoints appearing), **Pause**, **Resume** and **Stop**. `ServerRun` reads a run's files over HTTP as `FolderRun` reads them from disk, through the same `FileBackedRun`.
- Two races found by the browser test: the server printed its address before it listened (now once `uvicorn` says it has started), and the panel opened a run before its training process had written `run.json` (it now says the run is starting and waits for it).
- Tests: 251 unit, 53 in the browser (with the Python environment: the served app starts a run on a real server, follows it live to its end, and puts its best policy on the chip, in 9 s); 20 Python (4 new: the server's guards, a run started and followed live, a bad spec refused, a run stopped).

**01:12 · Trained policies on chips (training plan, phase T4)** → [docs/project-description.md](project-description.md#training-controllers), [docs/training-plan.md](training-plan.md#as-built-so-far)
- A run's checkpoints, in the Training panel, go onto their chip as its program (a policy program: its `.json` and `.npz` kept as base64 attachments); a chip's inspector loads one from its two files too. Policies run in TypeScript (`programs/PolicyNetwork.ts`, `PolicyRuntime.ts`) rather than in Python on the chip as planned: a few dense layers need no interpreter, and run synchronously, offline. The headless app's `policy` command lets a Python test compare: they agree to 10⁻¹².
- **Check in browser** runs a checkpoint's policy from an evaluation episode's recorded start and reports how far the two runs part; episodes now record the parameters they were varied to and their initial rates.
- The run trained at 00:55, its best checkpoint on the chip: from hanging, the pendulum reaches upright in about 3 s and holds it to about 4.5 s, as its evaluation return (74 of 300) suggests. A run's design opened for a replay or a policy is fitted to what it can reach (`Viewport.fitReach`), so the swing and the chip are in view.
- Tests: 251 unit (4 new: a policy against its formula, binding to a chip, programs as attachments, a policy driving the chip and a run checked against its own record parting by nothing), 52 in the browser (a checkpoint loaded onto the chip from the panel, driving it); 16 Python (the app's policy evaluation against Python's).

**01:03 · Training runs in the app: the viewer and replays (training plan, phase T3)** → [docs/project-description.md](project-description.md#training-controllers)
- The side panel's Training block opens a run folder (or a zip of one) in the Training panel: the run in brief, its learning curve (training returns by step, evaluations as dots), its recorded episodes and checkpoints; Reload reads a run still training. Runs are read through `RunSource` (`training/`), with `FolderRun` and `ZipRun` for now.
- **Replay** opens the run's design (set up from its package's settings) and plays the episode as a run: `ReplayDriver` sets the simulator to the recorded state (between ticks, linearly, for drawing) and records each frame into History as it passes, with its recorded q̈ and loads (`History.recordFrame`), so measurements, graphs, joint forces and beam diagrams show the record exactly. The session holds a replay in place of stepping; parts are measured but not pulled, bars don't break, and chips don't run. The status bar says which episode and how far through.
- Tried on the run trained at 00:55: its learning curve climbs from −300 to +74, and its last evaluation episode replays with the pendulum swinging up.
- Tests: 247 unit (2 new: episodes read back and interpolated; runs from a zip), 52 in the browser (a run made in the test on the engine, opened from a zip, replayed to its end).

**00:55 · Training on the Node engine (training plan, phase T2)** → [docs/training-plan.md](training-plan.md#as-built-so-far), [docs/introduction.md](introduction.md#commands)
- The app without the page: `web/src/headless/` built into `web/dist/headless.mjs`, with `examples`, `export` (a design, project or example to a package) and `serve`, the training engine over standard input and output. An engine environment is a `RunCore` and its `ChipBank` with one chip driven by an agent, through a runtime whose tick waits on a promise the agent's next action settles (`AgentRuntime`): the same waiting the app will use for Python. Opening a package derives it again and refuses it if the fingerprint differs.
- `python/linkage_lab`: packages, specs, rewards and endings as expression trees (compiled to NumPy over all environments; nothing from a spec is run as code), the `Engine` interface and `NodeEngine` (environments shared over processes, stepped in parallel), `LinkageVecEnv` for Stable-Baselines3, `Sb3Trainer` (PPO or SAC, normalised observations and rewards), `TrainingRun` (evaluations recorded and checkpointed, the best kept), run folders, and policies exported as a NumPy form, `policy.json` and ONNX. `linkage-lab train` on the command line.
- A training example in the gallery: *Pendulum to swing up, with a chip for training* (a 1 N·m motor against 2.6 N·m of gravity: it must pump the swing up), with its spec `python/examples/swing_up.json`.
- Also: `ChipBank.restart` now drops a tick still waiting on its runtime (an epoch counter), which a new episode needs; `buildPackage` takes a derivation already made.
- Tests: 245 unit (2 new: an engine episode against the app's run of the same commands bit for bit, frames split across chunks, a package from other physics refused), 51 in the browser (the new example opens and runs); 14 Python (package, specs and rewards, the engine split over 1 or 3 processes giving the same results, parameters and rates at reset, the environment's endings and recording, the NumPy form against ONNX, short PPO and SAC runs writing their folders, and PPO learning the swing-up, marked slow).

**00:39 · Mechanism packages (training plan, phase T1)** → [docs/training-plan.md](training-plan.md#the-mechanism-package)
- **Export package** in Save & load writes a `.llpkg`: the design, the Simulation block's settings, the derived equations as tables, what the force elements and PID controllers need, the initial state (through `RunCore`, so it starts where the app does) and each chip's manifest and wiring, with a 64-bit FNV-1a fingerprint over all of it. The container is an uncompressed zip of a JSON header and `.npy` arrays (`mechanics/io/npz.ts`, which also reads what `np.savez` writes, compressed or not).
- The tables (`mechanics/run/tables.ts`): one atom table shared by every set, terms per output, and the order of evaluation that matches codegen's (outputs summed in groups of 100 terms). Their reference evaluation gives the compiled functions' results bit for bit on every example; the C++ engine will follow it. `equationSets` now gives `NumericSystem` and the package the same sets from one place.
- Tests: 242 unit (4 new: tables against compiled functions for every example, packages read back exactly with a stable fingerprint, the initial state and chips, a changed file refused), 50 in the browser (exporting a package).

**00:31 · The run without the page (chips plan, phase C2)** → [docs/code-structure.md](code-structure.md), [docs/programmable-chips-plan.md](programmable-chips-plan.md)
- `mechanics/run/RunCore.ts` sets up a run from a design and plain settings (simulator, air drag, friction, ground, initial rates, PID controllers), resets it (putting back parameters that commands changed, optionally varying them), and carries the state into a rebuilt or broken mechanism. The session's start, rebuild and break, which each repeated that setup, now go through it; so will the training engines.
- `mechanics/simulate/Sensors.ts`: reading quantities on parts moved out of the PID controllers, evaluated once per state and allocation-free, shared with the chips. The three PID examples give the same motion bit for bit before and after (2 s each). The first recorded frame of a run now includes the controllers' torques; before, they were set just after it.
- The chips' side of a run: a versioned manifest per chip (`topics.ts`: each wire's topics, message types and fields in fixed order), `ChipIO` (readings from the simulator, commands applied, the fail-safe), and `ChipBank`, the run's step gate: wires measured every step, each chip ticked at its rate, and the run held at a tick until the runtime answers, whether at once or by promise. The runtime contract (`runtime.ts`) sits beside it, so `mechanics/` never imports `programs/`; `programs/FakeRuntime.ts` stands in for programs in tests. `app/ChipSession.ts` puts the bank in the run and shows its events. No runtime in the app yet, so programs don't run.
- Tests: 238 unit (8 new: the manifest; ticks and held, clamped commands; readings against the simulator to 1e-12; the same run twice and by promise, bit for bit; snapping and crashes cutting a motor off; rebuilds and restarts; RunCore's reset and varied gravity), 49 in the browser.

**00:18 · Chips and wires (chips plan, phase C1)** → [docs/project-description.md](project-description.md#chips-and-wires), [docs/programmable-chips-plan.md](programmable-chips-plan.md)
- The Chip tool (H) puts a massless chip on a bar, gear, wheel, propeller, motor housing or the ground; the Wire tool (T) runs wires from it to a motor (the chip drives it, in place of a lever), a PID controller (the chip sets its target) or a part to sense. One driver per motor and per controller. A chip-driven motor gives no torque until a program commands one, its falloff that of its full torque, as a lever's.
- Wires hang with the sag of a cable of their length and tighten as their ends draw apart; while running, each is measured every step (`mechanics/chips/WireMonitor.ts`, no garbage) and snaps past its length for the rest of the run, with a message and the snap sound. Anchors (`mechanics/chips/anchors.ts`) are resolved once, then placed at any pose.
- Chips go with their body: copied with it, deleted with it, moved to their piece when a bar breaks; saved in designs and projects, older designs opening with none. Inspector sections for chips (rate, wires) and wires (name, length, ends apart now). No programs yet.
- Tests: 230 unit (8 new: anchors, a falling mass snapping its wire at the predicted 0.42 s, names, pruning, normalising, copying, breaking, a chip-driven motor's parameters), 49 in the browser (a chip on a bar wired to a joint, and its wire snapping).

**00:04 · The web app moves into `web/`**
- The repository now has one top-level folder per language, as the training plan needs: `web/` (the app: `src/`, `e2e/`, `dist/`, its package and settings), with `python/` and `cpp/` to come. Every `npm` command runs from `web/`, and the built app is `web/dist/index.html`. Nothing in the app changed: 222 unit tests and 48 browser tests pass from the new place.

### Friday 28 November: interface, files, backgrounds and rendering

**23:50 · Training plan, and one roadmap with the chips** → [docs/training-plan.md](training-plan.md), [docs/programmable-chips-plan.md](programmable-chips-plan.md#roadmap-chips-then-training)
- Training: the browser describes it (observations and actions from a chip's wires, reward terms as expression trees, the network, the algorithm) and shows it (learning curves, replays through `History` with every analysis); a local Python server (`linkage-lab serve`, FastAPI, Stable-Baselines3) trains; a C++ engine simulates from a mechanism package the browser exports (the derived equations as tables), with a Node engine first so nothing is ported before it is proven. Trained networks become a third chip program kind, evaluated in NumPy. Runs are folders on disk, readable with or without the server. The browser sends descriptions, never code; the server listens only on `127.0.0.1` with a token.
- The chips plan gains what training needs: `RunCore` (a run's setup without the page, ending the triple setup in `SimulationSession`), `ChipBank` (the chips' ticks without the page; `ChipSession` becomes the page's side), the manifest as a versioned contract, program attachments, and the policy kind. Phases are now C0–C5 and T1–T8, in one roadmap; the first complete training loop is at T4.

**23:33 · Programmable chips: plan** → [docs/programmable-chips-plan.md](programmable-chips-plan.md)
- A chip is a massless part on any body (or the ground), wired to motors, PID controllers and parts; a wire stretched past its length (5 m by default) snaps for the rest of the run. Its program runs in the browser in Python (Pyodide in a worker) against a ROS 2-style API (an `rclpy` stand-in: nodes, topics, timers, simulated time), in step with the simulation, so runs stay repeatable.
- Order: chips and wires; the run with a fake runtime; uploaded Python; a code editor; a block editor whose programs are their own type, compiled to Python in the background (no conversion either way). A bridge to real ROS 2 is left for later; the `ChipRuntime` interface keeps room for it.
- Structure: a new `programs/` layer (runtimes, program kinds, the block compiler), DOM-free chip physics in `mechanics/chips/`, sensor reading shared with the PID controllers, and a general `StepGate` in the session so it knows nothing of chips. Open decisions are listed at its end; the first is where Python loads from, after a phase 0 spike.

**22:55 · GPU acceleration set aside** → [docs/gpu-acceleration-design.md](gpu-acceleration-design.md#set-aside-why-this-path-is-not-worth-it)
- The implementation (`baf98e7`: the structure engine on the CPU and the GPU) is moved off `main` to the branch `gpu-acceleration`; `main` is back at the design. Measured afterwards: the GPU is slower than the CPU for one rigid mechanism and its 32-bit floats too coarse for it; threads gain at most 1.7×, and nothing from a file, where there is no shared memory; the GPU's real gain was for elastic structures, a second engine outside the app's purpose. The single-thread speed-ups (shared sines and cosines, one function per stage, warming up before Play) remain open.

**21:30 · GPU acceleration design: decisions taken** → [docs/gpu-acceleration-design.md](gpu-acceleration-design.md#decisions-taken)
- The model is chosen per design, with Auto as the default: Mechanism for anything with gears, racks, motors, propellers, wheels, slider rails or the ground; Structure when the bars leave nothing free to move (Maxwell's count) or there are more than 60; Mechanism otherwise. Decided at Play from counts alone, with its reason shown; every example stays a mechanism.
- Also decided: trusses before beam-columns; a fixed 2,000-element GPU threshold, measured again after phase 2; statics and modes in scope; mass scaling off by default.

**21:20 · GPU acceleration design revised after a survey of industry practice** → [docs/gpu-acceleration-design.md](gpu-acceleration-design.md#industry-practice)
- Five changes: co-rotational beam-columns instead of springs (trusses as their special case); mass scaling as a setting that reports what it adds; "Check on CPU" with GPU results marked interactive; modal analysis beside statics; a real-time target of 10⁴–10⁵ elements, since subdividing members shrinks the explicit step in proportion. One more decision: mass scaling's default.
- Sources: [CSiBridge](https://www.csiamerica.com/products/csibridge); [GPU in structural analysis, a review](https://par.nsf.gov/servlets/purl/10450339); [OpenSees cuDSS solver](https://openseesmatlab.readthedocs.io/en/latest/getting_started/extensions/cudss_solver/); [Caltrans bridge modelling](https://dot.ca.gov/-/media/dot-media/programs/research-innovation-system-information/documents/f0016529-ca15-2582-finalreport.pdf); [SkyCiv](https://skyciv.com/structural-software/fea-software/); [Ansys GPU requirements](https://ansyshelp.ansys.com/public/views/secured/corp/v252/en/installation/win_gpureqt.html); [LS-DYNA precision builds](https://wiki.anl.gov/tracc/LS-DYNA); [LS-DYNA explicit and GPU](https://innovationspace.ansys.com/forum/forums/topic/gpu-acceleration-5/); [Abaqus 2026 FD01 explicit on GPU](https://www.linkedin.com/posts/ross-mclendon-29780b1_a-historic-day-for-abaqus-today-with-activity-7420581994268524544-thfY); [Radioss and GPU](https://community.altair.com/discussion/14845/running-radioss-with-gpu); [GPU explicit for RC buildings](https://academic.oup.com/jcde/article/13/1/141/8340365); [Ansys explicit time step](https://ansyshelp.ansys.com/public/Views/Secured/corp/v242/en/exd_ag/exp_dyn_theory_time_int.html); [mass scaling analysis](https://arxiv.org/html/2410.23816v2); [beam critical steps](https://link.springer.com/article/10.1007/s00466-025-02611-7); [GPU PBD by graph colouring](https://arxiv.org/html/2511.23131v1); [Ansys Discovery](https://www.ansys.com/products/3d-design/ansys-discovery/capabilities).

**21:05 · GPU acceleration design** → [docs/gpu-acceleration-design.md](gpu-acceleration-design.md)
- After measuring both cases: GPU acceleration is not worth it for the mechanism simulator (small, sequential, needs 64-bit), but is for large elastic structures (12× one CPU thread at 9,000 bars, 25× at 3.6 million, on the M2 in Chromium). The design adds a structure engine with interchangeable CPU and GPU backends, WebGPU code only in `src/gpu/`, and a GPU acceleration setting (Auto, On, Off) in the Simulation block. Decisions are listed at its end.

**20:40 · Even frames in Safari** (`app/FrameClock.ts`) — see *Bugs resolved*.
- The frame loop takes each frame's time from a frame clock locked to the display's refresh period instead of the timestamp's gap. Tests: 222 (the clock under jittery, rounded stamps, a skipped frame, 120 Hz, a stall, a minute without drift).

**20:30 · The lever dock slides away too**
- Down off the bottom edge, with a learned delay like the side bar's. `autoHide` now leaves alone a panel its owner hides (the dock with no levers): no tab meanwhile, and out again when it reappears. A smoke test covers it.

**20:05 · Panels learn when to slide away** (`ui/hideTiming.ts`)
- The side bar, the equations panel and the inspector choose their delay from how long this user stays away after leaving them: the wait with the least expected cost, where a panel in the way costs a little all the time and coming back to a hidden one costs 5 s' worth, over the last 60 away times (recent ones weighted most). 3 s until it has 8 to go on; 1.5–12 s (the inspector at least 3 s). The message and status bars keep 3 s.
- `autoHide` delegates the timing to a `HideTiming` (fixed or adaptive) and only reports leaving and real returns (a pointer passing over, or flung at the edge, does not count). Tests: 216, and a smoke test of the side bar learning.

**19:35 · Smooth running: no garbage in the hot paths, frames drawn at their own time** — see *Bugs resolved*.
- The birds, the WebGL painter's shapes, the integrators and the motors' torque make no garbage per frame or step; drawing uses `Simulator.drawnState`; Play reuses a current derivation. The console's `linkageLab.drawn` gives the joints as drawn. Tests: 206.

**18:10 · Refactoring, phases 0 to 6** → [docs/refactoring-proposal.md](refactoring-proposal.md#status), [docs/code-structure.md](code-structure.md)
- `main.ts` went from 6,478 lines to 738: it now only makes the objects and connects them. The code is in classes with one job each, in `app/` (document, run, equations, record, view, selection, frame loop), `tools/` (a class per tool and the input routing), `panels/` (inspector sections, graphs, side-panel blocks, lever dock, status bar, gallery, right-click list), `render/` (a renderer per kind of part), `background/` and `audio/`.
- The simulator's forces are classes of their own (`mechanics/simulate/`), and `render.ts`'s module-level state became a `RenderContext` passed down.
- A browser smoke test (`npm run test:e2e`, Playwright) now opens every example and works the main features on the built page: 46 tests. Unit tests: 205.
- Behaviour is unchanged: see *Key findings*. Phase 7 (splitting `deriveSteps`) is left open.

**18:05 · Refactoring proposal** → [docs/refactoring-proposal.md](refactoring-proposal.md)
- A phased plan to split `main.ts` (6,478 lines, 228 module-level variables) and the other large modules into classes with one job each: app state, tools, panels, part kinds, rendering, the simulator's force elements and the derivation's contributions. Not started.

**17:52 · Inspector values in engineering units, at a steady width** (`dd7068f`) — see *Bugs resolved*.
- Each value takes the SI prefix (µ to T) that leaves one to three figures before the point, with three decimals, and its unit follows the value. Momentum and angular momentum are now in N·s and N·m·s, so they can take a prefix. Units that can't (°, °/s, rpm) give up decimals instead.
- The numbers and units sit in fixed columns, aligned in every row. The inspector is 300 px wide; the lever dock, status bar and graph panel follow its width (`--inspector-w`). Tests: 205.

**17:47 · Every code change comes with a journal entry and a documentation update**
- Set as a rule in the [introduction](introduction.md#keeping-the-documentation-current).

**17:39 · Joined-body hatching for propellers: fixed** (`a24cd85`) — see *Bugs resolved*.
- A propeller and its motor are hatched as one body, over its motor box, hub and blades, and only when joined to something else. Tests: 198.

**17:36 · Contact figures in the docs corrected** (`c26ce83`) — see *Bugs resolved*.

**17:11 · This journal** — then reorganised newest first, with *Key findings* and *Bugs resolved*.

**16:59 · Adding images in Safari: fixed** (`3f9ecf5`)
- File inputs are put on the page while the file picker is open. This covers Add image… and loading or importing designs.

**16:26 · WebGL background** (`cb352e2`)
- The background moved to its own WebGL 2 canvas: textures uploaded once, lighting in the shader, instanced rain, hail and snow, batched shapes, and one framebuffer.
- Tiles are now sized to the screen. A 2D fallback uses the same description of each frame (`?no-webgl` to try it).

**16:03 · Themed interface, one ink, hatching for joined bodies** (`4409d8d`)
- Every panel, button, input and menu follows the blueprint or pencil style, and no colour hints remain anywhere.
- Hovering a part hatches all bodies joined to it with "\" lines.
- Graphs and gallery previews are drawn in the style too.

**13:05 · Blueprint and pencil drawing styles** (`89720e7`)
- The machine, its dimensions and labels are drawn as a blueprint (on the Blueprint background) or in pencil (on Graph paper or plain).
- Beam colours change to blue→white or grey→black.

**12:52 · Background sounds** (`8484d2c`)
- Birdsong, crickets, owls, a stream and city traffic, following the time of day and hushed by the weather.

**12:47 · Snow** (`aa3ffe4`)
- Swaying flakes, and snow that settles on the scenery and later melts.

**12:43 · Manual weather trigger** (`2f2a6bd`)
- Start any weather now for a set time or until stopped, or strike lightning.

**12:30 · Weather** (`28105fb`)
- Clear, cloudy, rain, storm, thunderstorm (lightning and thunder) and hail, in spells of random length that ease in and out, with sound.

**12:23 · Mountain snow caps aligned with their peaks** (`a7e0cff`)

**12:15 · Layers drawn strictly by distance** (`b39ce52`)

**12:06 · Animated backgrounds** (`b934419`)
- A day/night sky cycle with sun, moon, stars and shooting stars, lit city windows, and birds flocking by the boids rules.

**11:59 · Backgrounds in their own space** (`e0ebeae`)
- They zoom with the view, each layer according to its distance.

**11:49 · Custom background editor with depth** (`ab75fd1`)
- Image layers at a distance z move by 1/z as you pan: parallax.

**11:39 · Backgrounds** (`15ddc6b`)
- Scenes (sky, city, night, sunset, mountains, blueprint, graph paper) and your own images, saved with the project.

**11:32 · Pull arrow matches the free-body diagram** (`ad3f4eb`)

**11:29 · Pulling parts while paused, restored** (`b860102`)

**11:23 · Choice of integrator and step** (`deb5f7b`)
- Euler through RK4, symplectic Euler, velocity Verlet, and adaptive Dormand–Prince RK45.

**11:03 · "My projects" in the gallery** (`e7e8ec7`)
- Projects saved in the browser, with editable names and descriptions. Any item's design can be imported on its own.

**10:57 · Gallery fixes for Safari, and a labels checkbox** (`87066ed`)

**10:50 · Gallery** (`f3429e7`)
- Example cards with a movable preview and descriptions, and a warning before replacing unsaved work.

**10:43 · Save and load** (`a531357`)
- Designs: save, load, and import (placed like a duplicate). Projects: everything, settings included.

**10:38 · Select is the default tool** (`5410287`)

**10:26 · Auto-hiding panels** (`cb47fc7`), **10:31 · for every panel, with a message system** (`45886a2`)
- Panels slide away after 3 s and come back near their edge. Every message goes through one message system, which brings the message bar back for each new message.

**10:20 · Side bar as collapsible floating blocks** (`9d4ad24`)

**10:10 · Context lists in the palette** (`8168d9b`)
- Right-clicking a part lists its own options first. These differ while editing and while running.

**10:02 · Edit options in place** (`7ddad72`)
- Checkboxes, sliders and number boxes work inside the palette, and checkboxes keep it open.

**09:55 · Right-click command palette** (`630f276`)
- A search list of every option, with the search box focused. Right-drag still pans.

**09:46 · Graphs load only what is in view** (`a58a221`)

### Thursday 27 November: editing, measurement and beam analysis

**23:16 · Bridge freeze on start: fixed** — see *Bugs resolved*.

**23:09 · Tower Bridge example** (`ac08211`)
- A 1:25 bascule bridge raised by motors under PID control, set up to show the beam analysis.

**22:54 · Deflection drawing** (`77291f9`)
- Euler–Bernoulli EI·w″ = M, integrated exactly, with E and I set by the user.

**22:19 · Bars break past a bending threshold** (`05a528b`)
- A bar splits at each local maximum of |M| over the threshold, and the motion carries on.

**22:12 · Colour scale set by Now, Run peak or Set** (`8f35877`), **22:09 · on a shared scale** (`c40c017`), **22:05 · colour all beams by N, V or M** (`3f284bd`)

**22:01 · Inertia check** (`3516457`)
- Confirmed the distributed inertial load μ·a(x) is included, with two exact-answer tests.

**21:50 · Beam internal forces: axial force N, shear V, bending moment M** (`2d0563d`)
- Computed along a bar by d'Alembert cuts, with the bar coloured green → yellow → red by size.

**21:41 · Full free-body diagram** (`b74aeda`)
- Weight, drag, friction, contact, spring, motor and pull forces, each drawn where it acts.

**21:27 · Joint forces** (`7f7da03`), after **21:22 · research into constraint forces**
- Reconstructed by inverse dynamics. Tests: 149.

**21:11 · Phase plots in 2D and 3D** (`9389a96`)

**21:05 · Constraint error graph, and dragging the time axis** (`7372233`)

**21:00 · Energy graphs from the status bar** (`321b964`)

**20:55 · Scrolling graphs with zoomable axes** (`e60ae88`)

**20:46 · Measurement inspector and live graphs** (`9f6bdf7`)
- A selected part shows its position, angle, rates, momentum, angular momentum and energies, and each quantity opens a graph.

**20:35 · Draggable dimensions** (`a71832a`), after **20:28 · Dimension tool** (`157f48c`)
- CAD-style dimension lines for bar lengths, radii and joint positions.

**20:16 · Blender-style number boxes** (`075c771`)
- Press and drag sideways to change a value; Alt/Option gives finer steps and Shift coarser.

**19:58 · Continuous dragging with a 0.3 cm dead zone, and Alt/Option grid mode** (`6f133ac`)

**19:49 · Repeated clicks cycle through stacked parts** (`da7baab`)

**19:42 · Initial state set through the equations of motion** (`a2bcf3c`), after **19:24 · Initial state tool** (`d61fcd5`)
- A spring pulls the chosen part, integrated with RK4. Only the coordinates tied to it move; everything else is held still.

**19:14 · Fixed angle removed** (`b5b967c`)
- Join bodies replaces it, and old designs convert their fixed angles to joins.

**19:07 · Duplicate with Ctrl/⌘+D** (`df250e7`)

**00:46 · PID pushing direction: Auto, Forward, Reverse** (`7e4d59e`), after **00:43 · why "its motor cannot move this quantity"**

**00:05 · PID controllers** (`fed67de`)
- A PID on a motor measures a chosen quantity through a sensor with a flashing light, and a lever can set its target. Tests: 134.

### Wednesday 26 November: contact, motors and controllers

**23:47 · Sound effects** (`dcd1d65`)
- All synthesised with Web Audio: editing cues, motor whine, propeller chop, gear teeth, impacts, rolling and wind.

**22:56 · Propellers** (`61475f4`)
- A rigid body with x, y, yaw θ and spin φ. Kinetic energy comes from 3D rigid-body rotation; thrust ∝ ω² and air resistance are generalized forces.

**22:41 · Levers** (`6b162f7`)
- A coloured lever on a motor sets its torque from a dock that scrolls sideways when full.

**22:08 · Wheels** (`26aa8d3`)
- A toothless disk that rolls on the ground. Added the motor car example, which exposed the clockwise motor bug.

**21:25 · Motor as a real body** (`2128750`)
- A housing takes the opposite torque, and it can be joined to other bodies.

**20:56 · Joined bodies as one body in the equations** (`e41ae31`)

**20:53 · Strandbeest legs a quarter turn apart** (`d21b1f9`), after **20:30 · four-legged Strandbeest** (`c4b8f0e`)
- Gears on each crank, linked by coupling rods, with a motor on the last leg.

**20:38 · Editable terrain ground** (`7d94aaa`)

**20:07 · Slider end stops** (`cb59df6`)
- Range limits that the joint collides with, using the contact model.

**19:52 · Pin and slider reworked** (`d4446fa`)
- Pin onto any body or the ground; rails at any angle, on moving bodies too.

**17:09 · Motors on gears** (`f979646`)

**16:49 · Ground contact** (`ff50e75`), after **16:42 · research into collision**
- Tests: 81.

### Tuesday 25 November: joined bodies, selection, the human body

**12:32 · Human hand example (Cerruti et al. 2015)** (`091238d`)
- A whole hand flattened into one plane, 16 degrees of freedom.

**12:20 · Human leg example (O'Connor et al. 1989)** (`c4f6e78`)
- A crossed four-bar knee made of the cruciate ligaments. Added tension-only springs for the joint capsule.

**10:10 · Box selection, copy, cut and paste** (`b1ecfe1`)

**10:04 · Pull arrow direction** (`44e9349`)

**09:23 · Joined bodies share a colour** (`b612b8b`)

**08:47 · Join bodies** (`b8b39a0`)
- Weld any two bars, racks or gears into one rigid body. Tests: 65.

### Monday 24 November: foundations

**23:54 · "How to run" in the README** (`acd045c`)
- Clone, then open `dist/index.html`. The built page is committed.

**23:39 · Fixed-angle constraint** (`ebfeb33`) — later replaced by Join bodies.

**23:28 · Trapezoid (Ackermann) steering example** (`def6d45`)

**22:37 · Path trail for the selected joint** (`ba96d47`)

**17:52 · Progress bar for the equations** (`befc5b9`)

**17:40 · Show labels option** (`b476f80`)

**17:13 · Ring chain of 30 links** (`9ed6cdf`)

**16:55 · Racks** (`5a559c8`)
- A toothed bar whose gear rolls without slipping, turning rotation into sliding. Tests: 55.

**15:07–15:10 · First commits, licence and README** (`a7fef88`, `2ad4dd5`, `4bbdf93`, `1147fa9`)
- Installation guide, how to use the app, and the clone URL.

**14:52 · Mass and Lock gear tools**

**14:44 · Friction and heating**
- Rayleigh dissipation on joints, rails and gear teeth; the heat makes joints glow and cool by Newton's law of cooling. Tests: 48.

**14:35 · Famous examples with gears, springs and bars**
- Watt's sun-and-planet gear, an oil-well pump jack, a four-stroke engine, and more.

**14:24 · Gears as rigid bodies**, after **14:15 · gears**
- Disks with mass and inertia that bars attach to; meshing imposes the rotation ratio. Tests: 38.

**14:06 · Strandbeest leg as the default design**
- Theo Jansen's linkage from his 13 "holy numbers".

**13:57 · Springs**
- ½k(ℓ − ℓ₀)² in the potential energy, with no constraint. Tests: 28.

**12:42 · Opens without a server**: the single-file build.

**12:22 · The web app: Linkage Lab**
- Draw bars and constrain joints; Lagrange's equations are derived and shown live; RK4 at 1 ms; drag parts to pull them.

**11:26 · Formal report** → [docs/eom-automation-report.md](eom-automation-report.md)

**11:24 · Research: automating the equations of motion**

---

## Decisions that recur

- **Equations are derived, not hand-written.** Every component adds terms to the Lagrangian, a constraint, or a generalized force, so springs, gears, motors, propellers and contact combine freely.
- **Coordinates over constraints, where possible.** Joined bodies share one set of coordinates, and joint forces are recovered afterwards by inverse dynamics.
- **Stability over stiffness.** Contact stiffness scales with mass, and motors soften when too stiff for the step, so the fixed-step integrators stay stable.
- **One file to open.** `dist/index.html` is self-contained and committed, so the project runs straight from a clone.
- **Checked in a real browser.** Each change was tried in headless Chrome, and from 28 Nov also in WebKit, with screenshots and timings, alongside the unit tests.
- **Saved files stay compatible.** Old designs and projects are brought up to date when they load. For example, fixed angles become joins, and old background images become custom layers.
