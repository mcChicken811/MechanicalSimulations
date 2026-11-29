/**
 * The inspector's section for a chip: what it is on, how often its program runs, its program (a
 * Python program to write, upload or download, with its files and parameters; or a trained
 * policy), its console, its ROS graph while it runs, and its wires (each one's name, what it
 * reaches, its length, and while running how stretched it is).
 *
 * @module
 */
import type { Inspector, InspectorApp } from './Inspector';
import { manifestOf } from '../../mechanics/chips/topics';
import { type GraphTopic, rosGraphSvg } from './rosGraph';
import { bodyName, chipLabel, type DChip, type DProgram, gearLabel, pointLabel, wireName, type DWire } from '../../mechanics/model';
import { fromBase64, policyDoc, programParameters, pythonTemplate, toBase64 } from '../../programs/ChipProgram';
import { blocksTemplate } from '../../programs/blocks/blocks';
import { esc } from '../../ui/dom';
import { pickFile, pickManyFiles, saveBytes } from '../../ui/files';

/** What a wire reaches, in words. */
export function wireTarget(app: InspectorApp, w: DWire): string {
  const d = app.doc.design;
  const t = w.to;
  if (t.kind === 'motor') return `drives motor M${gearLabel(t.gear)}`;
  if (t.kind === 'pid') return `sets the target of the PID controller on M${gearLabel(t.gear)}`;
  return `senses ${t.body.kind === 'point' ? `joint ${pointLabel(t.body.id)}` : bodyName(d, { kind: t.body.kind, id: t.body.id })}`;
}

/** How stretched a wire is now, in words: blank while editing. */
export function stretchText(app: InspectorApp, w: DWire): string {
  const r = app.wireStretch(w.id);
  if (r === Infinity) return 'snapped';
  return Number.isFinite(r) ? `${Math.round(r * 100)}% of its length` : '';
}

/** A file's size in words. */
const sizeText = (bytes: number) => (bytes < 1024 ? `${bytes} B` : bytes < 1 << 20 ? `${(bytes / 1024).toFixed(1)} kB` : `${(bytes / (1 << 20)).toFixed(1)} MB`);

/** A chip: its body, its program's rate, its program, its console, its wires. */
export class ChipSection {
  constructor(
    private readonly app: InspectorApp,
    private readonly inspector: Inspector,
  ) {}

  /** What a chip's program is, in words. */
  private programText(p: DProgram | null): string {
    if (!p) return '<span class="muted">none</span>';
    if (p.kind === 'python') return `Python <span class="muted">(${esc(p.fileName ?? 'written here')}, ${p.source.split('\n').length} lines)</span>`;
    if (p.kind === 'blocks') return `blocks <span class="muted">(${(JSON.stringify(p.workspace).match(/"type":/g) ?? []).length} blocks)</span>`;
    const doc = policyDoc(p);
    if (!doc) return esc(`${p.kind} program`);
    return `policy <span class="muted">(${esc(doc.algorithm.toUpperCase())}${doc.trainedSteps !== undefined ? `, ${doc.trainedSteps.toLocaleString()} steps` : ''}${doc.evalReturn !== undefined ? `, evaluation return ${doc.evalReturn.toFixed(1)}` : ''}; observes ${doc.observations.length}, commands ${doc.actions.map((a) => esc(a.topic)).join(', ')})</span>`;
  }

  /** The program's controls: new, upload, download, edit, policy files, remove. */
  private programButtons(c: DChip): string {
    const p = c.program;
    const py = p?.kind === 'python';
    return [
      py ? '<button id="i-editprog" title="Write the program in the program panel">Edit program…</button>' : p?.kind === 'blocks' ? '<button id="i-editprog" title="Build the program from blocks in the program panel">Edit blocks…</button>' : '<button id="i-newprog" title="A new Python program for this chip: a ROS 2 node with its topics, to fill in">New Python program</button> <button id="i-newblocks" title="A new block program for this chip: built from blocks, Scratch-style">New block program</button>',
      '<button id="i-uploadprog" title="Put a Python program (.py) from a file on this chip">Upload .py…</button>',
      py ? '<button id="i-downloadprog" title="Save this program as a .py file">Download .py</button>' : '',
      '<button id="i-loadpolicy" title="Put a trained policy on this chip: choose its .json and .npz (a checkpoint of a training run)">Load policy files…</button>',
      p ? '<button id="i-noprogram" title="Take the program off this chip">Remove</button>' : '',
    ].join(' ');
  }

  /** A program's attached files (Python's) and parameters. */
  private programDetails(p: DProgram): string {
    const files = p.attachments ?? [];
    const params = programParameters(p);
    return `
      ${p.kind !== 'python' ? '' : `<div class="field"><span>Files</span><span>${files.map((a) => `<span class="chip-file">${esc(a.name)} <span class="muted">${sizeText(Math.floor((a.data.length * 3) / 4))}</span> <button data-unattach="${esc(a.name)}" title="Remove this file">×</button></span>`).join(' ')} <button id="i-attach" title="Attach files the program reads by name (data, weights): open('name') or linkage.attachment('name')">Attach files…</button></span></div>`}
      ${params.map((q) => `<label class="field">${esc(q.name)}<input type="text" data-param="${esc(q.name)}" value="${esc(p.parameters?.[q.name] ?? '')}" placeholder="${esc(q.default || 'its default')}" title="Parameter ${esc(q.name)}: blank for its default (${esc(q.default || 'none')})"></label>`).join('')}`;
  }

  /** The chip's console, as lines of text. */
  consoleHtml(id: number): string {
    const lines = this.app.chips.console(id);
    if (!lines.length) return '<span class="muted">Nothing printed yet: print() and the node’s logger write here.</span>';
    return lines.map((l) => `<span class="c-${l.level}">${esc(l.text)}</span>`).join('\n');
  }

  /** The chip's ROS graph while it runs: its topics with what each connects to on the machine. */
  graphHtml(id: number): string {
    const g = this.app.chips.graph(id);
    if (!g) return '<p class="muted">The graph appears when the program has made its nodes (at the chip’s first tick).</p>';
    const d = this.app.doc.design;
    const c = d.chips?.find((x) => x.id === id);
    if (!c) return '';
    const wires = new Map((d.wires ?? []).map((w) => [w.id, w]));
    const what = (w: DWire) => (w.to.kind === 'motor' ? `motor M${gearLabel(w.to.gear)}` : w.to.kind === 'pid' ? `PID on M${gearLabel(w.to.gear)}` : w.to.body.kind === 'point' ? `joint ${pointLabel(w.to.body.id)}` : bodyName(d, { kind: w.to.body.kind, id: w.to.body.id }));
    const topics: GraphTopic[] = manifestOf(d, c).topics.map((t) => {
      const w = wires.get(t.wire)!;
      return { name: t.name, ...(t.dir === 'in' ? { from: what(w) } : { to: what(w) }), dead: this.app.chips.snapped(t.wire) };
    });
    topics.push({ name: 'wire_status', from: 'the chip' }, { name: '/keyboard', from: 'the keyboard' });
    const width = Math.max(200, this.app.inspectorEl.clientWidth - 24);
    return rosGraphSvg(g.nodes, topics, width);
  }

  /** Show the chip's ROS graph as it is now, if its inspector is open. */
  refreshGraph(id: number) {
    const el = this.app.inspectorEl.querySelector<HTMLElement>(`#i-rosgraph[data-chip="${id}"]`);
    if (el) el.innerHTML = this.graphHtml(id);
  }

  /** Show what a chip's console holds now, if its inspector is open. */
  refreshConsole(id: number) {
    const el = this.app.inspectorEl.querySelector<HTMLElement>(`#i-console[data-chip="${id}"]`);
    if (!el) return;
    const atEnd = el.scrollTop + el.clientHeight >= el.scrollHeight - 4;
    el.innerHTML = this.consoleHtml(id);
    if (atEnd) el.scrollTop = el.scrollHeight;
  }

  /** Fill the inspector; false if there is nothing to show (the chip has gone). */
  render(id: number, disabled: string): boolean {
    const d = this.app.doc.design;
    const c = d.chips?.find((x) => x.id === id);
    if (!c) return false;
    const wires = (d.wires ?? []).filter((w) => w.chip === id);
    const on = c.on ? bodyName(d, c.on) : 'the ground';
    const p = c.program;
    this.app.inspectorEl.innerHTML = `
      <h4>Chip ${chipLabel(id)} <span class="muted">(on ${esc(on)})</span></h4>
      <label class="field">Program rate (Hz)<input id="i-rate" type="number" min="1" max="1000" step="10" value="${c.rateHz}" ${disabled}></label>
      <div class="field"><span>Program</span><span>${this.programText(p)}</span></div>
      <div class="field"><span></span><span>${this.programButtons(c)}</span></div>
      ${this.programSections(c, p)}
      <div class="field"><span>Wires</span><span>${wires.length ? '' : '<span class="muted">none</span> '}<button id="i-wire" ${disabled}>Run a wire…</button></span></div>
      ${wires.map((w) => this.wireRow(w, disabled)).join('')}
      <p class="muted">Massless: it adds nothing to the equations of motion. Its wires carry commands to motors and PID controllers and readings from parts; one stretched past its length snaps for the rest of the run.${p?.kind === 'python' ? ' Its program is a ROS 2 node (rclpy), run at the chip’s rate in simulated time; topics are its wires’.' : ''}</p>`;
    const el = this.app.inspectorEl;
    const console = el.querySelector<HTMLElement>('#i-console');
    if (console) console.scrollTop = console.scrollHeight;
    this.inspector.bindField('#i-rate', (v) => (c.rateHz = Math.min(1000, Math.max(1, Math.round(Number(v)) || c.rateHz))));
    this.bindWires(id);
    this.bindProgram(c);
    return true;
  }

  /** A program's sections (not a policy's): its files and parameters, that changes wait for the next Play while it runs, its ROS graph while it runs, its console. */
  private programSections(c: DChip, p: DProgram | null): string {
    const running = !!this.app.session.sim;
    const own = !!p && p.kind !== 'policy';
    const graph = running && p ? `<div class="field"><span>ROS graph</span><span class="muted">${esc(manifestOf(this.app.doc.design, c).namespace)}: nodes are ovals, topics boxes</span></div><div id="i-rosgraph" class="ros-graph-box" data-chip="${c.id}">${this.graphHtml(c.id)}</div>` : '';
    const console = own ? `<div class="field"><span>Console</span><span><button id="i-clearconsole" title="Clear the console">Clear</button></span></div><pre id="i-console" class="chip-console" data-chip="${c.id}">${this.consoleHtml(c.id)}</pre>` : '';
    return [own ? this.programDetails(p!) : '', running && own ? '<p class="muted">Changes to the program apply at the next Play.</p>' : '', graph, console].join('\n      ');
  }

  /** A wire's row: its name (to inspect it), what it reaches, its length, how stretched it is, a button to delete it. */
  private wireRow(w: DWire, disabled: string): string {
    const st = stretchText(this.app, w);
    return `<div class="field"><span><button data-wire="${w.id}" title="Inspect this wire">${esc(wireName(this.app.doc.design, w))}</button></span><span>${esc(wireTarget(this.app, w))} · ${w.length} m${st ? ` · ${st}` : ''} <button data-unwire="${w.id}" title="Delete this wire" ${disabled}>×</button></span></div>`;
  }

  /** The wires' buttons: inspect one, delete one, run a new one. */
  private bindWires(id: number) {
    const el = this.app.inspectorEl;
    el.querySelectorAll<HTMLButtonElement>('[data-wire]').forEach((b) =>
      b.addEventListener('click', () => {
        this.app.selModel.current = { kind: 'wire', id: Number(b.dataset.wire) };
        this.inspector.render();
      }),
    );
    el.querySelectorAll<HTMLButtonElement>('[data-unwire]').forEach((b) =>
      b.addEventListener('click', () => {
        this.app.doc.pushUndo();
        this.app.doc.design.wires = (this.app.doc.design.wires ?? []).filter((w) => w.id !== Number(b.dataset.unwire));
        this.app.sfx('delete');
        this.app.designChanged();
      }),
    );
    el.querySelector('#i-wire')?.addEventListener('click', () => this.app.startWiring(id));
  }

  /** The program's buttons and fields: a policy loaded, none, a new one (Python or blocks), edited, uploaded, downloaded, its files and parameters, its console cleared. */
  private bindProgram(c: DChip) {
    const el = this.app.inspectorEl;
    const d = this.app.doc.design;
    const id = c.id;
    el.querySelector('#i-loadpolicy')?.addEventListener('click', () => void this.app.loadPolicyFiles(id));
    el.querySelector('#i-noprogram')?.addEventListener('click', () => this.setProgram(c, null));
    el.querySelector('#i-newprog')?.addEventListener('click', () => {
      this.setProgram(c, { kind: 'python', source: pythonTemplate(manifestOf(d, c)) });
      this.app.editProgram(id);
    });
    el.querySelector('#i-newblocks')?.addEventListener('click', () => {
      this.setProgram(c, { kind: 'blocks', workspace: blocksTemplate(manifestOf(d, c)) });
      this.app.editProgram(id);
    });
    el.querySelector('#i-editprog')?.addEventListener('click', () => this.app.editProgram(id));
    el.querySelector('#i-uploadprog')?.addEventListener('click', () => void this.upload(c));
    el.querySelector('#i-downloadprog')?.addEventListener('click', () => {
      if (c.program?.kind !== 'python') return;
      void saveBytes(new TextEncoder().encode(c.program.source), c.program.fileName ?? `chip_${chipLabel(id).toLowerCase()}.py`, 'Python program', '.py');
    });
    el.querySelector('#i-attach')?.addEventListener('click', () => void this.attach(c));
    el.querySelectorAll<HTMLButtonElement>('[data-unattach]').forEach((b) =>
      b.addEventListener('click', () => {
        if (!c.program) return;
        this.setProgram(c, { ...c.program, attachments: (c.program.attachments ?? []).filter((a) => a.name !== b.dataset.unattach) });
      }),
    );
    el.querySelectorAll<HTMLInputElement>('[data-param]').forEach((inp) => inp.addEventListener('change', () => this.parameterSet(c, inp)));
    el.querySelector('#i-clearconsole')?.addEventListener('click', () => this.app.chips.clearConsole(id));
  }

  /** A program's parameter set (blank: its default), as typed: redrawing would move the focus off the next field. */
  private parameterSet(c: DChip, inp: HTMLInputElement) {
    if (!c.program) return;
    const parameters = { ...c.program.parameters };
    if (inp.value.trim()) parameters[inp.dataset.param!] = inp.value.trim();
    else delete parameters[inp.dataset.param!];
    this.setProgram(c, { ...c.program, parameters }, false);
  }

  /** Put a program on a chip (one undo step), and show it in the inspector unless `redraw` is false; a program the user gives is trusted. */
  setProgram(c: DChip, p: DProgram | null, redraw = true) {
    this.app.doc.pushUndo();
    c.program = p;
    if (p) this.app.chips.trust.trust(p);
    this.app.designChanged({ keepInspector: !redraw });
  }

  private async upload(c: DChip) {
    const f = await pickFile('.py,text/x-python,text/plain');
    if (!f) return;
    const source = await f.text();
    const kept = c.program?.kind === 'python' ? { attachments: c.program.attachments, parameters: c.program.parameters } : {};
    this.setProgram(c, { kind: 'python', source, fileName: f.name, ...kept });
    this.app.messages.notify(`${f.name} is chip ${chipLabel(c.id)}'s program: it runs at the next Play.`);
  }

  private async attach(c: DChip) {
    const files = await pickManyFiles('');
    if (!files || !c.program) return;
    const added = await Promise.all(files.map(async (f) => ({ name: f.name, data: toBase64(new Uint8Array(await f.arrayBuffer())) })));
    const attachments = [...(c.program.attachments ?? []).filter((a) => !added.some((x) => x.name === a.name)), ...added];
    this.setProgram(c, { ...c.program, attachments });
    const total = attachments.reduce((s, a) => s + fromBase64(a.data).length, 0);
    if (total > 1 << 20) this.app.messages.notify(`The program's files come to ${sizeText(total)}: the browser keeps only a few MB of drawings, so save the project to a file too.`, 'warn');
  }
}
