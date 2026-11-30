# Linkage Lab: project description

The full guide to Linkage Lab: what it does, every tool and setting, and how each one works. To install and run it, see the [README](../README.md).

## Overview

**Linkage Lab** is a browser app for building planar mechanisms out of bars, springs, gears and racks. It derives their equations of motion automatically with Lagrangian mechanics and simulates them in real time.

- You draw the mechanism. The app picks generalized coordinates, builds the kinetic and potential energy symbolically, and shows Lagrange's equations, M(q) q̈ = f(q, q̇) + Q + Φ_qᵀλ, as typeset math.
- Closed loops, locked axes, meshing gears, rack-and-pinion pairs and joined bodies become constraints, handled with Lagrange multipliers.
- An optional ground that parts land on, bounce off and slide along, with adjustable restitution and friction.
- Motors that drive gears with a constant torque, or one that falls off with speed like a DC motor.
- The equations are integrated with 4th-order Runge–Kutta (RK4) with a 1 ms step. While it runs, you can drag any part to pull on it.
- Optional joint and gear friction turns energy into heat, which you see as joints glowing.

The examples include a **human leg swing** built from the biomechanics literature:
- **Knee:** O'Connor et al.'s crossed four-bar linkage of the cruciate ligaments (Proc. IMechE H, 1989), with its sagittal ligament and bone-link lengths as tabulated by Hernaiz Alzamora et al. (Eur. J. Anat., 2017).
- **Segments:** Winter's lengths, masses and centres of mass for a 1.75 m, 70 kg adult.
- **Swing:** passive, as in Mochon & McMahon's ballistic walking (J. Biomech., 1980).
- **Extension stop:** the posterior capsule, modelled as a tension-only spring that goes taut at full extension.

The sources and every assumption are listed in the comment above `humanLeg` in `web/src/ui/presets.ts`.

There is also a **whole human hand**, flattened into the plane of the palm as in planar grasping models. All five digits bend at every joint, but within the drawing plane: the fingers curl towards the thumb and the thumb towards the fingers.
- **Bones:** phalanx lengths and widths, and the knuckle positions on the palm, from Cerruti et al. (IEEE ICRA 2015), scaled to a 19 cm hand.
- **Masses:** each phalanx is a cylinder and the palm a block, at Dempster's hand density (the method of Tsakonas et al., 2026).
- **Joint stops:** each joint has a volar plate, a tension-only spring that stops it bending backwards. The wrist's collateral ligaments limit its sideways tilt.
- **Damping:** loading the hand sets the air drag to 2 s⁻¹ to stand in for soft-tissue damping. Other examples set it back to 0.

The sources and every assumption are in the comment above `humanHand`. Bars lighter than 5 g, such as ligaments and the anchor tabs for the volar plates, are drawn thin.

The method behind the equation generation is described in [eom-automation-report.md](eom-automation-report.md). How the project grew, request by request, with its key findings and the bugs resolved, is recorded in [project-journal.md](project-journal.md).

## Using the simulation

The first time you open the app, it shows one leg of Theo Jansen's Strandbeest. After that, it remembers your last design in the browser. Use **Gallery…** to browse other mechanisms and your own saved projects, or **Clear** to start from scratch.

**The gallery.** **Gallery…** opens a panel in the middle of the screen with everything as a card, its drawing above its name: **My projects** first, then the examples (famous mechanisms and basics). A box at the top filters them by name or description.
- **My projects:** projects saved in this browser, each a whole project (the drawing, every setting, the view and the graph panels).
  - **The project open** is marked *open* on its card, and named beside *Save & load* in the side bar (*no project open* if none is). Opening a project, making a new one or saving as a new one makes it the one open. It stays open over a reload of the page.
  - **New project**, the first card, asks for a name and opens an empty drawing as that project: the settings and background stay as they are, the panels in the drawing close (those pinned go back to the side). Unsaved changes are asked about first.
  - **Editing:** a project's name and description can be edited any time in its panel.
  - **Update** saves what is open over it, and goes on with it as the project open. **Delete** removes it, after asking; if it was the one open, none is then.
  - **Room:** they're kept in the browser's storage. If that runs out, a project is kept without the run its graphs show, then not at all; it says which, so export it to a file instead.
- **Saving:** **Ctrl/⌘+S**, or **Save** under *Project* in *Save & load*, saves to the project open. In a program window Ctrl/⌘+S keeps the program's changes instead, as ever; in a number box it takes what is typed first.
  - **With no project open** it asks for a name and saves as a new project. None is open on a first visit, or after opening an example, a project's file or a training run's design, after Undo goes back past the opening of another project, or when the one open has been deleted.
  - **Save as a new project…** in the right-click list makes a copy, and goes on with the copy.
- **Choosing a card** shows it on the right:
  - a bigger drawing (drag with any mouse button to move it, scroll to zoom, double-click to fit; the *Labels* box in its corner shows or hides the names, and is remembered);
  - its name, notes and description, and what it is made of.
- **The buttons:**
  - **Open** (*Open project* for yours) replaces everything: your project with its settings and view, or the example. Double-clicking a card or Enter opens it too.
  - **Import** adds just its drawing to yours: its outline follows the mouse, a click places it, and its settings are left out.
- **Unsaved changes:** if your drawing has changes not saved, opening anything asks first. You can save first (as above), export to a file first, open without saving (Undo can still bring your drawing back until you reload), or cancel. Tick *Don't show this again* to stop the question for this session or for good.
- **What counts as saved:** saving, or opening an example or project, counts as saved, and so does exporting to a file while no project is open; any edit after that counts as a change. This is remembered across reloads.
- **A reload of the page** keeps the drawing with its unsaved changes, and the settings the browser remembers. The rest of the project open comes back as it was saved: gravity, air drag, friction, pull stiffness, speed, follow (and the body followed), the view, and the panels in the drawing, with the graphs' run.

 Examples marked *top view* lie in the horizontal plane, such as the two car steering linkages, so loading one turns gravity off; loading any other example turns it back on.

### Building a mechanism

Pick a tool in the left toolbar (or press its key) and click or drag on the canvas.

**Which tool is in use** shows where you look:
- **The cursors are a set, everywhere:** each cursor is an SVG image the browser shows as its own cursor, one per form in each drawing style, so it follows the mouse exactly. On the drawing, what is in charge picks the form: the drawing's input for what a click would do there (it changes the moment that does: a tool key, Play, a part moving under a still mouse), the chips while Python loads. On the rest of the page the forms follow what is under the mouse: the arrow on panels, the pointing hand on buttons, menus and checkboxes, a text bar in fields and the code editor, a sideways arrow on number boxes (dragged to change them), the graphs' crosshair and axis arrows, an open and closed hand on blocks in the block editor. Only the browser's own parts keep the system's cursors: scroll bars and the corner that resizes a program window.
- **The cursor:** on the drawing, each tool has its own cursor: an arrow with the tool's toolbar icon on a small plate beside it, or a crosshair with it for the tools that draw a part (bar, rack, spring, gear, wheel, propeller), whose first click places a point exactly. Select is the arrow alone. Placing a copy and dragging a dimension keep the system's cursors (copy, move).
- **While it runs or is paused:** an arrow over empty space, an open hand over a part you can pull, a closed hand while pulling it, and a pointing hand over what a click selects (a spring, a chip, a lever or a PID controller). **Replaying** a recorded episode, parts are measured, not pulled, so a part under the mouse shows the pointing hand.
- **Loading Python:** after Play, while the chips' Python programs load (Python itself the first time, a few seconds), the cursor is a turning wheel with *Loading Python script…* beside it, over the panels too; clicks still work. It goes once the programs run. While the app asks whether to run a file's programs, it waits for you, not for loading, so the usual cursors show.
- **Its name:** choosing a tool, by its button, its key, the right-click list or Esc back to Select, shows its name and key beside the cursor. It slides out to the right, follows the mouse for 3 seconds, then slides back left into the cursor. The right-click list's actions that use a tool for one click and go back (hanging a mass, adding a motor) show nothing.
- **Drawing styles:** the cursors (the run's too) and the name take the blueprint and pencil styles: white on blueprint blue, graphite on paper (the cursor's lines gone over twice, its plate and the name's box with uneven corners, the name in handwriting).

**Moving and the grid.** Dragging a selected joint, a group of selected parts or a ground waypoint moves it continuously, following the cursor's travel. A press only becomes a move once the cursor has gone 0.3 cm from where it was pressed, so a click never nudges anything.
- **Grid mode:** hold **Alt** (**Option** on a Mac) to move on the grid instead. A joint lands on a grid point, a group moves by whole grid steps, and a waypoint's height lands on a grid line.
- **Showing the grid:** the grid shows only while Alt / Option is held during something that snaps: a drag, drawing a part, placing a duplicate or a rail's ends. Its spacing follows the zoom, from 1 m down to 1 mm, and snapping uses the spacing you see.
- **Drawing and pasting** work the same way: free by default, snapped to the grid while Alt / Option is held. That covers joints, radii (to half the spacing), a propeller's blade line (to 15° steps), rail ends, and paste and duplicate offsets.

| Tool | Key | How to use it |
|---|:-:|---|
| Select | V | Click a part to edit it in the inspector (bottom right). Where parts overlap, clicking again in the same spot steps through everything there, from the top down, then wraps (the hint names what is picked, say "bar 1: 2 of 3 here"). Drag joints to reshape the mechanism. Drag on empty space to draw a selection box. |
| Dimension | U | Click a bar, rack or spring to show its length, a gear, wheel or propeller for its radius, or a joint for its position (x, y). Click it again to hide it. |
| Initial state | I | Click a part, then pick one of its coordinates (or a rate) from the list beside the mouse. Move the mouse to set it, with everything else following, and click to settle. Esc cancels. |
| Draw bar | B | Drag, or click twice. Start or end on an existing joint to pin bars together. |
| Draw rack | K | Drag to draw a rack, a toothed bar. If it passes along a gear, it snaps tangent and meshes with it. Put its joints on rails (Slider, X) to make it slide. |
| Draw spring | S | Drag between joints. An end in empty space is anchored to the ground. Set the stiffness and rest length in the inspector, and tick **Tension only** for a cable, ligament or tendon that goes slack when short. |
| Gears | G | Click a centre, then drag out the radius. If the gear touches another gear or a rack, it snaps into mesh with it. |
| Propeller | P | Click the centre, then the edge of a blade. The blades spin out of the page about an axis square to that line, and push along it. In empty space it's a free body; start on a joint to mount it there. |
| Wheel | W | Click a centre, then drag out the radius. A wheel is a gear without teeth: it meshes with nothing, but rolls on the ground. Start on a joint to mount it there; in empty space its axle is free, so it drops and rolls. |
| Pin | F | Click a joint, then click a bar, rack or gear to pin the joint onto it, or empty space to pin it to the ground. |
| Slider | X | Click a joint, then the body its rail is on (or empty space for a ground rail), then click to set the rail's direction. Then click where the rail ends on one side and on the other, or press Enter for no ends. |
| Free joint | N | Removes a joint's constraint: a pin, a rail, or a pin on a body. |
| Mass | M | Click a joint to hang a 1 kg mass on it. Click on a gear to pin a weight to it, or in empty space for a free mass. |
| Lock gear | L | Click a gear or wheel to stop it turning (a braked wheel). Click again to unlock it. |
| Lever | E | Click a motor to give it a control lever, worked from the dock at the bottom right. On a gear without a motor, a motor is added too. Click the motor again to remove the lever. |
| PID controller | C | Click a motor to put a PID controller on it, in place of its lever. Then click what it should measure and pick the quantity from the menu. Click the motor again to remove it. |
| Chip | H | Click a bar, rack, gear, wheel, propeller or motor housing to put a chip on it, or empty space to put it on the ground. A chip has no mass and changes nothing in the equations; it is where a program will run (see *Chips and wires*). |
| Wire | T | Click a chip, then what its wire goes to: a motor's housing (the chip drives the motor), a PID controller (the chip sets its target), or a joint, bar, rack, gear, wheel or propeller to sense. The chip stays chosen for more wires; Esc lets it go. |
| Motor | O | Click a gear or wheel to put a motor on it. Click again to remove it. Set its torque and no-load speed in the gear's inspector. |
| Join bodies | J | Click two bodies (bars, racks or gears) to make them one rigid body, for example two bars welded into an L-shaped arm. Click the same pair again to separate them. (This replaces the old Fix angle tool: designs saved with fixed angles open with those bars joined.) |
| Delete | D | Click a joint, bar, rack, spring or gear to delete it. |

**Backgrounds.** The *Background* block puts a scene, or a custom background of your own, behind the drawing. Backgrounds are saved in projects (files and the gallery) and remembered in the browser.
- **Depth:** every layer of a background lies at a distance z from you, in units of the drawing's own distance, and moves by 1/z of the view: parallax.
  - At z = 1 a layer moves with the drawing exactly; at z = 2 it moves half as far as the view pans and zooms less; at ∞ it stays put.
  - For a layer placed with the view centred on c₀ at s₀ px/m, a point p of it is drawn at centre + (p − c₀)·s₀·f − (c − c₀)·s/z, with f = (s/s₀)^(1/z), for the view now centred on c at s px/m. That reduces to the drawing's own map at z = 1 and to a fixed place on the screen at ∞.
- **Scenes:** blue sky with clouds, a city skyline, a night sky, a sunset over hills, mountains, a blueprint and graph paper. They are drawn by the app, the same every time, in layers at the distances their parts would be.
  - The sky stays put (∞); clouds are far (14–20); the city's far buildings are at 6 and its near ones at 3; the mountain ranges are at 10, 6 and 4, with a meadow at 2; the sunset's hills are at 9, 5 and 2.5.
  - **Their own space:** each layer at a distance is a tile 1200 × 800 units, placed in the world like an image at that distance. It is centred on the origin, one unit being one pixel at a zoom of 170 px/m. So the scenes zoom with the view as well as pan, each layer by its own distance: zoom out 19× and the near buildings shrink to about 37% and the far ones to about 61%, while the sky stays as it is. They're re-drawn sharper when zoomed in.
  - **Endless:** panning shows the layers slide past each other. They repeat sideways and run on below, so the view never runs out of them.
  - **Strength:** the layers are put together first, near ones hiding what is behind them, and the whole background is then shown at its strength.
  - **Drawing order:** everything is in one list sorted by distance and drawn far to near, so a nearer layer always covers a farther one: the sky with its sun, moon and stars at ∞, the scene's layers, your images, the birds at 5, and the weather (its clouds at 18 and 8, lightning at 13, rain and hail at 7 and 1.6).
    - **Ties:** at the same distance it goes sky, then the scene's layers, the birds, then your images. Among images, the one listed first in the editor is drawn on top, as the editor lists them and picks them when clicked.
    - **Lighting:** each piece of scenery is lit on its own by the time of day, with its windows over that, before it goes in its place, so lit windows never shine through nearer buildings.
- **Custom…** opens the **background editor**, where you build your own over a base scene.
  - **Add image…** (PNG, JPEG, SVG and other picture files) places an image across the middle of the view, at distance 1.
  - On the drawing, drag an image to move it and its corner handle to resize it (its shape is kept).
  - In the panel, set each image's **distance**, or tick **∞** to fix it on the screen. **Fill** makes an image fill the screen (at ∞). ▲ ▼ order images at the same distance, and × or Delete removes one.
  - Changing an image's distance keeps it where it looks now. Right-drag pans as ever, to see the depths at work.
  - **Done** or Esc leaves the editor. **Edit background…** in the block opens it again.
  - **Large pictures** are scaled down to at most 2048 px across, so they fit in the browser and in project files; SVGs are kept as they are. If the images are still too big for the browser to keep between visits, it says so; they stay for now and are saved in projects.
- **Drawing styles:** on the **Blueprint** the machine can be drawn as a blueprint, and on **Graph paper** or **None (plain)** by hand in pencil. **Draw the machine as a blueprint** / **Draw the machine by hand (pencil)** turns it on or off. It's on by default for the blueprint and graph paper and off for plain paper, and the choice is saved with the background.
  - **Everything:** every part, the dimensions, the labels, the force arrows and the selection take the style. The background, grid and scale bar stay as they are.
  - **The page too:** the side bar, inspector, graphs, message bar, status bar, palette, dialogs and gallery (its drawings included) take the style as well.
    - **Blueprint:** blueprint-blue panels with fine white rules and square corners, white text in the condensed face, white buttons for the main actions.
    - **Pencil:** paper panels with pencil outlines and hand-drawn, uneven corners, graphite handwriting, and graphite buttons for the main actions.
    - **Graphs:** drawn in the ink, their lines kept true (no wobble on data).
  - **Blueprint:** dark lines and text become white lines and lettering, and light fills and the white halos behind labels become the blueprint's blue (as it shows at the background's strength). Bodies are a faint white wash, so a bar is a white outline around a pale body. The lettering is a condensed draughting face.
  - **Pencil:** lines become graphite, light fills the paper, and bodies are lightly washed and hatched. Every line wobbles a little and is gone over twice, and circles don't quite close. The lettering is handwriting.
  - **One ink:** there's no colour at all, not even a hint. Parts, the selection and hover outlines, force arrows, controllers and levers, warnings and the heat glow are all in the one ink, so what is chosen shows by its outline and weight.
  - **Joined bodies:** with colour gone, hovering a bar, rack, gear, wheel, propeller or motor hatches every body joined into one with it in lines sloping from top left to bottom right (crossing the pencil's own hatching, which slopes the other way). A body joined to nothing isn't hatched.
    - **Propellers:** a propeller's motor is its hub, so the two are one body: a propeller with a motor but joined to nothing isn't hatched. When it is joined, its blades, hub and motor box are hatched together.
  - **Steady wobble:** the pencil's wobble follows each shape's own size and shape rather than where it is, so a moving part keeps its wobble and lines don't shimmer.
  - **Internal forces:** bars coloured by internal force go from blue to white on the blueprint and from light grey to black in pencil. The key under *Beam forces* and the inspector's diagram use the same colours.
  - **How:** the drawing code is unchanged; it draws through a stand-in canvas (`ui/inkstyle.ts`) that re-inks colours by how dark they are, swaps the lettering, and in pencil redraws each path wobbling. The page's controls follow from a class on the page (`theme-blueprint`, `theme-sketch`) that resets the stylesheet's colour and font variables.
- **Strength** sets how strongly the background shows behind the mechanism. Each scene starts at a strength that keeps the mechanism easy to read.
- **Animate** (on by default) brings the scenes to life:
  - **The time of day:** in the sky, city and mountain scenes it turns.
    - The sky's colours move through night, dawn, day and dusk, from keyframes across 24 hours.
    - The sun and moon cross the sky on arcs, and stars fade in at night and twinkle.
    - The scenery and clouds are lit warm at dawn and dusk and darkened at night. The darkening covers the scenery only, never the sky, which is drawn behind it.
    - The city's windows light up as it gets dark.
    - **Time of day** shows the clock and can be dragged; **A day lasts** sets the speed (1 minute to 30, or still).
  - **Clouds** drift at their own distances.
  - **Shooting stars** cross the night sky now and then.
  - **Birds** (sky, city, mountains, sunset) fly in a flock by Reynolds' boids rules (1987). Each bird keeps clear of those too close (separation), heads the way its neighbours head (alignment) and towards their middle (cohesion). A soft pull keeps it in the sky's band, it wanders a little, and its speed stays between a glide and a dash. They fly at distance 5 in the scene's space, so they pan and zoom with parallax, wrap round the view sideways, and beat their wings as they go. They settle at night.
  - **Weather** (sky, city, night, sunset, mountains): clear, cloudy, rain, storm, thunderstorm, hail or snow.
    - **Changing (random)**, the default: spells of clear sky lasting 40 s to 3 min, broken by weather of a random kind lasting 25 s to 1½ min (snow up to 2 min). When a spell ends it may turn into another (rain into a thunderstorm, a storm into rain, hail into snow) before it clears. Choose a kind instead to keep it all the time.
    - **Start now** starts a weather by hand for **a random while** (as long as it would last by itself), 30 s to 5 min, or **until stopped**. A message confirms it, the block counts down its time, and **Stop** ends it early. Afterwards the weather goes back to its own ways: changing weather clears into a clear spell, and a set weather returns to that kind. Choosing a different **Weather** also ends it.
    - **⚡ Lightning** strikes at once, with its thunder, whatever the weather (a bolt from the blue if need be). A thunderstorm started by hand strikes soon after the sky clouds over.
    - The right-click search has them too: "Start weather now: …", "Stop the weather started by hand" and "Lightning strike".
    - **Gradual:** a weather is a set of levels: overcast, gloom, rain, hail and wind. Each level eases towards what the weather wants over a few seconds, so a storm rolls in and clears away instead of switching.
    - **The sky clouds over:** grey by day and near black at night, hiding the sun, moon and stars. Grey clouds hang from a ceiling at distances 18 and 8 and drift faster in the wind. The scenery, and the scene's own clouds, go grey and dim with the gloom.
    - **Rain, hail and snow** fall at two distances, 7 and 1.6, so they pan with parallax. The nearer is faster, longer and sparser, and the wind slants them. Hailstones tumble a little as they fall. Snowflakes drift down slowly, each swaying side to side at its own pace, and the wind carries them along. Birds shelter while it rains, hails or snows.
    - **Settling snow:** while it snows the land and buildings whiten, fully in about 1½ minutes. Afterwards the snow melts over about 2 minutes, faster in the rain.
    - **Lightning** strikes every few seconds in a thunderstorm, sometimes twice in quick succession. It's a forked bolt at distance 13, the clouds lit from within behind the scenery, and a flicker over everything. Its thunder follows after the time the sound takes to arrive: near, a crack and a long rumble; far, a later, quieter rumble.
  - **Background sounds** (with sound effects on) let you hear the scene and its weather, all synthesised. They play while editing too; untick them to keep the background silent. Blueprint, graph paper and plain have no sounds, so the checkbox is hidden for them.
    - **Sky:** a breeze, birdsong by day, crickets and now and then an owl at night.
    - **City:** the hum of traffic with cars passing left to right or right to left, the odd horn and a siren far off. It's quieter at night, with a few birds by day and crickets at night.
    - **Night sky:** crickets, an owl and a breeze.
    - **Sunset:** a breeze, evening birds and crickets together.
    - **Mountains:** a stronger wind, a babbling stream, birds by day, crickets and an owl at night.
    - **Time of day:** in the scenes whose sky turns, birdsong gives way to crickets as it gets dark, and the birds are loudest at dawn.
    - **Birdsong:** each bird sings from its own place left to right, in one of several songs: chirps, a trill, a two-note whistle or a warble. Crickets chirp each at its own pitch, pace and place.
    - **Weather:** the hiss and patter of rain, the clatter of hail, gusting wind and thunder. Birds and crickets fall quiet in rain, hail and snow, and crickets in the cold. Unticking **Birds** also silences the birdsong.
  - **Saved:** the animation's settings (including the weather chosen) and the time of day reached are saved with the background, in projects, the gallery and the browser.
- **Drawn with WebGL:** the background has a canvas of its own behind the drawing, drawn with WebGL 2 (`ui/backdropgl.ts`), so it never slows the drawing on top.
  - Each picture (a scene's layer tile, the stars, your images) is uploaded once as a texture and drawn as a single quad. A tile repeats across and runs on into its ground or ceiling within that one draw, and its lighting (dawn, the weather's grey, lying snow, night, lit windows) is worked out per pixel in the shader.
  - The sun and moon, glows, twinkling stars, birds and lightning are gathered into one buffer of triangles per layer and drawn at once.
  - Rain, hail and snow are one instanced draw per layer. The shader places each drop from its own random numbers and how far the fall has come, so nothing per drop is sent each frame.
  - The layers go on a framebuffer at full strength, then onto the page at the background's strength.
  - Layer tiles are made at about the resolution they show at, at most 2400 px across. Before this they were made at twice that on high-density screens (4800 × 3200, 61 MB each), which made the weather slow.
  - Measured on a 2× screen (Apple M2, mountains): clear sky 47 → 160 fps, rain 22 → 151, storm 21 → 152, snow 15 (with long stalls) → 143.
  - Where there is no WebGL 2, or it's lost, the background is drawn the old way on the drawing's own canvas, through the same description of each frame (`ui/painter.ts`). Add `?no-webgl` to the address to try that path.

**Integrators.** The *Simulation* block chooses how the equations of motion are stepped in time, and the step. Each choice shows its order and cost, and the status bar names it.

| Integrator | Order | Evaluations a step | What it is like |
|---|---|---|---|
| Euler (explicit) | 1 | 1 | the simplest; pumps energy into anything that swings, so it needs small steps |
| Symplectic Euler | 1 | 1 | updates q̇ first, then q with the new q̇: first order, but the energy of a swinging system stays bounded |
| Midpoint (RK2) | 2 | 2 | |
| Heun (RK2, trapezoid) | 2 | 2 | |
| Velocity Verlet | 2 | 2 | symplectic for conservative forces: the energy wobbles but does not drift (the end's q̇ is predicted, since the forces depend on it) |
| Kutta's RK3 | 3 | 3 | |
| Runge–Kutta 4 | 4 | 4 | the default |
| Dormand–Prince RK45 | 5 | 7 | adaptive: within each step it takes as many sub-steps as its error estimate (5th against 4th order) needs for the tolerance, and the status bar shows how many |

- **Step sizes:** 0.1 ms to 20 ms (for RK45, the largest it takes). The tolerance is 10⁻³ to 10⁻¹⁰.
- **Real time:** simulated time is carried over from frame to frame, so any step keeps pace with the clock. Each frame is drawn at its own time: the run is up to a step behind the clock, so the parts are drawn carried on by their velocity over that remainder (q + q̇·Δt, under a millimetre's difference). Without this, a frame would show a whole number of steps, and the motion would stutter (16 or 17 steps a frame at 60 Hz, 8 or 9 at 120 Hz). The time a frame stands for is the display's refresh period (learned, so 60, 120 Hz or a slower rate under load all work), two when a frame was skipped, kept in step with the clock; not the gap between the browser's frame timestamps, which in Safari wanders by several milliseconds while the frames still appear evenly.
- **Bookkeeping:** heat, contact losses and the work of motors and propellers are summed over a step with the integrator's own stage weights, so the energy budget matches whichever is chosen.
- **Ground contact** is tuned for steps of about 1 ms: with much larger steps, or a low-order integrator, contacts can bounce or sink.
- **Remembered:** the choice is remembered, and saved in projects.
- **Measured** on a pendulum: the orders come out 1.01, 1.00, 1.86, 1.72, 2.00, 3.00 and 3.78. Over 10 s at 5 ms steps, explicit Euler gains 2.6 J, symplectic Euler stays within 0.04 J, Verlet within 2·10⁻⁴ J, and RK4 within 10⁻⁸ J.

**Save & load.** The *Save & load* block in the side bar saves the project open, and exports and opens files, in the browser's save dialog where it has one, otherwise as a download.
- **Design** (the drawing: bars, joints, gears, springs, joins, the ground):
  - **Export** writes a design file.
  - **Import** asks for a file, then whether to **Override the current design** (not ticked at first):
    - **Not ticked**, it is added to the drawing: like a duplicate, its outline follows the mouse, a click places it (selected, ready to drag) and Esc cancels. Its ground isn't imported.
    - **Ticked**, it takes the place of the drawing (one undo step), ground included. The project open stays open.
- **Project** (the drawing plus every side-panel setting, the beam colouring, the view, the background, and the panels in the drawing, with the run the graphs show):
  - **Save** saves to the project open in the gallery (Ctrl/⌘+S; see *The gallery* above).
  - **Export** writes a project file.
  - **Open** opens one from a file (no project of the gallery's is open then), restoring the drawing, gravity, drag, pull stiffness, speed, labels, dimensions, follow, sound, friction, beam colouring, deflection with its E and I, breaking, the pan and zoom, and the panels in the drawing in place of those open (see *Panels pinned on the drawing*).
  - **Graph panels:** each one's corner in the drawing, the zoom it is drawn at its own size at, its size, whether it is collapsed, which is in front, and its quantities (an enlarged one: the place it goes back to). Not its axes' ranges or a 3D plot's turn. Moving a graph does not count as a change to save, as panning does not.
  - **Their run:** with graphs open, the run's record is saved too: every frame's state, rates, accelerations, loads and energies, and the design, settings and parameters that ran. The graphs are worked out from it as they are looked at, so they open with the whole run to scroll through, and a save takes well under a second. 40 s of a run adds 0.5 to 1.2 MB to the file; the longest kept (20,000 frames, 5½ minutes) 4.7 MB for a Strandbeest leg and 9 MB for the hand. A run that went unstable is kept up to there.
  - **Opening it:** the mechanism that ran is derived again, and its record is used only if that puts its joints where they were saved (to 1 µm). If not, or with no run in the file (an earlier version's), the graphs say *Play to fill this graph*. A graph of a part that neither the drawing nor the run has is left out.
- **Importing a project as a design:** Import design also takes project files: just their drawing.
- **Training:** **Export package** saves the design as a mechanism package (`.llpkg`) for training controllers outside the app (see [training-plan.md](training-plan.md)): its equations as derived here, the Simulation block's settings (integrator, step, gravity, air drag, friction), the state a run starts in, and each chip's topics and wiring. It is an uncompressed zip of a JSON header and NumPy arrays, with a fingerprint that tells if anything in it changed.
- **Formats:** files are JSON tagged `linkage-lab-design` or `linkage-lab-project`. Opening one runs the same checks as the design kept in the browser, so files from older versions open too. The file name defaults to the example the drawing came from.

**Select is the default tool.** The app starts with it, and Reset, loading an example and Clear all go back to it. Esc cancels whatever is under way, such as a bar being drawn, a join or pin half done, a duplicate being placed or a box selection; pressed again with nothing under way, it switches back to Select.

Bars and springs that start or end on a gear are pinned to the gear and turn with it.

**Pins and rails.** The Pin and Slider tools work in steps. While a tool is waiting for your next click, the hint bar says what to do; Esc cancels. Clicking the chosen joint again removes its constraint.
- **Pin:** a joint pinned onto a body moves rigidly with it, at the place it was drawn: on a bar, a rack or a gear, or on the ground.
- **Slider:** puts a joint on a straight rail through where it was drawn. The direction snaps to 15° steps, and to the bar's own direction or square to it when close. You can type an exact angle in the joint's inspector.
- **Ground rails** stay put and can be at any angle. A rail at 0° or 90° behaves as the old lock y / lock x.
- **Rails on a body** turn and move with that body. That's how a crank pin slides along a slotted lever, as in the **Quick-return mechanism** example.
- **In the equations:** a pin on a bar adds two equations, and a rail adds one. If the mechanism already holds the joint that way, the extra equations are dropped with a warning.
- **Range:** after the direction, click where the rail ends on one side, then on the other. In grid mode (Alt / Option held) the ends snap to half the grid's spacing. Press Enter after one click for a stop on one side only, or straight away for a rail without ends. If both clicks fall on one side of the joint, the nearer end is set at the joint, so the joint always starts inside its range. You can also type the range and the stops' restitution in the joint's inspector.
- **End stops:** past an end, the joint hits a stop, with the same contact model as the ground. The stop is a spring-damper scaled by the effective mass along the rail, applied as a generalized force along ∂s/∂q, where s is the joint's travel along the rail. On a body's rail, the stop pushes the body back as well. The equations panel lists each slider's stops. The **Bead on a swinging rod, with end stops** example shows them working.

A rack is a rigid body like a bar, with the same mass and inertia, and bars attach to its two end joints. A gear meshing with it rolls along its pitch line without slipping, which turns rotation into sliding: the gear centre's position ξ along the rack and its rotation φ satisfy ξ + R(φ − θ_rack) = const. Its centre also stays a distance R from the rack. You can tick **Toothed** in a bar's inspector to turn it into a rack, or untick it to turn a rack back into a bar.

A **wheel** is a uniform disk like a gear, turning about its centre joint, with the same mass, inertia and motor options, and joints can be pinned on it. It has no teeth, so it can't mesh with a gear or rack, and a mesh with one is ignored with a warning. Its tyre touches the ground like any rim: it rolls, gripping with the ground's friction. A locked wheel is braked and skids. Wheels are drawn with a dark tyre and spokes, labelled w1, w2 and so on.

Joining two bodies makes them one rigid body: they can no longer turn or move relative to each other. This works for any pair of bars, racks and gears, whether or not they touch. Examples are a crank arm fixed to a gear, a pinion fixed to a rack, or a bent lever made of two bars. Joined bodies are drawn in the same colour: the colour of the group's lowest-numbered bar, or of its lowest-numbered gear if the group has no bars. Joined bodies, joined directly or through others, are placed as one rigid body. The group gets a single rotation coordinate: the angle θ of its first bar, or the rotation φ of its first gear if it has no bars. Every joint of the group then sits at r_origin + Rot(θ)(u, v), with the offsets u and v taken from the drawing.

So a group needs at most three coordinates and adds no constraints. Its other bars turn at θ plus a constant, and its gears turn with θ. Compared with joining bodies through constraints, the human hand example drops from 39 coordinates and 23 constraints to 16 coordinates and none, and it simulates about seven times faster.

**Dimensions.** The Dimension tool (U) shows a part's size on the drawing:
- **Bars, racks and springs:** the length, as a dimension line beside the part with extension lines, arrowheads and the value along it. A spring's is its current length, ℓ.
- **Gears, wheels and propellers:** the radius, as an arrow from the centre to the rim.
- **Joints:** the position, (x, y).

**Moving a dimension:** as in CAD, press on a dimension's line or text, or on its part, and drag. It only moves once the cursor has gone 0.3 cm, so a plain click still shows or hides it.
- **A length's dimension line** slides to pass through the cursor, nearer the part or farther from it, and to either side; its extension lines grow to reach it.
- **A radius** swings round the centre to point at the cursor, its text following on a leader beyond the rim.
- **A joint's label** moves to the cursor, with a thin leader back to the joint once it is away.

Dragging a part whose dimension isn't shown pulls one out. Each drag is one undo step.

Dimensions stay on the view, follow the parts while they move, and are saved with the design, including where they were dragged to. Copying parts copies their dimensions, and deleting a part removes its dimension.
- **Decimals:** two by default; hold **Alt** (**Option** on a Mac) for three, or **Shift** for one.
- **Show dimensions,** under Show labels in the settings, turns them all on or off. By default they show while editing and hide while running. The box remembers each choice separately, so ticking it while running keeps them showing on every run, even after a reload.

**Initial state.** A simulation starts from the drawing, at rest unless initial velocities are set. The Initial state tool (I) sets both without changing the mechanism's geometry:
1. **Click a part:** a joint, a bar or rack, a gear, wheel or propeller. A list beside the mouse shows the coordinates the part moves with directly, for example the angles of the bars it hangs from or a free joint's x and y, with their current values. Below them it lists the same coordinates' rates (a propeller's spin rate included).
2. **Pick one and move the mouse.**
   - **A coordinate:** the part is pulled by a spring from the point you clicked towards the cursor, shown as a red line, and moves by the equations of motion. RK4 integrates its real inertia, velocity terms and constraints, in 1 ms steps, each frame.
     - **What moves:** only the chosen coordinate and the coordinates the constraints tie to it, directly or through others. Every other coordinate is held still, its rate zero. So a crank pulled round a four-bar carries the coupler and rocker with it, while pulling a double pendulum's lower bar by its angle leaves the upper bar where it is.
     - **Only your pull acts:** gravity, springs and motors are left out while setting. The pull is scaled by the point's effective mass, so a light part and a heavy one follow alike, at about 3 Hz, damped so they settle rather than swing.
     - **Limits:** a part can only go where the mechanism lets it. A pull straight along a bar it hangs from does nothing, and at a limit of the motion it stops as close as it can get.
   - **A rate:** the mouse sets the part's velocity, shown as an orange arrow of the motion over half a second. Teal arrows show every joint's velocity, the other rates following so the constraints still hold.
3. **Click to settle,** or press Esc to cancel.
   - **A new pose becomes the drawing.** Every joint moves, but every length stays the same, so it is the same mechanism in a different position. Slider ranges are shifted with their joints, and a propeller's blade line turns with its hub.
   - **Rates are kept** with the design (the status bar says it starts moving), drawn as faint teal arrows while editing, and made consistent with the constraints when Play starts.
   - **"Clear all initial velocities"** in the list sets every rate back to zero.

Under the hood, the free coordinates F (the chosen one and those tied to it) follow M_FF q̈_F = f_F + J_Fᵀ F_pull − c M_FF q̇_F + Φ_Fᵀλ, with Φ_F q̈_F = γ, solved as one KKT system. Here F_pull = m (ω² (r_cursor − r) − 2ω ṙ), and m = 1/λ_max(J A Jᵀ) is the point's effective mass in its most mobile direction, A being the constrained inverse inertia. After each step the free coordinates are projected back onto the constraints, with the held ones untouched. Setting a rate works directly instead: the chosen rate follows the mouse, and the others are corrected minimally so the constraints still hold.

**Selecting, copying and pasting groups.** In Select mode, drag on empty space to draw a box. This selects every joint inside it, every bar, rack and spring with both ends inside, and every gear whose centre is inside. Ctrl/⌘+A selects everything. Then:

- Drag any selected part to move the whole group.
- Ctrl/⌘+C copies the group, Ctrl/⌘+X cuts it, and Delete removes it. Esc deselects.
- Ctrl/⌘+V pastes a copy centred on the cursor. You can paste as many times as you like.
- Ctrl/⌘+D (or **Duplicate** in the inspector) duplicates the selection. The copy follows the cursor as a dashed outline (on the grid while Alt / Option is held) until a left click places it there. Esc cancels, as do switching tools and pressing Play.

A paste keeps every constraint among the copied parts: ground pins and rails, joints pinned on copied gears, gear and rack meshes and joined bodies. Constraints to parts that weren't copied are left out. For example, a joint pinned on a gear you didn't copy becomes a plain joint. The pasted parts stay selected, ready to drag into place. Copy and paste also work on a single selected part.

**Number boxes** work as in Blender. Press on one and drag sideways to change its value continuously; a click without a drag opens it for typing.
- **Plain drag:** steps of 0.01, at 0.01 per pixel.
- **Alt (Option on a Mac):** shows the third decimal and moves 10× slower, 0.001 per pixel.
- **Shift:** rounds to one decimal and moves 10× faster, 0.1 per pixel.
- **Whole-number boxes** (teeth, blades) move by whole numbers.
- **While dragging:** the part updates live, even while it runs (for the values that can change then). The whole drag is one undo step, and Esc puts the value back.

The inspector lets you change masses, positions, spring stiffness and rest length, gear radius, tooth count and mass, which side a rack's teeth are on, which gears and racks mesh, and which bodies are joined.

A **tension-only** spring pulls when it is stretched beyond its rest length and goes slack when it is shorter, with no force and no energy: V = ½ k max(0, ℓ − ℓ₀)². While slack, it is drawn as a dashed line.

Other controls:
- Undo with Ctrl/Cmd+Z.
- Right-drag or middle-drag to pan, and use the mouse wheel to zoom. You can zoom in to millimetre scale; the scale bar, and the grid when it shows, follow.
- **The side bar** is a column of separate floating blocks, with the drawing showing and clickable between them.
  - **Always open:** the top block, with Play, Step, Reset, Undo, Fit view, Clear and the Gallery.
  - **While it is away:** a small strip stays at the top left, saying whether the simulation is *Editing*, *Running* (a green light, pulsing; in the blueprint and pencil styles, the ink) or *Paused* (a hollow light), with Play / Pause (▶ / ❚❚) and Reset (■). So you can see and work the run without bringing the side bar back; the strip stands clear of the edge that does, and goes when the side bar comes back, its own buttons being there.
  - **Folded at first:** Tools, Simulation (gravity, air drag, pull stiffness, speed), View (labels, dimensions, follow), Beam forces, Friction & ground, and Sound. Click a heading to open or fold it; which are open is remembered.
  - **Summaries:** a folded heading still says what matters: the tool in use, the beam colouring, deflection and breaking that are on, and whether friction or the ground is on.
  - **Still reachable:** tool keys and the right-click list work whether or not their block is open.
- **Panels in the drawing** (program windows, graphs, and whatever is pinned) work alike:
  - **Resizing:** drag the corner grip (bottom right). The panel's size changes at the scale it is drawn at; its contents keep their size. Past its smallest size (a graph's 220 × 150 px), it keeps its shape and scales down with the pointer instead, contents and all. Dragged back, it first scales up again to the scale it had, then grows. A project keeps that scale too.
  - **Drawn small:** zoomed out so far that a panel shows only its name (below 0.6× its own scale), a click on it pops it up at its own size and scale for the zoom now (as one opened now would be), open even if it was collapsed, centred where it was and kept on the screen. It goes back as it was once it is no longer selected (the drawing or another panel pressed), unless kept: with its **✓** button (beside Enlarge), or by moving or resizing it. A project saved meanwhile keeps it as it was.
  - **Drawn smaller still** (below 0.25×, blank), a click does nothing; it can still be dragged, and its corner still resizes it.
  - **Enlarged** (the corners-out button beside ×): it stands in the middle of the screen at its own scale, up to 960 × 600 px, whatever the view does (panned, zoomed, following a run); its title bar neither drags nor collapses it. Its button turns into the corners-in **Shrink back** button. Shrinking back, by that button or by a click anywhere else (a left click: the view still pans with the middle or right button), puts it where it was in the drawing, as the view now has it.
- **Panels pinned on the drawing.** A pin (a drawing pin) puts a side panel on the drawing, as a panel like the program windows and graphs: it pans and zooms with the machine, drags and collapses by its title bar, resizes, enlarges and is outlined while selected.
  - **Equations of motion and status bar:** the pin is on each. Pinned, it opens where it was (the equations at 500 × 420 px, the status at 420 × 100 px), kept up to date, and the side panel does not show, nor come back from its edge. Closing it (×) puts it back at the side. The status bar's figures are graphed from it as ever.
  - **The side bar's blocks** (the top one, Save & load, Training, Tools, Simulation, View, Beam forces, Friction & ground, Background, Sound): the pin is on each heading. Pinned, a block leaves the side bar and opens right of it, whole, 232 px wide and as tall as it needs (until resized); several open 28 px apart. Closing it (×) puts it back in its place, folded or open as it was. With every block pinned the side bar goes, and the strip that stands for it (below) shows.
  - **Inspectors:** the pin is beside a selected part's title (a joint, bar, rack, spring, gear, wheel, propeller, lever, PID controller, chip or wire; not the ground, nor a group). It pins that part's inspector, left of the side one, at 300 × 360 px; any number can be pinned. It stays that part's whatever is selected: its settings while editing, its measurements, live, while running. The side inspector stays: for a part that is pinned it says so, with **Show it** (brought forward, and into view), and shows any other part as usual. Closed (×), its part is at the side again.
  - **Links:** a dashed line runs from a pinned inspector to its part, and from a graph to each part it graphs (none for the whole mechanism), following them as they move: to a joint, the middle of a bar, spring or wire, a gear's centre (its motor's lever and controller too), a chip.
  - **Graphing from them:** a quantity clicked or shift-clicked in a pinned inspector or status bar goes to the selected graph, which stays selected.
  - **Away during a run:** while a run is in progress (going or paused), a pinned block, the pinned equations, status bar or an inspector comes back to the side once its panel is wholly outside twice the view (the view's size doubled about its middle). Its pin there is greyed: it is still pinned. It goes back to its place on the drawing once some of it is within 1.5 times the view, or when the run ends, after any press or typing in it at the side is over. An inspector's part shows in the side inspector when it is selected, as any other. While editing, pinned panels stay where they are, however far. Graphs and program windows always do.
  - **Deprecated:** a pinned inspector whose part is removed is stamped **Deprecated**, as it last was; nothing in it works, and it has no link. Undo brings it back. Another part that takes the number is not it, nor one in another drawing (another example or design opened, Clear): it comes back when its own drawing does. The same drawing opened again, unchanged, is the same drawing.
  - **In projects:** a project (file or gallery) keeps every panel in the drawing: the pinned blocks, equations, status bar and inspectors (not those deprecated), the graphs and the program windows; each one's corner, zoom and size, whether collapsed, and which is in front. Opening it puts them in place of those open (none from a project without them; none of a part or chip the drawing does not have). A new project has none. A design keeps none. With no project open, nothing pinned is kept over a reload of the page.
  - The right-click list pins and unpins them too.
- **Panels that get out of the way.** The equations panel starts folded (its open state is remembered).
  - **Sliding away:** every panel slides off its edge of the screen once the mouse has been away from it for a while (3 seconds at first; see *Learning when to go*), and a thin tab at that edge marks where it went:
    - the side bar to the left;
    - the equations panel to the right;
    - the inspector to the right;
    - the message bar up;
    - the status bar down;
    - the lever dock down (when there are levers).
  - **Bringing them back:** move the mouse to the panel's part of its edge and it slides back in, going again the same while after the mouse leaves. Each part:
    - the side bar and the equations panel: the top of their edge, down to the panel's height or 40% of the screen;
    - the inspector: the bottom of the right edge;
    - the message bar, the status bar and the lever dock: the stretch of the top or bottom edge alongside them.
  - **Learning when to go:** the side bar, the equations panel, the inspector and the lever dock learn how long to wait from how you use them. Each keeps how long you stay away after leaving it (your last 60 times, in the browser; an hour away counts as a minute), and waits as long as is worth it:
    - **The trade-off:** a panel left out while you are away is in the way a little all the time; one that has gone costs you a trip to the edge if you come back. Coming back once is counted as worth 5 seconds of a panel in the way. So if you usually come back within a few seconds, it waits for you; if you usually go off and work on the drawing, it goes sooner.
    - **How:** it picks the wait with the least expected cost over your recent times, the latest counting most (half as much after 20 more), as for deciding when to spin down an idle disk (Krishnan, Long and Vitter, 1995).
    - **Bounds:** 1.5 to 12 seconds (the inspector never less than 3, as you read it without the mouse). It keeps 3 seconds until it has 8 times to go on.
    - **What counts as coming back:** resting on the panel for 0.3 s, pressing on it, or reaching it within 1.5 s of bringing it out from the edge. Passing over it, or flinging the mouse against the edge, does not.
    - **Fixed:** the message bar and the status bar keep 3 seconds: they are read, not used with the mouse, so how long you stay away from them says nothing.
  - **Coming out by themselves:** the message bar comes out whenever there's something new to say, and the inspector whenever you pick a different part to inspect.
  - **Messages:** every message goes through one place, the message system (`web/src/ui/messages.ts`). There is the standing instruction for what you are doing (the tool, a pick half done, running or paused) and passing notices (copied, a bar broke, warnings), shown long enough to read before the instruction returns. Simulation errors also appear there in red, besides in the status bar.
  - **Never while in use:** a panel stays while the mouse is over it, while a press that began on it is held (dragging a slider or number box out past its edge), and while the keyboard is in one of its boxes or menus.
- **Right-click** the drawing for a search list of everything in the side panel: tools, Play, Step and Reset, every setting and switch (beam colouring, deflection, breaking, friction, ground…), sliders and number boxes, and the examples.
  - **Opening:** the list opens at the mouse with its search box ready, so just type. Every word must appear in an entry, and entries that start with what you typed come first. A check mark shows what is on, and shortcuts and current values show on the right.
  - **Keys:** ↑ ↓ choose and Enter runs, or click an entry; Esc, or a click elsewhere, closes it.
  - **Actions** (a tool, Play, an example, Fit view) run and close the list.
  - **Checkboxes and switch options** flip in place and the list stays open, so you can set several in a row. The list then shows things as they are now: ticking Friction & heating brings its sliders into it.
  - **Sliders and number boxes** are worked right in their row, with a slider or number box of the list's own that moves the side panel's along with it. A number box can be typed into or dragged sideways like every number box. Enter on one of these rows gives its control the keyboard, and Enter again goes back to searching.
  - **Panning:** right-dragging, even when it starts on the list, closes the list and pans as usual.
  - **On a part,** right-clicking selects the part, and before anything is typed the list shows only that part's own entries, under its name. Typing still searches everything, the part's entries included.
    - **While editing:** what the tools do to it, without picking the tool first. That covers joining it to another body, pinning, putting it on a rail, freeing it, a mass, a motor, locking, a lever and a PID controller. Its numbers can be set right there: mass, a bar's E and I, a joint's x and y, a motor's torque and speed, a spring's k and rest length. It also offers its dimension, making a bar a rack, its initial motion, duplicate and delete. Entries that need another click, such as choosing the body to join to, leave that tool active.
    - **While running:** measuring it and graphing any of its quantities and forces. For a bar there are also its bending moment, shear, axial force and deflection along it, its own E and I, and the beam colouring, deflection and breaking options.
- **Fit view** re-centres the mechanism.

### Running it

- **Play** / **Pause** (Space) start and stop the simulation. **Step** advances one frame. **Reset** (R) goes back to editing.
- While it runs, **drag any bar, joint or gear** to pull it: a spring towards the cursor (shown as a dashed line) and a damper that steadies the point like a firm hand. The red arrow shows the whole force applied, spring and damper, so it leans off the dashed line while the point moves. The status bar's |F| and the measured part's free-body diagram show this same force, from the same recorded frame. When the pulled part is the one measured, its free-body diagram draws the pull, so it isn't drawn twice. You can click a spring to change its stiffness without stopping.
- **Select a joint** to draw the path it moves along, as an orange trail. Select it before pressing Play, or click it while the simulation runs. While the view follows a body, it is the path as the view shows it (see *Following*). The trail goes back the last 20 seconds (a point is added each time the joint moves about a pixel), and its oldest end fades out. Selecting another joint, or pressing Reset, starts a new trail.
- The settings let you turn gravity on or off, add air drag, change how strongly a drag pulls, and change the playback speed. Untick **Show labels** to hide the names of joints, bars, springs and gears, which helps with big mechanisms like the 30-link ring chain. Tick **Follow the mechanism** to keep moving parts in view.
- The status bar shows the time, the total energy E = T + V, and the constraint error max|Φ|. With no air drag and no friction, E should stay constant.

### Measuring while it runs

While the simulation runs or is paused, the inspector measures the selected part instead of showing its settings. Pause and click a part to measure it; click it again, or empty space, to let go. Pulling a part selects it too, running or paused: while paused, drag a part to set up the pull (its spring and arrow show), keep holding, and press Space to let it act. Every value is live.
- **Bars, racks, gears, wheels and propellers** (rigid bodies):
  - the centre of mass x_G, y_G, and the angle θ (a gear's turn φ, a propeller's hub yaw);
  - their rates ẋ_G, ẏ_G and the angular velocity;
  - momentum p_x, p_y = m v_G;
  - angular momentum about the centre of mass, L_G = I ω, and about the origin, L_O = r_G × p + I ω;
  - kinetic energy ½ m v_G² + ½ I ω², and gravitational potential energy m g y_G.

  A propeller also shows its blade spin rate, and its kinetic energy is in its 3D form.
- **Joints:** x, y, ẋ, ẏ and speed; for a joint carrying a mass, also its momentum, angular momentum about the origin, kinetic energy and potential energy.
- **Springs:** length, rate of stretch, extension, tension (or push) and elastic energy.

**How values are shown.**
- **Engineering units:** each value takes the SI prefix (µ, m, k, M, G, T) that leaves one to three figures before the point, with three decimals after it. So 0.01234 m reads 12.340 mm and 2500 N reads 2.500 kN, and the unit changes with the value. Momentum is in N·s and angular momentum in N·m·s (the same as kg·m/s and kg·m²/s) so they can take a prefix. Angles (°, °/s) and rpm take no prefix; they give up decimals as they grow. Round-off below 5·10⁻¹⁰ of the unit reads 0.000. Graphs keep the plain unit.
- **Steady layout:** a value is never more than eight characters, and the numbers and units sit in fixed columns. So a changing value never pushes its quantity's name onto another line, and the gap between number and unit lines up in every row.

**Joint forces.** The measurements also show the forces in the joints, worked out from the motion by inverse dynamics.
- **For a bar, rack, gear, wheel or propeller:** the force at each of its connections, as its size and its direction (°). That covers its joints, a slider pressing on a rail on it, gear teeth, a rack's teeth and welds to bodies it is joined with. It also shows the couple of a weld or of a locked gear.
- **For a joint:** the force each body puts on it, and its support's reaction (the ground, or a rail).
- **Every other load** on the part is listed and drawn too, where it acts:
  - weight, at the centre of mass;
  - air drag (with Air drag on): −c m v_G at the centre of mass and the couple −c I ω, which is what the simulation's mass-proportional drag amounts to;
  - pin friction couples, and rail friction;
  - ground contact, where it touches (a wheel at the bottom of its rim);
  - springs, at their ends;
  - a motor's torque on its gear, and its reaction on the housing;
  - slider end stops;
  - propeller air;
  - your pull.

  Several loads of one kind on a part, such as two contact points, are added up in the list. The list updates when a load comes or goes, for example when a wheel lands.
- **Arrows:** joint forces are drawn as purple arrows from where they act; the loads use their own colours: weight green, drag blue, friction red, contact brown, springs grey, motor blue, your pull red. All are sized to the largest, with their size in newtons; couples are curled arrows.
- **Graphs:** every force is a quantity like any other: graph it over time, or put it in a phase plot.

*How it works.* The simulation's own Lagrange multipliers exist only for the constraints that close loops, because most joints are built into the coordinates. So the forces are found afterwards from q, q̇ and q̈, which are recorded every frame along with the simulator's point loads:
- **Every body** obeys m a_G = ΣF and I_G α = ΣM_G; a two-bladed propeller also includes its changing yaw inertia.
- **Every joint** (a massless pin or a point mass) obeys ΣF = m a.
- **Known loads:** gravity, air drag, springs, motor torques (and their reaction on the housing), pin and rail friction, ground contact, slider stops, propeller air and the mouse pull.
- **Unknowns:**

  | Connection | Unknowns | Where and which way |
  |---|---|---|
  | Pin | 2 | at the joint |
  | Frictionless rail | 1 | square to the rail |
  | Gear mesh | 1 | along the tooth tangent, at the pitch point |
  | Rack mesh | 1–2 | along the rack, and square to it when the rack holds the gear's centre distance |
  | Weld | 1–3 | a couple, plus a force where the bodies share no joint |
  | Fixed joint | 2 | at the joint |
  | Locked gear | 1 | a couple |

- **Solving:** all of it is solved together by least squares.

*Checks and limits.*
- **Residual:** the panel shows the model residual, which is about 1e-11 for a pendulum and essentially zero for every example. It is not zero when gear-mesh friction is on, since that is left out.
- **Over-constrained mechanisms,** such as a parallelogram braced by a third parallel bar, have redundant supports. A rigid model can't say how they share the load, so the even (minimum-norm) split is shown and flagged.
- **Gear teeth** carry only their tangential force, since the meshes have no pressure angle.
- **Impacts:** joint forces spike for a few milliseconds during them.

**Internal forces along a bar.** A measured bar (or rack) also lists its internal forces under *Internal forces along it*, each row showing the largest value along the bar with its sign:
- **N**, the axial force, positive in tension;
- **V**, the shear force;
- **M**, the bending moment.

Click one to see its diagram along the bar in a graph panel, from end A (`l.a`) to end B: in the selected graph panel, in place of what it showed, or in a new one if no graph panel is selected.
- **The diagram** is filled to the zero line. Point loads make steps, and their places are dashed.
- **Hovering** shows the distance s and the value there, and marks that point on the bar.
- **The bar is coloured** by the size of the diagram: green for none, through yellow, to red at the largest value seen since the diagram opened (or at the value axis's reach, if you set the axis yourself).
- **Axes:** the value axis zooms and slides as in other graphs, and double-clicking starts its range, and the colour scale, again from now. The length axis is fixed.
- **No phase plots:** these diagrams don't join phase plots. Shift-clicking another quantity while one is shown just graphs that quantity instead.

**Beam forces as colour.** The side panel's *Beam forces as colour* switch colours every bar by one internal force while the mechanism runs: **Off**, **Shear** (V), **Tension** (N, the colour shows its size, so compression counts too) or **Bending** (M). A second switch picks how:
- **Maximum:** each bar is one colour for its largest value.
- **Distribution:** each bar is coloured along its length, so it shows where in each bar the load is.

Both modes use one scale for all bars, so bars compare with each other, and a third switch sets what is red (the legend shows the value):
- **Now** (the default): the largest value across all bars at this moment.
- **Run peak:** the largest any bar has reached in this run. It starts again when you choose another force or reset. A jolt at start-up can leave everything green afterwards.
- **Set:** a value you type or drag in the number box. It is kept separately for forces (N) and bending (N·m), and the first time it starts from what is red at that moment.

The bar whose diagram is open in a graph panel keeps that diagram's colouring (with several, the selected graph panel's, else the last opened). The choice is remembered between visits.

**Example: Tower Bridge.** The *Tower Bridge: bascules opening* example (Famous mechanisms) is a 1:25 model of London's 1894 bascule bridge, made to show this analysis. Loading it turns on Bending colouring (Distribution, Run peak) and deflection drawn ×100.
- **The leaves:** each leaf is a deck welded to a tail with a counterweight below the road, turning on a trunnion at its pier. A motor whose PID controller holds the leaf's angle raises it to 80°; the levers in the dock set how far.
- **The rest:** the towers and the two high-level walkways stand still, and the side spans' suspension chains hang from the tower tops to the shore.
- **What to watch:** pause and click a leaf to see its diagram.
  - Closed, a leaf is a cantilever: its bending moment at the trunnion is m g L/2, plus the push that starts it lifting.
  - As it rises, that moment drains into compression along the leaf: at 80° there is little bending and about 29 N of compression.
  - The walkways carry their own weight as beams pinned at both towers, M = wL²/8, and are drawn sagging.

**Deflection.** Tick *Draw deflection ×* in the side panel to draw every bar bent by its bending moment while the mechanism runs. Racks stay straight.
- **Formula:** Euler–Bernoulli, EI w″ = M, with w measured square to the bar (positive to the left of A → B) and w = 0 at both joints. The bar bends between its joints and stays connected to them. The motion is still that of rigid bars, so the deflection is drawn, not simulated.
- **Integration:** w is integrated twice along the bar from the bending-moment diagram. Between stations M is taken as the cubic that matches its value and slope (dM/ds = V) at each end. That is exact here, because a bar's distributed load is linear along it, so the textbook PL³/48EI and 5wL⁴/384EI come out to round-off.
- **E and I:** the side panel sets default values for E (GPa) and I (cm⁴). A bar's own inspector can override them; leave its fields empty to use the defaults. They only change the drawing, so they can be edited while it runs.
- **Exaggeration:** real deflections are small, so they are drawn the side panel's factor times larger (100 by default).
- **True values:** the largest true deflection (mm) is listed among a measured bar's internal forces, and its diagram along the bar opens like the others.

**Bars that break.** Tick *Bars break at |M| ≥* in the side panel and set a bending moment in N·m. While the mechanism runs, any bar whose bending moment reaches that value snaps:
- **Where:** at the largest |M| in each stretch of the bar where |M| reaches the threshold, so a bar can break in several places at once. A break is kept at least 4% of the bar's length from its ends, leaving a short stub at the joint rather than cutting through it.
- **The pieces** are rigid bars with the bar's mass shared by length. The first piece keeps the bar's number. Each cut makes two free joints, one at the end of each piece. Joints pinned onto the bar and rails on it go with the piece they sit on. A weld goes with the piece at the joint the two bodies share, otherwise with the longest piece. Racks don't break.
- **Carrying on:** the equations are derived again for the broken mechanism, which the equations panel then shows. The state carries over exactly: every joint stays where it was and moves as it was, and every gear, motor housing and propeller stays turned as it was. Each piece simply continues the motion it had as part of the bar, so kinetic energy is unchanged. The equations leave out V's constant terms, which differ between mechanisms, so an offset keeps E and the energy budget continuous.
- **Repeated breaks:** pieces can break again later, so a low threshold can shatter a mechanism.
- **What stays the same:** joint heat stays with its joints. Graphs start again from the break, because the coordinates have changed.
- **Reset** puts the bars back as drawn. Changes made while it ran to springs, motors and the ground are kept. The saved design and the undo history never contain broken bars.
- **Limit:** bars are checked once per animation frame, at the recorded state, so a peak shorter than a frame (about 16 ms) can be missed.

*How it works.* Cut the bar at distance s from A. The piece [0, s] is held in balance, d'Alembert style, by what the rest of the bar does on it across the cut:
- **The piece's loads:** every point force on [0, s] where it acts (joint forces, a slider on it, teeth, welds, contact, friction, the pull), plus its share of the distributed load w(x) = μ (g − c v(x) − a(x)), with μ = m / L.
- **The distributed load** is the bar's own weight, air drag and inertia, spread along it rather than lumped at the centre. Since the bar is rigid, v and a are linear along it.
- **The cut** carries R(s) = −[ΣF + ∫₀ˢ w dx] and the couple M(s) = −[Σ((r_i − P(s)) × F_i + M_i) + ∫₀ˢ (x − s) t × w dx].
- **The components:** N = R·t and V = −R·n, with t running from A to B and n a quarter turn anticlockwise from it. This is the usual beam convention with A on the left: dM/ds = V, and M > 0 means sagging.
- **A load off the bar's line** (a wheel's rim contact, say) adds its moment at the step.
- **Closure check:** past the far end everything must balance. The tests check this for every bar of every example; it closes to round-off.

**Settings…** switches to the part's usual inspector, for values that can change while it runs, such as a motor's torque. **← Measurements** switches back.

**Graphs.** Click a quantity to graph it against time. The energy figures on the status bar work the same way: E = T + V, heat W, motor work W_m, air work W_a, and the energy budget. So does the largest constraint error max|Φ|, in scientific notation, since it is usually round-off around 1e-13. Graphing the budget shows how well the energy is accounted for over the run, and graphing max|Φ| how well the constraints hold. The simulation records its state every frame from the start, so the whole run so far can be looked back over. Angles are unwrapped, so they run on past ±180°.
- **Graph panels in the drawing:** each graph is a panel of the drawing, as the chips' program windows are (see *Chips and wires*): it pans and zooms with the machine (a new one opens at 340 × 230 px, left of the inspector), shows only its title below 0.6× and nothing below 0.25×, drags and collapses by its title bar, resizes from its corner, and is outlined while selected. A dashed line links it to each part it graphs. Several can be open at once.
- **Which graph a click goes to:** with a graph panel selected (the one last pressed or opened), a clicked quantity shows in it, in place of what it showed; with none selected, it opens in a new graph panel, selected. Pressing a part on the drawing selects no panel, so the next click opens another graph. Clicking a status-bar figure that the selected graph shows alone closes that graph.
- **After the run:** Reset leaves the graphs open, showing the run's record, with the same scrolling, zooming and cursor line. It is worked out with the mechanism that ran, whatever the drawing is edited to since. They show it until the next run starts, which replaces it (a graph whose part is gone closes, saying so; a load not acting, such as a contact, is zero until it does).
- **Deprecated:** once the drawing is no longer the mechanism that ran, a graph is stamped **Deprecated** at the top left of its plot, and goes on showing the run. That happens when a part it graphs is removed, or the design (anything but where dimensions are drawn) or the simulation settings that shape a run (gravity, air drag, friction, the integrator, its step and tolerance) differ from those the run ended with; the stamp's tooltip says which. Put the mechanism back as it was (Undo, say), and the stamp goes; saved and opened, it is the same.
- **Bars that broke:** the record starts again at each break, so it is of the pieces since the last one, and each graph follows its bar's first piece (which keeps the number). After Reset the bars are whole again, so the graphs are deprecated; they still show the broken mechanism's run, and a project keeps that mechanism with it.
- **Time window:** the graph shows the most recent 10 seconds and scrolls along as it runs, rather than squeezing the whole run in. Early in a run the window starts at the beginning, with the rest still to fill.
- **Scrolling back:** drag the plot or the time axis sideways to move through time. Over the plot, the mouse wheel or a sideways trackpad swipe also scrolls. Scrolling back stops the graph following, and it says "scrolled back" at the top; scroll to the end again, or double-click, and it follows the current time once more.
- **Scales:** hover the time axis (its labels) and turn the wheel to zoom the time scale, from 0.05 s to 10 minutes, about the time under the mouse. Hover the value axis and turn the wheel to zoom the value scale about the value under the mouse, or drag it to slide the range. The value range fits what is visible until you set it.
- **Resetting:** double-click the time axis to come back to the current time, keeping the zoom, or the value axis to fit the values again. Double-clicking the plot does both.
- **Loading as you look:** a graph works out its values only for the time in view, plus half a window either side ready for scrolling. Each joint force or load costs a force solve per frame, so a long run is never worked through all at once.
  - **Coarse to fine:** the curve shows at once and sharpens over the next few frames, using at most about four values per pixel. It says "working out…" until it's done.
  - **Time budget:** the work takes about 6 ms of each frame, one graph's turn at a time, so the app stays smooth (one force solve of the hand takes about 40 ms, so its graphs fill at about 20 frames a second).
  - **Kept:** values once worked out are kept, so scrolling back over them is instant.
  - **Phase plots:** these only work out their path, as far back as a joint's trail.

**Spectrum and spectrogram.** A graph of one quantity has a row under its title: **Time · Spectrum · Spectrogram**. The spectrum shows which frequencies the quantity moves at, and how strongly; the spectrogram shows how that changes over time.
- **What is analysed:** the time the graph shows: the last 10 s (or the span chosen in the row, up to the whole run), ending now while it runs or where the graph was scrolled back to in Time. It is worked out again as that changes, at most 5 times a second while the run goes.
- **How:** the record (one value per drawn frame) is resampled onto evenly spaced times (cubic Hermite interpolation), the trend taken off, multiplied by a window, and Fourier transformed (FFT, zero-padded to twice the next power of two).
- **The row's choices:**
  - **Span:** 2 s to 2 minutes, or the whole run. A longer span tells closer frequencies apart: peaks closer than about twice 1/span (0.1 Hz for 10 s) run together.
  - **Window:** *Hann* (the default) to tell peaks apart; *Flat-top* to read their heights true (to about 0.3 %, at the cost of wider peaks); *No window* only for a whole number of periods.
  - **Scale:** *Amplitude* (a sine's peak amplitude, in the quantity's unit), *Amplitude, dB* (below the strongest peak, down 100 dB), or *Power density* (dB re 1 unit²/Hz, for broadband or chaotic motion).
  - **Trend:** take off the mean (the default), or the straight line through the values (for something that drifts or keeps turning, such as a crank's angle), or nothing.
  - **Average** (Welch): the average of half-overlapping segments a quarter as long. Steadier, especially for chaotic motion, but four times coarser.
- **Peaks:** the three strongest are dotted and labelled with their frequency. Their frequency and height are refined between bins (a parabola through the logarithms of three bins), to a small fraction of 1/span. The strongest is the readout beside the title: frequency and amplitude.
- **Hovering:** the frequency and value under the mouse; near a peak, its frequency, period, amplitude and damping ratio ζ ≈ (f₂ − f₁)/(2f₀) from where it falls to 1/√2. When the peak is too sharp to measure against the window's own width (as a lightly damped one is over a short span), it says only ζ < the most it could be.
- **The record's limit:** the record holds one value per drawn frame, so nothing above half that rate: 30 Hz at speed 1, 300 Hz at 0.1×, 15 Hz at 2×. It is written at the top right, and dashed on the axis when in view. Faster motion (gear teeth, stiff contacts) folds back below it, so slow the speed down to see it.
- **Spectrogram:** spectra of short stretches (a power of two about a twelfth of the span, overlapping by three quarters) side by side: time across, as on the graph (scrolled and zoomed the same), frequency up, amplitude as colour over 60 dB from the strongest (dark to bright; in the drawing styles, their own ramp).
- **The mouse:** over a spectrum, the wheel zooms the frequencies about the mouse (sideways: slides them), and over its value axis the values; dragging slides them; double-clicking fits them again. Over a spectrogram, its frequency axis does the same for the frequencies, and the rest is the graph's time.
- **Not for** phase plots and a bar's diagram: the row is hidden while the graph is one, and comes back as it was.
- **Kept:** a project keeps each graph's choices (Span with the graph's time window).

**Phase plots.** With a graph panel selected, **Shift-click** another quantity, on the same part, another part or the status bar. With none selected, a shift-click opens the quantity in a new graph panel, as a click does.
- **Two quantities:** the graph becomes a phase plot, the first quantity across (x) and the second up (y).
- **Three quantities:** a 3D phase plot, the third along z. Drag it to turn it, and double-click to turn it back. Each axis is scaled to the path shown and labelled with its quantity and largest value.
- **The path:** it shows the path the quantities have traced over the last 20 seconds, the same as a selected joint's trail, fading with age, and a dot at the state now. Hover the path for the time and the values at that point.
- **Changing it:** shift-click a quantity already in the plot to take it out (the first out makes the next one first), and a fourth replaces the third. A plain click goes back to a single quantity against time.
- **Cursor line:** move the mouse over the graph for a vertical line at that time, a dot where it crosses the curve, and the time and value there.
- **Enlarge** (corners out): moves the graph to the middle of the screen, 84 % of the window (at most 960 × 600 px), at its own scale, and keeps it there whatever the view does; **Shrink back** (corners in), or a click anywhere else, puts it back where it was, and **×** closes it. Every panel in the drawing has it.
- **History length:** about the last 5 minutes are kept (20,000 frames). Reset clears the record.

### Equations panel

The top-right panel updates as you edit. It shows the generalized coordinates and degrees of freedom, one equation of motion per coordinate, and the constraints. Collapsible sections list the kinetic and potential energy and every parameter with its value. For a big mechanism, deriving and typesetting can take a moment. The panel then fills with green to show progress, and the new equations appear when it is done. An equation too long to typeset quickly (over about 4 kB of LaTeX, as in the 30-link ring chain) shows a **Show** button instead.

### Friction and heating

Tick **Friction & heating** to add viscous friction in pin joints, rails and gear teeth. It is modelled with a Rayleigh dissipation function. The energy friction removes heats each joint, which glows from red to white and cools by Newton's law of cooling. The status bar shows the heat produced, W, and E + W, which should stay constant when air drag is off.

### Motors

A motor turns its gear with a torque τ, given in N·m; a positive torque turns it anticlockwise. With a no-load speed Ω, the torque falls in a straight line from τ at rest to zero at Ω, as it does for a DC motor. Above Ω the motor brakes. A no-load speed of 0 gives a constant torque whatever the speed.

**The housing.** A motor is a body of its own: a housing, drawn as a box on the gear's axle, that turns about the axle. The motor turns the gear by τ and its own housing back by −τ, as a real motor does. What happens to that reaction depends on how the housing is held:
- **Mounted on the ground:** this is the default when the axle is pinned to the ground. The housing can't turn, and the ground takes the reaction.
- **Joined to other bodies:** with **Join bodies**, click the part of the housing outside the gear, or use the gear inspector's **Join to** under the motor. The housing then pushes back on what it's joined to, such as a frame or an arm.
- **Free:** neither mounted nor joined. The housing spins back the other way.

In the equations, the torque acts on the gear's turn inside its housing, ρ = φ − ψ, as the generalized force Q = (τ − b ρ̇) ∂ρ/∂q with b = |τ|/Ω (so the torque falls to zero at the no-load speed turning the way it pushes, clockwise for a negative torque). This puts +τ on the gear and −τ on whatever the housing is part of, with nothing pushing from nowhere. The housing has a mass, 0.5 kg by default and set in the inspector, and turns as a disk of 0.6 times the gear's radius.

*Very stiff motors.* A slow motor driving almost nothing has a damping b far stiffer than the 1 ms step can follow. With b/m beyond 2/h, where m is the inertia it drives (from the constrained mass matrix), RK4 would blow up. An example is a bascule's motor once its leaf has broken off. Such a motor reaches its no-load speed within a step anyway, so its speed–torque line is made as steep as the step allows, rechecked every 50 steps as the inertia changes:
- **Without a PID controller,** τ and b are scaled together, so the no-load speed stays exact.
- **Under a PID controller,** which sets τ itself, only b is scaled.

The joint forces use the torque as applied.

The equations panel shows the torque. To drive a bar, such as a crank, join a gear to it with **Join bodies**. You can change the torque and the speed while the simulation runs. The status bar adds the motor's work, W_m, to the energy budget, so E + W − W_m stays constant.

**Levers.** The Lever tool (E) gives a motor a control lever, so you can drive it by hand. The lever is drawn on the motor's housing with a coloured knob. A control in the same colour appears in the **lever dock** at the bottom right of the screen: a vertical slot with a handle.
- **Working it:** drag the handle up for forward (anticlockwise), down for reverse, or leave it in the middle for none. Double-click the slot to centre it. It works while the simulation runs, and the lever on the housing tilts to match.
- **Torque:** τ = position × scale, where the position runs from −1 to +1 and the **scale** is the torque at full throw. Select the lever, by clicking it on the housing or the label above its control, to set the scale and colour, centre it or remove it. While a motor has a lever, the lever sets its torque in place of the gear inspector's torque.
- **Speed:** with a no-load speed Ω, the falloff stays b = scale/Ω as the lever moves, as in a DC motor whose voltage the lever sets. So the lever sets the top speed too, position × Ω, and in the middle the motor brakes against being turned.
- **Out of the way:** like the other panels, the dock slides down off the bottom edge when the mouse has been away from it a while, learning how long from how you use it (see *Learning when to go*); the bottom edge alongside it brings it back. It stays while a lever is held.
- **Many levers:** their controls line up side by side. When there are more than fit, the dock scrolls sideways (with a trackpad, the scroll bar, or the mouse wheel), and the edges with controls scrolled out of view fade out.
- **Under the hood:** moving a lever while the simulation runs only changes the torque parameter, so nothing is derived again and the motion carries on smoothly.

**PID controllers.** The PID tool (C) puts a controller on a motor, drawn as a small box marked PID on the motor. A motor has either a lever or a PID controller: adding one replaces the other.
- **The sensor:** after placing the controller, click what it should measure: a joint, bar, rack, gear, wheel or propeller. A menu then lists what can be measured there:
  - joints: x, y, ẋ, ẏ;
  - bars and racks: the centre's x and y, the angle θ, and their rates;
  - gears and wheels: the centre's x and y, the turn φ, and their rates;
  - propellers: the same, plus the spin rate in rpm.

  The sensor is drawn on that part with a flashing light in the controller's colour, wired to the controller. **Choose…** or **Change…** in the controller's inspector picks again.
- **The target:** it starts at the quantity's value as drawn, so the controller first holds things where they are. Set the **target offset** in the controller's inspector. To move the target by hand, give the controller a lever: click its PID box with the Lever tool, or press **Add a lever for the target**. Its control then joins the dock, labelled "PID", and moves the target by its position × scale (in the quantity's units) about the offset. A lever clicked on the motor itself replaces the controller instead.
- **The control law:** u = s (K_p e + K_i ∫e dt − K_d dy/dt), with e = target − y.
  - The output u is the motor's torque, kept within ±the motor's **max torque**.
  - The derivative acts on the measurement (exactly, from the jacobians, for positions and angles; smoothed for rates), so moving the target gives no kick.
  - The integral pauses while the output is at its limit, so it doesn't wind up.
- **Pushing direction:** s = ±1, chosen in the controller's inspector, and changeable while it runs.
  - **Auto (default):** s is the way the motor actually moves the quantity, found when the simulation starts from rowᵀ A g, with A the constrained inverse inertia, row = ∂y/∂q and g the motor's generalized-force direction. So the controller can't push the wrong way. If the motor can't move the quantity there, the controller says so and switches off. That happens when nothing connects the motor to the quantity, or when the machine starts at a dead point for it, such as a crank drawn pointing right with its tip's x measured.
  - **Forward:** s = +1, so a positive torque raises the quantity.
  - **Reverse:** s = −1, so a positive torque lowers it.

  Forward and Reverse override the check, so they drive the controller from a dead point anyway. The menu shows what the check found. Changing the direction clears the integral, because what it had built up pushed the other way.
- **Units:** quantities are in m, m/s, °, °/s and rpm, and the gains are in N·m per unit. The starting gains suit the quantity and scale with the motor's torque. Gains, target and limit can all be changed while it runs; the inspector shows the measurement, target, error and torque live. The controller runs every 1 ms step.

Examples:
- **Robot-arm joint held by a PID controller:** holds its upper arm at the target set by its lever, against gravity and a swinging forearm.
- **Motor car with cruise control:** holds the chassis's speed over the hills; its motor is found to drive with a negative torque.

Example: **Strandbeest leg driven by a crank motor**. Select the foot, joint G, before pressing Play to draw its walking path.

Another example: **Strandbeest with four legs, gear-coupled and motor-driven**. Four Jansen legs stand one after another, each crank a quarter turn from the next, so the legs step in turn. Each crank carries a gear, and coupling rods join pins at the same place on neighbouring gears. Each pair of gears then forms a parallelogram, so all four cranks turn together, like a locomotive's side rods. A motor on the last gear drives them all. The frame is held still, so the legs step in place.

### Chips and wires

A **chip** is a small board fixed on a body, or on the ground, that runs a program to control the machine: its wires take commands to motors and PID controllers and bring back readings from parts. Its program is a Python program (a ROS 2 node, below) or a trained policy ([training controllers](#training-controllers)).

- **Placing a chip:** with the Chip tool (H), click a bar, rack, gear, wheel, propeller or motor housing, or empty space for the ground. It moves rigidly with that body, where it was clicked, and turns with it. It has no mass and adds nothing to the equations of motion.
- **Wiring it:** with the Wire tool (T), click the chip, then:
  - **a motor's housing:** the chip drives the motor, in place of a lever. A motor has one driver: a lever, a PID controller or a chip. Wiring a motor that has a lever replaces the lever; a motor with a PID controller is wired through the controller; a second chip can't drive the same motor.
  - **a PID controller:** the chip sets its target, in place of the controller's lever.
  - **a joint, bar, rack, gear, wheel or propeller:** the chip senses it, reading the same quantities a PID sensor reads.
  - **a gear with a motor:** a menu asks whether the chip drives its motor (or sets its PID controller's target) or senses the gear.

  The chip stays chosen, so several wires can be run from it in a row; click it again, or press Esc, when done.
- **A chip-driven motor** gives no torque until its program commands one. Its speed–torque falloff is that of its torque at full throw, as with a lever, so a command sets both the push and the top speed.
- **Wire length:** a new wire is 5 m long, or a quarter longer than the distance if its ends are farther apart. It is drawn hanging between its ends, sagging with its slack like a cable (h = √(3/8 · D · slack) for ends D apart, kept within 0.3 D + 4 cm so a long slack wire stays tidy), with a plug at its far end.
- **Snapping:** while it runs, each wire is measured every step. As its ends draw apart it tightens, drawn heavier and redder past 80 % of its length. Past its length it snaps for the rest of the run: two short ends hang where it was, the message bar says which wire snapped, and a snap sounds. From then on nothing passes along it. Reset puts it back.
- **Names:** each wire has a name among its chip's topics, from what it reaches: `motor_g3`, `pid_g3`, `joint_b`, `bar_2`, `gear_g1`, with `_2`, `_3` added where two of a chip's wires would share one. Rename it in its inspector (letters, digits and underscores, starting with a letter, as ROS topic names are).
- **The inspector:** a chip's shows the body it is on, its program rate (100 Hz by default), and its wires, each with what it reaches, its length and, while running, how stretched it is (or that it snapped); **Run a wire…** starts the Wire tool from it. A wire's shows its name, length and how far apart its ends are now.
- **Python programs:** a chip's inspector has **New Python program** (a ROS 2 node already wired to the chip's topics, to fill in) and **Upload .py…**; **Download .py** saves it. **Edit program…** opens it in the chip's program window: a code editor with Python's highlighting and indentation (Tab takes the suggestion shown, if one is, as Enter does; otherwise Tab and Shift+Tab indent and unindent by four spaces; Esc, then Tab, moves on out of the editor), long lines scrolling sideways rather than wrapping, suggestions shown as soon as a key is typed and never cut off by the window, completion of the chip's topics (in a string; Ctrl+Space), with the chip's console under it. It helps with Python as VS Code does, through Jedi (the library VS Code's Python extension used before Pylance) on a Pyodide of its own, which loads in a few seconds when the first editor opens: suggestions of names, members and message fields, each with its signature and docs beside the list; typing `(` or `,` in a call shows the function's signature above the line, the parameter being typed in bold with its own description, and its docstring, following the cursor through the call until it leaves it (or Esc; Ctrl/⌘+Shift+Space shows it again); and resting the mouse on a name shows what it is (`def create_timer(timer_period_sec, callback, …)`, `theta: float`) and its docs. This works for Python's own functions, rclpy's (the stand-in's docstrings), the messages' fields (with their units), NumPy once imported, and the program's own functions and classes: their docstrings, or where there is none, the `#` comment just above a `def` or ending the line that sets a variable. A callback's message is known from its annotation (`def on_arm(self, msg: BodyState):`, as new programs and the examples write it). Without the network (Jedi comes from Pyodide's CDN) it falls back to completing message fields and the node's methods after a dot. Each chip has a window of its own, and several can be open. A window is part of the drawing: it pans and zooms with the machine, growing and shrinking as the drawing does, sits under the app's panels, and a dashed pointer runs from it to the chip running its program, following the chip as it moves. A new window opens at its default size (560 × 440 px on screen) whatever the zoom; zooming then scales it from there. Drawn small it keeps its size but shows less: below 0.6× its default scale, only the program's name in its middle (13 px on screen, or smaller to fit); below 0.25×, nothing (a blank panel). Its title bar is its handle (all of it, while collapsed or drawn small): press and move 0.3 cm to drag it; release before that to collapse it to its title bar (the program's name and ×), or to open it out again at its size. Drag its corner to resize it. **Enlarge** (corners out) holds it in the middle of the screen (84 % of the window, at most 960 × 600 px, at its own scale), and **Shrink back** (corners in), or a click elsewhere, puts it back. The panel last pressed or opened, a program window or a graph, is selected, outlined in the page's ink (2 px on screen at any zoom); a press on the drawing selects none. It stays open while running. Edits are kept with Ctrl/⌘+S, on clicking out of the window and on closing it, each as one undo step, and apply at the next Play (while running it says so). When the program stops with an error, its line is marked and the error shown above the console. The program is written as for ROS 2, with `rclpy`: a node, its publishers, subscriptions and timers, its clock, logger and parameters. The chip's topics are its wires': a motor's `motor_g1/command` (`std_msgs/Float64`, torque in N·m) and `motor_g1/state` (`sensor_msgs/JointState`: turn, rate, torque); a PID controller's `pid_g1/target` and `pid_g1/state` (`linkage_msgs/PidState`); a part's `bar_2/state` (`linkage_msgs/BodyState`: x, y, θ, ẋ, ẏ, ω, and spin for a propeller, in SI units); and `wire_status` (`linkage_msgs/WireStatus`: which wires are connected, sent first and when one snaps). While it runs (click the chip, or select it before Play), the chip's inspector shows its **ROS graph**, as `rqt_graph` draws one: each node an oval (its timers under its name), each topic a box, arrows from a publisher to its topic and from a topic to each subscriber, laid out from what comes into the chip at the top to the commands to its wires at the bottom. Each wire's topic says what it comes from or goes to ("from bar 1", "to motor M1"), a snapped wire's is drawn broken, and one no node uses is faint. It follows the program as it makes or ends nodes, publishers, subscriptions and timers; a trained policy shows as one node, from what it observes to what it commands. How to write a program, topic by topic, is in [Writing chip programs](chip-programs-guide.md). The keyboard is a topic too, as a ROS teleop node would publish it: `/keyboard` (`linkage_msgs/KeyEvent`: the key, as `'w'`, `'space'` or `'ArrowUp'`; the physical key; pressed or released; and the keys held), one topic for every chip that subscribes. While a run goes and a chip's program listens to it, keys pressed on the page go to the chips, each press and release (not the keyboard's repeats) at the chip's next tick, and the status bar says so; the app's shortcuts then take Option (Alt on Windows): Option+Space pauses, Option+R resets. Keys typed in a field or an editor stay there, and Ctrl/⌘ keys stay the app's. A key still held when the page loses the keyboard, or as the run pauses and it is let go, is released to the chips.
  - **How it runs:** Play runs the script once; `rclpy.spin(node)` ends it there, and from then on the chip calls the node's callbacks at its ticks (its program rate): first the subscriptions, with the readings of that moment, then the timers that are due (their periods rounded to whole ticks, each first one period after it was made). What a tick publishes drives the motors and controllers until the next tick. The run never steps past a tick before the program has answered, so a run with chips repeats exactly. Time is simulated time, on the node's clock and in `time.time()`; `time.sleep` is refused (a callback must return). `random` is seeded per run.
  - **Python** is Pyodide, in a worker beside the page, loaded the first time a program runs (about 13 MB, then kept; NumPy and Pyodide's other packages load when a program imports them). It comes from `vendor/` beside the page when the page is served (`npm run preview`, `linkage-lab serve`) and from the CDN otherwise. A program cannot reach the page, its storage or the network.
  - **The console** in the chip's inspector shows what the program prints and logs (`get_logger().info(…)`), and its errors with their tracebacks. An error stops that chip (the message bar gives the line); what it drives is cut off, as if its wires snapped. A program that does not answer within 50 ms is stopped, Python is restarted, and the run pauses. When the programs take longer than real time allows, the run goes in slow motion and the status bar says so ("chips: 0.6× real time").
  - **Files and parameters:** **Attach files…** adds files the program reads by name (`open('table.csv')`, or `linkage.attachment(name)`). Each `declare_parameter('gain', 2.0)` in the program gets a field in the inspector: blank for its default, or a value, read in the default's type. Changes apply at the next Play.
  - **Programs from files:** a design file's programs are asked about before they first run; programs written or uploaded here, the examples', and the user's own projects' are not.
  - **Not supported:** services, actions and futures say so when used; topics outside the chip's wires work between the chip's own nodes.
  - **Block programs:** **New block program** starts one built from blocks, Scratch-style, and **Edit blocks…** opens the block editor in the chip's program window. Events (*when the program starts*, at the chip's first tick; *every n ms*; *when a wire updates*; *when a wire snaps*; *when key … pressed*) hold the blocks that run; motors (*set motor torque*, *a motor's turn, speed or torque*), PID controllers (*set PID target*, *its measurement, target, error or output*), sensors (*a part's x, y, angle, ẋ, ẏ, ω or spin*) the keyboard (*key … held?*), and the chip (*time*, *wire connected?*, *say … to the console*, *parameter*) come with Blockly's logic, loops, maths, text, lists, variables and functions. Dropdowns list the chip's wires. Blocks work in the app's display units (°, °/s, rpm). A block outside an event is greyed out and does nothing. Behind the scenes the blocks compile to Python, which is never shown or saved; an error marks its block, and a block naming a wire that has gone stops the program there. Blockly loads the first time a block program is edited or runs (from `vendor/` beside the page, or the CDN).
  - **Examples:** *Robot-arm joint swept by a chip's block program* (the same sweep, as blocks), *Robot-arm joint swept by a chip's Python program* (the PID controller's target set to a sine, with its amplitude and period as parameters) and *Motor car driven by a chip until its wire snaps* (the program holds the wheel's speed, and is told when the wire snaps).
- **Editing:** a chip goes wherever its body goes. Copying a body copies the chips on it, with their wires whose far end is copied too. Deleting a body deletes the chips on it and the wires to it. When a bar breaks, a chip on it goes with the piece it sits on. Chips and wires are saved in designs and projects; designs saved before chips existed open with none.

### Training controllers

A chip's controller can be learned instead of written: a neural network trained, outside the app, to drive what the chip is wired to from what it senses. The training runs the app's own physics, so the network meets the mechanism exactly as the app simulates it. How to train one, step by step, is in the [training guide](training-guide.md); how it is built, in [training-plan.md](training-plan.md).

- **The example:** *Pendulum to swing up, with a chip for training* (Basics) hangs a pendulum from a motor too weak to lift it straight up: 1 N·m against the 2.6 N·m that holding it out sideways takes. A chip on the ground drives the motor and senses the bar, 50 times a second.
- **Exporting:** **Export package** (Save & load) writes the design as a mechanism package (`.llpkg`).
- **Training:** with Python set up (see [introduction.md](introduction.md#commands)), `linkage-lab train SPEC.json PACKAGE.llpkg` trains on it. The spec is a JSON file saying what the network observes (fields of the chip's readings), what it commands (the chip's motor or PID wires, each with its range), the reward and what ends an episode (expressions over any quantity of any part, the energies, contacts, wires' stretch, the time), the episode's length, how the start and the mechanism vary, the algorithm (PPO or SAC) and the network. `python/examples/swing_up.json` is the example's first: with PPO it learns to swing the pendulum up in under a minute, but not to hold it there. `python/examples/swing_up_balance.json` (SAC, a reward for being still near the top) swings it up in 2.2 to 2.9 s and holds it upright, trained in about 2 minutes.
- **Looking back:** the side panel's **Training** block opens a run (**Open folder**, or **Open zip** for a zip of one; no server needed, on any computer). The Training panel shows the run in brief (chip, algorithm, steps, best evaluation, what it observes and commands), its learning curve (the recent training episodes' return by step, each evaluation as a dot), its recorded episodes and its checkpoints. **Reload** reads a run that is still training again.
- **Replaying:** **Replay** on an episode opens the run's design in place of the drawing (Undo brings yours back), set up with the settings it was trained with, and plays the episode on it. Play, Pause and Step work it as a run; it stops at its end, and Play then starts it again; Reset ends it. The status bar says which episode and how far through. Pause and click a part to measure it: measurements, graphs, phase plots, joint forces and beam diagrams show the recorded frames (their recorded accelerations and loads), as for a run in the app. Parts can't be pulled, and bars don't break: a replay is a record. The panel steps aside while it plays; **Show run** brings it back. If this version of the app derives the design differently from the one it was trained with, it says so.
- **Putting a policy on its chip:** the Training panel lists the run's checkpoints; clicking one (**best**, or a step) puts that policy on the chip it was trained for, as the chip's program. If the drawing has no such chip, with the topics the policy observes and commands, the run's own design is opened (Undo brings the drawing back). Then **Play** shows the network driving the mechanism. A chip's inspector shows its policy (algorithm, steps trained, evaluation return, what it commands), and **Load policy files…** puts a policy on that chip from its two files (choose the checkpoint's `.json` and `.npz` together); **Remove** takes it off. The example's best policy swings the pendulum up in about 3 s. Policies run in the app itself, with no download, 50 times a second as the chip's rate says.
- **Check in browser:** an evaluation episode's **Check** runs that step's policy in the app, from the episode's recorded start (its state and the parameters it was varied to), and reports how far the two runs part at their frames. With the training engine running the app's own physics, they part only by the policy's arithmetic: about 5 × 10⁻⁶ rad over 6 s for the example.
- **Describing a training run:** the Training block's **New training…** opens the spec editor for the drawing's chip:
  - **It observes:** tick the fields of what the chip reads (all, to start).
  - **It commands:** tick the chip's motors and controllers, each with its range (a motor's starts at its torque either way).
  - **Reward, each step:** add terms, each a weight times: a value (a field the chip reads, or any quantity of any part: as it is, squared, its distance from a target, squared or not, or the cosine of its difference from a target, for an angle), the effort (a command squared), an energy, an event once when it happens (a wire snapping, the solver failing), or an expression of your own (see `python/linkage_lab/reward.py`).
  - **An episode ends when:** its time is up, the solver fails, or a value (or its size) goes above or below a limit, an event happens, or an expression of your own holds.
  - **Episodes:** their length; coordinates to start moving at a rate drawn from a range.
  - **Engine:** what simulates during training: **Node** (the app's own physics, headless) or **C++** (the same physics ported, everything included: ground contact, slider stops, propellers, friction and every integrator; 1.1 to 1.8 times as fast per thread, and run in threads). With the fixed-step integrators the two agree within 10⁻⁹ over 2 s, except on chaotic mechanisms. With RK45 they agree until a sub-step is taken differently, then within its tolerance.
  - **Vary the mechanism, each episode:** parameters (masses, lengths, gravity, …), each drawn from a range (±20 % to start).
  - **How it learns:** PPO or SAC, steps, learning rate, discount, its batch settings, the network's layers and activation, environments, seed, evaluations, recording.

  **Start training** (opened from the training server) starts it; **Save spec…** saves it for `linkage-lab train`; **Load spec…** fills the form from a file (what it leaves out as for a new spec); **Start over** goes back to a spec made for the chip. The spec belongs to the project open: saved in it (gallery and file), back when it is opened, kept in the browser over a reload, and replaced when an example or another project opens.
- **Training from the app:** `linkage-lab serve` starts a local training server and opens the app from it (its address carries a token: only this computer, with it, may talk to the server). The Training block then says which server it is on and offers **Runs** (the server's runs of the project open, newest first, each to open; tick *every project's* for all of them, with whose each is) and **Start training…**: the spec editor, whose **Start training** trains the drawing, packaged with the Simulation block's settings, on the server, as a run of the project open (the server keeps its id and name in the run's `project.json`). The Training panel follows it live: the learning curve grows as it trains, and recorded episodes and checkpoints appear as they are written. **Pause**, **Resume** and **Stop** control it (a stopped run still checkpoints its last policy); closing the page leaves it training, and **Runs** finds it again. One run trains at a time; others wait their turn.
- **The record:** each run is a folder: its spec and package, a metrics line per update, recorded episodes (the app's own record of each frame, with what the network did), and checkpoints of the policy, the best kept as `best`. A policy is saved as NumPy arrays (for a chip), as `policy.json` (what it observes and commands, in the chip's terms) and as ONNX (for other tools).

### Propellers

A propeller is a 3D rigid body kept to the plane. Its spin axis lies in the plane, so the rotor disk is seen edge-on, and the blades are drawn as their projection onto the page: each blade shows foreshortened as it turns out of the page, and blades behind the page are paler.
- **Drawing:** with the Propeller tool (P), click the centre, then the edge of a blade. The line from the centre to the edge is the blade line, its length the radius. The spin axis is square to it, and an arrow shows which way it pushes.
- **Coordinates:** a free propeller has four, x and y of its centre, the hub's yaw θ in the plane, and the blades' spin φ about the axis. They are Euler angles: turn by θ about the axis out of the page, then by φ about the spin axis. Its centre is a joint, so bars can be pinned to it; join it to a body (Join bodies, J) to carry it, which leaves only φ.
- **Kinetic energy:** in body axes (spin axis, blade 1, third axis) its angular velocity is ω = (φ̇, θ̇ sin φ, θ̇ cos φ). The 3D rigid-body energy ½ m v² + ½ ωᵀ I ω, without the out-of-page coordinate and the tilt out of the plane, is T = ½ m (ẋ² + ẏ²) + ½ (I₁ φ̇² + I₂ θ̇² sin²φ + I₃ θ̇² cos²φ). The blades are rods with a chord of 0.16 R, holding 80% of the mass, and the hub is a small disk. With three or more blades, I₂ = I₃. With two, the yaw inertia I₂ sin²φ + I₃ cos²φ swings widely as the blades turn: a free two-bladed rotor yaws in bursts whenever its blades stand out of the page.
- **Motor:** by default a propeller has none and is a free body. A motor (O) spins its blades, and its housing is the hub: mounted on the ground, free, or joined to other bodies, as with a gear's housing. Its default is fast, 0.5 N·m and 3000 rpm no-load. A lever (E) works on it too.
- **No collisions:** a propeller touches nothing.
- **Braked:** ticking it in the inspector stops the blades spinning.

**The air.** With n the spin in revolutions per second, D the diameter and ρ the air density, the standard propeller model [(NASA)](https://ntrs.nasa.gov/api/citations/20205010582/downloads/Simmons_Propeller_SID_v2.pdf) gives thrust T = C_T ρ n² D⁴ and torque Q = C_Q ρ n² D⁵. The coefficients depend mainly on the advance ratio J = V/(nD). Here:
- **Thrust along the axis:** T = ±ρD⁴C_T n|n| − ρD³(C_T/J₀)|n| V_axial. The coefficient falls linearly with J and reaches zero at J₀, so a propeller moving along its axis pushes less. It reverses with the spin; tick **Pitch reversed** for a propeller of the other hand.
- **Air torque against the spin:** Q = −ρD⁵C_Q n|n|.
- **Rotor drag** across the axis: H = −ρD³C_H |n| v. This is the H-force, linear in both speed and spin rate, as found for quadrotors by [Martin and Salaün](https://arxiv.org/pdf/1712.02402v3.pdf).

The forces act at the centre as Q = J_cᵀ(T n + H e), and the torque acts on φ. They are worked out numerically each step, like ground contact. Their work W_a enters the energy budget, so E + W − W_m − W_a stays constant. The defaults are C_T = 0.1, C_Q = 0.007 (C_P = 2πC_Q ≈ 0.044), J₀ = 0.7, C_H = 0.05 and ρ = 1.225 kg/m³. They are typical of small fixed-pitch propellers, and all of them can be set in the inspector.

Example: **Twin-rotor drone with a lever per motor**. A frame carries a motor and propeller at each end, joined into one rigid body: five coordinates (x, y, θ of the frame and the two spins). Its levers are set a little above hover, so it lifts off and climbs. Pull one lever back and it tilts and flies sideways.

### Ground contact

Tick **Ground contact** to add a floor. Joints, bar ends, and gear and wheel rims land on it, bounce, slide and roll.

The ground is a terrain line through waypoints, level beyond the first and the last. A new ground starts flat, just below the machine, with waypoints across it and a metre or more beyond.
- **Select it** by clicking it in Select mode. Its waypoints show as handles.
- **Drag a waypoint** up or down to shape hills and dips, or set its x and height in the inspector.
- **Double-click** the ground to add a waypoint. **Delete** removes the selected one; a ground keeps at least two.

The ground always stays under the machine while you edit. A waypoint dragged up stops where the ground would touch a joint or gear rim. Moving a part below the ground, by dragging a joint for example, lowers the waypoints around it until the part is above the ground again.

**Contact on a terrain.** Each joint is checked against the terrain segment beneath it, using that segment's normal and direction. A gear or wheel rim is checked against the nearest points of the terrain: each segment its centre is above, and each crest waypoint it is rolling over. So a wheel pivots smoothly over a peak, and in a dip it can rest on both sides at once. A rim's friction acts on its slip, the speed of the tyre against the ground, so a free wheel rolls without slipping and a braked one skids. Friction tracks distance along the terrain line, so its hold doesn't jump at a corner. A bar can't cross a straight stretch before one of its ends does, but it can rest across a peak with both ends in the air. So each peak (a waypoint where the terrain turns downhill) is also checked against the bars, and pushes a bar up where it pokes above it.

- **Restitution** sets how bouncy impacts are: 1 bounces back to the full height, 0 stops dead. A dropped mass rebounds to e² of its drop height.
- **Friction μ** holds a point where it landed (static friction) until the sideways force reaches μ times the normal force, then lets it slide. A block on a slope stays put when μ > tan α and otherwise slides at g(sin α − μ cos α).

Contact is a stiff spring and damper at each touching point, applied as a generalized force Q = Jᵀ F. The spring's stiffness is scaled by the effective mass the contact pushes against, worked out from the mass matrix and the constraints. The same idea sets contact softness in the MuJoCo physics engine. So every contact responds at the same rate (250 rad/s) whatever it carries. A 5 g fingertip and a 70 kg leg are equally stable, and anything resting on the ground sinks only about 0.16 mm.

The damper is calibrated so the restitution you set is the one you get. It never pulls the point down, so an uncalibrated damper would bounce higher than the textbook formula predicts. Near the ground each 1 ms step is split into four (or eight for very dead impacts), because contact forces switch on and off within a few milliseconds. Energy lost in impacts and sliding is counted in the heat W, so E + W stays constant. The equations panel describes the contact model in its own section. These forces are computed each step and are not part of the symbolic equations.

**Following.** Tick **Follow** (View block) to have the view keep with something while it runs. The button beside it names what: *the mechanism* at first.
- **Choosing:** press the button, then click a bar, rack, gear, wheel or propeller (a chip stands for the body it is on, a lever or controller for its motor's housing); click empty space for the whole mechanism, or press Esc to leave it. It works while editing, running or paused, and ticks Follow. A spring or a joint with no body under it is not taken. Or right-click a body: **Follow it with the view** (again to stop).
- **The mechanism:** the view pans so that its moving joints' centre stays in the middle, as suits the rimless wheel or the motor car.
- **A body:** the view moves and turns with it. The body stays at one angle on the screen, easing to the middle of the free canvas, and everything else moves about it: the drawing, the ground, the grid, the background (its sky and weather too) and the panels' places in the drawing. Text, panels and the scale bar stay upright. The view starts from the turn it has, so nothing jumps.
- **The path of a selected joint** is then the one the view shows: traced in the body's frame (a joint fixed on the body traces none). It begins again when what is followed changes.
- **Working it:** parts are pulled, measured and right-clicked where they show, and the wheel zooms about the mouse. Paused, the view can be panned, and stays turned.
- **Upright again:** gradually when Follow is unticked or the mechanism chosen; at once when the run ends (the body staying where it was on the screen) and while the background is being edited. Fit view starts upright; a body still followed turns it again.
- **Kept:** a project keeps the body, and its view upright. A body deleted, or another drawing opened, leaves the mechanism. A bar that breaks: its first piece is followed.

Examples:
- **Motor car on wheels over hills:** two wheels on a chassis, the rear one driven by a motor whose housing is joined to the chassis. It climbs and rolls over the hills, nosing up as it pulls away because the chassis takes the motor's reaction, then cruises at the motor's no-load speed.
- **Rimless wheel walking down a slope:** McGeer's (1990) simplest passive walker. It walks with no motor, at a steady pace set by the slope.
- **Box dropped onto the floor**.
- **Chain dropped onto the floor**.

### Sound

Tick **Sound effects** in the settings (on by default) and set the **Volume**; both are remembered. Every sound is synthesised in the browser with the Web Audio API, so nothing is downloaded. Audio starts with your first click or key press, as browsers require.

**While editing**, actions make short sounds:
- **Bars:** a wooden knock.
- **Racks:** a ratchet.
- **Springs:** a boing.
- **Gears:** a metallic ting.
- **Wheels:** a rubbery bump.
- **Propellers:** a whoosh.
- **Teeth snapping into mesh:** a clink.
- **Pins and rails:** a snap; freeing a joint plays it in reverse.
- **Joining bodies:** a clunk; separating them plays it in reverse.
- **Fixing an angle:** two ticks.
- **Locking a gear:** a latch.
- **Hanging a mass:** a thunk.
- **Deleting:** a pop.
- **Undo:** a falling blip.
- **Copy and paste:** blips.
- **Loading an example:** a chime.
- **Adding or removing a motor:** it whirs up or down.
- **Lever:** clicks like a ratchet every 5% of throw as you move it.
- **Play, pause and reset:** each has its own chime.
- **Solver failure:** a buzz.

**While running**, the machine is heard as it moves:
- **Motors** whine with their speed, and strain louder and brighter as their torque rises.
- **Propellers** whoosh with their spin, chopping the air at the blade-pass rate (blades × rev/s) and humming at it once it is fast.
- **Gear and rack teeth** tick at their tooth-passing rate, the pitch speed divided by the tooth pitch. Slowly turning gears click tooth by tooth; fast ones whir.
- **Landings** thud louder for faster impacts, and lower and fuller for heavier ones, using the effective mass the contact stopped. A **slider hitting an end stop** clacks.
- **Wheels** rumble as they roll and squeal when they skid. **Joints sliding along the ground** scrape.
- **Fast-moving parts** swish through the air, and **hot friction** sizzles when friction and heating is on.

The simulator reports what these sounds need: impacts with their speed and effective mass, how fast rims roll and slip, how fast joints scrape, motor speeds and torques, and mesh pitch speeds.

### Limitations

- Everything is in a plane, and bars are uniform rigid rods.
- Gears are external spur gears and straight racks. There are no ring gears.
- Parts only collide with the ground, not with each other. The ground is a terrain line through waypoints, and very steep bars, over 60°, only touch it at their ends. Contact is slightly soft: resting parts sink about 0.16 mm, and fast impacts a few millimetres.
- Springs have no mass, and friction is viscous (proportional to speed).
