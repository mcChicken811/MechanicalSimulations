/**
 * The side panel's Background block: the scene or a custom background (kept in the browser and in
 * projects), its strength, animation, time of day, weather and its trigger, background sounds,
 * and the drawing style it gives the machine and the page.
 *
 * @module
 */
import type { Viewport } from '../../app/Viewport';
import type { SoundEngine } from '../../audio/sound';
import { Backdrop, type BackgroundState, clockText, inkOn, inkStyleOf, NO_BACKGROUND, paperOf, SCENES } from '../../background/background';
import { BackgroundEditor } from '../../background/bgeditor';
import { WEATHER_MODES, type WeatherKind, WEATHERS } from '../../background/weather';
import type { InkStyleName } from '../../render/inkstyle';
import type { DrawTool } from '../../tools/DrawTool';
import type { DuplicatePlacement } from '../../tools/DuplicatePlacement';
import type { InitialStateTool } from '../../tools/InitialStateTool';
import { $ } from '../../ui/dom';
import { setPreviewInk } from '../../ui/gallery';
import type { Messages } from '../../ui/messages';
import type { Command } from '../../ui/palette';
import { drive } from '../CommandPalette';
import { validBackground } from './validBackground';

// ---- the background (the Background block): a scene, or a custom one with images at distances (ui/background.ts) ----
export const BACKGROUND_KEY = 'linkage-lab:background';

export { validBackground } from './validBackground';

/** What the Background block needs from the rest of the app. */
export interface BackgroundBlockApp {
  readonly drawTool: DrawTool;
  readonly duplicator: DuplicatePlacement;
  readonly initialTool: InitialStateTool;
  readonly messages: Messages;
  readonly refreshControls: () => void;
  readonly sound: SoundEngine;
  readonly viewport: Viewport;
}

/** The Background block, and the background shown. */
export class BackgroundBlock {
  readonly backdrop: Backdrop;
  readonly bgKind: HTMLSelectElement;
  readonly bgOpacity: HTMLInputElement;
  /** The style the page's controls and graphs are drawn in (the machine's), or null. */
  uiInk: InkStyleName | null = null;
  /** The time-of-day slider and its clock, following the day as it turns (unless being dragged). */
  /** Whether the time-of-day slider is held (it follows the day only when let go). */
  timeHeld: boolean = false;
  // starting a weather by hand, and lightning
  readonly triggerKind: HTMLSelectElement;
  readonly triggerFor: HTMLSelectElement;
  /** Background edit mode (ui/bgeditor.ts): its panel, and the drawing's presses and keys while it is on. */
  readonly bgEditor: BackgroundEditor;

  constructor(private readonly app: BackgroundBlockApp) {
    this.backdrop = new Backdrop();
    this.bgKind = $<HTMLSelectElement>('#bg-kind');
    this.bgOpacity = $<HTMLInputElement>('#bg-opacity');
    this.bgKind.append(new Option('None (plain)', 'none'));
    for (const sc of SCENES) this.bgKind.append(new Option(sc.name, sc.id));
    this.bgKind.append(new Option('Custom…', 'custom'));
    $<HTMLInputElement>('#bg-animate').addEventListener('change', (e) => this.setBackground({ ...this.backgroundNow(), anim: { ...this.backgroundNow().anim, on: (e.target as HTMLInputElement).checked } }));
    $<HTMLInputElement>('#bg-birds').addEventListener('change', (e) => this.setBackground({ ...this.backgroundNow(), anim: { ...this.backgroundNow().anim, birds: (e.target as HTMLInputElement).checked } }));
    for (const m of WEATHER_MODES) $<HTMLSelectElement>('#bg-weather').append(new Option(m.name, m.id));
    $<HTMLSelectElement>('#bg-weather').addEventListener('change', (e) => this.setBackground({ ...this.backgroundNow(), anim: { ...this.backgroundNow().anim, weather: (e.target as HTMLSelectElement).value as BackgroundState['anim']['weather'] } }));
    $<HTMLInputElement>('#bg-style').addEventListener('change', (e) => {
      const b = this.backgroundNow();
      const k = paperOf(b);
      if (k) this.setBackground({ ...b, style: { ...b.style, [k]: (e.target as HTMLInputElement).checked } });
    });
    $<HTMLInputElement>('#bg-sound').addEventListener('change', (e) => this.setBackground({ ...this.backgroundNow(), anim: { ...this.backgroundNow().anim, sound: (e.target as HTMLInputElement).checked } }));
    this.triggerKind = $<HTMLSelectElement>('#bg-trigger-kind');
    this.triggerFor = $<HTMLSelectElement>('#bg-trigger-for');
    for (const k of WEATHERS) this.triggerKind.append(new Option(k.name, k.id));
    this.triggerKind.value = 'thunder';
    $<HTMLButtonElement>('#bg-trigger').addEventListener('click', () => this.triggerWeather(this.triggerKind.value as WeatherKind));
    $<HTMLButtonElement>('#bg-trigger-stop').addEventListener('click', () => {
      this.backdrop.weather.endTrigger();
      this.app.messages.notify('Weather: back to its own ways.');
    });
    $<HTMLButtonElement>('#bg-strike').addEventListener('click', () => this.backdrop.weather.strikeNow());
    // lightning: its thunder, after the time the sound takes to arrive
    this.backdrop.weather.onThunder = (delay, loud) => {
      if (this.backgroundHeard() && this.backgroundScene()?.weather) this.app.sound.thunder(delay, loud);
    };
    $<HTMLSelectElement>('#bg-day').addEventListener('change', (e) => this.setBackground({ ...this.backgroundNow(), anim: { ...this.backgroundNow().anim, dayLength: Number((e.target as HTMLSelectElement).value) } }));
    $<HTMLInputElement>('#bg-time').addEventListener('pointerdown', () => (this.timeHeld = true));
    window.addEventListener('pointerup', () => (this.timeHeld = false));
    $<HTMLInputElement>('#bg-time').addEventListener('input', (e) => this.setBackground({ ...this.backdrop.state, anim: { ...this.backdrop.state.anim, hour: Number((e.target as HTMLInputElement).value) } }, true));
    $<HTMLInputElement>('#bg-time').addEventListener('change', (e) => this.setBackground({ ...this.backdrop.state, anim: { ...this.backdrop.state.anim, hour: Number((e.target as HTMLInputElement).value) } }));
    this.bgEditor = new BackgroundEditor({
      view: () => this.app.viewport.view,
      size: () => [this.app.viewport.W, this.app.viewport.H],
      state: () => this.backdrop.state,
      apply: (b, passing) => this.setBackground(b, passing),
      notify: (text, kind) => this.app.messages.notify(text, kind),
      closed: () => {
        this.app.refreshControls();
        this.app.messages.notify(`Background: ${this.backdrop.name}.`);
      },
    });
    this.bgKind.addEventListener('change', () => {
      const kind = this.bgKind.value;
      if (kind === 'custom') {
        // build on the scene that was showing
        const was = this.backdrop.state.kind;
        this.setBackground({ ...this.backdrop.state, kind: 'custom', base: was !== 'none' && was !== 'custom' ? was : this.backdrop.state.base });
        this.editBackground();
        return;
      }
      const scene = SCENES.find((x) => x.id === kind);
      this.setBackground({ ...this.backdrop.state, kind, opacity: scene ? scene.strength : this.backdrop.state.opacity });
    });
    this.bgOpacity.addEventListener('input', () => this.setBackground({ ...this.backdrop.state, opacity: Number(this.bgOpacity.value) }, true));
    this.bgOpacity.addEventListener('change', () => this.setBackground({ ...this.backdrop.state, opacity: Number(this.bgOpacity.value) }));
    $<HTMLButtonElement>('#bg-edit').addEventListener('click', this.editBackground.bind(this));
    this.setBackground(validBackground((() => {
      try {
        return JSON.parse(localStorage.getItem(BACKGROUND_KEY) ?? 'null');
      } catch {
        return null;
      }
    })()) ?? { ...NO_BACKGROUND }, true);
  }

  /** Show the background and its controls, and keep it in the browser unless `passing` (an image too big for that stays for now, and in saved projects). */
  setBackground(b: BackgroundState, passing = false) {
    this.backdrop.set(b);
    this.bgKind.value = b.kind;
    $<HTMLElement>('#bg-edit-row').hidden = b.kind !== 'custom';
    this.showAnimation(b);
    this.showStyle(b);
    $<HTMLSelectElement>('#bg-weather').value = b.anim.weather;
    $<HTMLInputElement>('#bg-sound').checked = b.anim.sound;
    this.showDayLength(b.anim.dayLength);
    this.showBackgroundTime();
    this.bgOpacity.value = String(b.opacity);
    $<HTMLOutputElement>('#bg-opacity-out').textContent = `${Math.round(b.opacity * 100)}%`;
    if (!passing) this.keepBackground();
  }

  /** The animation's controls, as far as the scene has them (each only while it is animated). */
  private showAnimation(b: BackgroundState) {
    const sc = SCENES.find((x) => x.id === (b.kind === 'custom' ? b.base : b.kind));
    $<HTMLElement>('#bg-animate-row').hidden = !sc?.alive;
    $<HTMLInputElement>('#bg-animate').checked = b.anim.on;
    // (blueprint, graph paper and plain have no sounds)
    const rows: [string, boolean | undefined][] = [['#bg-time-row', sc?.cycle], ['#bg-day-row', sc?.cycle], ['#bg-birds-row', sc?.birds], ['#bg-weather-row', sc?.weather], ['#bg-trigger-row', sc?.weather], ['#bg-sound-row', sc?.sounds]];
    for (const [row, has] of rows) $<HTMLElement>(row).hidden = !has || !b.anim.on;
    $<HTMLInputElement>('#bg-birds').checked = b.anim.birds;
  }

  /**
   * The machine in the paper's style (a blueprint, or pencil on graph paper or plain paper), and
   * the page's controls, the graphs, the gallery's drawings and the beam colours' key in the same.
   */
  private showStyle(b: BackgroundState) {
    const ink = inkStyleOf(b);
    $<HTMLElement>('#bg-style-row').hidden = !ink;
    $<HTMLElement>('#bg-style-text').textContent = ink === 'blueprint' ? 'Draw the machine as a blueprint' : 'Draw the machine by hand (pencil)';
    $<HTMLInputElement>('#bg-style').checked = inkOn(b);
    const on = ink && inkOn(b) ? ink : null;
    this.uiInk = on;
    document.documentElement.classList.toggle('theme-blueprint', on === 'blueprint');
    document.documentElement.classList.toggle('theme-sketch', on === 'sketch');
    setPreviewInk(on ? { style: on, paper: on === 'blueprint' ? '#2a5d9c' : '#fbf8ef' } : null);
    $<HTMLElement>('#beam-legend .bl-bar').style.background = ({ blueprint: 'linear-gradient(90deg, rgb(38,88,168), #fff)', sketch: 'linear-gradient(90deg, rgb(205,205,205), rgb(18,18,18))' } as Record<string, string>)[on ?? ''] ?? '';
  }

  /** The day's length chosen (one not in the list added to it). */
  private showDayLength(seconds: number) {
    const day = $<HTMLSelectElement>('#bg-day');
    if (![...day.options].some((o) => Number(o.value) === seconds)) day.append(new Option(`${seconds} s`, String(seconds)));
    day.value = [...day.options].find((o) => Number(o.value) === seconds)!.value;
  }

  /** The background kept in the browser (an image too big for that stays for now, and in saved projects). */
  private keepBackground() {
    try {
      localStorage.setItem(BACKGROUND_KEY, JSON.stringify(this.backgroundNow()));
    } catch {
      localStorage.removeItem(BACKGROUND_KEY);
      this.app.messages.notify('The background images are too big to keep in the browser between visits: they show now, and are kept in projects you save.', 'warn');
    }
  }

  /** The background as it is now, to keep: with the time of day it has reached. */
  backgroundNow(): BackgroundState {
    const b = this.backdrop.state;
    return { ...b, anim: { ...b.anim, hour: +this.backdrop.hour.toFixed(3) } };
  }

  showBackgroundTime() {
    const slider = $<HTMLInputElement>('#bg-time');
    const h = this.backdrop.hour;
    if (!this.timeHeld) slider.value = h.toFixed(2);
    const text = clockText(h);
    const out = $<HTMLOutputElement>('#bg-time-out');
    if (out.textContent !== text) out.textContent = text;
  }

  /** The scene the background shows (a custom one's base). */
  backgroundScene() {
    return SCENES.find((x) => x.id === (this.backdrop.state.kind === 'custom' ? this.backdrop.state.base : this.backdrop.state.kind));
  }

  /** Whether the background is to be heard: a scene with sounds, animated, its sounds wanted. */
  backgroundHeard() {
    return this.backdrop.state.anim.on && this.backdrop.state.anim.sound && !!this.backgroundScene()?.sounds;
  }

  /** Start a weather now (for the chosen time) and say so. */
  triggerWeather(kind: WeatherKind) {
    this.backdrop.weather.trigger(kind, Number(this.triggerFor.value));
    const name = WEATHERS.find((x) => x.id === kind)!.name.toLowerCase();
    const left = this.backdrop.weather.triggered!.left;
    this.app.messages.notify(`Weather: ${name} ${Number.isFinite(left) ? `for ${this.weatherTime(left)}` : 'until stopped'}.`);
  }

  /** A while in words: 45 s, 2:05. */
  weatherTime(secs: number) {
    return (secs < 60 ? `${Math.ceil(secs)} s` : `${Math.floor(secs / 60)}:${String(Math.floor(secs % 60)).padStart(2, '0')}`);
  }

  /** The weather started by hand, as it goes: what it is and how long it has left (every frame, while the block shows it). */
  showWeatherTrigger() {
    const t = this.backdrop.weather.triggered;
    const status = $<HTMLElement>('#bg-trigger-status');
    const stop = $<HTMLElement>('#bg-trigger-stop');
    if (stop.hidden !== !t) stop.hidden = !t;
    if (status.hidden !== !t) status.hidden = !t;
    if (!t) return;
    const text = `${WEATHERS.find((x) => x.id === t.kind)!.name}, started by hand: ${Number.isFinite(t.left) ? `${this.weatherTime(t.left)} left` : 'until stopped'}.`;
    if (status.textContent !== text) status.textContent = text;
  }

  editBackground() {
    if (this.app.initialTool.active || !this.app.initialTool.menu.hidden) this.app.initialTool.cancel();
    this.app.duplicator.active = null;
    this.app.drawTool.drawing = null;
    this.bgEditor.open();
    this.app.refreshControls();
  }

  /** The right-click list's entries for the background: each scene, editing a custom one, the weather. */
  commands(): Command[] {
    const out: Command[] = [];
      // the background: each scene an entry, and choosing an image
      for (const o of this.bgKind.options)
        out.push({ label: `Background: ${o.textContent}`, group: 'Background', keywords: 'backdrop scene image picture', on: this.bgKind.value === o.value, toggle: o.value !== 'custom', run: () => {
          this.bgKind.value = o.value;
          this.bgKind.dispatchEvent(new Event('change'));
        } });
      if (this.backdrop.state.kind === 'custom') out.push({ label: 'Edit background…', group: 'Background', keywords: 'backdrop images layers parallax depth', run: this.editBackground });
      if (!$<HTMLElement>('#bg-weather-row').hidden) {
        const wsel = $<HTMLSelectElement>('#bg-weather');
        for (const m of WEATHER_MODES)
          out.push({ label: `Weather: ${m.name}`, group: 'Background', keywords: 'rain storm thunder lightning hail snow cloudy clouds sky', on: wsel.value === m.id, toggle: true, run: () => {
            wsel.value = m.id;
            wsel.dispatchEvent(new Event('change'));
          } });
        for (const k of WEATHERS) out.push({ label: `Start weather now: ${k.name}`, group: 'Background', keywords: 'trigger manual rain storm thunder lightning hail snow cloudy clouds sky', run: () => this.triggerWeather(k.id) });
        if (this.backdrop.weather.triggered) out.push({ label: 'Stop the weather started by hand', group: 'Background', keywords: 'trigger manual end weather', run: () => $<HTMLButtonElement>('#bg-trigger-stop').click() });
        out.push({ label: 'Lightning strike', group: 'Background', keywords: 'thunder bolt flash weather trigger', run: () => this.backdrop.weather.strikeNow() });
      }
      out.push({ label: 'Background strength', group: 'Background', keywords: 'opacity fade backdrop', value: { type: 'range', min: this.bgOpacity.min, max: this.bgOpacity.max, step: this.bgOpacity.step, get: () => this.bgOpacity.value, set: (v, done) => drive(this.bgOpacity, v, done, ['input', 'change']), shown: () => `${Math.round(Number(this.bgOpacity.value) * 100)}%` } });
    return out;
  }
}
