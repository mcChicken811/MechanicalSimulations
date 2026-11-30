# Training a controller and putting it on a chip

Linkage Lab can train a neural network to control a mechanism, then run that network on a chip in the app. You describe the training in the browser: what the controller senses, what it drives, and what counts as doing well. A Python program on your computer runs the training on the app's own physics. The trained network, called a **policy**, then goes on the chip and drives the mechanism through the same wires.

This guide takes you from a wired chip to a trained policy driving it. The example throughout is **Pendulum to swing up, with a chip for training** (in the gallery, under Basics). Its motor is too weak to lift the pendulum straight up (1 N·m, where holding it out sideways takes 2.6 N·m), so the controller has to learn to swing it up.

Contents: [How it works](#how-it-works) · [Setting up](#setting-up) · [Preparing the mechanism](#preparing-the-mechanism) · [Training from the app](#training-from-the-app) · [Describing the training](#describing-the-training) · [Training from the command line](#training-from-the-command-line) · [Following and looking back](#following-and-looking-back) · [Putting the policy on the chip](#putting-the-policy-on-the-chip) · [When it does not learn](#when-it-does-not-learn) · [Reference](#reference)

---

## How it works

Training is reinforcement learning: the controller learns by trial and error.

- **An episode** is one attempt: the mechanism starts, the controller drives it for a few seconds, and the episode ends.
- **At each tick of the chip,** the network gets the chip's readings (its **observations**) and gives the chip's commands (its **actions**), such as a motor's torque.
- **The reward** scores each tick: positive for what you want (the pendulum high), negative for what you don't (wasted torque). The network learns to make the total over an episode as large as it can.
- **Many episodes run at once,** in several copies of the mechanism (**environments**), for hundreds of thousands of ticks in all. Every so often, training pauses to **evaluate** the network on a few episodes without randomness, and saves it as a **checkpoint**. The best one so far is kept as `best`.

The simulation is the app's own physics, run outside the browser: the **Node engine** (the app's TypeScript, headless) or the **C++ engine** (the same physics ported, faster). So the mechanism behaves in training exactly as it does in the app, and the policy meets the same machine when you put it on the chip.

```mermaid
flowchart LR
  wire["the app: wire a chip"] --> spec["describe the training<br/>(the spec editor, or a spec file)"]
  spec -- "spec + package" --> train["Python trains<br/>(linkage-lab serve or train;<br/>Node or C++ engine)"]
  train -- "checkpoints, episodes, curve" --> back["the app: replay episodes,<br/>the policy drives the chip"]
```

How the pieces are built: [code-structure.md](code-structure.md#training-one-run).

## Setting up

You need Python 3.11 or newer and Node.js 22 or newer, and the repository. Install the Python package with the server and ONNX extras, from the repository's top folder:

```bash
python3 -m venv python/.venv
python/.venv/bin/pip install -e "python[server,onnx]"
```

This installs PyTorch and Stable-Baselines3, which do the learning. The Node engine runs the built app (`web/dist/headless.mjs`): run `npm run build` in `web/` if you have changed the app.

**The C++ engine (optional, faster):** with CMake and a C++20 compiler installed,

```bash
python/.venv/bin/pip install nanobind scikit-build-core
python/.venv/bin/pip install --no-build-isolation -e cpp
```

It runs everything the app simulates (ground contact, slider end stops, propellers, friction, every integrator), 1.1 to 1.8 times as fast as the Node engine per thread, and runs environments in threads: 3 to 6 times as fast with four.

## Preparing the mechanism

The controller works through a chip, so the mechanism needs one, wired:

- **What it senses:** run a wire from the chip to each part it should see. Each wire gives the chip that part's position, angle and velocities. A wire to a motor also gives the motor's turn, rate and torque.
- **What it drives:** run a wire to each motor (it then sets the torque) or PID controller (it then sets the target).
- **The chip's rate** (in its inspector) is how often the controller acts: 50 Hz in the example. The policy will expect the same rate on the chip later.

[Writing chip programs](chip-programs-guide.md#the-chips-topics) lists what each wire carries.

Leave the chip without a program. A program written for it is not used in training: the network being trained takes its place.

## Training from the app

This is the easiest way: you describe, start and watch training without leaving the app.

1. **Start the training server** from the repository's `python/` folder:
   ```bash
   cd python
   .venv/bin/linkage-lab serve
   ```
   It opens the app in your browser, served from your own computer. The page's address carries a token, so only this computer, with that address, can use the server. Runs are kept in `python/runs/`.
2. **Open the mechanism:** for the example, open **Pendulum to swing up, with a chip for training** from the gallery.
3. **Describe the training:** in the side panel, open the **Training** block and press **Start training…**. The spec editor opens for the drawing's chip, filled in to start from (see [Describing the training](#describing-the-training)). For the example, load `python/examples/swing_up_balance.json` with **Load spec…** (see [The example's two specs](#the-examples-two-specs)).
4. **Start:** press **Start training**. The drawing, with the Simulation block's settings (integrator, step, gravity, drag, friction), is sent to the server with the description.
5. **Watch:** the Training panel shows the learning curve growing, and recorded episodes and checkpoints as they are written (see [Following and looking back](#following-and-looking-back)).

Training goes on if you close the page. Open the app from the server again and press **Runs** to find it. A run belongs to the project it was started from (the gallery project open then, or none): **Runs** lists the open project's runs, or, with none open, those started with none; tick **every project's** to list them all, with whose each is. One run trains at a time; others you start wait their turn.

The balancing spec trains in about 2 minutes on a laptop (60,000 steps with SAC, the C++ engine in four threads), and its policy swings the pendulum up in 2.2 to 2.9 seconds and holds it upright.

### The example's two specs

| | `swing_up.json` | `swing_up_balance.json` |
|---|---|---|
| What it learns | to swing up: about 40 % of each episode near the top, never settling | to swing up in 2.2 to 2.9 s and hold it upright (within 1 cm, over the last 2 s) |
| Algorithm | PPO, 300,000 steps (about 30 s) | SAC, 60,000 steps (about 2 minutes) |
| Reward | the height | the height; the turn rate squared, only near the top (−0.02 × ω² while y > 0.2 m), so staying still up there pays; the torque squared (−0.05) |
| Episode | 6 s | 8 s, so holding is worth more than one more swing |

Why the first never balances: its reward is the height alone, so a pendulum going round and round scores almost as well as one held at the top, and PPO settles for that. Rewarding stillness near the top (not everywhere, or it would never swing up) makes holding the best answer. SAC learns this kind of smooth control from far fewer steps than PPO. With several environments it takes one learning step per call by default, so `gradient_steps` is set to the number of environments (4) to learn from every transition. All three seeds tried learned it by 40,000 steps.

## Describing the training

The spec editor has one section per part of the description. Its spec belongs to the project open: it is saved in the project (in the gallery and in its file), comes back when the project is opened, and is kept in the browser over a reload. Opening an example or another project replaces it with that one's (an example's, or a project without one, gets a spec made for its chip). **Save spec…** writes it to a file, **Load spec…** fills the form from one (what the file leaves out is filled in as for a new spec), and **Start over** goes back to a spec made for the chip.

### It observes

Tick the fields of the chip's readings the network sees, such as `bar_1/state` x, y and ω. All are ticked to start.

- **Give it what it needs to decide.** To swing a pendulum up, the network needs its angle and its turn rate.
- **Prefer readings that mean the same thing every time.** A part's angle counts whole turns: after the pendulum has gone round once, upright reads 2π more than it did. The example observes the sensed point's x and y instead (its wire senses the bar halfway along), which are the same wherever the bar has been.
- **Fewer is faster to learn,** but leaving out something the task depends on makes it impossible.

### It commands

Tick the motors and PID controllers the network drives, each with its range: the lowest and highest command it may give, in the command's unit (N·m for a motor's torque, the sensed quantity's unit for a PID target). A motor's range starts at its rated torque either way.

### Reward, each step

Add terms, each a weight times a value, added up at each tick:

- **A value:** a field the chip reads, or any quantity of any part, even one the chip does not sense. Use it as it is, squared, as its distance from a target (squared or not), or, for an angle, as the cosine of its difference from a target.
- **The effort:** a command squared. Give it a small negative weight to discourage wasting torque.
- **An energy:** kinetic T, potential V, or their total.
- **An event:** counted once, when a wire snaps or the solver fails. A negative weight penalises it.
- **An expression of your own,** written as JSON (see [Reward expressions](#reward-expressions)).

The example's reward is the sensed point's height over its distance from the pivot, `+1 × y / 0.3`: from −1 hanging to +1 upright. It also has a small cost on torque, `−0.05 × torque²`.

### An episode ends when

Its time is up, or the solver fails, or one of your endings holds: a value (or its size) goes above or below a limit, an event happens, or an expression is true. End episodes that have clearly failed (a part fallen over, a wire snapped), so training does not spend time on them.

### Episodes

- **Length:** in seconds of simulated time. Long enough to finish the task, and no longer: 6 s in the example.
- **Start moving:** tick a coordinate to start each episode with it moving at a rate drawn from a range. A controller trained from varied starts copes with more. The example starts the pendulum turning at −1 to +1 rad/s.

### Engine

**Node** (the app's own physics) or **C++** (faster; see [Setting up](#setting-up) for what it does not run yet). Both agree to within 10⁻⁹ over 2 s, except on chaotic mechanisms, where any difference grows.

### Vary the mechanism, each episode

Tick parameters (masses, lengths, stiffnesses, gravity) to draw each episode's value from a range, ±20 % to start. Parameters are named as in the equations panel's parameter list. A controller trained on varied mechanisms is less tied to the exact one, which helps when the mechanism or its settings change later. The example varies the mass on the pendulum's end (joint B), `mp1`, from 0.15 to 0.25 kg (0.2 kg as drawn).

### How it learns

- **Algorithm:**
  - **PPO** is steady and works well with many environments; start with it.
  - **SAC** often learns from fewer steps on smooth control tasks, but each step costs more.
- **Steps:** the total number of chip ticks trained, over all environments. 300,000 is about 1,000 six-second episodes at 50 Hz.
- **Learning rate, discount γ and the batch settings** are passed to Stable-Baselines3. The defaults suit most tasks. Discount γ sets how far ahead the controller plans: 0.98 looks about 50 ticks (1 s at 50 Hz) ahead.
- **Network:** its hidden layers' sizes (64 and 64 to start) and activation (tanh or ReLU). Small networks are enough for most mechanisms, and run fastest on the chip.
- **Environments:** copies of the mechanism run at once (8 to start). **Seed:** the same seed and spec give the same run.
- **Evaluations:** how often to evaluate and checkpoint (every 50,000 steps in the example), and with how many episodes.
- **Recording:** every Nth training episode can be recorded too, to replay (0: evaluations only).

## Training from the command line

Without the server, or on another computer:

1. **Export the mechanism:** in the app, **Save & load → Export package** writes the design and its settings as a `.llpkg` file. Or from the command line: a saved project is packaged with the Simulation block's settings it was saved with (gravity, air drag, integrator, step, tolerance, friction), and a design or example with the app's defaults. `--integrator`, `--step`, `--tolerance`, `--damping`, `--gravity` and `--friction on|off` override them:
   ```bash
   cd python
   .venv/bin/linkage-lab examples                      # the examples' names
   .venv/bin/linkage-lab export --example "Pendulum to swing up" swing.llpkg
   .venv/bin/linkage-lab export my-project.json mine.llpkg --friction on
   ```
2. **Save the spec:** describe it in the spec editor (**New training…** in the Training block) and press **Save spec…**, or write the JSON yourself (see [The spec file](#the-spec-file)).
3. **Train:**
   ```bash
   .venv/bin/linkage-lab train examples/swing_up_balance.json swing.llpkg --engine cpp --workers 4
   ```
   - `--workers`: Node processes to spread the environments over (with `--engine cpp`, threads).
   - `--engine node|cpp`: overrides the spec's engine.
   - `--steps`, `--envs`: override the spec's.
   - `--out`: the run folder (default `runs/<package>-<time>`).

The spec is checked against the package before anything runs. A field the chip does not read, a part that does not exist or an unknown operator is refused, saying where.

## Following and looking back

The **Training panel** shows a run: its chip, algorithm, steps and best evaluation, what it observes and commands, and three more things:

- **The learning curve:** the recent training episodes' return by step, and each evaluation as a dot. It rises as the controller improves.
- **Recorded episodes:** each with its step, return, length and why it ended.
  - **Replay** plays one on the drawing, on the run's own design (Undo brings your drawing back). Pause and click a part to measure it: graphs, phase plots, joint forces and beam diagrams all work on a replay, as on a run in the app.
  - **Check** is described under [Putting the policy on the chip](#putting-the-policy-on-the-chip).
- **Checkpoints:** **best** and one per evaluation step.

While a run trains on the server, **Pause**, **Resume** and **Stop** control it. A stopped run still saves its last policy. **Reload** reads a run that is still training again.

**A finished run is a folder,** readable without the server: **Open folder** (or **Open zip**, for a zip of one) in the Training block opens it on any computer.

## Putting the policy on the chip

**From the Training panel:** click a checkpoint (**best**, or a step) to put that policy on the chip it was trained for.

- If the drawing has that chip, with the topics the policy observes and commands, the policy goes on it.
- If not, the run's own design is opened in its place (Undo brings your drawing back).

Press **Play** and the network drives the mechanism. The chip's inspector shows the policy: its algorithm, steps trained, evaluation return, and what it commands.

**From files:** in a chip's inspector, **Load policy files…** takes a checkpoint's two files, `NAME.json` and `NAME.npz` from the run folder's `checkpoints/` (choose both together). This puts the policy on that chip, in the drawing you have, for example a copy of the mechanism you have changed.

- **The chip must fit.** It must read every topic and field the policy observes, and publish every topic it commands. If it does not, the app says what is missing and leaves the chip as it was.
- **The rate should match.** If the chip's rate differs from the rate the policy was trained at, the app warns you. The policy still runs, but it was not trained for that rate.
- **It is saved with the design.** The policy's files are kept in the drawing, the project file and the gallery, like a program's. **Remove** takes it off the chip.

The policy runs in the app itself, at the chip's rate, with no download and no Python.

**Check in browser:** an evaluation episode's **Check** runs that step's policy in the app, from the episode's recorded start (its state, and the parameters it was varied to), and reports how far the two runs part. With the training engine running the app's own physics, they part only by the policy's arithmetic (float32 in training, float64 in the app): about 5 × 10⁻⁶ rad over 6 s for the example. A large difference means the app and the training saw different mechanisms.

**Elsewhere:** each checkpoint is also saved as `NAME.onnx`, the whole computation from the chip's readings in SI units to its commands in theirs, for other tools such as ONNX Runtime in a ROS 2 node. `NAME.json` says which readings, in which order, and which commands with their ranges.

## When it does not learn

| What you see | What to try |
|---|---|
| The learning curve stays flat | The reward may not tell good from bad early on: reward progress (height), not only success (upright). Check the network observes what the task needs. |
| It learns, then gets worse | Lower the learning rate; evaluate more often and use **best** rather than the last checkpoint. |
| It learns a trick, not the task | Replay its episodes to see what it does. The reward pays for something you did not mean: add a cost, or end such episodes. |
| It shakes the motor back and forth | Add or raise the effort cost (a command squared, with a negative weight). |
| It works in training but not from other starts | Start episodes moving over a wider range, and vary the mechanism. |
| It is slow | More environments with more `--workers`; the C++ engine; a shorter episode; fewer observations. |
| The run is refused | The message says what is wrong in the spec or the package. |
| The policy will not go on a chip | The chip's wires differ from those it was trained with: the message names the topic or field missing. Wire the chip as it was, or train again for the new wiring. |

## Reference

### The spec file

The spec editor writes this JSON, and `linkage-lab train` reads it. The example's, `python/examples/swing_up.json`:

```json
{
  "version": 1,
  "chip": 0,
  "observations": [{ "topic": "bar_1/state", "fields": ["x", "y", "omega"] }],
  "actions": [{ "topic": "motor_g1/command", "low": -1.0, "high": 1.0 }],
  "reward": [
    { "weight": 1.0, "expr": ["div", ["obs", "bar_1/state", "y"], 0.3] },
    { "weight": -0.05, "expr": ["square", ["action", 0]] }
  ],
  "termination": [],
  "episode": { "seconds": 6, "start": { "rates": { "th0": [-1.0, 1.0] } } },
  "randomise": { "mp1": [0.15, 0.25] },
  "algorithm": { "name": "ppo", "steps": 300000, "settings": { "n_steps": 512, "batch_size": 256, "learning_rate": 0.0003, "gamma": 0.98, "gae_lambda": 0.95 } },
  "network": { "layers": [64, 64], "activation": "tanh" },
  "envs": 8,
  "seed": 1,
  "record": { "episodes": { "every": 0 }, "frameStride": 1, "precision": "float32" },
  "evaluation": { "every": 50000, "episodes": 2 }
}
```

| Key | What it is |
|---|---|
| `chip` | The chip's index (0 for C1). |
| `observations` | Topics the chip reads, with the fields observed, in order. |
| `actions` | Topics the chip publishes, each with `low` and `high` in its unit. |
| `reward` | Terms: `{ "weight", "expr" }` each tick, or `{ "weight", "on": "wire-snapped" \| "failed" }` once. |
| `termination` | Endings: `{ "when": expr }` (true above 0.5) or `{ "on": event }`. The solver failing always ends an episode. |
| `episode` | `seconds`, and `start.rates`: coordinates (as in the equations panel) to start moving, each with a range of rates. |
| `randomise` | Parameters (as in the equations panel), each with a range to draw from each episode. |
| `algorithm` | `name` (`ppo` or `sac`), `steps`, and `settings` passed to Stable-Baselines3. |
| `network` | `layers` (hidden sizes) and `activation` (`tanh` or `relu`). |
| `engine` | `node` (default) or `cpp`. |
| `envs`, `seed` | Environments run at once; the random seed. |
| `record` | `episodes.every` (record every Nth training episode; 0 for none), `frameStride` (every Nth tick), `precision`. |
| `evaluation` | `every` (steps between evaluations and checkpoints) and `episodes` (how many each time). |

### Reward expressions

An expression is a number, or a list: `[operator, operand, …]`. It is evaluated at each tick.

| | Operators |
|---|---|
| Values | `["obs", topic, field]` what the chip reads · `["action", i or topic]` the command given, in its unit · `["q", part, quantity]` any part's x, y, angle, vx, vy, omega or spin (SI units; parts named as the app labels them: `"bar 1"`, `"joint A"`, `"gear g1"`) · `["energy", "T" \| "V" \| "E"]` · `["contacts"]` points touching the ground · `["stretch", wire]` a wire's distance over its length (infinite once snapped) · `["time"]` |
| Arithmetic | `add`, `mul` (any number of operands), `sub`, `div`, `neg`, `abs`, `square`, `sqrt`, `exp`, `tanh`, `sin`, `cos`, `min`, `max`, `pow`, `["clamp", x, lo, hi]` |
| Logic (1 true, 0 false) | `gt`, `lt`, `ge`, `le`, `and`, `or`, `not`, `["if", condition, a, b]` |

For example, `["neg", ["square", ["sub", ["q", "bar 1", "angle"], 1.5708]]]` is minus the squared distance of bar 1's angle from 90°. An ending of `["gt", ["abs", ["q", "bar 2", "angle"]], 1.0]` ends the episode once bar 2 tips more than 1 rad either way.

### The run folder

```
runs/<name>/
  run.json             the spec, the package's fingerprint, versions, status, times, the best so far
  package.llpkg        the mechanism, as trained on
  metrics.jsonl        one line per update: steps, returns, losses
  episodes/            recorded episodes (index.json, and one .npz each)
  checkpoints/         policies: best.* and one per evaluation step
    NAME.npz           the network's arrays (for a chip)
    NAME.json          what it observes and commands, its rate, how it was trained
    NAME.onnx          the whole computation, for other tools
```

How training is built, and what is still to come, is in the [training plan](training-plan.md).
