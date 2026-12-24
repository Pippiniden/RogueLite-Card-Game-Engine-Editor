import { storageKey, type Content } from '../engine/content.ts';
import type { RunState, CardInst } from '../engine/types.ts';
import type { Combat, CombatView } from '../engine/combat.ts';
import { buildScreen, parseOn, type BuiltScreen, type Layout, type Node } from './layout.ts';
import { computeFit, applySqueeze, deviceInsets } from './fit.ts';
import { Vfx } from './vfx.ts';
import { WIDGETS } from './widgets.ts';
import { ACTIONS } from './actions.ts';
import { Sound } from './audio.ts';
import { backgroundFor } from './skins.ts';
import { actDef, actRegion, actName, runScore } from '../engine/run.ts';
import type { ScreenId } from './registry-names.ts';
import { SysUi } from './menu.ts';
import { loadSettings, uiRules } from './settings.ts';
import { PlayLogger, type PlayLog } from './playlog.ts';

/* ===== App: owns the current screen, the run, the battle and the UI state ===== */

export type Info =
  | { kind: 'card'; card: CardInst }
  | { kind: 'enemy'; uid: number }
  | { kind: 'player' }
  | { kind: 'relic'; id: string }
  | { kind: 'orbs' }
  /** every relic and potion at once (opened from a collapsed relic row / potion belt) */
  | { kind: 'items' };

export interface UiState {
  open: Set<string>;
  info: Info | null;
  banner: string;
  face: string;
  selected: number | null;   // uid of the selected hand card
  pile: 'draw' | 'discard' | 'exhaust' | 'hand';
  busy: boolean;
  restDone: boolean;
  /** character highlighted on the select screen */
  charId: string;
  /** origin (OriginDef) highlighted on its select screen; '' = none */
  originId: string;
  /** ascension level picked on the select screen */
  asc: number;
  /** cards picked in a choice dialog */
  picked: Set<number>;
  /** current tab on screens with tabs (show="tab:<name>") */
  tab: string;
  /** shop item being confirmed */
  shopItem: { kind: 'card' | 'relic' | 'potion'; i: number } | null;
  /** what the shopkeeper says right now */
  shopSay: string;
  /** show the act name when the map opens (a new act just started) */
  actBanner: boolean;
  /** the result screen shows only the ending picture (show="endingArt"); the numbers come after it (show="result") */
  endingArt: boolean;
  /** potion slot whose menu is open */
  potion: number | null;
  /** potion waiting for an enemy to be tapped */
  potionTarget: number | null;
  /** usable relic whose confirm panel is open (show="relicUse") */
  relicUse: string | null;
  /** which of its options is picked (RelicUse.options) */
  relicOption: number | null;
  /** the boss relic sheet is open */
  relicPick: boolean;
  leaveWarned: boolean; // the reward screen already warned that a relic is left behind
  /** seed chosen on the character select screen for the next run (null = random) */
  seed: number | null;
}

/** one finished run, kept in localStorage for the title screen's record list */
export interface RunRecord {
  char: string; won: boolean; act: number; floor: number; kills: number; elites: number;
  score: number; seed: number; deck: number; relics: number; date: string;
  /** ascension level (missing = 0) */
  asc?: number;
  /** encounter that ended the run */
  killedBy?: string;
}

/** how long the ending picture stays alone when nobody taps */
const ENDING_MS = 6000;

export class App {
  content: Content;
  layout: Layout;
  stage: HTMLElement;
  vfx: Vfx;
  sound: Sound;
  /** the ☰ menu and the codex, drawn over every screen */
  sys: SysUi;
  run: RunState | null = null;
  combat: Combat | null = null;
  /** the battle state currently on screen (lags behind `combat` while frames play) */
  view: CombatView | null = null;
  screen: BuiltScreen | null = null;
  /** set by the editor's play test: saves go to memory only */
  embedded = false;
  private memorySave: string | null = null;
  /** everything done in the current run (written out from the result screen: playlog-export.ts) */
  playlog: PlayLogger;
  ui: UiState;
  /** height taken out of the current screen to fit the window */
  private squeeze = 0;
  private faceTimer = 0;
  private bannerTimer = 0;
  private endingTimer = 0;

  constructor(content: Content, layout: Layout, stage: HTMLElement) {
    this.content = content;
    this.layout = layout;
    this.stage = stage;
    loadSettings(content);
    this.vfx = new Vfx(content.vfx, stage);
    this.sound = new Sound(content);
    this.sys = new SysUi(this);
    this.playlog = new PlayLogger(content);
    this.ui = { open: new Set(), info: null, banner: '', face: 'normal', selected: null, pile: 'draw', busy: false, restDone: false, charId: this.playableCharacters()[0]?.id ?? '', originId: '', asc: 0, picked: new Set(), tab: 'cards', shopItem: null, shopSay: '', actBanner: false, endingArt: false, relicOption: null, potion: null, potionTarget: null, relicUse: null, relicPick: false, leaveWarned: false, seed: null };
    // Esc closes the top panel, like the menu and the codex do (choices that must be answered stay open)
    addEventListener('keydown', ev => {
      if (ev.key !== 'Escape' || this.sys.open) return;
      // the info panel sits in ui.open as well; closing it there also clears ui.info
      const info = this.ui.info && this.screen?.nodes.find(x => x.spec.attrs.show === 'info');
      if (info) { this.close(info.spec.id); return; }
      if (this.ui.potion !== null) { this.ui.potion = null; this.refresh(); return; }
      if (this.ui.relicUse !== null) { this.ui.relicUse = null; this.refresh(); return; }
      const top = [...this.ui.open].pop();
      if (top) this.close(top);
    });
  }

  /** UI text from text.<lang>.json → ui, with {name} placeholders */
  t(key: string, vars: Record<string, string | number> = {}): string {
    const s = this.content.text.ui[key] ?? key;
    return s.replace(/\{(\w+)\}/g, (_, k) => String(vars[k] ?? ''));
  }
  playableCharacters() { return [...this.content.characters.values()].filter(c => !c.locked); }
  /** origins shown on their select screen (empty = the screen is skipped) */
  playableOrigins() { return [...this.content.origins.values()].filter(o => !o.locked && this.playableCharacters().some(c => !o.chars?.length || o.chars.includes(c.id))); }
  /** characters that can go with the picked origin */
  selectableCharacters() {
    const o = this.content.origins.get(this.ui.originId);
    const list = this.playableCharacters().filter(c => !o?.chars?.length || o.chars.includes(c.id));
    return list.length ? list : this.playableCharacters();
  }

  /* ----- screens ----- */
  go(id: ScreenId) {
    const spec = this.layout.screens.get(id);
    if (!spec) { console.error(`画面 ${id} が layout にありません`); return; }
    this.ui.open.clear(); this.ui.info = null; this.ui.selected = null; this.ui.banner = '';
    this.ui.picked.clear(); this.ui.shopItem = null; this.ui.shopSay = ''; this.ui.tab = 'cards'; this.ui.potion = null; this.ui.potionTarget = null; this.ui.relicUse = null; this.ui.relicPick = false;
    if (id === 'RESULT') this.recordRun();
    const built = buildScreen(spec);
    this.screen?.root.remove();
    this.screen = built;
    this.squeeze = 0;
    this.fit();
    const encBg = id === 'BATTLE' && this.run?.encounter ? this.content.encounters.get(this.run.encounter)?.bg : undefined;
    const act = actDef(this.content, this.run?.act ?? 0);
    const region = this.run ? actRegion(this.content, this.run) : undefined;
    const ending = id === 'RESULT' ? this.endingPicture() : null;
    this.ui.endingArt = !!ending;
    const defeat = id === 'RESULT' && this.run?.phase === 'lost' ? backgroundFor(this.content, 'DEFEAT') : null;
    const bg = ending ?? defeat ?? backgroundFor(this.content, id, encBg ?? region?.backgrounds?.[id] ?? act.backgrounds?.[id]);
    // 絵の上に、パックの CSS が --bg-over（画像1枚）で飾りを重ねられる。土台に疑似要素を足せないので背景の層で重ねる
    if (bg) Object.assign(built.root.style, { backgroundImage: `var(--bg-over, linear-gradient(transparent, transparent)), url("${bg}")`, backgroundSize: '100% 100%, cover', backgroundPosition: 'center' });
    this.stage.querySelector('.q-host')!.appendChild(built.root);
    if (ending) {
      // the picture alone first; a tap (or a few seconds) brings the veil and the numbers over it
      const veil = document.createElement('div'); veil.className = 'ending-veil';
      built.root.prepend(veil);
      // fade the picture in once it has loaded (before that there is nothing to fade)
      built.root.classList.add('ending-wait');
      const picture = new Image(); picture.src = ending;
      picture.decode().catch(() => {}).then(() => built.root.classList.replace('ending-wait', 'ending-fade'));
      built.root.addEventListener('click', () => { if (this.ui.endingArt) this.showResult(); });
      this.endingTimer = window.setTimeout(() => { if (this.screen === built) this.showResult(); }, ENDING_MS);
    }
    for (const n of built.nodes) {
      const w = n.spec.attrs.bind ? WIDGETS[n.spec.attrs.bind] : undefined;
      w?.mount?.(n, this);
      this.wireOn(n);
    }
    built.root.querySelectorAll<HTMLElement>('.q-scrim').forEach(s => s.addEventListener('click', () => {
      const id = s.dataset.scrimFor!;
      const show = this.screen?.byId.get(id)?.spec.attrs.show;
      if (show === 'choice' || show === 'deckChoice') return; // a choice must be answered (or cancelled with its button)
      if (show === 'shopItem') { this.ui.shopItem = null; this.refresh(); return; }
      if (show === 'potion') { this.ui.potion = null; this.refresh(); return; }
      if (show === 'relicUse') { this.ui.relicUse = null; this.refresh(); return; }
      if (show === 'relicChoice') { this.ui.relicPick = false; this.refresh(); return; }
      this.close(id);
    }));
    this.refresh();
    this.sys.discover();
    this.sound.bgm(id === 'BATTLE' ? this.battleMusic() : this.charMusic(id) ?? region?.bgm?.[id] ?? act.bgm?.[id] ?? id);
    if (id === 'MAP' && this.ui.actBanner) { this.ui.actBanner = false; this.banner(this.t('act.start', { name: this.run ? actName(this.content, this.run) : act.name }), 1800); }
  }
  /** the picture for a won run, or null */
  private endingPicture() {
    return this.run?.phase === 'won' ? backgroundFor(this.content, 'ENDING', this.content.characters.get(this.run.char)?.endingArt) : null;
  }
  /** result screen: bring the numbers over the ending picture */
  showResult() {
    clearTimeout(this.endingTimer);
    this.ui.endingArt = false;
    this.refresh();
  }
  /** fit the current screen to the window (fit.ts). Called when a screen opens and when the window changes */
  fit() {
    const b = this.screen; if (!b) return;
    const f = computeFit(b.source, this.layout, innerWidth, innerHeight, deviceInsets());
    const st = this.stage.style;
    st.height = `${f.view}px`;
    st.setProperty('--view', `${f.view}px`);
    st.setProperty('--s', String(f.s));
    st.setProperty('--oy', `${f.oy}px`);
    st.setProperty('--safe-t', `${f.safeT}px`);
    st.setProperty('--safe-b', `${f.safeB}px`);
    if (f.squeeze === this.squeeze) return;
    this.squeeze = f.squeeze;
    applySqueeze(b, this.layout.safe, f.squeeze);
  }
  private battleMusic() {
    const enc = this.run?.encounter ? this.content.encounters.get(this.run.encounter) : undefined;
    const slot = enc?.pool === 'boss' ? 'boss' : enc?.pool === 'elite' ? 'elite' : 'battle';
    const region = this.run ? actRegion(this.content, this.run) : undefined;
    return enc?.bgm ?? this.charMusic(slot) ?? region?.bgm?.[slot] ?? actDef(this.content, this.run?.act ?? 0).bgm?.[slot] ?? slot;
  }
  /** the run's character's own music for a screen ID or battle / elite / boss (only during a run) */
  private charMusic(slot: string) {
    return this.run ? this.content.characters.get(this.run.char)?.bgm?.[slot] || undefined : undefined;
  }

  private wireOn(n: Node) {
    const specs = parseOn(n.spec.attrs.on).filter(s => s.event === 'tap');
    if (!specs.length) return;
    n.el.classList.add('q-tap');
    n.el.addEventListener('click', ev => {
      if (this.ui.busy && !['open', 'close', 'showPile', 'toggleSound', 'openMenu', 'openCodex'].includes(specs[0].action)) return;
      ev.stopPropagation();
      this.sound.se('click');
      for (const s of specs) if (this.dispatch(s.action, s.args, s.target) === 'stop') break;
    });
  }

  /** 'stop' = skip the rest of this tap's actions (openIf opened its overlay) */
  dispatch(action: string, args: string[], target: string): 'stop' | void {
    let navigate = true;
    if (action === 'open') { this.open(target); return; }
    if (action === 'openIf') {
      if (!this.flag(args[0] ?? '')) return;
      this.open(target); return 'stop';
    }
    if (action === 'close') { this.close(target); return; }
    if (action) {
      const fn = ACTIONS[action];
      if (!fn) { console.warn(`アクション ${action} は登録されていません`); return; }
      const r = fn(this, args, target);
      if (r === false) navigate = false;
    }
    if (!navigate || !target) return;
    if (this.layout.screens.has(target)) this.go(target as ScreenId);
    else if (this.screen?.byId.has(target)) this.open(target);
  }

  open(id: string) { this.ui.open.add(id); this.refresh(); }
  close(id: string) {
    this.ui.open.delete(id);
    const n = this.screen?.byId.get(id);
    if (n?.spec.attrs.show === 'info') this.ui.info = null;
    this.refresh();
  }
  /** close the info panel (e.g. to open the potion menu from the item list) */
  hideInfo() {
    const n = this.screen?.nodes.find(x => x.spec.attrs.show === 'info');
    if (n) this.ui.open.delete(n.spec.id);
    this.ui.info = null;
  }
  showInfo(info: Info) {
    this.ui.info = info;
    const n = this.screen?.nodes.find(x => x.spec.attrs.show === 'info');
    if (n) this.ui.open.add(n.spec.id);
    this.refresh();
  }

  flag(name: string): boolean {
    switch (name) {
      case 'hasSave': return !!this.loadSave();
      case 'restDone': return this.ui.restDone;
      case 'info': return !!this.ui.info;
      case 'banner': return !!this.ui.banner;
      case 'choice': return !!this.view?.choice && !this.ui.busy;
      case 'multiChar': return this.playableCharacters().length > 1;
      case 'muted': return this.sound.muted;
      case 'deckChoice': return !!this.run?.choice;
      case 'deckChoiceCancel': return !!this.run?.choice?.canCancel || !!this.run?.choice?.undo;
      case 'shopItem': return !!this.ui.shopItem;
      case 'potion': return this.ui.potion !== null;
      case 'relicUse': return this.ui.relicUse !== null;
      case 'relicChoice': return this.ui.relicPick && !!this.run?.pending?.relicChoices && !this.run.pending.relicTaken;
      case 'endingArt': return this.ui.endingArt;
      case 'result': return !this.ui.endingArt;
      case 'multiAct': return (this.content.rules.acts?.length ?? 1) > 1;
      case 'menu': return uiRules(this.content).menu;
      case 'codex': return uiRules(this.content).codexFromTitle;
      default: return name.startsWith('tab:') ? this.ui.tab === name.slice(4) : false;
    }
  }

  /** re-run every widget and visibility rule on the current screen */
  refresh() {
    const s = this.screen; if (!s) return;
    s.root.classList.toggle('ending-only', this.ui.endingArt);
    for (const n of s.nodes) {
      const a = n.spec.attrs;
      let visible = true;
      if (a.layer === 'overlay') visible = this.ui.open.has(n.spec.id) || (!!a.show && this.flag(a.show));
      else if (a.show) visible = this.flag(a.show);
      n.el.hidden = !visible;
      const scrim = s.root.querySelector<HTMLElement>(`[data-scrim-for="${n.spec.id}"]`);
      if (scrim) scrim.hidden = !visible;
      // nodes come parent-first, so a hidden ancestor is already known: skip widgets nobody can see
      if (!visible || n.el.parentElement?.closest('.q[hidden]')) continue;
      const w = a.bind ? WIDGETS[a.bind] : undefined;
      w?.update(n, this);
    }
  }
  /** update only some widgets (cheap refresh during battle animations) */
  refreshBinds(...binds: string[]) {
    for (const n of this.screen?.nodes ?? []) if (binds.includes(n.spec.attrs.bind) && !n.el.hidden && !n.el.parentElement?.closest('.q[hidden]')) WIDGETS[n.spec.attrs.bind]?.update(n, this);
  }
  node(bind: string): HTMLElement | null { return this.screen?.nodes.find(n => n.spec.attrs.bind === bind)?.el ?? null; }

  /* ----- face & banner ----- */
  setFace(face: string, ms = 0) {
    this.ui.face = face;
    clearTimeout(this.faceTimer);
    if (ms) this.faceTimer = window.setTimeout(() => { this.ui.face = 'normal'; this.refreshBinds('player.face'); }, ms);
    this.refreshBinds('player.face');
  }
  currentFace(): string {
    const hp = this.view?.player.hp ?? this.run?.hp ?? 1, max = this.view?.player.maxHp ?? this.run?.maxHp ?? 1;
    const mood = this.ui.face !== 'normal' ? this.ui.face : hp / max <= 0.3 ? 'pinch' : 'normal';
    // a status with a face (a stance, a form…) picks the face while the player has it;
    // "<face>_<mood>" (e.g. wrath_hurt) is used when the character has it, else a hurt/happy flash wins over the status face
    const statuses = this.view?.player.statuses ?? {};
    for (const [id, n] of Object.entries(statuses)) {
      const f = n ? this.content.statuses.get(id)?.face : undefined; if (!f) continue;
      const portrait = this.content.characters.get(this.run?.char ?? this.ui.charId)?.portrait ?? {};
      if (mood !== 'normal' && portrait[`${f}_${mood}`]) return `${f}_${mood}`;
      return this.ui.face !== 'normal' ? this.ui.face : f;
    }
    return mood;
  }
  banner(text: string, ms = 900) {
    this.ui.banner = text;
    clearTimeout(this.bannerTimer);
    if (ms) this.bannerTimer = window.setTimeout(() => { this.ui.banner = ''; this.refresh(); }, ms);
    this.refresh();
  }

  /* ----- save ----- */
  save() {
    if (!this.run) return;
    this.sys.discover();
    this.playlog.step(this.run);
    this.saveLog();
    const t = JSON.stringify(this.run);
    if (this.embedded) { this.memorySave = t; return; }
    try { localStorage.setItem(storageKey(this.content, 'run-v1'), t); } catch { /* storage may be unavailable */ }
  }
  /** the play log is stored apart from the save, so a full storage never costs the run itself */
  saveLog() {
    if (this.embedded || !this.playlog.log) return;
    try { localStorage.setItem(storageKey(this.content, 'playlog-v1'), JSON.stringify(this.playlog.log)); } catch { /* full or blocked: the log goes on in memory */ }
  }
  loadLog(): PlayLog | null {
    if (this.embedded) return null;
    try { return JSON.parse(localStorage.getItem(storageKey(this.content, 'playlog-v1')) ?? 'null') as PlayLog | null; } catch { return null; }
  }
  loadSave(): RunState | null {
    try {
      const t = this.embedded ? this.memorySave : localStorage.getItem(storageKey(this.content, 'run-v1'));
      if (!t) return null;
      const r = JSON.parse(t) as RunState;
      return r.v === 1 && r.phase !== 'won' && r.phase !== 'lost' && this.content.characters.has(r.char) ? r : null;
    } catch { return null; }
  }
  clearSave() { this.memorySave = null; if (!this.embedded) try { localStorage.removeItem(storageKey(this.content, 'run-v1')); } catch { /* ignore */ } }

  /* ----- run records (title → 記録) ----- */
  history(): RunRecord[] {
    if (this.embedded) return this.memoryHistory;
    try { return JSON.parse(localStorage.getItem(storageKey(this.content, 'history-v1')) ?? '[]') as RunRecord[]; } catch { return []; }
  }
  private memoryHistory: RunRecord[] = [];
  clearHistory() {
    this.memoryHistory = [];
    if (!this.embedded) try { localStorage.removeItem(storageKey(this.content, 'history-v1')); } catch { /* ignore */ }
  }
  /** keep the finished run (once) at the top of the record list */
  private recordRun() {
    const run = this.run;
    if (!run || (run.phase !== 'won' && run.phase !== 'lost') || run.recorded) return;
    run.recorded = true;
    const rec: RunRecord = {
      char: run.char, won: run.phase === 'won', act: (run.act ?? 0) + 1, floor: (run.floorBase ?? 0) + run.stats.floors,
      kills: run.stats.kills, elites: run.stats.elites, score: runScore(this.content, run), seed: run.seed, asc: run.asc || undefined,
      deck: run.deck.length, relics: run.relics.length, date: new Date().toISOString(),
      killedBy: run.phase === 'lost' ? run.encounter : undefined,
    };
    const list = [rec, ...this.history()].slice(0, 50);
    if (this.embedded) { this.memoryHistory = list; return; }
    try { localStorage.setItem(storageKey(this.content, 'history-v1'), JSON.stringify(list)); } catch { /* full or blocked */ }
  }
}
