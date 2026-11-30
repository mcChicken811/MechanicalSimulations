// @vitest-environment jsdom
import { beforeAll, expect, test } from 'vitest';
import type { Design } from '../mechanics/model';
import type { Selection } from '../render/render';
import type { Command } from '../ui/palette';
import { CommandPalette, type CommandPaletteApp } from './CommandPalette';

beforeAll(() => {
  document.body.innerHTML = `<div id="toolbar">
    <button class="tool" data-tool="bar" title="Draw bars">Bar <kbd>B</kbd></button>
    <button class="tool" data-tool="pin" disabled>Pin</button>
    <button id="play" title="Run it">Play</button><button id="step">Step</button><button id="reset" hidden>Reset</button>
    <label class="check" title="Pull of gravity"><input type="checkbox" id="gravity" checked> Gravity</label>
    <div id="beam-colour"><label class="check"><input type="checkbox"> Colour bars ≥</label></div>
    <div class="seg" id="beam-q"><button class="on" title="bending">M</button><button>V</button></div>
    <div class="seg" id="other" hidden><button>x</button></div>
    <div id="friction-settings"><label class="slider">Friction <input type="range" min="0" max="1" step="0.1" value="0.3"><output>0.30</output></label></div>
    <div id="ground-settings"><label class="slider">Ground <input type="range" min="0" max="2" step="1" value="1"></label></div>
    <label class="slider">Speed <input type="range" min="0" max="4" step="1" value="1"></label>
  </div>`;
});

/** Every kind of part: joints (one pinned with a mass), a bar, a rack, a spring, gears (with a motor, a lever, a PID controller; a propeller). */
const design = (): Design =>
  ({
    points: [{ id: 0, x: 0, y: 0, kind: 'fixed', mass: 0 }, { id: 1, x: 1, y: 0, kind: 'free', mass: 0.5 }, { id: 2, x: 1, y: 1, kind: 'free', mass: 0 }],
    links: [{ id: 0, a: 0, b: 1, mass: 1 }, { id: 1, a: 1, b: 2, mass: 2, rack: 1, E: 1e9, I: 1e-8 }],
    springs: [{ id: 0, a: 0, b: 2, k: 10, rest: 1 }],
    gears: [
      { id: 0, center: 0, radius: 0.1, teeth: 10, mass: 0.2, locked: false },
      { id: 1, center: 1, radius: 0.1, teeth: 10, mass: 0.2, locked: true, motor: { torque: 2, noLoadRpm: 60 } },
      { id: 2, center: 2, radius: 0.1, teeth: 10, mass: 0.2, locked: false, motor: { torque: 1, noLoadRpm: 0, lever: { position: 0 }, pid: { kp: 1 } } },
      { id: 3, center: 2, radius: 0.1, teeth: 0, mass: 0.1, locked: false, propeller: { thrust: 1 } },
    ],
    meshes: [],
    rackMeshes: [{ id: 0, gear: 0, rack: 1 }],
    dimensions: [{ kind: 'link', id: 0 }],
  }) as unknown as Design;

function palette(running: boolean) {
  const log: string[] = [];
  const d = design();
  const app = {
    registry: { all: () => [{ label: 'An example', group: 'Example' }] },
    STORAGE_KEY: 'test-design',
    beamAnalysis: { deflect: { E: 2e11, I: 1e-7 }, cache: { clear: () => log.push('cache cleared') }, openDiagram: (id: number, q: string) => log.push(`diagram ${id} ${q}`) },
    canvas: document.createElement('canvas'),
    deleteSelection: (s: Selection) => log.push(`delete ${s.kind} ${s.id}`),
    design: d,
    designChanged: (o?: object) => log.push(`changed ${JSON.stringify(o ?? {})}`),
    drawing: null,
    duplicating: null,
    follower: { bodyOf: (s: Selection) => (s.kind === 'link' || s.kind === 'gear' ? s : null), follows: () => false, follow: (b: { kind: string; id: number }) => log.push(`follow ${b.kind} ${b.id}`) },
    forceAnalysis: { now: () => ({}), forceMeasures: () => [{ key: 'F', sym: 'F<sub>x</sub>', name: 'a force' }], loadMeasures: () => [] },
    g0: () => 9.81,
    graphs: { open: (k: string, id: number, m: { key: string }) => log.push(`graph ${k} ${id} ${m.key}`) },
    hitTest: () => null,
    ic: null,
    inspectSettings: true,
    multi: null,
    panning: null,
    partTitle: (k: string, id: number) => `${k} ${id}`,
    persistable: () => d,
    pos: (id: number) => [d.points[id].x, d.points[id].y],
    pushUndo: () => log.push('undo'),
    renderInspector: () => log.push('inspector'),
    selection: null,
    selectionExists: () => true,
    setTool: function (t: string) {
      log.push(`tool ${t}`);
      (this as { tool: string }).tool = t === 'pin' || t === 'join' ? t : 'select';
    },
    sim: running ? {} : null,
    startDuplicate: () => log.push('duplicate'),
    toggleDimension: (h: { kind: string; id: number }) => log.push(`dimension ${h.kind} ${h.id}`),
    tool: 'select',
    toolButtons: [...document.querySelectorAll<HTMLButtonElement>('button.tool')],
    toolClick: (w: number[]) => log.push(`click ${w.map((v) => v.toFixed(2))}`),
    view: { x: 0, y: 0, scale: 100 },
  } as unknown as CommandPaletteApp;
  return { cp: new CommandPalette(app), app, log, d };
}

/** A command as a line: label, group, its flags, its value. */
const line = (c: Command) => [c.label, c.group, c.keywords ?? '', c.on === undefined ? '' : c.on ? 'on' : 'off', c.toggle ? 'toggle' : '', c.hint ?? '', c.value ? `${c.value.type} ${c.value.get()} ${c.value.step} ${c.value.unit ?? ''}` : ''].join(' | ');

/** Every command run (values set to 3, then to nonsense), and what the app was asked to do. */
function runAll(cmds: Command[], log: string[]) {
  for (const c of cmds) {
    log.push(`> ${c.label}`);
    c.run?.();
    c.value?.set('3', true);
    c.value?.set('x', true);
  }
  return log;
}

const parts: Selection[] = [{ kind: 'point', id: 0 }, { kind: 'point', id: 1 }, { kind: 'link', id: 0 }, { kind: 'link', id: 1 }, { kind: 'spring', id: 0 }, { kind: 'gear', id: 0 }, { kind: 'gear', id: 1 }, { kind: 'gear', id: 2 }, { kind: 'gear', id: 3 }];

test('editing: each part’s own entries', () => {
  const { cp, log } = palette(false);
  const all = parts.map((s) => cp.partCommands(s));
  expect(all.map((cmds) => cmds.map(line))).toMatchSnapshot();
  expect(runAll(all.flat(), log)).toMatchSnapshot();
});

test('running: measuring and graphing each part, a bar’s internal forces', () => {
  const { cp, log } = palette(true);
  const all = parts.map((s) => cp.partCommands(s));
  expect(all.map((cmds) => cmds.map(line))).toMatchSnapshot();
  expect(runAll(all.flat().filter((c) => c.group !== 'Beam forces'), log)).toMatchSnapshot();
});

test('the general entries, as the side panel is now', () => {
  const { cp } = palette(false);
  expect(cp.entries().map(line)).toMatchSnapshot();
});

test('opened on a part: its entries first, selected; on a chip, selected with the general list; elsewhere, everything', () => {
  const { cp, app, log } = palette(false);
  const opened: string[] = [];
  (cp.palette as unknown as { open: (x: number, y: number, src: () => Command[], ctx?: { title: string; items: () => Command[] }) => void }).open = (_x, _y, src, ctx) => void opened.push(ctx ? `${ctx.title}: ${ctx.items().length}` : `all: ${src().length}`);
  const hit = (h: Selection | null) => ((app as { hitTest: unknown }).hitTest = () => h);
  cp.open(0, 0, [0, 0]);
  hit({ kind: 'lever', id: 2 } as unknown as Selection);
  cp.open(0, 0, [0, 0]);
  cp.open(0, 0, [0, 0]); // already selected: not again
  hit({ kind: 'chip', id: 0 } as unknown as Selection);
  cp.open(0, 0, [0, 0]);
  hit({ kind: 'link', id: 9 });
  (app as { selectionExists: unknown }).selectionExists = () => false;
  cp.open(0, 0, [0, 0]);
  (app as { drawing: unknown }).drawing = {};
  cp.open(0, 0, [0, 0]);
  expect([opened, log, app.selection]).toMatchSnapshot();
});
