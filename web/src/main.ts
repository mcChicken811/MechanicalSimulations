/**
 * The composition root: makes the app's objects (the document, the run, the view, the tools,
 * the panels), connects each one to what it needs through its small interface, wires what
 * happens when a run starts and stops, and starts the frame loop. The few functions here
 * coordinate several objects at once (undo, opening an example, Play). See docs/code-structure.md.
 *
 * @module
 */
import { PolicyNetwork } from './programs/PolicyNetwork';
import { policyProgram } from './programs/ChipProgram';
import { manifestOf } from './mechanics/chips/topics';
import { pickManyFiles } from './ui/files';
import { pythonAssist } from './programs/language/PythonAssist';
import { ChipKeyboard } from './app/ChipKeyboard';
import { askDialog } from './ui/dialog';
import { keepSpec } from './panels/training/SpecEditor';
import { TrainingPanel } from './panels/training/TrainingPanel';
import type { EpisodeEntry, RunRecord, RunSource } from './training/RunSource';
import { unpackPackage, buildPackage } from './mechanics/run/package';
import { RunCore } from './mechanics/run/RunCore';
import { deriveEquations } from './mechanics/derive';
import 'katex/dist/katex.min.css';
import './style.css';
import { defaultFriction } from './mechanics/simulate';
import { presets } from './ui/presets';
import { enableScrubbing } from './ui/scrub';
import { Messages } from './ui/messages';
import { parseColor } from './render/inkstyle';
import { GLPainter } from './background/backdropgl';
import type { RGBA } from './background/painter';
import { SoundEngine, type Cue } from './audio/sound';
import { PAGE_COLOR, type Selection, toScreen, toWorld, type Vec } from './render/render';
import { History } from './app/History';
import { Plotter } from './panels/graphs/Plotter';
import type { Found, GraphKind } from './panels/graphs/GraphPanel';
import { GraphPanels } from './panels/graphs/GraphPanels';
import { measuresOf } from './ui/measure';
import { CanvasPanels } from './panels/canvas/CanvasPanels';
import { LeverDock } from './panels/LeverDock';
import { StatusBar } from './panels/StatusBar';
import { GalleryController } from './panels/GalleryController';
import { ForceAnalysis } from './app/ForceAnalysis';
import { BeamAnalysis, BEAM_Q } from './app/BeamAnalysis';
import { CommandPalette } from './panels/CommandPalette';
import { Deriver, errorText } from './app/Deriver';
import { chipLabel, cloneDesign, type DChip, type Design, type DProgram } from './mechanics/model';
import type { ChipError } from './mechanics/chips/runtime';
import { ProgramWindows } from './panels/program/ProgramWindows';
import { chipPlace } from './render/parts/chip';
import type { Pose } from './mechanics/chips/anchors';
import { BlockEditorView } from './panels/program/BlockEditorView';
import { blockContext } from './programs/blocks/blocks';
import { ChipSession } from './app/ChipSession';
import { SimulationSession } from './app/SimulationSession';
import { $, esc } from './ui/dom';
import { DesignDocument, designSignature, STORAGE_KEY, normaliseDesign } from './app/DesignDocument';
import { Viewport } from './app/Viewport';
import { SelectionModel } from './app/SelectionModel';
import { InitialStateTool } from './tools/InitialStateTool';
import { Snapper } from './tools/Snapper';
import { PartLocator } from './tools/PartLocator';
import { GroundEditor } from './tools/GroundEditor';
import { ConstrainTool } from './tools/ConstrainTool';
import { DuplicatePlacement } from './tools/DuplicatePlacement';
import { PartEditor } from './tools/PartEditor';
import { DrawTool } from './tools/DrawTool';
import { JoinTool } from './tools/JoinTool';
import { SelectTool } from './tools/SelectTool';
import { DimensionTool } from './tools/DimensionTool';
import { ToolController } from './tools/ToolController';
import { PartTools } from './tools/PartTools';
import { ChipTool } from './tools/ChipTool';
import { WireTool } from './tools/WireTool';
import { RunTool } from './tools/RunTool';
import { BackgroundBlock } from './panels/side/BackgroundBlock';
import { SimulationBlock } from './panels/side/SimulationBlock';
import { ViewBlock } from './panels/side/ViewBlock';
import { SoundBlock } from './panels/side/SoundBlock';
import { SideBar } from './panels/side/SideBar';
import { ProjectFiles } from './panels/side/ProjectFiles';
import { PidControllers } from './tools/PidControllers';
import { Inspector, type InspectorApp } from './panels/inspector/Inspector';
import { PinnedInspectors } from './panels/inspector/PinnedInspectors';
import { pinButton, PIN_TITLE } from './panels/canvas/pinIcon';
import { type Pinnable, PinnablePanel } from './panels/canvas/PinnablePanel';
import { PinnedPanels } from './panels/canvas/PinnedPanels';
import { SavedPanels } from './panels/canvas/savedPanels';
import { validGraphs } from './panels/graphs/savedGraphs';
import { validPins } from './panels/inspector/savedPins';
import { sideBlocks } from './panels/side/sideBlocks';
import { CommandRegistry } from './panels/CommandRegistry';
import { Follower } from './app/Follower';
import { JointTrail, TRAIL_SECONDS } from './app/JointTrail';
import { CursorLayer, iconsFromToolbar } from './panels/cursor/CursorLayer';
import { Cursor } from './panels/cursor/Cursor';
import { installCursorSet } from './panels/cursor/cursorSet';
import { CursorPolicy } from './tools/CursorPolicy';
import { FrameLoop } from './app/FrameLoop';


const canvas = $<HTMLCanvasElement>('#canvas');
const ctx = canvas.getContext('2d')!;
/**
 * The background's own canvas, behind the drawing, drawn with WebGL (ui/backdropgl.ts); null
 * where there is no WebGL 2 (or it was lost): the background is drawn in 2D on the drawing's
 * canvas then.
 */
const bgCanvas = $<HTMLCanvasElement>('#bg-gl');
let bgGL: GLPainter | null = new URLSearchParams(location.search).has('no-webgl') ? null : GLPainter.create(bgCanvas, [...parseColor(PAGE_COLOR).slice(0, 3), 1] as RGBA);
bgCanvas.hidden = !bgGL;
bgCanvas.addEventListener('webglcontextlost', (e) => {
  e.preventDefault(); // (so it can come back)
  bgGL = null;
  bgCanvas.hidden = true;
});
bgCanvas.addEventListener('webglcontextrestored', () => {
  bgGL = GLPainter.create(bgCanvas, [...parseColor(PAGE_COLOR).slice(0, 3), 1] as RGBA);
  bgCanvas.hidden = !bgGL;
});
const eomEl = $<HTMLDivElement>('#eom');
const inspectorEl = $<HTMLDivElement>('#inspector');
const statusEl = $<HTMLDivElement>('#status');
/** The message bar at the top: every instruction and notice goes through it (ui/messages.ts). */
const messages: Messages = new Messages($<HTMLDivElement>('#hint'));
const doc: DesignDocument = new DesignDocument({
  get session() { return session; },
});
const inspectorApp: InspectorApp = {
  get beamAnalysis() { return beamAnalysis; },
  get bgBlock() { return bgBlock; },
  get constrainTool() { return constrainTool; },
  get designChanged() { return designChanged; },
  get doc() { return doc; },
  get duplicator() { return duplicator; },
  get editor() { return editor; },
  get forceAnalysis() { return forceAnalysis; },
  get friction() { return friction; },
  get graphs() { return graphs; },
  get groundEd() { return groundEd; },
  get inspectorEl() { return inspectorEl; },
  get levers() { return levers; },
  get locate() { return locate; },
  get loadPolicyFiles() { return loadPolicyFiles; },
  get messages() { return messages; },
  get startWiring() {
    return (chip: number) => {
      toolCtl.setTool('wire');
      wireTool.from = chip;
      sideBar.refreshControls();
    };
  },
  get wireStretch() { return (id: number) => chipSession.wireStretch(id); },
  get chips() { return chipSession; },
  get editProgram() { return (chip: number) => void programWindows.show(chip); },
  get pids() { return pids; },
  get pins() { return pins; },
  get selModel() { return selModel; },
  get session() { return session; },
  get settings() { return settings; },
  get sfx() { return sfx; },
};
const inspectorView: Inspector = new Inspector(inspectorApp);
/** The inspectors, the pinned ones at the next frame. */
function renderInspectors() {
  inspectorView.render();
  pins.refresh();
}

const session: SimulationSession = new SimulationSession({
  get beamAnalysis() { return beamAnalysis; },
  get belowGround() { return groundEd.belowGround.bind(groundEd); },
  get deriver() { return deriver; },
  get design() { return doc.design; },
  set design(v) { doc.design = v; },
  get friction() { return friction; },
  get grab() { return runTool.grab; },
  set grab(v) { runTool.grab = v; },
  get history() { return history; },
  get messages() { return messages; },
  get mouseWorld() { return toolCtl.mouseWorld; },
  get persistable() { return doc.persistable.bind(doc); },
  get recordState() { return recordState; },
  get recordTrail() { return jointTrail.record.bind(jointTrail); },
  get refreshControls() { return sideBar.refreshControls.bind(sideBar); },
  get renderInspector() { return renderInspectors; },
  get resetHistory() { return resetHistory; },
  get selection() { return selModel.current; },
  set selection(v) { selModel.current = v; },
  get selectionExists() { return selModel.exists.bind(selModel); },
  get settings() { return settings; },
  get sfx() { return sfx; },
  get trail() { return jointTrail.path; },
});const chipSession: ChipSession = new ChipSession({
  get design() { return doc.design; },
  get loading() { return (text: string | null) => cursor.busy(text); },
  get messages() { return messages; },
  get session() { return session; },
  get sfx() { return sfx; },
  get speed() { return settings.speed; },
  get askToRun() {
    return async (chips: string[]) =>
      (await askDialog({
        title: 'Run the programs in this design?',
        body: `Chip${chips.length === 1 ? '' : 's'} ${chips.join(', ')} ${chips.length === 1 ? 'has a program' : 'have programs'} that came with the design, not written here. ${chips.length === 1 ? 'It runs' : 'They run'} in Python inside the browser, away from the page and the network, but run only what you trust.`,
        buttons: [{ id: 'cancel', label: 'Not now' }, { id: 'run', label: 'Run them', primary: true }],
      })).choice === 'run';
  },
  get consoleChanged() { return (chip: number) => { for (const v of [inspectorView, ...pins.views]) v.chipConsoleChanged(chip); programWindows.consoleChanged(chip); }; },
  get programStopped() { return (e: ChipError) => programWindows.stopped(e); },
  get graphChanged() { return (chip: number) => { for (const v of [inspectorView, ...pins.views]) v.chipGraphChanged(chip); }; },
});
// The keyboard as the chips' teleop node (`/keyboard`), while a run goes and a program listens.
const chipKeyboard = new ChipKeyboard({
  session,
  listening: () => chipSession.listening,
  key: (e) => chipSession.key(e),
  modal: () => galleryCtl.gallery.isOpen || !!document.querySelector('.dialog-backdrop'),
});

// what editing does when a run starts and stops (the tools' and panels' own state)
session.on('started', () => {
  graphs.runStarted();
  drawTool.drawing = null;
  selectTool.dragging = null;
  // springs and motors stay editable while running; a selected joint draws its path
  if (selModel.current?.kind !== 'spring' && selModel.current?.kind !== 'point' && selModel.current?.kind !== 'gear' && selModel.current?.kind !== 'lever' && selModel.current?.kind !== 'pid' && selModel.current?.kind !== 'chip') selModel.current = null;
  selModel.multi = null;
  selectTool.boxSel = null;
  constrainTool.active = null;
  jointTrail.reset();
  groundEd.selected = null;
  renderInspectors();
  sideBar.refreshControls();
});
session.on('stopped', () => {
  graphs.runStopped(); // (they keep showing the run's record)
  inspectorView.inspectSettings = false;
  pins.stopped();
  follower.ended();
  jointTrail.reset();
  runTool.grab = null;
  toolCtl.setTool('select'); // back to editing: with the Select tool (Reset, an example, Clear)
});
session.on('rebuilt', () => pins.refresh());
session.on('rebuilt', () => follower.rebuilt());
session.on('rebuilt', () => graphs.rebuilt()); // (bars broke, or a setting changed)
session.on('toggled', () => sideBar.refreshControls());

/** Play or pause, ending whatever editing is under way first. */
function togglePlay() {
  duplicator.active = null;
  if (initialTool.active || !initialTool.menu.hidden) initialTool.cancel();
  session.togglePlay();
}

const GRAVITY = 9.81;
const DEFAULT_SPRING_K = 50; // N/m
const DEFAULT_MASS = 1;
const viewport: Viewport = new Viewport({
  get bgCanvas() { return bgCanvas; },
  get canvas() { return canvas; },
  get ctx() { return ctx; },
  get doc() { return doc; },
  get session() { return session; },
});
const partTools: PartTools = new PartTools({
  get editor() { return editor; },
  get locate() { return locate; },
  get designChanged() { return designChanged; },
  get doc() { return doc; },
  get selModel() { return selModel; },
  get sfx() { return sfx; },
  get startSensorPick() { return pids.startPick.bind(pids); },
  get constrainTool() { return constrainTool; },
  get messages() { return messages; },
});
const chipTool: ChipTool = new ChipTool({
  get designChanged() { return designChanged; },
  get doc() { return doc; },
  get locate() { return locate; },
  get selModel() { return selModel; },
  get sfx() { return sfx; },
});
const wireTool: WireTool = new WireTool({
  get designChanged() { return designChanged; },
  get doc() { return doc; },
  get locate() { return locate; },
  get messages() { return messages; },
  get refreshControls() { return sideBar.refreshControls.bind(sideBar); },
  get selModel() { return selModel; },
  get sfx() { return sfx; },
});
// the cursor (panels/cursor): the browser's, from a set of SVG cursors in the drawing style; its form
// set by what is in charge (the input below, the chips while Python loads); words beside it, the layer's
const toolIcon = iconsFromToolbar(document);
installCursorSet(toolIcon);
const cursorLayer = new CursorLayer({
  get tool() { return () => toolCtl.tool; },
  get editing() { return () => !session.sim; },
  get toolIcon() { return toolIcon; },
});
const cursor = new Cursor(canvas, cursorLayer);
const cursorPolicy = new CursorPolicy({
  get tool() { return () => toolCtl.tool; },
  get sim() { return () => !!session.sim; },
  get replay() { return () => !!session.replay; },
  get pulling() { return () => !!runTool.grab; },
  get placingCopy() { return () => !!duplicator.active; },
  get editingBackground() { return () => bgBlock.bgEditor.active; },
  get pickingFollowed() { return () => follower.picking; },
  get locate() { return locate; },
  get dimTool() { return dimTool; },
  get view() { return () => viewport.view; },
});
const toolCtl: ToolController = new ToolController({
  get follower() { return follower; },
  get cursor() { return cursor; },
  get cursorPolicy() { return cursorPolicy; },
  get chipTool() { return chipTool; },
  get wireTool() { return wireTool; },
  get runTool() { return runTool; },
  get partTools() { return partTools; },
  get bgEditor() { return bgBlock.bgEditor; },
  get cancelSensorPick() { return pids.cancelPick.bind(pids); },
  get canvas() { return canvas; },
  get commands() { return commands; },
  get constrainTool() { return constrainTool; },
  get dimTool() { return dimTool; },
  get doc() { return doc; },
  get drawTool() { return drawTool; },
  get duplicator() { return duplicator; },
  get editor() { return editor; },
  get galleryCtl() { return galleryCtl; },
  get groundEd() { return groundEd; },
  get initialTool() { return initialTool; },
  get joinTool() { return joinTool; },
  get locate() { return locate; },
  get messages() { return messages; },
  get pickSensorAt() { return pids.pickAt.bind(pids); },
  get pidPick() { return pids.picking; },
  get refreshControls() { return sideBar.refreshControls.bind(sideBar); },
  get renderInspector() { return renderInspectors; },
  get saveProject() { return galleryCtl.save.bind(galleryCtl); },
  get selModel() { return selModel; },
  get selectTool() { return selectTool; },
  get session() { return session; },
  get sfx() { return sfx; },
  get togglePlay() { return togglePlay; },
  get undo() { return undo; },
  get viewport() { return viewport; },
});

const selModel: SelectionModel = new SelectionModel({
  get doc() { return doc; },
});
const drawTool: DrawTool = new DrawTool({
  get DEFAULT_SPRING_K() { return DEFAULT_SPRING_K; },
  get designChanged() { return designChanged; },
  get doc() { return doc; },
  get editor() { return editor; },
  get locate() { return locate; },
  get selModel() { return selModel; },
  get sfx() { return sfx; },
  get snapper() { return snapper; },
  get viewport() { return viewport; },
});
const selectTool: SelectTool = new SelectTool({
  get designChanged() { return designChanged; },
  get doc() { return doc; },
  get editor() { return editor; },
  get groundEd() { return groundEd; },
  get selModel() { return selModel; },
  get snapper() { return snapper; },
  get locate() { return locate; },
  get messages() { return messages; },
  get renderInspector() { return renderInspectors; },
  get sfx() { return sfx; },
  get viewport() { return viewport; },
});
const deriver: Deriver = new Deriver({
  get GRAVITY() { return GRAVITY; },
  get design() { return doc.design; },
  get eomEl() { return eomEl; },
  get friction() { return friction; },
  get groundNote() { return groundEd.note.bind(groundEd); },
  get settings() { return settings; },
});
const runTool: RunTool = new RunTool({

  get doc() { return doc; },
  get locate() { return locate; },
  get renderInspector() { return renderInspectors; },
  get selModel() { return selModel; },
  get session() { return session; },
  get sfx() { return sfx; },
});

const LABELS_KEY = 'linkage-lab-labels';
const settings = { gravity: true, labels: localStorage.getItem(LABELS_KEY) !== 'off', follow: false, damping: 0, stiffness: 80, speed: 1 };
const friction = defaultFriction();

function undo() {
  if (session.sim) return;
  const before = doc.popUndo();
  if (!before) return;
  sfx('undo');
  doc.design = before;
  selModel.current = null;
  selModel.multi = null;
  constrainTool.active = null;
  groundEd.selected = null;
  groundEd.syncUI();
  designChanged();
}

// ---- number boxes: drag sideways to change them (Blender style) -------------------------------
enableScrubbing(document.body, {
  begin: () => doc.beginScrub(),
  end: () => doc.endScrub(),
});

// ---- sound ----------------------------------------------------------------------------
const sound: SoundEngine = new SoundEngine();
const sfx = (c: Cue) => sound.cue(c);
// browsers start audio only from a gesture
for (const ev of ['pointerdown', 'keydown'] as const) window.addEventListener(ev, () => sound.unlock(), { capture: true });
const frameLoop: FrameLoop = new FrameLoop({
  get follower() { return follower; },
  get chips() { return chipSession; },
  get canvasPanels() { return canvasPanels; },
  get pins() { return pins; },
  get beamAnalysis() { return beamAnalysis; },
  get bgBlock() { return bgBlock; },
  get bgGL() { return bgGL; },
  get constrainTool() { return constrainTool; },
  get ctx() { return ctx; },
  get dimTool() { return dimTool; },
  get doc() { return doc; },
  get drawTool() { return drawTool; },
  get duplicator() { return duplicator; },
  get editor() { return editor; },
  get forceAnalysis() { return forceAnalysis; },
  get friction() { return friction; },
  get graphs() { return graphs; },
  get groundEd() { return groundEd; },
  get history() { return history; },
  get initialTool() { return initialTool; },
  get inspectorView() { return inspectorView; },
  get jointTrail() { return jointTrail; },
  get locate() { return locate; },
  get recordState() { return recordState; },
  get runTool() { return runTool; },
  get selModel() { return selModel; },
  get selectTool() { return selectTool; },
  get session() { return session; },
  get settings() { return settings; },
  get sideBar() { return sideBar; },
  get simSpinRate() { return simSpinRate; },
  get snapper() { return snapper; },
  get sound() { return sound; },
  get statusBar() { return statusBar; },
  get toolCtl() { return toolCtl; },
  get viewport() { return viewport; },
});


function designChanged(opts: { keepInspector?: boolean; pinned?: boolean } = {}) {
  doc.setUnsaved(true);
  groundEd.keepGroundUnder(); // the ground gives way under anything moved below it
  doc.save();
  deriver.schedule();
  if (!opts.keepInspector) renderInspectors();
  else {
    levers.render();
    if (!opts.pinned) pins.refresh(); // (a pinned one changed refreshes the others itself)
  }
  programWindows.designChanged();
  graphs.designChanged();
  follower.designChanged();
}
const follower: Follower = new Follower({
  get doc() { return doc; },
  get editingBackground() { return () => bgBlock.bgEditor.active; },
  get locate() { return locate; },
  get messages() { return messages; },
  get session() { return session; },
  get settings() { return settings; },
  get viewport() { return viewport; },
  get changed() {
    return () => {
      viewBlock.showFollowed();
      sideBar.refreshControls();
    };
  },
});
const jointTrail: JointTrail = new JointTrail({
  get follower() { return follower; },
  get selModel() { return selModel; },
  get session() { return session; },
  get viewport() { return viewport; },
});

const locate: PartLocator = new PartLocator({
  get doc() { return doc; },
  get groundDistance() { return groundEd.distance.bind(groundEd); },
  get initialTool() { return initialTool; },
  get session() { return session; },
  get viewport() { return viewport; },
});

const snapper: Snapper = new Snapper({
  get applyDrags() { return selectTool.applyDrags.bind(selectTool); },
  get lastPointer() { return toolCtl.lastPointer; },
  get session() { return session; },
  get viewport() { return viewport; },
});
const editor: PartEditor = new PartEditor({
  get DEFAULT_MASS() { return DEFAULT_MASS; },
  get designChanged() { return designChanged; },
  get doc() { return doc; },
  get locate() { return locate; },
  get messages() { return messages; },
  get mouseWorld() { return toolCtl.mouseWorld; },
  get rackLine() { return drawTool.rackLine.bind(drawTool); },
  get renderInspector() { return renderInspectors; },
  get selModel() { return selModel; },
  get session() { return session; },
  get setTool() { return toolCtl.setTool.bind(toolCtl); },
  get sfx() { return sfx; },
  get snapper() { return snapper; },
});
const constrainTool: ConstrainTool = new ConstrainTool({
  get bodyAt() { return joinTool.bodyAt.bind(joinTool); },
  get designChanged() { return designChanged; },
  get doc() { return doc; },
  get locate() { return locate; },
  get messages() { return messages; },
  get refreshControls() { return sideBar.refreshControls.bind(sideBar); },
  get selModel() { return selModel; },
  get sfx() { return sfx; },
  get snapper() { return snapper; },
  get tool() { return toolCtl.tool; },
  get viewport() { return viewport; },
});
const joinTool: JoinTool = new JoinTool({
  get locate() { return locate; },
  get doc() { return doc; },
  get editor() { return editor; },
  get refreshControls() { return sideBar.refreshControls.bind(sideBar); },
  get selModel() { return selModel; },
});
const groundEd: GroundEditor = new GroundEditor({
  get canvas() { return canvas; },
  get deriver() { return deriver; },
  get doc() { return doc; },
  get locate() { return locate; },
  get renderInspector() { return renderInspectors; },
  get screenOf() { return toolCtl.screenOf.bind(toolCtl); },
  get selModel() { return selModel; },
  get session() { return session; },
  get sfx() { return sfx; },
  get tool() { return toolCtl.tool; },
  get viewport() { return viewport; },
});
const initialTool: InitialStateTool = new InitialStateTool({
  get deriver() { return deriver; },
  get designChanged() { return designChanged; },
  get doc() { return doc; },
  get esc() { return esc; },
  get gearAt() { return locate.gear.bind(locate); },
  get linkAt() { return locate.link.bind(locate); },
  get messages() { return messages; },
  get mouseWorld() { return toolCtl.mouseWorld; },
  get pointAt() { return locate.joint.bind(locate); },
  get pos() { return locate.pos.bind(locate); },
  get propellerAt() { return locate.propeller.bind(locate); },
  get refreshControls() { return sideBar.refreshControls.bind(sideBar); },
  get sfx() { return sfx; },
});
const duplicator: DuplicatePlacement = new DuplicatePlacement({
  get constrainTool() { return constrainTool; },
  get currentParts() { return editor.currentParts.bind(editor); },
  get designChanged() { return designChanged; },
  get doc() { return doc; },
  get drawing() { return drawTool.drawing; },
  set drawing(v) { drawTool.drawing = v; },
  get mouseWorld() { return toolCtl.mouseWorld; },
  get refreshControls() { return sideBar.refreshControls.bind(sideBar); },
  get selModel() { return selModel; },
  get session() { return session; },
  get setTool() { return toolCtl.setTool.bind(toolCtl); },
  get sfx() { return sfx; },
  get snapper() { return snapper; },
});
const projectFiles: ProjectFiles = new ProjectFiles({
  get follower() { return follower; },
  get beamAnalysis() { return beamAnalysis; },
  get bgBlock() { return bgBlock; },
  get constrainTool() { return constrainTool; },
  get designChanged() { return designChanged; },
  get doc() { return doc; },
  get duplicator() { return duplicator; },
  get friction() { return friction; },
  get graphs() { return graphs; },
  get panels() { return savedPanels; },
  get history() { return history; },
  get runGravity() { return () => forceAnalysis.gravity(); },
  get derive() {
    return (d: Design, gravity: number) => {
      if (gravity !== (settings.gravity ? GRAVITY : 0) || JSON.stringify(d) !== JSON.stringify(doc.design)) return deriveEquations(d, { gravity });
      deriver.now(); // (needed for the equations panel and Play anyway)
      if (!deriver.derivation) throw new Error(deriver.error ?? 'nothing to derive');
      return deriver.derivation;
    };
  },
  get gravity() { return settings.gravity ? GRAVITY : 0; },
  get settings() { return settings; },
  get groundEd() { return groundEd; },
  get initialTool() { return initialTool; },
  get messages() { return messages; },
  get selModel() { return selModel; },
  get session() { return session; },
  get sfx() { return sfx; },
  get sideBar() { return sideBar; },
  get toolCtl() { return toolCtl; },
  get viewport() { return viewport; },
});

const bgBlock: BackgroundBlock = new BackgroundBlock({
  get drawTool() { return drawTool; },
  get duplicator() { return duplicator; },
  get initialTool() { return initialTool; },
  get messages() { return messages; },
  get refreshControls() { return sideBar.refreshControls.bind(sideBar); },
  get sound() { return sound; },
  get viewport() { return viewport; },
});

const plotter: Plotter = new Plotter({
  get TRAIL_SECONDS() { return TRAIL_SECONDS; },
  get uiInk() { return bgBlock.uiInk; },
});
const simBlock: SimulationBlock = new SimulationBlock({
  get deriver() { return deriver; },
  get friction() { return friction; },
  get session() { return session; },
  get settings() { return settings; },
});

const commands: CommandPalette = new CommandPalette({
  get follower() { return follower; },
  get registry() { return registry; },
  get STORAGE_KEY() { return STORAGE_KEY; },
  get beamAnalysis() { return beamAnalysis; },
  get canvas() { return canvas; },
  get deleteSelection() { return editor.deletePart.bind(editor); },
  get design() { return doc.design; },
  get designChanged() { return designChanged; },
  get drawing() { return drawTool.drawing; },
  get duplicating() { return duplicator.active; },
  get forceAnalysis() { return forceAnalysis; },
  get g0() { return inspectorView.g0.bind(inspectorView); },
  get graphs() { return graphs; },
  get hitTest() { return locate.at.bind(locate); },
  get ic() { return initialTool.active; },
  get inspectSettings() { return inspectorView.inspectSettings; },
  set inspectSettings(v) { inspectorView.inspectSettings = v; },
  get multi() { return selModel.multi; },
  set multi(v) { selModel.multi = v; },
  get panning() { return toolCtl.panning; },
  set panning(v) { toolCtl.panning = v; },
  get partTitle() { return inspectorView.partTitle.bind(inspectorView); },
  get persistable() { return doc.persistable.bind(doc); },
  get pos() { return locate.pos.bind(locate); },
  get pushUndo() { return doc.pushUndo.bind(doc); },
  get renderInspector() { return renderInspectors; },
  get selection() { return selModel.current; },
  set selection(v) { selModel.current = v; },
  get selectionExists() { return selModel.exists.bind(selModel); },
  get setTool() { return toolCtl.setTool.bind(toolCtl); },
  get sim() { return session.sim; },
  get startDuplicate() { return duplicator.start.bind(duplicator); },
  get toggleDimension() { return dimTool.toggle.bind(dimTool); },
  get tool() { return toolCtl.tool; },
  get toolButtons() { return sideBar.toolButtons; },
  get toolClick() { return toolCtl.toolClick.bind(toolCtl); },
  get view() { return viewport.view; },
});
// the right-click list's entries from each block, in the order they are listed
const registry: CommandRegistry = new CommandRegistry();
registry.add(() => viewBlock.commands());
registry.add(() => bgBlock.commands());
registry.add(() => simBlock.commands());
registry.add(() => beamAnalysis.commands());
registry.add(() => projectFiles.commands());
registry.add(() => sideBar.commands());
registry.add(() => galleryCtl.commands());
const sideBar: SideBar = new SideBar({
  get follower() { return follower; },
  get beamAnalysis() { return beamAnalysis; },
  get bgBlock() { return bgBlock; },
  get constrainTool() { return constrainTool; },
  get designChanged() { return designChanged; },
  get dimTool() { return dimTool; },
  get doc() { return doc; },
  get duplicator() { return duplicator; },
  get friction() { return friction; },
  get groundEd() { return groundEd; },
  get initialTool() { return initialTool; },
  get inspectorEl() { return inspectorEl; },
  get inspectorPanel() { return inspectorView.panel; },
  set inspectorPanel(v) { inspectorView.panel = v; },
  get wireTool() { return wireTool; },
  get joinTool() { return joinTool; },
  get messages() { return messages; },
  get pidPick() { return pids.picking; },
  get recordState() { return recordState; },
  get renderInspector() { return renderInspectors; },
  get selModel() { return selModel; },
  get session() { return session; },
  get sfx() { return sfx; },
  get togglePlay() { return togglePlay; },
  get toolCtl() { return toolCtl; },
  get undo() { return undo; },
  get viewport() { return viewport; },
});

const trainingPanel: TrainingPanel = new TrainingPanel({
  get messages() { return messages; },
  get sfx() { return sfx; },
  get replayEpisode() { return replayEpisode; },
  get loadPolicy() { return loadPolicy; },
  get packageDesign() { return () => ({ bytes: projectFiles.packageBytes(), name: doc.title }); },
  get design() { return () => doc.design; },
  get derivation() { return () => deriver.derivation; },
  get project() { return () => (doc.project === null ? null : { id: doc.project, name: doc.title }); },
  get specKept() { return () => doc.setUnsaved(true); },
});
document.body.append(trainingPanel.el);
/** The panels in the drawing. */
const canvasPanels: CanvasPanels = new CanvasPanels({
  toScreen: (v) => toScreen(viewport.view, v),
  size: () => [viewport.W, viewport.H],
  running: () => !!session.sim,
});
const programWindows: ProgramWindows = new ProgramWindows({
  get chips() { return () => doc.design.chips ?? []; },
  get manifest() { return (c: DChip) => manifestOf(doc.design, c); },
  get running() { return () => !!session.sim; },
  get console() { return (chip: number) => chipSession.console(chip); },
  get editorFor() { return (p: DProgram, c: DChip) => (p.kind === 'blocks' ? new BlockEditorView(blockContext(doc.design, c, manifestOf(doc.design, c))) : null); },
  get commit() {
    return (chip: number, p: DProgram) => {
      const c = doc.design.chips?.find((x) => x.id === chip);
      if (!c) return;
      doc.pushUndo();
      c.program = p;
      chipSession.trust.trust(p);
      designChanged();
    };
  },
  get chipAt() {
    const pose: Pose = { x: (id) => locate.pos(id)[0], y: (id) => locate.pos(id)[1], gearAngle: (id) => locate.gearAngle(id), motorAngle: (id) => locate.motorAngle(id) };
    return (c: DChip) => chipPlace(doc.design, c, pose);
  },
  get toScreen() { return (v: Vec) => toScreen(viewport.view, v); },
  get toWorld() { return (p: Vec) => toWorld(viewport.view, p); },
  get zoom() { return () => viewport.view.scale; },
}, canvasPanels);
const onCanvas = {
  get toScreen() { return (v: Vec) => toScreen(viewport.view, v); },
  get toWorld() { return (p: Vec) => toWorld(viewport.view, p); },
  get zoom() { return () => viewport.view.scale; },
};
const pins: PinnedInspectors = new PinnedInspectors({
  ...onCanvas,
  get layer() { return canvasPanels; },
  get doc() { return doc; },
  get inspector() { return inspectorApp; },
  get picked() { return () => inspectorView.render(); },
  get placeOf() { return locate.place.bind(locate); },
  get sfx() { return sfx; },
});
for (const id of ['#eom-pin', '#status-pin']) $<HTMLButtonElement>(id).outerHTML = pinButton(PIN_TITLE).replace('class="pin"', `id="${id.slice(1)}" class="pin"`);
/** The side panels that can be pinned on the drawing: the side bar's blocks, the equations of motion and the status bar. */
const pinnable: Record<string, Pinnable> = {
  ...sideBlocks(),
  equations: { title: 'Equations of motion', name: 'equations of motion', className: 'pinned-eom', side: $<HTMLElement>('#eom-wrap'), contents: [eomEl, $<HTMLElement>('#eom-progress')], button: $<HTMLButtonElement>('#eom-pin') },
  status: { title: 'Status', name: 'status bar', className: 'pinned-status', side: $<HTMLElement>('#status-bar'), contents: [statusEl], button: $<HTMLButtonElement>('#status-pin') },
};
const sidePanels: PinnedPanels = new PinnedPanels(Object.fromEntries(Object.entries(pinnable).map(([id, what]) => [id, new PinnablePanel(onCanvas, canvasPanels, what)])));
/** Every kind of panel in the drawing, as a project keeps it. */
const savedPanels: SavedPanels = new SavedPanels(
  [
    {
      key: 'graphs',
      saved: () => graphs.saved(),
      restore: (v, project) => {
        const then = (project.run as { settingsThen?: unknown } | undefined)?.settingsThen;
        graphs.restore(validGraphs(v), typeof then === 'string' ? then : null);
      },
    },
    { key: 'pins', saved: () => pins.saved(), restore: (v) => pins.restore(validPins(v)) },
    { key: 'sidePanels', saved: () => sidePanels.saved(), restore: (v) => sidePanels.restore(v) },
    { key: 'programs', saved: () => programWindows.saved(), restore: (v) => programWindows.restore(v) },
  ],
  canvasPanels,
);
registry.add(() => [
  ...sidePanels.commands(),
  ...(selModel.current && !pins.has(selModel.current) ? [{ label: 'Pin the inspector of the selected part on the drawing', group: 'View', keywords: 'pin canvas panel', run: () => pins.pin(selModel.current!, inspectorEl.getBoundingClientRect()) }] : []),
]);
$<HTMLCanvasElement>('#canvas').after(canvasPanels.el); // (under the panels, over the drawing)
$<HTMLCanvasElement>('#canvas').addEventListener('pointerdown', () => canvasPanels.select(null));

session.on('started', () => programWindows.runChanged());
session.on('stopped', () => programWindows.runChanged());
const galleryCtl: GalleryController = new GalleryController({
  get applyProject() { return projectFiles.applyProject.bind(projectFiles); },
  get blankProject() { return projectFiles.blankProject.bind(projectFiles); },
  get buildProject() { return projectFiles.buildProject.bind(projectFiles); },
  get doc() { return doc; },
  get exportProject() { return projectFiles.exportProject.bind(projectFiles); },
  get messages() { return messages; },
  get normaliseDesign() { return normaliseDesign; },
  get openPreset() { return openPreset; },
  get resume() { return projectFiles.resume.bind(projectFiles); },
  get sfx() { return sfx; },
  get startImport() { return projectFiles.startImport.bind(projectFiles); },
});


/**
 * Replay a training run's recorded episode on the drawing: the run's design (the drawing it
 * replaces comes back with Undo), set up with the settings it was trained with, its record played
 * as a run. Warns if this version of the app's physics differs from the one it was trained on.
 */
async function replayEpisode(source: RunSource, run: RunRecord, entry: EpisodeEntry) {
  try {
    const [pkg, ep] = await Promise.all([source.packageBytes().then(unpackPackage), source.episode(entry.file)]);
    const design = normaliseDesign(cloneDesign(pkg.design));
    if (!design) throw new Error('its package holds no design');
    const der = deriveEquations(design, { gravity: pkg.settings.gravity });
    if (der.coords.length !== ep.frames[0]?.q.length) throw new Error(`its episode has ${ep.frames[0]?.q.length} coordinates, its design ${der.coords.length}`);
    session.stop();
    doc.pushUndo();
    doc.open(design);
    doc.become(null, source.name);
    selModel.current = null;
    selModel.multi = null;
    designChanged();
    const label = `${entry.kind === 'eval' ? 'evaluation' : 'training'} episode ${entry.number + 1} at step ${entry.step.toLocaleString()}`;
    session.startReplay(new RunCore(design, der, pkg.settings), ep, label);
    sideBar.refreshControls();
    viewport.fitReach();
    const same = buildPackage(design, pkg.settings, der).fingerprint === run.package;
    messages.notify(`Replaying ${label} of ${source.name}: return ${entry.return.toFixed(1)}. Pause and click a part to measure it; Reset ends the replay.${same ? '' : ' This version of the app derives the mechanism differently from the one it was trained with: the motion shown is the recorded one, but measurements may differ.'}`);
  } catch (e) {
    messages.notify(`That episode could not be replayed: ${errorText(e)}`);
  }
}

/**
 * Put a trained policy on its chip: in the drawing if it has that chip with the topics the policy
 * observes and commands, else in the run's own design (when it came from a run; Undo brings the
 * drawing back). Then Play shows it driving.
 */
async function putPolicy(name: string, json: Uint8Array, npz: Uint8Array, from?: { source: RunSource; run: RunRecord }, chipId?: number) {
  try {
    const net = await PolicyNetwork.read(json, npz);
    const target = chipId ?? net.doc.chip;
    session.stop();
    let why = policyMisfit(net, target, doc.design);
    if (why && from) why = policyMisfit(net, target, await adoptRunDesign(from.source));
    else doc.pushUndo();
    if (why) throw new Error(why);
    const chip = doc.design.chips!.find((c) => c.id === target)!;
    chip.program = policyProgram(name, json, npz);
    selModel.current = { kind: 'chip', id: chip.id };
    selModel.multi = null;
    designChanged();
    const rate = chip.rateHz !== net.doc.rateHz ? ` It was trained at ${net.doc.rateHz} Hz; this chip runs at ${chip.rateHz} Hz.` : '';
    messages.notify(`Policy ${name} is on chip ${chipLabel(chip.id)}: press Play to watch it drive.${rate}`);
    sfx('chip');
  } catch (e) {
    messages.notify(`That policy could not be put on a chip: ${errorText(e)}`);
  }
}

/** Why a policy does not fit a design's chip `target` (no such chip, or other topics); null if it fits. */
function policyMisfit(net: PolicyNetwork, target: number, d: Design): string | null {
  const chip = d.chips?.find((c) => c.id === target);
  if (!chip) return `the drawing has no chip C${target + 1}`;
  try {
    net.bind(manifestOf(d, chip));
    return null;
  } catch (e) {
    return errorText(e);
  }
}

/** The drawing replaced (undoably) by the design a run was trained on, fitted in view. */
async function adoptRunDesign(source: RunSource): Promise<Design> {
  const pkg = await unpackPackage(await source.packageBytes());
  const design = normaliseDesign(cloneDesign(pkg.design));
  if (!design) throw new Error('its run’s package holds no design');
  doc.pushUndo();
  doc.open(design);
  doc.become(null, source.name);
  viewport.fitReach();
  return design;
}

async function loadPolicy(source: RunSource, run: RunRecord, checkpoint: string) {
  const [json, npz] = await Promise.all([source.file(`checkpoints/${checkpoint}.json`), source.file(`checkpoints/${checkpoint}.npz`)]);
  if (!json || !npz) return messages.notify(`The run has no checkpoint ${checkpoint} (its .json and .npz).`);
  await putPolicy(checkpoint, json, npz, { source, run });
}

/** Put a policy's files, chosen in the file dialog, on the chip whose inspector asked (if its topics fit the policy's). */
async function loadPolicyFiles(chip: number) {
  const files = await pickManyFiles('.json,.npz');
  if (!files) return;
  const json = files.find((f) => f.name.endsWith('.json'));
  const npz = files.find((f) => f.name.endsWith('.npz'));
  if (!json || !npz) return messages.notify('Choose both files of the policy: its .json and its .npz (Ctrl/⌘-click to choose two).');
  const bytes = async (f: File) => new Uint8Array(await f.arrayBuffer());
  await putPolicy(json.name.replace(/\.json$/, ''), await bytes(json), await bytes(npz), undefined, chip);
}

function openPreset(i: number) {
  const p = presets[i];
  if (!p) return;
  session.stop();
  duplicator.active = null;
  if (initialTool.active || !initialTool.menu.hidden) initialTool.cancel();
  doc.pushUndo();
  sfx('preset');
  doc.open(p.build());
  chipSession.trust.trust(...(doc.design.chips ?? []).map((c) => c.program)); // (the examples' programs are the app's own)
  doc.become(null, p.name.split(/[:(]/)[0].trim()); // files saved from it are named after it
  keepSpec(null); // (an example has no training of its own: one is made for its chip)
  selModel.current = null;
  selModel.multi = null;
  constrainTool.active = null;
  groundEd.selected = null;
  groundEd.syncUI();
  settings.gravity = !p.topView; // a top view lies in the horizontal plane
  $<HTMLInputElement>('#gravity').checked = settings.gravity;
  settings.follow = !!p.follow; // walkers leave the view otherwise
  follower.set(null);
  const drag = $<HTMLInputElement>('#damping');
  drag.value = String(p.drag ?? 0); // tissue damping for the presets that ask for it
  drag.dispatchEvent(new Event('input'));
  designChanged();
  doc.setUnsaved(false); // an example as it comes
  viewport.fit(p.view);
  if (p.analysis) beamAnalysis.showAnalysis(p.analysis); // an example made to show the beam analysis
}
const dimTool: DimensionTool = new DimensionTool({
  get designChanged() { return designChanged; },
  get doc() { return doc; },
  get locate() { return locate; },
  get messages() { return messages; },
  get refreshControls() { return sideBar.refreshControls.bind(sideBar); },
  get session() { return session; },
  get sfx() { return sfx; },
  get snapper() { return snapper; },
  get viewport() { return viewport; },
});
const viewBlock: ViewBlock = new ViewBlock({
  get follower() { return follower; },
  get LABELS_KEY() { return LABELS_KEY; },
  get settings() { return settings; },
});
new SoundBlock({
  get sfx() { return sfx; },
  get sound() { return sound; },
});
const pids: PidControllers = new PidControllers({
  get designChanged() { return designChanged; },
  get doc() { return doc; },
  get locate() { return locate; },
  get messages() { return messages; },
  get selModel() { return selModel; },
  get session() { return session; },
  get sfx() { return sfx; },
  get sideBar() { return sideBar; },
  get toolCtl() { return toolCtl; },
});

pids.sensorMenu.id = 'sensor-menu';
pids.sensorMenu.className = 'panel';
pids.sensorMenu.hidden = true;
document.body.append(pids.sensorMenu);
document.body.append(wireTool.menu);
const levers: LeverDock = new LeverDock({
  get derivation() { return deriver.derivation; },
  get design() { return doc.design; },
  get inspectorEl() { return inspectorEl; },
  get multi() { return selModel.multi; },
  set multi(v) { selModel.multi = v; },
  get pushUndo() { return doc.pushUndo.bind(doc); },
  get renderInspector() { return renderInspectors; },
  get saveSoon() { return doc.saveSoon.bind(doc); },
  get scheduleDerive() { return deriver.schedule.bind(deriver); },
  get selection() { return selModel.current; },
  set selection(v) { selModel.current = v; },
  get sfx() { return sfx; },
  get sim() { return session.sim; },
});

/** A propeller's spin rate φ̇ now (rad/s), or null if it cannot spin. */
function simSpinRate(id: number): number | null {
  const pr = session.sim?.sys.derivation.propellers.find((x) => x.id === id);
  return session.sim && pr && pr.spin >= 0 ? session.sim.qd[pr.spin] : null;
}
/** The state at every frame since the simulation started, for graphs and the joint forces. */
const history: History = new History();
history.onCleared(() => {
  forceAnalysis.cache.clear();
  beamAnalysis.cache.clear();
  beamAnalysis.colourPeak = 0;
});
history.onTrimmed(() => forceAnalysis.cache.clear()); // its indices have moved

function resetHistory() {
  history.clear();
}

function recordState() {
  if (session.sim) history.record(session.sim);
}
/** The inspector measuring the selected part: the side one, or the part's pinned one. */
function measuring(): Inspector {
  return pins.viewOf(selModel.current) ?? inspectorView;
}
const forceAnalysis: ForceAnalysis = new ForceAnalysis({
  get design() { return session.record?.design ?? doc.design; }, // (what ran, not what it has been edited to since)
  get friction() { return session.record?.friction ?? friction; },
  get history() { return history; },
  get inspectSettings() { return measuring().inspectSettings; },
  get measureView() { return measuring().measureView; },
  get sim() { return session.record?.sim ?? null; },
});
const beamAnalysis: BeamAnalysis = new BeamAnalysis({
  get design() { return doc.design; },
  get forceAnalysis() { return forceAnalysis; },
  get graphs() { return graphs; },
  get history() { return history; },
  get inspectorMeasure() { return renderInspectors; },
  get measureView() { return inspectorView.measureView ?? pins.measureViews()[0]?.view ?? null; },
  get record() { return session.record; },
  get sfx() { return sfx; },
  get sim() { return session.sim; },
});
const graphs: GraphPanels = new GraphPanels({
  get BEAM_Q() { return BEAM_Q; },
  get TRAIL_SECONDS() { return TRAIL_SECONDS; },
  get beamNow() { return beamAnalysis.now.bind(beamAnalysis); },
  get beamScale() { return beamAnalysis.redAt.bind(beamAnalysis); },
  get design() { return session.record?.design ?? doc.design; },
  get esc() { return esc; },
  get friction() { return session.record?.friction ?? friction; },
  get history() { return history; },
  get layer() { return canvasPanels; },
  get measureViews() { return () => [...(inspectorView.measureView ? [{ el: inspectorEl, view: inspectorView.measureView }] : []), ...pins.measureViews()]; },
  get notify() { return (text: string) => messages.notify(text); },
  get placeOf() { return locate.place.bind(locate); },
  get partTitle() { return inspectorView.partTitle.bind(inspectorView); },
  get plotter() { return plotter; },
  get uiInk() { return () => bgBlock.uiInk; },
  get sfx() { return sfx; },
  get sim() { return session.record?.sim ?? null; },
  get toScreen() { return (v: Vec) => toScreen(viewport.view, v); },
  get toWorld() { return (p: Vec) => toWorld(viewport.view, p); },
  get zoom() { return () => viewport.view.scale; },
  get partExists() { return (kind: GraphKind, id: number) => partExists(kind, id); },
  get remeasure() { return remeasure; },
  get designSignature() { return (which: 'run' | 'now') => designSignature(which === 'run' ? (session.record?.design ?? doc.design) : doc.design); },
  get settingsSignature() { return () => JSON.stringify([settings.gravity, settings.damping, friction, session.stepping]); },
});

/** The parts of a kind in a design. */
function partsOf(d: Design, kind: Exclude<GraphKind, 'system'>): readonly { id: number }[] {
  return { point: d.points, link: d.links, gear: d.gears, spring: d.springs }[kind];
}

/** Whether a part is in the drawing ('system', the whole mechanism: always). */
function partExists(kind: GraphKind, id: number): boolean {
  return kind === 'system' || partsOf(doc.design, kind).some((x) => x.id === id);
}

/** A part's quantity in the mechanism the record is of (the run's, or the last one's), or null if it has no such part or quantity. A force that does not act at the latest frame is found by its key, with no label. */
function remeasure(kind: GraphKind, id: number, key: string): Found | null {
  if (kind === 'system') return graphs.energySeries(key);
  const d = session.record?.design ?? doc.design;
  if (!partsOf(d, kind).some((x) => x.id === id)) return null;
  if (kind === 'link' && key.startsWith('B:')) return { m: beamAnalysis.measures(id).find((x) => x.key === key), at: () => NaN };
  const all = [...measuresOf(d, kind, id, forceAnalysis.gravity()), ...forceAnalysis.forceMeasures(kind, id), ...forceAnalysis.loadMeasures(kind, id)];
  const m = all.find((x) => x.key === key);
  const at = m ? undefined : forceAnalysis.byKey(kind, id, key);
  return m ? { m } : at ? { at } : null;
}
const statusBar: StatusBar = new StatusBar({
  get derivation() { return deriver.derivation; },
  get design() { return doc.design; },
  get friction() { return friction; },
  get grab() { return runTool.grab; },
  get grabPull() { return frameLoop.grabPull; },
  get graphs() { return graphs; },
  get hasInitialRates() { return initialTool.hasRates.bind(initialTool); },
  get messages() { return messages; },
  get replay() { return session.replay; },
  get running() { return session.running; },
  get sim() { return session.sim; },
  get simError() { return session.error; },
  get simHeat() { return session.heat; },
  get statusEl() { return statusEl; },
  get steppingText() { return simBlock.steppingText.bind(simBlock); },
  get chipsText() { return () => [chipSession.realTimeText(), chipKeyboard.on ? `keys go to the chips · <b>${/Mac|iPhone|iPad/.test(navigator.platform) ? '⌥' : 'Alt'}</b> + key for shortcuts` : ''].filter(Boolean).join(' · '); },
});

window.addEventListener('resize', viewport.resize.bind(viewport));
viewport.resize();
viewport.fit();
galleryCtl.resume();
deriver.inBackground();
sideBar.refreshControls();
requestAnimationFrame(frameLoop.frame.bind(frameLoop));

// Exposed for debugging in the browser console, and for the smoke test (e2e/).
Object.assign(window, {
  linkageLab: {
    get design() { return doc.design; },
    get derivation() { return deriver.derivation; },
    get sim() { return session.sim; },
    get running() { return session.running; },
    get simError() { return session.error; },
    /** The joints' positions as drawn this frame. */
    get drawn() { return session.positions; },
    examples: presets.map((p) => p.name),
    openExample: (i: number) => openPreset(i),
    /** Open a design of the test's own (as JSON), fitted in view, at the scale given (px per m), with the origin at the view's centre. */
    loadDesign: (d: Design, scale = 200) => {
      session.stop();
      doc.pushUndo();
      doc.open(cloneDesign(d));
      selModel.current = null;
      selModel.multi = null;
      designChanged();
      viewport.view.scale = scale;
      viewport.view.ox = viewport.W / 2;
      viewport.view.oy = viewport.H / 2;
    },
    /** The tool in use, the selection, and the parts chosen together (as id lists). */
    get tool() { return toolCtl.tool; },
    get selection() { return selModel.current; },
    get multi() { const m = selModel.multi; return m && { points: [...m.points], links: [...m.links], springs: [...m.springs], gears: [...m.gears] }; },
    /** Select a part (and show it in the inspector). */
    select: (sel: Selection | null) => {
      selModel.current = sel;
      inspectorView.render();
    },
    toScreen: (v: Vec) => toScreen(viewport.view, v),
    /** The code editor's Python help (Jedi): off, loading, ready or failed. */
    get pythonHelp() { return pythonAssist.state; },
    /** The cursor drawn over the drawing ('tool:bar', 'grab', …; '' for none), and whether the tool's name is out. */
    /** The drawing's cursor form ('tool:bar', 'grab', 'loading', …), and the text beside the cursor while out. */
    get cursor() { return cursor.current; },
    get cursorTag() { return cursorLayer.text; },
  },
});
