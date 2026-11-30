import type { Page } from '@playwright/test';
import { Buffer } from 'node:buffer';
import { writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import process from 'node:process';
import { pathToFileURL } from 'node:url';
import { presets } from '../src/ui/presets';
import { barMid, expect, lab, type Lab, open, openExample, servePyodide, test } from './lab';

test.describe('every example opens and runs', () => {
  presets.forEach((p, i) => {
    test(p.name, async ({ page }) => {
      await servePyodide(page); // (the examples with Python programs)
      const errors = await open(page);
      await openExample(page, i);
      await page.keyboard.press('Space');
      await page.waitForTimeout(700);
      const state = await lab(page, (l) => ({ running: l.running, error: l.simError, finite: !!l.sim && [...l.sim.q, ...l.sim.qd].every(Number.isFinite) }));
      expect(state).toEqual({ running: true, error: null, finite: true });
      await page.keyboard.press('r');
      expect(await lab(page, (l) => l.sim)).toBeNull();
      expect(errors).toEqual([]);
    });
  });
});

test('measuring a bar, its graphs, a phase plot and a beam diagram', async ({ page }) => {
  const errors = await open(page);
  await openExample(page, 0);
  await page.locator('#step').dispatchEvent('click'); // (pressed itself: the side bar may have slid away)
  const id = await lab(page, (l) => l.design.links[l.design.links.length - 1].id);
  await page.mouse.click(...(await barMid(page, id)));
  const rows = page.locator('#inspector .m-row');
  await expect(rows.first()).toBeVisible();
  expect(await rows.count()).toBeGreaterThan(10);
  await rows.nth(0).dispatchEvent('click'); // (pressed themselves: the inspector may have slid away)
  await expect(page.locator('.graph-panel')).toBeVisible();
  await rows.nth(1).dispatchEvent('click', { shiftKey: true });
  await expect(page.locator('.graph-panel .g-title')).toContainText('2D phase');
  await page.locator('#inspector .m-row.m-beam').first().dispatchEvent('click');
  await expect(page.locator('.graph-panel .g-title')).toContainText('along');
  await page.keyboard.press('Space');
  await page.waitForTimeout(500);
  await page.keyboard.press('Space');
  await expect(page.locator('#inspector .m-val').first()).not.toHaveText('–');
  expect(errors).toEqual([]);
});

test('drawing parts, undo, and pulling while running', async ({ page }) => {
  const errors = await open(page);
  await openExample(page, 0);
  const before = await lab(page, (l) => l.design.links.length);
  await page.mouse.move(1000, 300);
  await page.keyboard.press('b');
  await page.mouse.click(1000, 300);
  await page.mouse.click(1150, 320);
  await page.keyboard.press('g');
  await page.mouse.click(1000, 600);
  await page.mouse.click(1050, 600);
  expect(await lab(page, (l) => [l.design.links.length, l.design.gears.length])).toEqual([before + 1, 1]);
  await page.keyboard.press('Escape');
  await page.keyboard.press('ControlOrMeta+z');
  expect(await lab(page, (l) => l.design.gears.length)).toBe(0);
  await page.keyboard.press('Space');
  const id = await lab(page, (l) => l.design.links[l.design.links.length - 1].id);
  const at = await barMid(page, id);
  await page.mouse.move(...at);
  await page.mouse.down();
  await page.mouse.move(at[0] + 60, at[1] - 40, { steps: 5 });
  await page.waitForTimeout(300);
  await page.mouse.up();
  expect(await lab(page, (l) => l.simError)).toBeNull();
  expect(errors).toEqual([]);
});

test('a chip on a bar, wired to a joint, and its wire snapping when stretched', async ({ page }) => {
  const errors = await open(page);
  await openExample(page, 0);
  await page.locator('#toolbar').hover(); // bring the side bar in, then away again
  await page.mouse.move(700, 450);
  // the Chip tool on bar 1's middle, then the Wire tool from the chip to the bar's far joint
  const at = await barMid(page, 0);
  await page.keyboard.press('h');
  await page.mouse.click(...at);
  expect(await lab(page, (l) => l.design.chips)).toEqual([{ id: 0, on: { kind: 'link', id: 0 }, at: expect.any(Array), rateHz: 100, program: null }]);
  const joint = await page.evaluate(() => {
    const l = (window as unknown as { linkageLab: Lab }).linkageLab;
    const bar = l.design.links.find((x) => x.id === 0)!;
    const p = l.design.points.find((x) => x.id === bar.b)!;
    return l.toScreen([p.x, p.y]);
  });
  await page.keyboard.press('t');
  await page.mouse.click(...at);
  await page.mouse.click(...joint);
  expect(await lab(page, (l) => l.design.wires!.map((w) => [w.chip, w.to.kind, w.length]))).toEqual([[0, 'sensor', 5]]);
  await expect(page.locator('#hint')).toContainText('Wired chip C1');
  await page.keyboard.press('Escape');
  // a run with slack: nothing snaps; then a wire shorter than the motion stretches it
  await page.keyboard.press('Space');
  await page.waitForTimeout(500);
  expect(await lab(page, (l) => l.simError)).toBeNull();
  await page.keyboard.press('r');
  await lab(page, (l) => (l.design.wires![0].length = 0.02));
  await page.keyboard.press('Space');
  await expect(page.locator('#hint')).toContainText('snapped', { timeout: 5000 });
  await page.keyboard.press('r');
  expect(errors).toEqual([]);
});

test('a Python program uploaded to a chip drives its motor; errors, stuck programs and programs from files', async ({ page }) => {
  test.setTimeout(90_000);
  await servePyodide(page);
  const errors = await open(page);
  await openExample(page, presets.findIndex((p) => p.name.startsWith('Pendulum to swing up')));
  await lab(page, (l) => l.select({ kind: 'chip', id: 0 }));
  const upload = async (name: string, source: string) => {
    const file = test.info().outputPath(name);
    await writeFile(file, source);
    const [chooser] = await Promise.all([page.waitForEvent('filechooser'), page.locator('#i-uploadprog').click()]);
    await chooser.setFiles(file);
    await expect(page.locator('#hint')).toContainText(`${name} is chip C1's program`);
  };
  const node = (tick: string) => `import rclpy\nfrom rclpy.node import Node\nfrom std_msgs.msg import Float64\n\nclass Push(Node):\n    def __init__(self):\n        super().__init__('push')\n        self.out = self.create_publisher(Float64, 'motor_g1/command', 10)\n        self.create_timer(0.02, self.tick)\n        self.get_logger().info('ready')\n\n    def tick(self):\n${tick}\n\nrclpy.init()\nrclpy.spin(Push())\n`;
  // a constant push: the pendulum swings from rest, and the console shows what the node logged
  await upload('push.py', node('        self.out.publish(Float64(data=0.8))'));
  await page.keyboard.press('Space');
  await expect(page.locator('#i-console')).toContainText('[INFO] [push]: ready', { timeout: 30_000 });
  await page.waitForTimeout(500);
  expect(await lab(page, (l) => (l.sim ? Math.abs(l.sim.qd[0]) : 0))).toBeGreaterThan(0.1);
  await page.keyboard.press('r');
  // a program cannot reach the network
  await upload('net.py', "import js\nprint('network:', [n for n in ('fetch', 'XMLHttpRequest', 'WebSocket', 'importScripts') if hasattr(js, n)])\n");
  await page.keyboard.press('Space');
  await expect(page.locator('#i-console')).toContainText('network: []', { timeout: 10_000 });
  await page.keyboard.press('r');
  // an error: the message bar gives its line, the console its traceback
  await upload('broken.py', node('        self.out.publish(Float64(data=1 / 0))'));
  await page.keyboard.press('Space');
  await expect(page.locator('#hint')).toContainText("Chip C1's program stopped at line 13: ZeroDivisionError: division by zero", { timeout: 10_000 });
  await expect(page.locator('#i-console')).toContainText('Traceback');
  await page.keyboard.press('r');
  // a program that never returns: Python is stopped and the run paused
  await upload('stuck.py', node('        while True:\n            pass'));
  await page.keyboard.press('Space');
  await expect(page.locator('#hint')).toContainText('did not answer within 50 ms', { timeout: 10_000 });
  expect(await lab(page, (l) => l.running)).toBe(false);
  await page.keyboard.press('r');
  // a program that came with the design (not written or uploaded here) is asked about first
  await lab(page, (l) => ((l.design.chips![0].program as unknown as { source: string }).source += '\n# from a file\n'));
  await page.keyboard.press('Space');
  await expect(page.locator('.dialog')).toContainText('Run the programs in this design?', { timeout: 10_000 });
  await page.locator('.dialog button[data-id="cancel"]').click();
  await expect(page.locator('#hint')).toContainText('you chose not to run the programs');
  await page.keyboard.press('r');
  expect(errors).toEqual([]);
});

test('the code editor: editing and saving a program, undo, completion, and an error marked on its line', async ({ page }) => {
  test.setTimeout(90_000);
  await servePyodide(page);
  const errors = await open(page);
  await openExample(page, presets.findIndex((p) => p.name.startsWith('Motor car driven by a chip')));
  await lab(page, (l) => l.select({ kind: 'chip', id: 0 }));
  await page.locator('#i-editprog').click();
  const panel = page.locator('.program-window');
  await expect(panel).toBeVisible();
  await expect(panel.locator('.cm-content')).toContainText('class Driver(Node):');
  expect(await panel.locator('.cm-content').evaluate((e) => getComputedStyle(e).cursor)).toMatch(/^url\("data:image\/svg\+xml,.*"\) 8 12, text$/); // (the set's text bar)
  // an edit, kept with Ctrl/⌘+S: one undo step
  await panel.locator('.cm-content').click();
  await page.keyboard.press('ControlOrMeta+End');
  await page.keyboard.insertText("\nprint('edited here')\n");
  await expect(panel.locator('.pp-state')).toContainText('changed');
  await page.keyboard.press('ControlOrMeta+s');
  await expect(panel.locator('.pp-state')).toHaveText('');
  expect(await lab(page, (l) => (l.design.chips![0].program as unknown as { source: string }).source.endsWith("print('edited here')\n"))).toBe(true);
  await page.mouse.click(700, 600); // (out of the panel: the app's keys again)
  await page.keyboard.press('ControlOrMeta+z');
  await expect(panel.locator('.cm-content')).not.toContainText('edited here');
  // Tab indents (four spaces) rather than leaving the editor; a long line scrolls sideways, not wrapped
  await panel.locator('.cm-content').click();
  await page.keyboard.press('ControlOrMeta+End');
  await page.keyboard.insertText('\nif True:\n');
  await page.keyboard.press('Shift+Tab'); // (back to the line's start, whatever the auto-indent did)
  await page.keyboard.press('Shift+Tab');
  await page.keyboard.press('Tab');
  await page.keyboard.insertText("x = 'tabbed'");
  await expect(panel.locator('.cm-content')).toBeFocused();
  expect(await panel.locator('.cm-line').last().textContent()).toBe("    x = 'tabbed'");
  await page.keyboard.insertText(`  # ${'a long comment, '.repeat(20)}`);
  expect(await panel.locator('.cm-scroller').evaluate((e) => e.scrollWidth > e.clientWidth + 100)).toBe(true);
  expect(await panel.locator('.cm-line').last().evaluate((e) => e.getBoundingClientRect().height)).toBeLessThan(25); // (one line)
  // a right-click on the drawing meets no selection left in the editor (from one, Safari selected the whole page)
  await page.evaluate(() => {
    const w = window as unknown as { selAtMenu: number };
    w.selAtMenu = -1;
    window.addEventListener('contextmenu', () => (w.selAtMenu = window.getSelection()!.rangeCount), { capture: true, once: true });
  });
  await page.mouse.click(1000, 150, { button: 'right' });
  await expect(page.locator('#palette')).toBeVisible();
  expect(await page.evaluate(() => (window as unknown as { selAtMenu: number }).selAtMenu)).toBe(0);
  expect(await page.evaluate(() => window.getSelection()!.type)).not.toBe('Range');
  await page.keyboard.press('Escape');
  // completion: the chip's topics in a string
  await panel.locator('.cm-content').click();
  await page.keyboard.press('ControlOrMeta+End');
  await page.keyboard.insertText("\nx = 'mot");
  await page.keyboard.press('Control+Space');
  await expect(page.locator('.cm-tooltip-autocomplete')).toContainText('motor_g1/command');
  expect(await page.locator('.cm-tooltip-autocomplete').evaluate((e) => !e.closest('.program-window'))).toBe(true); // (on the page: the window does not cut it off)
  await page.waitForTimeout(150); // (CodeMirror ignores taking a suggestion within 75 ms of it showing)
  await page.keyboard.press('Tab'); // (takes the suggestion, rather than indenting)
  await expect(page.locator('.cm-tooltip-autocomplete')).toHaveCount(0);
  expect(await panel.locator('.cm-line').last().textContent()).toBe("x = 'motor_g1/command");
  // an error: Play runs what was saved, and the line it stopped at is marked
  await page.keyboard.press('ControlOrMeta+a');
  await page.keyboard.insertText('import rclpy\n\nraise RuntimeError("no driver today")\n');
  await page.locator('.pp-save').click();
  await page.mouse.click(700, 600); // (out of the panel, whose keys are its own; the side bar may have slid away)
  await page.keyboard.press('Space');
  await expect(panel.locator('.pp-error')).toContainText('Stopped at line 3: RuntimeError: no driver today', { timeout: 30_000 });
  await expect(panel.locator('.cm-lintRange-error')).toHaveCount(1);
  await expect(panel.locator('.pp-console')).toContainText('Traceback');
  await page.keyboard.press('r');
  await panel.locator('.cp-close').click();
  await expect(panel).toBeHidden();
  // Remove takes the program off the chip, and a wire's × the wire: the inspector shows each at once
  await lab(page, (l) => l.select({ kind: 'chip', id: 0 })); // (the clicks on the drawing above chose nothing)
  await page.locator('#i-noprogram').click();
  await expect(page.locator('#i-editprog')).toHaveCount(0);
  await expect(page.locator('#i-newprog')).toBeVisible();
  await expect(page.locator('[data-unwire]')).toHaveCount(1);
  await page.locator('[data-unwire]').click();
  await expect(page.locator('[data-unwire]')).toHaveCount(0);
  expect(errors).toEqual([]);
});

test('the keyboard drives a chip while the run goes (/keyboard), and the shortcuts then take Option / Alt', async ({ page }) => {
  test.setTimeout(120_000);
  await servePyodide(page);
  const errors = await open(page);
  await openExample(page, presets.findIndex((p) => p.name.startsWith('Motor car driven by a chip')));
  await lab(page, (l) => l.select({ kind: 'chip', id: 0 }));
  await page.locator('#i-editprog').click();
  const panel = page.locator('.program-window');
  await panel.locator('.cm-content').click();
  await page.keyboard.press('ControlOrMeta+a');
  await page.keyboard.insertText(`import rclpy
from rclpy.node import Node
from linkage_msgs.msg import KeyEvent

class Keys(Node):
    def __init__(self):
        super().__init__('keys')
        self.create_subscription(KeyEvent, '/keyboard', self.on_key, 10)
        self.get_logger().info('ready')

    def on_key(self, msg):
        self.get_logger().info(f"{msg.key} {'down' if msg.down else 'up'} {msg.pressed}")

rclpy.init()
rclpy.spin(Keys())
`);
  await panel.locator('.cp-close').click(); // (saves it)
  await page.mouse.click(700, 600);
  await page.keyboard.press('Space'); // (not running yet: Space plays)
  await lab(page, (l) => l.select({ kind: 'chip', id: 0 }));
  const console = page.locator('#i-console');
  await expect(console).toContainText('ready', { timeout: 60_000 });
  await expect(page.locator('#status')).toContainText('keys go to the chips');
  await page.keyboard.down('w');
  await page.keyboard.down('ArrowUp');
  await page.keyboard.up('w');
  await page.keyboard.up('ArrowUp');
  await page.keyboard.press('r'); // (the chip's now, not Reset)
  await expect(console).toContainText("w down ['w']");
  await expect(console).toContainText("ArrowUp down ['w', 'ArrowUp']");
  await expect(console).toContainText("w up ['ArrowUp']");
  await expect(console).toContainText('ArrowUp up []');
  await expect(console).toContainText("r down ['r']");
  expect(await lab(page, (l) => l.running)).toBe(true);
  await page.keyboard.press('Alt+r'); // (the shortcut, with Option / Alt)
  await expect.poll(() => lab(page, (l) => l.sim)).toBeNull();
  expect(errors).toEqual([]);
});

test('a running chip’s inspector shows its ROS graph: nodes, topics, what they connect to, a snapped wire', async ({ page }) => {
  test.setTimeout(120_000);
  await servePyodide(page);
  const errors = await open(page);
  await openExample(page, presets.findIndex((p) => p.name.startsWith('Motor car driven by a chip')));
  await lab(page, (l) => l.select({ kind: 'chip', id: 0 }));
  await expect(page.locator('#i-rosgraph')).toHaveCount(0); // (while editing: no run, no graph)
  await page.mouse.click(700, 600);
  await page.keyboard.press('Space');
  await lab(page, (l) => l.select({ kind: 'chip', id: 0 }));
  const graph = page.locator('#i-rosgraph svg');
  await expect(graph).toBeVisible({ timeout: 60_000 });
  await expect(graph.locator('.rg-node')).toHaveText([/driver/]); // (one node)
  await expect(graph.locator('.rg-topic', { hasText: 'motor_g1/command' })).toContainText('to motor M1');
  await expect(graph.locator('.rg-topic', { hasText: 'motor_g1/state' })).toContainText('from motor M1');
  await expect(graph.locator('.rg-topic', { hasText: 'wire_status' })).toContainText('from the chip');
  await page.screenshot({ path: test.info().outputPath('graph.png') });
  // the car drives off until its wire snaps: its topics are drawn broken
  await expect(graph.locator('.rg-topic.rg-dead').first()).toBeVisible({ timeout: 60_000 });
  await expect(graph.locator('.rg-topic', { hasText: 'motor_g1/command' })).toContainText('snapped');
  await page.mouse.click(700, 600);
  await page.keyboard.press('r');
  await lab(page, (l) => l.select({ kind: 'chip', id: 0 }));
  await expect(page.locator('#i-rosgraph')).toHaveCount(0);
  expect(errors).toEqual([]);
});

test('clicking a chip while it runs opens its inspector, with its ROS graph', async ({ page }) => {
  test.setTimeout(120_000);
  await servePyodide(page);
  const errors = await open(page);
  await openExample(page, presets.findIndex((p) => p.name.startsWith('Robot-arm joint swept by a chip’s Python')));
  await page.mouse.click(900, 650); // (nothing selected)
  await page.keyboard.press('Space');
  await page.waitForFunction(() => ((window as unknown as { linkageLab: { sim: { t: number } | null } }).linkageLab.sim?.t ?? 0) > 0.2, null, { timeout: 60_000 });
  await page.mouse.move(900, 300); // (the side panel slides away)
  await page.waitForTimeout(1500);
  const at = await lab(page, (l) => l.toScreen((l.design.chips![0] as unknown as { at: [number, number] }).at));
  await page.mouse.click(at[0], at[1]);
  await expect(page.locator('#inspector h4')).toContainText('Chip C1');
  await expect(page.locator('#i-rosgraph svg .rg-node')).toHaveCount(1);
  await expect(page.locator('#i-rosgraph svg .rg-topic', { hasText: 'pid_g1/target' })).toContainText('to PID on M1');
  expect(errors).toEqual([]);
});

/** The middle of the first `word` in the code editor (px), to hover over it. */
const wordAt = (page: Page, word: string) =>
  page.evaluate((w) => {
    const walk = document.createTreeWalker(document.querySelector('.program-window .cm-content')!, NodeFilter.SHOW_TEXT);
    for (let n = walk.nextNode(); n; n = walk.nextNode()) {
      const k = n.textContent!.indexOf(w);
      if (k < 0) continue;
      const r = document.createRange();
      r.setStart(n, k);
      r.setEnd(n, k + w.length);
      const b = r.getBoundingClientRect();
      return [b.x + b.width / 2, b.y + b.height / 2] as const;
    }
    throw new Error(`no ${w}`);
  }, word);

test('the code editor’s Python help: the signature of the call being typed, docs on hover and beside suggestions', async ({ page }) => {
  test.setTimeout(120_000);
  await servePyodide(page);
  const errors = await open(page);
  await openExample(page, presets.findIndex((p) => p.name.startsWith('Motor car driven by a chip')));
  await lab(page, (l) => l.select({ kind: 'chip', id: 0 }));
  await page.locator('#i-editprog').click();
  const panel = page.locator('.program-window');
  await expect(panel.locator('.cm-content')).toContainText('class Driver(Node):');
  await page.waitForFunction(() => (window as unknown as { linkageLab: Lab }).linkageLab.pythonHelp === 'ready', null, { timeout: 90_000 });
  // hover: what a method is, and a message's field (from its type, `msg: JointState`)
  const hoverDoc = page.locator('.cm-tooltip-hover .cm-py-doc');
  let [x, y] = await wordAt(page, 'create_subscription');
  await page.mouse.move(x, y);
  await expect(hoverDoc).toContainText('def create_subscription(msg_type, topic, callback');
  await expect(hoverDoc).toContainText('Call callback(msg) with each message on a topic');
  expect(await hoverDoc.evaluate((e) => !e.closest('.program-window'))).toBe(true); // (on the page, not cut off by the window)
  [x, y] = await wordAt(page, 'velocity');
  await page.mouse.move(x, y);
  await expect(hoverDoc).toContainText('velocity: list[float]');
  await expect(hoverDoc).toContainText('Its rate (rad/s)');
  // signature help: typing a call shows its signature, the parameter being typed in bold, and its description
  await page.mouse.move(5, 5);
  await panel.locator('.cm-content').click();
  await page.keyboard.press('ControlOrMeta+End');
  await page.keyboard.press('Enter');
  await page.keyboard.type('Driver().create_timer(');
  const signature = page.locator('.cm-py-signature');
  await expect(signature.locator('b')).toHaveText('timer_period_sec');
  await expect(signature).toContainText('the period (s), more than 0');
  await expect(signature).toContainText('every period, in simulated time');
  await page.keyboard.type('0.02, ');
  await expect(signature.locator('b')).toHaveText('callback');
  await page.keyboard.press('Escape');
  await expect(signature).toHaveCount(0);
  await page.keyboard.press('ControlOrMeta+Shift+Space'); // (back on demand)
  await expect(signature.locator('b')).toHaveText('callback');
  await page.keyboard.press('End'); // (past the call's closing bracket: it goes)
  await expect(signature).toHaveCount(0);
  // a suggestion's docs beside the list
  await page.keyboard.press('Enter');
  await page.keyboard.type('Driver().get_lo');
  await expect(page.locator('.cm-tooltip-autocomplete')).toContainText('get_logger');
  await expect(page.locator('.cm-completionInfo')).toContainText('def get_logger()');
  await expect(page.locator('.cm-completionInfo')).toContainText("The node's logger");
  expect(errors).toEqual([]);
});

test('a program window opens at its size, zooms with the drawing, shows less drawn small, drags and collapses by its title bar, is outlined when selected, and points at its chip', async ({ page }) => {
  const errors = await open(page);
  await openExample(page, presets.findIndex((p) => p.name.startsWith('Motor car driven by a chip')));
  await page.mouse.move(800, 640);
  await page.mouse.wheel(0, 300); // (zoomed out before it opens: it still opens at its default size)
  await lab(page, (l) => l.select({ kind: 'chip', id: 0 }));
  await page.locator('#i-editprog').click();
  const win = page.locator('.program-window');
  await expect(win.locator('.cm-content')).toContainText('class Driver(Node):');
  const box = async () => (await win.boundingBox())!;
  const k = () => win.evaluate((e) => Number((e as HTMLElement).style.getPropertyValue('--k')));
  expect([(await box()).width, (await box()).height]).toEqual([560, 440]);
  // the window just opened is selected: outlined
  await expect(win).toHaveClass(/selected/);
  expect(await win.evaluate((e) => getComputedStyle(e).outlineStyle)).toBe('solid');
  const chipOnScreen = () => lab(page, (l) => l.toScreen([-1.2, 0.3])); // (the chip, on the ground)
  const pointerEnd = async () => page.locator('.cp-line').evaluate((e) => [Number(e.getAttribute('x2')), Number(e.getAttribute('y2'))]);
  const pointsAtChip = async () => {
    const [cx, cy] = await chipOnScreen();
    const [px, py] = await pointerEnd();
    expect(Math.hypot(px - cx, py - cy)).toBeLessThan(2);
  };
  await pointsAtChip();
  // dragged by its title bar
  const start = await box();
  const head = (await win.locator('.cp-head').boundingBox())!;
  const grip: [number, number] = [head.x + head.width - 140, head.y + head.height / 2]; // (left of its buttons; the side bar may cover its left end)
  await page.mouse.move(...grip);
  await page.mouse.down();
  await page.mouse.move(grip[0] + 100, grip[1] + 50, { steps: 5 });
  await page.mouse.up();
  const dragged = await box();
  expect(dragged.x - start.x).toBeCloseTo(100, -1);
  expect(dragged.y - start.y).toBeCloseTo(50, -1);
  await expect(win).not.toHaveClass(/collapsed/); // (a drag is not a click)
  // a click on its title bar collapses it to the program's name; another opens it out at its size
  await win.locator('.cp-head').click({ position: { x: 60, y: 8 } });
  await expect(win).toHaveClass(/collapsed/);
  await expect(win).toContainText('C1 · driver.py');
  expect((await box()).height).toBeLessThan(50);
  await win.locator('.cp-head').click({ position: { x: 60, y: 8 } });
  await expect(win).not.toHaveClass(/collapsed/);
  expect([(await box()).width, (await box()).height]).toEqual([dragged.width, dragged.height]);
  // zooming the view scales it with the drawing, and moves it with the drawing
  const zoomAt = async (dy: number) => {
    const b = await box();
    await page.mouse.move(b.x - 20, b.y + 20); // (the drawing beside its corner: zooming about it keeps it in view)
    await page.mouse.wheel(0, dy);
    await page.waitForTimeout(200);
  };
  await zoomAt(150);
  const k1 = await k();
  expect(k1).toBeCloseTo(Math.exp(-150 * 0.0015), 2);
  expect((await box()).width).toBeCloseTo(560 * k1, 0);
  expect((await box()).height).toBeCloseTo(440 * k1, 0);
  await expect(win).not.toHaveClass(/detail-/);
  await pointsAtChip();
  // drawn small (under 0.6), its size holds but it shows only the program's name
  await zoomAt(250);
  const k2 = await k();
  expect(k2).toBeLessThan(0.6);
  await expect(win).toHaveClass(/detail-title/);
  expect((await box()).width).toBeCloseTo(560 * k2, 0);
  await expect(win.locator('.cp-label')).toBeVisible();
  await expect(win.locator('.cp-label')).toHaveText('C1 · driver.py');
  await expect(win.locator('.cp-head')).toBeHidden();
  await expect(win.locator('.cm-content')).toBeHidden();
  // all of it is its handle now: dragged from its middle
  const small = await box();
  await page.mouse.move(small.x + small.width / 2, small.y + small.height / 2);
  await page.mouse.down();
  await page.mouse.move(small.x + small.width / 2 + 40, small.y + small.height / 2, { steps: 5 });
  await page.mouse.up();
  expect((await box()).x - small.x).toBeCloseTo(40, -1);
  await pointsAtChip();
  // drawn smaller still (under 0.25), a blank panel of the same scale
  await zoomAt(600);
  const k3 = await k();
  expect(k3).toBeLessThan(0.25);
  await expect(win).toHaveClass(/detail-blank/);
  await expect(win.locator('.cp-label')).toBeHidden();
  expect((await box()).width).toBeCloseTo(560 * k3, 0);
  // a press on the drawing selects no window
  await page.mouse.click(900, 200);
  await expect(win).not.toHaveClass(/selected/);
  expect(await win.evaluate((e) => getComputedStyle(e).outlineStyle)).toBe('none');
  await zoomAt(-1000); // (back to full detail, selected again by a press)
  await expect(win).not.toHaveClass(/detail-/);
  // enlarged in the middle of the screen (at its own scale), then back where it was
  const atFull = await box();
  await win.locator('.cp-big').click();
  await page.waitForTimeout(100);
  const vw = page.viewportSize()!;
  expect((await box()).width).toBeCloseTo(Math.min(960, vw.width * 0.84), 0);
  expect((await box()).x + (await box()).width / 2).toBeCloseTo(vw.width / 2, -1);
  await expect(win.locator('.cm-content')).toBeVisible();
  await win.locator('.cp-big').click();
  await page.waitForTimeout(100); // (placed at the next frame)
  expect(await box()).toEqual(atFull);
  await win.locator('.cp-head').click({ position: { x: 60, y: 8 } }); // (collapses it, and selects it)
  await expect(win).toHaveClass(/selected/);
  await win.locator('.cp-close').click();
  await expect(win).toHaveCount(0);
  expect(errors).toEqual([]);
});

test('the block editor in a zoomed window: Blockly zoomed with it, a dragged block and the workspace follow the pointer', async ({ page }) => {
  test.setTimeout(60_000);
  await servePyodide(page);
  const errors = await open(page);
  await openExample(page, presets.findIndex((p) => p.name.startsWith('Robot-arm joint swept by a chip’s block')));
  await lab(page, (l) => l.select({ kind: 'chip', id: 0 }));
  await page.locator('#i-editprog').click();
  const win = page.locator('.program-window');
  await expect(win.locator('.blocklySvg')).toBeVisible({ timeout: 20_000 });
  const field = win.locator('.blocklyDraggable', { hasText: '1000' }).first().locator('.blocklyText', { hasText: '1000' });
  const atOne = (await field.boundingBox())!;
  const ed = (await win.locator('.pp-editor').boundingBox())!;
  for (const dy of [-400, 550]) {
    await page.mouse.move(ed.x - 30, ed.y + 40); // (the drawing beside the window)
    await page.mouse.wheel(0, dy);
    await page.waitForTimeout(300);
    const k = await win.evaluate((e) => Number((e as HTMLElement).style.getPropertyValue('--k')));
    expect(k).not.toBeCloseTo(1, 1);
    expect((await field.boundingBox())!.height).toBeCloseTo(atOne.height * k, 0); // (the blocks scale with the window)
    // a block dragged by its hat follows the pointer
    const hat = win.locator('.blocklyDraggable', { hasText: '1000' }).first();
    const b = (await hat.boundingBox())!;
    await page.mouse.move(b.x + 6, b.y + 5);
    await page.mouse.down();
    await page.mouse.move(b.x + 16, b.y + 10, { steps: 5 });
    const d0 = (await win.locator('.blocklyDragging').first().boundingBox())!;
    await page.mouse.move(b.x + 46, b.y + 25, { steps: 10 });
    const d1 = (await win.locator('.blocklyDragging').first().boundingBox())!;
    await page.mouse.move(b.x + 6, b.y + 5, { steps: 10 }); // (and back where it was)
    await page.mouse.up();
    expect(d1.x - d0.x).toBeCloseTo(30, 0);
    expect(d1.y - d0.y).toBeCloseTo(15, 0);
    // so does the workspace, dragged by its background
    const ws = (await win.locator('.blocklyMainBackground').boundingBox())!;
    const tb = (await win.locator('.blocklyToolbox').boundingBox())!;
    const f0 = (await field.boundingBox())!;
    const at: [number, number] = [tb.x + tb.width + 40, ws.y + ws.height * 0.85]; // (below the blocks, clear of the status bar)
    await page.mouse.move(...at);
    await page.mouse.down();
    await page.mouse.move(at[0] - 30, at[1] - 15, { steps: 10 });
    await page.mouse.up();
    const f1 = (await field.boundingBox())!;
    expect(f1.x - f0.x).toBeCloseTo(-30, 0);
    expect(f1.y - f0.y).toBeCloseTo(-15, 0);
    await page.mouse.down(); // (and back, so the blocks stay clear of the toolbox)
    await page.mouse.move(...at, { steps: 10 });
    await page.mouse.up();
  }
  expect(errors).toEqual([]);
});

test('the block editor: a new block program, its toolbox, running blocks, and a block whose wire has gone', async ({ page }) => {
  test.setTimeout(90_000);
  await servePyodide(page);
  const errors = await open(page);
  // the arm example's blocks run: the chip says how far the arm lags
  await openExample(page, presets.findIndex((p) => p.name.startsWith('Robot-arm joint swept by a chip’s block')));
  await lab(page, (l) => l.select({ kind: 'chip', id: 0 }));
  await page.locator('#i-editprog').click();
  const panel = page.locator('.program-window');
  await expect(panel.locator('.blocklySvg')).toBeVisible({ timeout: 20_000 });
  await expect(panel).toContainText('set PID');
  expect(await panel.locator('.blocklyDraggable').first().evaluate((e) => getComputedStyle(e).cursor)).toMatch(/^url\("data:image\/svg\+xml,.*"\) 12 13, grab$/); // (the set's open hand on a block)
  await page.mouse.click(700, 700);
  await page.keyboard.press('Space');
  await expect(panel.locator('.pp-console')).toContainText('error (°):', { timeout: 30_000 });
  await page.keyboard.press('r');
  await panel.locator('.cp-close').click();
  // a new block program on the swing-up's chip: every tick, its motor's torque; the toolbox has the chip's blocks
  await openExample(page, presets.findIndex((p) => p.name.startsWith('Pendulum to swing up')));
  await lab(page, (l) => l.select({ kind: 'chip', id: 0 }));
  await page.locator('#i-newblocks').click();
  await expect(panel.locator('.blocklySvg')).toBeVisible();
  await expect(panel).toContainText('set motor');
  await panel.locator('.blocklyToolboxCategory', { hasText: 'PID' }).click();
  await expect(panel.locator('.blocklyFlyout:not(.blocklyTrashcanFlyout)')).toContainText('set PID');
  await panel.locator('.cp-close').click();
  expect(await lab(page, (l) => l.design.chips![0].program?.kind)).toBe('blocks');
  // its motor's wire deleted: the block is marked, and the run says where
  await lab(page, (l) => (l.design.wires = l.design.wires!.filter((w) => w.to.kind !== 'motor')));
  await page.locator('#i-editprog').click();
  await page.mouse.click(700, 700);
  await page.keyboard.press('Space');
  await expect(panel.locator('.pp-error')).toContainText('Stopped in the marked block', { timeout: 30_000 });
  await expect(panel.locator('.pp-error')).toContainText('motor_g1, which chip C1 no longer has');
  await expect(page.locator('#hint')).toContainText('in a block');
  await page.keyboard.press('r');
  expect(errors).toEqual([]);
});

test('exporting a mechanism package for training', async ({ page }) => {
  const errors = await open(page);
  await openExample(page, 0);
  await page.evaluate(() => delete (window as unknown as { showSaveFilePicker?: unknown }).showSaveFilePicker); // as a download
  await page.locator('[data-block="file"] .block-head').click();
  const [download] = await Promise.all([page.waitForEvent('download'), page.locator('#export-package').click()]);
  expect(download.suggestedFilename()).toMatch(/\.llpkg$/);
  const chunks: Uint8Array[] = await (await download.createReadStream()).toArray();
  expect(chunks.reduce((a: number, b: Uint8Array) => a + b.length, 0)).toBeGreaterThan(10_000);
  expect(String.fromCharCode(chunks[0][0], chunks[0][1])).toBe('PK'); // a zip archive
  await expect(page.locator('#hint')).toContainText('Exported the mechanism package');
  expect(errors).toEqual([]);
});

test('opening a training run and replaying a recorded episode', async ({ page }) => {
  // a small run made here: the swing-up example's package, and an episode recorded on the engine
  const { buildPackage, packPackage } = await import('../src/mechanics/run/package');
  const { EngineServer, OP } = await import('../src/headless/EngineServer');
  const { writeNpz, writeZip } = await import('../src/mechanics/io/npz');
  const { swingUpPendulum } = await import('../src/ui/presets');
  const { defaultFriction } = await import('../src/mechanics/simulate');

  const settings = { gravity: 9.81, damping: 0, friction: defaultFriction(), integrator: 'rk4' as const, step: 0.001, tolerance: 1e-6 };
  const pkg = buildPackage(swingUpPendulum(), settings);
  const bytes = packPackage(pkg);
  const server = new EngineServer();
  await server.open({ package: bytes, chip: 0, envs: 1 });
  const one = new Uint8Array(8);
  new DataView(one.buffer).setUint32(0, 1, true);
  await server.handle(OP.RESET, one);
  const frames = [server.state(0)];
  for (let k = 0; k < 50; k++) {
    await server.handle(OP.STEP, new Uint8Array(new Float64Array([1]).buffer));
    frames.push(server.state(0));
  }
  const col = (k: 't' | 'e' | 'w' | 'wm' | 'wa' | 'phi') => Float64Array.from(frames, (f) => f[k]);
  const mat = (k: 'q' | 'qd' | 'qdd') => ({ data: Float64Array.from(frames.flatMap((f) => f[k])), shape: [frames.length, frames[0][k].length] });
  const n = frames.length;
  const episode = writeNpz(
    { t: col('t'), q: mat('q'), qd: mat('qd'), qdd: mat('qdd'), e: col('e'), w: col('w'), wm: col('wm'), wa: col('wa'), phi: col('phi'), obs: { data: new Float64Array(n * 9), shape: [n, 9] }, actions: { data: Float64Array.from({ length: n }, (_, i) => (i < n - 1 ? 1 : NaN)), shape: [n, 1] }, rewards: Float64Array.from({ length: n }, (_, i) => (i < n - 1 ? 0.1 : NaN)) },
    { loads: frames.map((f) => f.loads), meta: { kind: 'eval', number: 0, step: 4096, return: 5, length: 50, why: 'time' } },
  );
  const enc = new TextEncoder();
  const run = { format: 'linkage-lab-run', version: 1, spec: { algorithm: { name: 'ppo', steps: 8192 }, episode: { seconds: 1 } }, package: pkg.fingerprint, chip: 0, status: 'finished', created: '', finished: '', observations: [{ topic: 'bar_1/state', field: 'y' }], actions: [{ topic: 'motor_g1/command', low: -1, high: 1 }], period: 0.02, envs: 4, versions: {} };
  const zip = writeZip([
    { name: 'run9/run.json', data: enc.encode(JSON.stringify(run)) },
    { name: 'run9/package.llpkg', data: bytes },
    { name: 'run9/metrics.jsonl', data: enc.encode('{"step":4096,"time":1,"return":-250}\n{"step":8192,"time":2,"return":-120,"eval_return":5}\n') },
    { name: 'run9/episodes/index.json', data: enc.encode(JSON.stringify([{ kind: 'eval', number: 0, step: 4096, return: 5, length: 50, why: 'time', file: 'eval-00000.npz', frames: n }])) },
    { name: 'run9/episodes/eval-00000.npz', data: episode },
    // a small policy, as a checkpoint: observes the bar's x, y and ω, commands the motor
    { name: 'run9/checkpoints/best.json', data: enc.encode(JSON.stringify({ format: 'linkage-lab-policy', version: 1, chip: 0, manifestVersion: 1, package: pkg.fingerprint, rateHz: 50, algorithm: 'ppo', trainedSteps: 8192, evalReturn: 5, observations: ['x', 'y', 'omega'].map((field) => ({ topic: 'bar_1/state', field })), actions: [{ topic: 'motor_g1/command', low: -1, high: 1 }], network: { hidden: 1, sizes: [2], activation: 'tanh' }, normalisation: { clip: 10, epsilon: 1e-8 }, squash: 'clip' })) },
    { name: 'run9/checkpoints/best.npz', data: writeNpz({ obs_mean: new Float64Array(3), obs_var: new Float64Array([1, 1, 1]), w0: { data: new Float64Array([0, 0, 1, 0, 0, -1]), shape: [2, 3] }, b0: new Float64Array(2), w_out: { data: new Float64Array([3, -3]), shape: [1, 2] }, b_out: new Float64Array([0.5]) }) },
  ]);
  const zipPath = test.info().outputPath('run9.zip');
  await writeFile(zipPath, zip);

  const errors = await open(page);
  await page.locator('[data-block="training"] .block-head').click();
  const [chooser] = await Promise.all([page.waitForEvent('filechooser'), page.locator('#open-run-zip').click()]);
  await chooser.setFiles(zipPath);
  await expect(page.locator('#training-panel')).toContainText('Training run run9 (finished)');
  await expect(page.locator('#training-panel')).toContainText('best evaluation —');
  await page.locator('[data-replay]').click();
  await expect(page.locator('#status')).toContainText('Replaying evaluation episode 1 at step 4,096', { timeout: 5000 });
  await expect(page.locator('#training-panel')).toBeHidden();
  await page.waitForTimeout(1300); // past its end (1 s): it stops there
  await expect(page.locator('#status')).toContainText('Paused on evaluation episode 1');
  const q = await lab(page, (l) => (l.sim ? [...l.sim.q] : null));
  expect(q![0]).toBeCloseTo(frames[n - 1].q[0], 9); // the last recorded frame
  // a replay's cursors: a part is measured with a click, not pulled (a pointing hand); the arrow elsewhere
  const replayCursor = () => lab(page, (l) => (l as unknown as { cursor: string }).cursor);
  const ends = await lab(page, (l) => {
    const bar = l.design.links[0];
    return [bar.a, bar.b].map((id) => l.design.points.find((p) => p.id === id)!).map((p) => l.toScreen([p.x, p.y]));
  });
  const overEnd: string[] = [];
  for (const [x, y] of ends) {
    await page.mouse.move(x, y);
    await page.waitForTimeout(50); // (a frame draws it)
    overEnd.push(await replayCursor());
  }
  expect(overEnd).toContain('point'); // (the pivot: it stays where it is drawn)
  await page.mouse.move(1000, 120);
  await expect.poll(replayCursor).toBe('arrow');
  await page.locator('#show-run').click();
  await expect(page.locator('#training-panel')).toBeVisible();
  // the checkpoint onto the chip, and the policy driving the motor
  await page.locator('[data-policy="best"]').click();
  await expect(page.locator('#hint')).toContainText('Policy best is on chip C1');
  expect(await lab(page, (l) => l.design.chips![0].program?.kind)).toBe('policy');
  await page.keyboard.press('Space');
  // it swings, driven by the policy from rest (soon: later under a full parallel run)
  await expect.poll(() => lab(page, (l) => Math.abs(l.sim ? l.sim.qd[0] : 0)), { timeout: 10_000 }).toBeGreaterThan(0.05);
  expect(await lab(page, (l) => l.simError)).toBeNull();
  expect(errors).toEqual([]);
});

test('training on the local server, followed live, and its policy on the chip', async ({ page }) => {
  const { spawn } = await import('node:child_process');
  const { existsSync } = await import('node:fs');

  const cli = new URL('../../python/.venv/bin/linkage-lab', import.meta.url).pathname;
  test.skip(!existsSync(cli), 'the Python environment is not set up (python/.venv)');
  test.setTimeout(180_000);
  const server = spawn(cli, ['serve', '--no-browser', '--runs', test.info().outputPath('runs')]);
  try {
    const url = await new Promise<string>((resolve, reject) => {
      let out = '';
      server.stdout.on('data', (b) => {
        out += new TextDecoder().decode(b);
        const m = /open: (http\S+)/.exec(out);
        if (m) resolve(m[1]);
      });
      server.stderr.on('data', (b) => (out += new TextDecoder().decode(b)));
      setTimeout(() => reject(new Error(`the server did not start: ${out}`)), 30_000);
    });
    const spec = { version: 1, chip: 0, observations: [{ topic: 'bar_1/state', fields: ['x', 'y', 'omega'] }], actions: [{ topic: 'motor_g1/command', low: -1, high: 1 }], reward: [{ weight: 1, expr: ['div', ['obs', 'bar_1/state', 'y'], 0.3] }], episode: { seconds: 0.5 }, algorithm: { name: 'ppo', steps: 512, settings: { n_steps: 64, batch_size: 64 } }, envs: 4, evaluation: { every: 256, episodes: 1 } };
    const specPath = test.info().outputPath('spec.json');
    await writeFile(specPath, JSON.stringify(spec));
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(e.message));
    if (process.env.E2E_PAGE) {
      // measuring coverage: the page and its files from the coverage build, the server's API as it is
      const { readFile: read } = await import('node:fs/promises');
      const root = new URL('.', pathToFileURL(resolve(process.env.E2E_PAGE)));
      const origin = new URL(url).origin;
      // (the API left to the server; the live WebSocket needs Chromium's local network checks off: playwright.config.ts)
      await page.route((u) => u.origin === origin && !u.pathname.startsWith('/api/'), async (route) => {
        const path = new URL(route.request().url()).pathname;
        const body = await read(decodeURIComponent(new URL(`.${path === '/' ? '/index.html' : path}`, root).pathname)).catch(() => null);
        if (!body) return route.continue();
        const type = path.endsWith('.js') || path.endsWith('.mjs') ? 'text/javascript' : path.endsWith('.css') ? 'text/css' : path.endsWith('.wasm') ? 'application/wasm' : path === '/' || path.endsWith('.html') ? 'text/html' : 'application/octet-stream';
        return route.fulfill({ body: Buffer.from(body), contentType: type });
      });
    }
    await page.goto(url);
    await page.waitForFunction(() => 'linkageLab' in window);
    await openExample(page, presets.findIndex((p) => p.name.startsWith('Pendulum to swing up')));
    await page.locator('[data-block="training"] .block-head').click();
    await expect(page.locator('#server-status')).toContainText('Server');
    await page.locator('#server-start').click(); // the spec editor
    const [chooser] = await Promise.all([page.waitForEvent('filechooser'), page.locator('#se-load').click()]);
    await chooser.setFiles(specPath);
    await page.locator('#se-start').click();
    await expect(page.locator('#training-panel')).toContainText('Training run Pendulum-to-swing-up', { timeout: 30_000 });
    // paused and resumed while it trains (if it has not finished already)
    const pause = page.locator('#training-panel [data-control="pause"]');
    if (await pause.waitFor({ timeout: 30_000 }).then(() => true, () => false)) {
      await pause.click().catch(() => undefined);
      await page.locator('#training-panel [data-control="resume"]').click({ timeout: 5_000 }).catch(() => undefined);
    }
    await expect(page.locator('#training-panel h4')).toContainText('(finished)', { timeout: 120_000 }); // followed live to its end
    // an evaluation episode checked in the browser against its record
    const check = page.locator('#training-panel [data-check]').first();
    if (await check.count()) {
      await check.click();
      await expect(page.locator('#hint')).toContainText(/Checked|could not be checked/, { timeout: 60_000 });
    }
    await expect(page.locator('[data-policy="best"]')).toBeVisible();
    // the side bar slid off the left edge while the run trained: the mouse at that edge brings it back
    await page.mouse.move(2, 120);
    await page.mouse.move(4, 130);
    await expect(page.locator('#server-runs')).toBeInViewport();
    await page.locator('#server-runs').click();
    await expect(page.locator('#training-panel')).toContainText('finished');
    await page.locator('[data-open]').first().click();
    await page.locator('[data-policy="best"]').click();
    await expect(page.locator('#hint')).toContainText('Policy best is on chip C1');
    expect(errors).toEqual([]);
  } finally {
    server.kill();
  }
});

test('describing a training run in the spec editor, and saving its spec', async ({ page }) => {
  const errors = await open(page);
  await openExample(page, presets.findIndex((p) => p.name.startsWith('Pendulum to swing up')));
  await page.locator('[data-block="training"] .block-head').click();
  await page.locator('#new-training').click();
  await expect(page.locator('#training-panel')).toContainText('New training run');
  await page.locator('[data-obs="motor_g1/state|effort"]').uncheck();
  // a term: 2 × cos(angle of bar 1 − π/2), from the templates
  await page.locator('#se-add-term').click();
  const row = page.locator('.se-row').nth(1);
  await row.locator('[data-k="t.1.ref.source"]').selectOption('part');
  await row.locator('[data-k="t.1.ref.part"]').selectOption('bar 1');
  await row.locator('[data-k="t.1.ref.quantity"]').selectOption('angle');
  await row.locator('[data-k="t.1.shape"]').selectOption('cos');
  await row.locator('[data-k="t.1.target"]').fill('1.5708');
  await row.locator('[data-k="t.1.target"]').dispatchEvent('change');
  await row.locator('[data-k="t.1.weight"]').fill('2');
  await row.locator('[data-k="t.1.weight"]').dispatchEvent('change');
  // an ending: when the bar turns faster than 25 rad/s
  await page.locator('#se-add-end').click();
  await page.locator('[data-k="e.0.ref.reading"]').selectOption('bar_1/state|omega');
  await page.locator('[data-k="e.0.value"]').fill('25');
  await page.locator('[data-k="e.0.value"]').dispatchEvent('change');
  await page.evaluate(() => delete (window as unknown as { showSaveFilePicker?: unknown }).showSaveFilePicker);
  const [download] = await Promise.all([page.waitForEvent('download'), page.locator('#se-save').click()]);
  const chunks: Uint8Array[] = await (await download.createReadStream()).toArray();
  const spec = JSON.parse(new TextDecoder().decode(new Uint8Array(chunks.flatMap((c) => [...c]))));
  expect(spec.observations[0]).toEqual({ topic: 'motor_g1/state', fields: ['position', 'velocity'] });
  expect(spec.actions).toEqual([{ topic: 'motor_g1/command', low: -1, high: 1 }]);
  expect(spec.reward[1]).toEqual({ weight: 2, expr: ['cos', ['sub', ['q', 'bar 1', 'angle'], 1.5708]] });
  expect(spec.termination).toEqual([{ when: ['gt', ['abs', ['obs', 'bar_1/state', 'omega']], 25] }]);
  expect(errors).toEqual([]);
});

test('the right-click list, the gallery and the drawing styles', async ({ page }) => {
  const errors = await open(page);
  await page.mouse.click(1300, 150, { button: 'right' });
  await page.keyboard.type('gravity');
  await page.keyboard.press('Escape');
  await page.getByRole('button', { name: 'Gallery…' }).evaluate((b) => (b as HTMLButtonElement).click()); // (the side bar may have slid away by now under load)
  await expect(page.locator('#gallery')).toBeVisible();
  await page.keyboard.press('Escape');
  for (const kind of ['blueprint', 'paper', 'mountains', 'none']) {
    await page.evaluate((k) => {
      const el = document.getElementById('bg-kind') as HTMLSelectElement;
      el.value = k;
      el.dispatchEvent(new Event('change', { bubbles: true }));
    }, kind);
    await page.mouse.move(600, 400);
    await page.waitForTimeout(150);
  }
  expect(errors).toEqual([]);
});

test("the cursor: each tool its own from the set, the run's, and the tool's name beside it for 3 s when chosen", async ({ page }) => {
  const errors = await open(page);
  /** The form the drawing's cursor is set to ('tool:bar', 'grab', …). */
  const cursor = () => lab(page, (l) => (l as unknown as { cursor: string }).cursor);
  /** The cursor the browser shows on the drawing, as computed from the set. */
  const shown = () => page.locator('#canvas').evaluate((c) => getComputedStyle(c).cursor);
  const tag = page.locator('#cursor-layer .cl-tag');
  await page.mouse.move(900, 300);
  await expect.poll(cursor).toBe('tool:select');
  expect(await shown()).toMatch(/^url\("data:image\/svg\+xml,.*"\) 2 2, default$/);
  // the set everywhere: the panels' arrow, a button's pointing hand, a number box's sideways drag, a field's text bar
  const css = (sel: string) => page.locator(sel).first().evaluate((e) => getComputedStyle(e).cursor);
  expect(await css('#inspector')).toMatch(/^url\("data:image\/svg\+xml,.*"\) 2 2, default$/);
  expect(await css('#play')).toMatch(/^url\("data:image\/svg\+xml,.*"\) 9 2, pointer$/);
  expect(await css('#bg-kind')).toMatch(/\) 9 2, pointer$/); // (a menu)
  expect(await css('input[type="number"]:not(:disabled)')).toMatch(/^url\("data:image\/svg\+xml,.*"\) 12 12, ew-resize$/);
  expect(await css('#palette input')).toMatch(/^url\("data:image\/svg\+xml,.*"\) 8 12, text$/);
  await expect(tag).not.toHaveClass(/out/); // (none at the start)
  await page.keyboard.press('b');
  expect(await cursor()).toBe('tool:bar'); // at once, without moving
  expect(await shown()).toMatch(/\) 10 10, crosshair$/);
  await expect(tag).toHaveClass(/out/);
  await expect(tag.locator('.tt-name')).toHaveText('Draw bar');
  await expect(tag.locator('kbd')).toHaveText('B');
  expect((await tag.boundingBox())!.x).toBeGreaterThan(900); // right of the cursor
  await page.mouse.move(700, 400); // it follows the pointer
  expect((await tag.boundingBox())!.x).toBeLessThan(800);
  const seen = new Set<string>();
  for (const [k, t] of [['f', 'pin'], ['x', 'slider'], ['d', 'delete']]) {
    await page.keyboard.press(k);
    expect(await cursor()).toBe(`tool:${t}`);
    seen.add(await shown());
  }
  expect(seen.size).toBe(3);
  await expect(tag.locator('.tt-name')).toHaveText('Delete');
  await page.waitForTimeout(3300);
  await expect(tag).not.toHaveClass(/out/); // back into the cursor after 3 s
  // the drawing style: the set's blueprint cursors, by the stylesheet alone
  const plain = await shown();
  const plainBg = await tag.locator('.tt-pill').evaluate((e) => getComputedStyle(e).backgroundColor);
  await page.evaluate(() => {
    const el = document.getElementById('bg-kind') as HTMLSelectElement;
    el.value = 'blueprint';
    el.dispatchEvent(new Event('change', { bubbles: true }));
  });
  expect(await shown()).not.toBe(plain);
  expect(await shown()).toContain(encodeURIComponent('#1e4882')); // (blueprint blue)
  expect(await css('#inspector')).toContain(encodeURIComponent('#1e4882')); // (the panels' too)
  expect(await tag.locator('.tt-pill').evaluate((e) => getComputedStyle(e).backgroundColor)).not.toBe(plainBg);
  // Esc goes back to Select, and says so; the right-click list's use of a tool for one click shows nothing
  await page.keyboard.press('Escape');
  await expect(tag.locator('.tt-name')).toHaveText('Select');
  await page.waitForTimeout(3300);
  await openExample(page, presets.findIndex((p) => p.name === 'Gear train with crank weight'));
  const joint = await lab(page, (l) => l.design.points.find((p) => !(p as unknown as { mass: number }).mass)!.id);
  const [jx, jy] = await page.evaluate((id) => {
    const l = (window as unknown as { linkageLab: Lab }).linkageLab;
    const p = l.design.points.find((q) => q.id === id)!;
    return l.toScreen([p.x, p.y]);
  }, joint);
  await page.mouse.click(jx, jy, { button: 'right' });
  await page.keyboard.type('hang a mass');
  await page.keyboard.press('Enter');
  expect(await page.evaluate((id) => (window as unknown as { linkageLab: Lab }).linkageLab.design.points.find((p) => p.id === id) as unknown as { mass: number }, joint).then((p) => p.mass)).toBeGreaterThan(0);
  await page.waitForTimeout(100);
  await expect(tag).not.toHaveClass(/out/); // (Mass, then Select again within the task: no change to tell)
  // an entry that leaves its tool chosen for the next click does show it
  const [bx, by] = await barMid(page, await lab(page, (l) => l.design.links[0].id));
  await page.mouse.click(bx, by, { button: 'right' });
  await page.keyboard.type('join it');
  await page.keyboard.press('Enter');
  await expect(tag).toHaveClass(/out/);
  await expect(tag.locator('.tt-name')).toHaveText('Join bodies');
  // Play with the pointer still: the run's cursor at once
  await page.keyboard.press('Escape'); // (the join half done)
  await page.keyboard.press('Escape'); // (back to Select)
  await page.mouse.move(1000, 120);
  expect(await cursor()).toBe('tool:select');
  await page.keyboard.press('Space');
  expect(await cursor()).toBe('arrow');
  expect(await shown()).toMatch(/\) 2 2, default$/);
  await page.keyboard.press('Space'); // (paused)
  const [gx, gy] = await lab(page, (l) => {
    const g = l.design.gears.find((x) => !x.propeller)!;
    const c = l.design.points.find((x) => x.id === g.center)!;
    return l.toScreen([c.x + 0.6 * g.radius, c.y]); // (on its disk: it turns in place)
  });
  await page.mouse.move(gx, gy);
  expect(await cursor()).toBe('grab');
  expect(await shown()).toMatch(/\) 12 13, grab$/);
  await page.mouse.down();
  expect(await cursor()).toBe('grabbing');
  await page.mouse.move(gx + 20, gy + 10);
  expect(await shown()).toMatch(/\) 12 14, grabbing$/);
  await page.mouse.up();
  await page.keyboard.press('r');
  await expect.poll(cursor).toBe('tool:select');
  expect(errors).toEqual([]);
});

test('the cursor is a turning wheel while the chips’ Python loads, saying so', async ({ page }) => {
  test.setTimeout(90_000);
  await servePyodide(page);
  // Python's core held back 2 s, so the loading is seen (routes run newest first: this one, then servePyodide's)
  await page.context().route(/cdn\.jsdelivr\.net\/pyodide\/v[\d.]+\/full\/pyodide\.asm\.wasm$/, async (route) => {
    await new Promise((r) => setTimeout(r, 2000));
    await route.fallback();
  });
  const errors = await open(page);
  const cursor = () => lab(page, (l) => (l as unknown as { cursor: string }).cursor);
  const tagText = () => lab(page, (l) => (l as unknown as { cursorTag: string }).cursorTag);
  await openExample(page, presets.findIndex((p) => p.name === 'Robot-arm joint swept by a chip’s Python program'));
  await page.mouse.move(1000, 120);
  await expect.poll(cursor).toBe('tool:select');
  await page.keyboard.press('Space');
  await expect.poll(cursor).toBe('loading');
  await expect.poll(tagText).toBe('Loading Python script…');
  const playCursor = () => page.locator('#play').evaluate((b) => getComputedStyle(b).cursor);
  expect(await playCursor()).toMatch(/^url\("data:image\/svg\+xml,.*"\) 16 16, progress$/); // (the wheel on the panels too)
  const frames = new Set<string>();
  for (let k = 0; k < 4; k++) {
    frames.add(await page.evaluate(() => document.documentElement.style.getPropertyValue('--cursor-loading')));
    await page.waitForTimeout(110);
  }
  expect(frames.size).toBeGreaterThan(1); // it turns
  // loaded: the program runs, and the run's cursor and the system's on the panels come back
  await expect.poll(cursor, { timeout: 60_000 }).toBe('arrow');
  await expect.poll(tagText).toBe('');
  expect(await playCursor()).toMatch(/\) 9 2, pointer$/); // (its own form again)
  expect(await lab(page, (l) => l.simError)).toBeNull();
  await page.keyboard.press('r');
  expect(errors).toEqual([]);
});

test('the inspector for each kind of part, while editing', async ({ page }) => {
  const errors = await open(page);
  const exampleIndex = (name: string) => presets.findIndex((p) => p.name === name);
  const heading = page.locator('#inspector h4');
  /** Click where a part is drawn and expect the inspector's heading to start with `want`. */
  const inspect = async (where: (l: Lab) => [number, number], want: RegExp) => {
    const at = await page.evaluate(`(${where.toString()})(window.linkageLab)`);
    const [x, y] = await page.evaluate((w) => (window as unknown as { linkageLab: Lab }).linkageLab.toScreen(w as [number, number]), at);
    await page.keyboard.press('Escape');
    await page.mouse.click(x, y);
    await expect(heading).toHaveText(want);
  };
  await openExample(page, exampleIndex('Gear train with crank weight'));
  await inspect((l) => [l.design.points[0].x, l.design.points[0].y], /^Joint /);
  await inspect((l) => {
    const b = l.design.links[0];
    const [p, q] = [b.a, b.b].map((id) => l.design.points.find((x) => x.id === id)!);
    return [(p.x + q.x) / 2, (p.y + q.y) / 2];
  }, /^Bar /);
  await inspect((l) => {
    const g = l.design.gears.find((x) => !x.propeller)!;
    const c = l.design.points.find((x) => x.id === g.center)!;
    return [c.x + 0.6 * g.radius, c.y];
  }, /^Gear /);
  await openExample(page, exampleIndex('Pendulum held by a spring'));
  await inspect((l) => {
    const sp = l.design.springs[0];
    const [p, q] = [sp.a, sp.b].map((id) => l.design.points.find((x) => x.id === id)!);
    return [p.x + 0.4 * (q.x - p.x), p.y + 0.4 * (q.y - p.y)];
  }, /^Spring /);
  expect(errors).toEqual([]);
});

test('the right-click list has every block\'s entries, and they work', async ({ page }) => {
  const errors = await open(page);
  const labels = page.locator('#palette .p-label, .p-list .p-label');
  /** Open the list on empty space and search for `text`. */
  const search = async (text: string) => {
    await page.keyboard.press('Escape');
    await page.mouse.click(1300, 150, { button: 'right' });
    await page.keyboard.type(text);
  };
  for (const [text, want] of [
    ['Background: Mountains', 'Background: Mountains'],
    ['Integrator: Velocity', 'Integrator: Velocity Verlet'],
    ['Bars break at', 'Bars break at bending moment'],
    ['Export design', 'Export design…'],
    ['Fit view', 'Fit view'],
    ['Open the gallery', 'Open the gallery…'],
    ['Four-bar linkage', 'Four-bar linkage'],
  ] as const) {
    await search(text);
    await expect(labels.filter({ hasText: want }).first()).toBeVisible();
  }
  // choosing an entry does what it says
  await search('Background: Mountains');
  await page.keyboard.press('Enter');
  await expect(page.locator('#bg-kind')).toHaveValue('mountains');
  await search('Integrator: Velocity');
  await page.keyboard.press('Enter');
  await expect(page.locator('#integrator')).toHaveValue('verlet');
  expect(errors).toEqual([]);
});

test('the run strip: whether it runs, Play / Pause and Reset, while the side bar is away', async ({ page }) => {
  const errors = await open(page);
  const bar = page.locator('#toolbar');
  const strip = page.locator('#run-strip');
  await expect(strip).toBeHidden(); // (the side bar shows its own)
  await page.mouse.move(800, 450);
  await expect(bar).toHaveClass(/away-left/, { timeout: 8000 });
  await expect(strip).toBeVisible();
  await expect(strip.locator('.rs-word')).toHaveText('Editing');
  await expect(strip.locator('#rs-reset')).toBeDisabled();
  await expect(strip.locator('#rs-play svg')).toBeVisible(); // its icon from the start, before anything has run
  const box = (await strip.boundingBox())!;
  expect(box.x).toBeGreaterThan(24); // clear of the edge that brings the side bar back
  expect(box.x + box.width).toBeLessThan(236); // and of the message bar
  // used without the side bar coming back
  await strip.locator('#rs-play').click();
  await expect(strip.locator('.rs-word')).toHaveText('Running');
  await expect(strip.locator('#rs-play')).toHaveAttribute('aria-label', 'Pause');
  expect(await lab(page, (l) => l.running)).toBe(true);
  await page.waitForTimeout(600);
  await expect(bar).toHaveClass(/away-left/);
  await strip.locator('#rs-play').click();
  await expect(strip.locator('.rs-word')).toHaveText('Paused');
  await expect(strip.locator('#rs-play')).toHaveAttribute('aria-label', 'Resume');
  expect(await lab(page, (l) => l.running)).toBe(false);
  await page.keyboard.press('Space'); // (the keyboard too: the strip follows)
  await expect(strip.locator('.rs-word')).toHaveText('Running');
  await strip.locator('#rs-reset').click();
  await expect(strip.locator('.rs-word')).toHaveText('Editing');
  expect(await lab(page, (l) => l.sim)).toBeNull();
  // the side bar back: the strip goes (its own buttons are there)
  await page.mouse.move(4, 60);
  await expect(bar).not.toHaveClass(/away-left/);
  await expect(strip).toBeHidden();
  expect(errors).toEqual([]);
});

test('the side bar learns when to hide from how long the user stays away', async ({ page }) => {
  // a user who comes back to the side bar after about 5 s: worth staying for (see ui/hideTiming.ts)
  await page.addInitScript(() => localStorage.setItem('linkage-lab:away:side-bar', JSON.stringify(Array(12).fill(5))));
  const errors = await open(page);
  const bar = page.locator('#toolbar');
  const box = (await bar.boundingBox())!;
  await page.mouse.move(box.x + box.width / 2, box.y + 30);
  await page.waitForTimeout(500); // on it long enough to count as coming back
  await page.mouse.move(800, 450); // and away
  await page.waitForTimeout(3500);
  await expect(bar).not.toHaveClass(/away-left/); // a fixed 3 s would have hidden it by now
  await page.waitForTimeout(3500);
  await expect(bar).toHaveClass(/away-left/); // but it does go
  // coming back from the edge, onto it: an away period of about 7 s is recorded
  await page.mouse.move(4, box.y + 30);
  await page.waitForTimeout(400); // it slides back in
  await page.mouse.move(box.x + box.width / 2, box.y + 30, { steps: 4 });
  await page.waitForTimeout(200);
  const times = await page.evaluate(() => JSON.parse(localStorage.getItem('linkage-lab:away:side-bar') ?? '[]') as number[]);
  expect(times.length).toBe(13);
  expect(times[times.length - 1]).toBeGreaterThan(6);
  // passing over it is not coming back
  await page.mouse.move(800, 450);
  await page.waitForTimeout(1000);
  await page.mouse.move(box.x + box.width / 2, box.y + 40);
  await page.mouse.move(800, 460);
  await page.waitForTimeout(300);
  expect(await page.evaluate(() => JSON.parse(localStorage.getItem('linkage-lab:away:side-bar') ?? '[]').length)).toBe(13);
  expect(errors).toEqual([]);
});

test('the lever dock slides away and comes back like the other panels', async ({ page }) => {
  const errors = await open(page);
  const drone = presets.findIndex((p) => p.name.startsWith('Twin-rotor drone'));
  const dock = page.locator('#levers');
  /** The bottom tabs shown under the dock's span (the status bar has one on the same edge, further left). */
  const tabsUnder = (x0: number, x1: number) =>
    page.evaluate(([a, b]) => [...document.querySelectorAll('.edge-tab.bottom.shown')].filter((t) => { const r = t.getBoundingClientRect(); const c = (r.left + r.right) / 2; return c >= a && c <= b; }).length, [x0, x1]);
  await openExample(page, drone);
  await page.mouse.move(600, 300);
  await expect(dock).toBeVisible();
  await page.waitForTimeout(3600);
  await expect(dock).toHaveClass(/away-bottom/); // gone after the delay (3 s to begin with)
  const span = await dock.evaluate((el) => { const r = el.getBoundingClientRect(); return [r.left, r.right]; });
  expect(await tabsUnder(span[0], span[1])).toBe(1);
  const box = { x: span[0], width: span[1] - span[0] };
  await page.mouse.move(box.x + box.width / 2, 895); // the bottom edge, alongside it
  await expect(dock).not.toHaveClass(/away-bottom/);
  // an example with no levers: no dock, and no tab for it
  await openExample(page, presets.findIndex((p) => p.name === 'Four-bar linkage'));
  await expect(dock).toBeHidden();
  await page.waitForTimeout(3600);
  expect(await tabsUnder(span[0], span[1])).toBe(0);
  // levers again: out it comes
  await openExample(page, drone);
  await expect(dock).toBeVisible();
  await expect(dock).not.toHaveClass(/away-bottom/);
  expect(errors).toEqual([]);
});
