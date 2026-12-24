/* ===== Content definitions (static data, loaded from packs) =====
   Every number a designer might want to tune lives in these shapes, never in engine code. */

/** A number, or an expression string evaluated at run time ("stacks", "X * 2", "6 + self.strength"). */
export type Num = number | string;

/** One step of behaviour. `op` names an entry in the effect registry (effects.ts or a plugin). */
export interface Effect {
  op: string;
  /** who receives it */
  to?: TargetSel;
  [param: string]: unknown;
}
/**
 * target       the chosen enemy (cards) / the player (enemy moves) / the other party of an event (triggers)
 * self         the one using the card, move, status or relic
 * allEnemies   everyone on the other side
 * randomEnemy  one random living opponent (re-rolled per hit)
 * allAllies    everyone on the user's own side (enemies buffing each other)
 * all          everyone alive
 */
export type TargetSel = 'target' | 'self' | 'allEnemies' | 'randomEnemy' | 'allAllies' | 'all';

export type CardType = 'attack' | 'skill' | 'power' | 'status' | 'curse';
export type Rarity = 'starter' | 'common' | 'uncommon' | 'rare' | 'special';
export type CardTarget = 'enemy' | 'all_enemies' | 'self' | 'none';

export interface CardDef {
  id: string;
  name: string;
  type: CardType;
  rarity: Rarity;
  /** energy cost; "X" spends all energy; null = cannot be played */
  cost: number | 'X' | null;
  target: CardTarget;
  effects: Effect[];
  /** exhaust, ethereal, retain, innate, unremovable (cannot be removed or transformed outside combat) */
  keywords?: string[];
  /** extra condition to be playable, e.g. "hand.attack == hand.count" */
  playIf?: string;
  /** effects that run while the card sits in hand (Burn-like status cards; turnEnd only) */
  handTriggers?: Trigger[];
  /** number changes that apply to the player while the card sits in hand (like a status) */
  handModifiers?: Modifier[];
  /** free labels for grouping cards, read as hand.tag.<tag> / card.tag.<tag> and used by moveCards' tag filter */
  tags?: string[];
  /** fields replaced when the card is upgraded */
  upgrade?: Partial<Pick<CardDef, 'name' | 'cost' | 'effects' | 'keywords' | 'target' | 'text' | 'playIf' | 'art' | 'handTriggers' | 'handModifiers'>>;
  /** reward pools this card belongs to (a character draws rewards from its cardPools) */
  pools?: string[];
  /** false = not listed in the codex */
  codex?: boolean;
  art?: string;                 // asset key
  /** optional description; {0}, {1}… are the computed amounts of effects[0], effects[1]… */
  text?: string;
  /** card-local counters with their starting values (read as card.<name>) */
  vars?: Record<string, number>;
  /** set by cardView on an enchanted card with a hand-written text: how many effects the enchantment put before / after
   *  the card's own. The text describes the card's own effects ({0} = its first), and the enchantment's get generated lines */
  enchBefore?: number;
  enchAfter?: number;
  /** set by cardView: the enchantment on this card (rules.enchantments id), explained in the glossary */
  enchId?: string;
}

/**
 * attackDealt / attackTaken  attack damage (add first, then mul, then cap)
 * blockGained                block from cards and effects (not raw block)
 * hpLoss                     any HP loss after block (cap 1 = intangible)
 * drawPerTurn / energyPerTurn  start-of-turn draw and energy
 * healReceived               healing
 * randomTarget               above 0: the player's single-target cards hit a random enemy instead of the chosen one
 */
export type StatName = 'attackDealt' | 'attackTaken' | 'blockGained' | 'hpLoss' | 'drawPerTurn' | 'energyPerTurn' | 'healReceived' | 'randomTarget';
export interface Modifier { stat: StatName; op: 'add' | 'mul' | 'cap'; value: Num; when?: string }

export type EventName =
  | 'battleStart' | 'battleEnd' | 'turnStart' | 'turnEnd'
  | 'cardPlayed' | 'cardDrawn' | 'cardExhausted' | 'cardDiscarded' | 'shuffle'
  | 'attacked' | 'attackDealt' | 'damaged' | 'blockGained' | 'debuffApplied' | 'statusGained' | 'death'
  | 'potionUsed' | 'orbChanneled' | 'orbEvoked' | 'cardRetained' | 'turnDrawn';
/** whose event fires the trigger, relative to the owner: self (default), opponent, ally, any */
export type EventBy = 'self' | 'opponent' | 'ally' | 'any';
export interface Trigger {
  on: EventName;
  by?: EventBy;
  /** expression that must be non-zero, e.g. "amount > 0", "stacks <= 1", "card.type == 'attack'" is written as cardType */
  when?: string;
  /** simple conditions; all must hold */
  if?: { cardType?: CardType; cardTypeNot?: CardType; every?: number; turn?: number; orb?: string; status?: string };
  effects: Effect[];
}

/* ----- orbs ----- */
/**
 * An orb sits in one of the player's orb slots.
 *  passive   runs on passiveOn (default turnEnd) while the orb is held, and when an effect triggers its passive
 *  evoke     runs when the orb is evoked (pushed out by a new orb when the slots are full, or by an evoke effect)
 *  triggers  extra reactions while held (any event, like a status)
 *  vars      orb-local counters (read as orb.<name>, changed with the orbVar effect)
 * In the effects of an orb, `self` is the player and orb.<name> / orb.index can be read.
 */
export interface OrbDef {
  id: string;
  name: string;
  icon?: string;
  /** description; {key} is replaced by the current value of descVars.key (e.g. "3 + self.focus") */
  desc: string;
  descVars?: Record<string, Num>;
  passive?: Effect[];
  passiveOn?: 'turnEnd' | 'turnStart';
  evoke?: Effect[];
  triggers?: Trigger[];
  vars?: Record<string, number>;
  /** not chosen by "channel a random orb" */
  noRandom?: boolean;
  /** accent colour (orb rim and placeholder) */
  color?: string;
}
export interface OrbInst { uid: number; id: string; vars?: Record<string, number> }

/**
 * Flags with engine meaning:
 *  retainBlock     block is not removed at the start of the owner's turn
 *  noDraw          cannot draw cards
 *  negateDebuff    the next debuff is cancelled and this status loses 1
 *  preventHpLoss   the next HP loss is cancelled and this status loses 1
 *  endure          HP that would drop to 0 stops at 1 instead and this status loses 1
 *  cannotPlay:<type>  cards of that type cannot be played (attack / skill / power)
 *  hidden          not shown in the status row
 *  retainHand      the hand is not discarded at the end of the turn (ethereal cards still go)
 */
export type StatusFlag = string;
export type Decay = 'none' | 'turnStart' | 'turnEnd' | 'clearTurnStart' | 'clearTurnEnd';

export interface StatusDef {
  id: string;
  name: string;
  icon?: string;
  kind: 'buff' | 'debuff';
  /** intensity: stacks are a strength; duration: stacks are turns left; counter: a counter shown as is */
  stacking: 'intensity' | 'duration' | 'counter';
  /** when stacks go down by 1 (or are cleared) during the owner's turn */
  decay?: Decay;
  /** can stacks be negative (strength, dexterity) — negative counts as a debuff */
  allowNegative?: boolean;
  desc: string;                 // {stacks} is replaced
  flags?: StatusFlag[];
  /** upper limit of the stacks (expression; stacks above it are dropped) */
  max?: Num;
  modifiers?: Modifier[];
  triggers?: Trigger[];
  /** vfx preset played when gained */
  vfx?: string;
  /** the player's face (a portrait key such as "wrath") shown while the player has this status; "wrath_hurt" / "wrath_pinch" / "wrath_happy" are used for those moods when the character has them */
  face?: string;
}

export interface RelicDef {
  id: string;
  name: string;
  icon?: string;
  rarity: 'starter' | 'common' | 'uncommon' | 'rare' | 'boss' | 'shop' | 'special';
  desc: string;
  /** pools the relic can appear in; empty = every character */
  pools?: string[];
  /** false = not listed in the codex */
  codex?: boolean;
  /** never lost (effect loseRelic skips it, even when named): e.g. the relic of an origin */
  keep?: boolean;
  modifiers?: Modifier[];
  triggers?: Trigger[];
  /** run-level effects when picked up (the same effects as events) */
  onPickup?: Effect[];
  /** run-level effects after each won fight (before the reward screen). Expressions also see `elite` / `boss` (1 when it was one).
   *  The player cannot pick here: to offer a choice, use queueEvent */
  onBattleWon?: Effect[];
  /** shop price changes while you own it */
  shop?: { discount?: number; removalPrice?: number };
  /** extra actions offered at rest sites while you own it (Shovel / Peace Pipe-like) */
  restActions?: RestAction[];
  /** the player can use it in battle (on their turn) a limited number of times, like a potion that stays */
  use?: RelicUse;
}

/** a relic the player taps in battle: effects run with the player as the source (effects aimed at one enemy hit the first living one) */
export interface RelicUse {
  effects: Effect[];
  /** the player picks one of these each time it is used; its effects run after `effects` */
  options?: { label: string; icon?: string; effects: Effect[] }[];
  /** uses before it runs out */
  charges: number;
  /** 'run' (default) = the uses never come back; 'battle' = full again at the start of every fight */
  per?: 'run' | 'battle';
  /** expression: usable only while true (e.g. "turn == 1") */
  when?: string;
  /** one image (asset key) per use, drawn on top of each other in place of the pips; the first is used up first and is shown dimmed */
  stages?: string[];
}

/** one choice at a rest site besides resting and upgrading */
export interface RestAction {
  id: string;
  label: string;
  /** shown under the label; empty = generated from the effects */
  desc?: string;
  /** run effects (the same as events) */
  effects: Effect[];
  /** offered only when this is true, e.g. "deck > 5" */
  when?: string;
}

/** a lasting change put on one card in the deck (Slay the Spire 2-like enchantments) */
export interface EnchantDef {
  name: string;
  /** effects added after the card's own effects */
  effects?: Effect[];
  /** effects added before the card's own effects */
  before?: Effect[];
  /** energy cost change (cards that cost X or cannot be played are unaffected) */
  cost?: number;
  /** keywords added (retain, innate, exhaust…) */
  keywords?: string[];
  /** keywords removed */
  removeKeywords?: string[];
  /** only cards of these types can get it (empty = any) */
  types?: CardType[];
  /** short note shown on the card and in the editor */
  desc?: string;
}

export type Intent = 'attack' | 'defend' | 'buff' | 'debuff' | 'attack_defend' | 'attack_debuff' | 'attack_buff' | 'defend_buff' | 'unknown' | 'sleep' | 'escape';
export interface MoveDef {
  name: string; intent: Intent; effects: Effect[];
  /** hand-written explanation instead of the generated one. {0} = the number of the first effect, {0.times} = one of its params */
  desc?: string;
  /** added after the explanation during a battle only ("now {0} damage"). {self.x * 3} style expressions work too */
  live?: string;
}
export type AiDef =
  | { type: 'sequence'; order: string[]; loopFrom?: number }
  | { type: 'weighted'; first?: string; table: { move: string; weight: number; maxRepeat?: number; when?: string }[] };

export type EnemySize = 'small' | 'medium' | 'large' | 'boss';
export interface EnemyDef {
  id: string;
  name: string;
  hp: [number, number];
  size: EnemySize;
  art: string | { idle: string; hurt?: string; attack?: string };
  /** vertical anchor tweak: fraction of the image height to push the feet down (shadows, tails) */
  footOffset?: number;
  vfx?: Partial<Record<'hit' | 'attack' | 'death' | 'buff', string>>;
  sfx?: Partial<Record<'hit' | 'attack' | 'death', string>>;
  moves: Record<string, MoveDef>;
  ai: AiDef;
  /** statuses the enemy starts with */
  statuses?: Record<string, number>;
  /** false = not listed in the codex */
  codex?: boolean;
  /** free labels (e.g. "boss"). A death preset named "enemy.death.<tag>" in vfx.json is used for tagged enemies */
  tags?: string[];
}

export interface EncounterDef {
  id: string;
  pool: 'normal' | 'elite' | 'boss';
  enemies: string[];
  weight?: number;
  minFloor?: number;
  maxFloor?: number;
  /** acts (1, 2, 3…) this encounter appears in; empty = every act */
  acts?: number[];
  /** act regions this encounter appears in (see ActDef.regions); empty = every region */
  regions?: string[];
  bg?: string;
  bgm?: string;
}

/* ----- potions ----- */
export interface PotionDef {
  id: string;
  name: string;
  icon?: string;
  rarity: 'common' | 'uncommon' | 'rare' | 'special';
  /** who it is aimed at in combat (like a card) */
  target: CardTarget;
  /** combat effects (empty = cannot be used in combat) */
  effects: Effect[];
  /** run effects when used outside combat (empty = combat only) */
  mapEffects?: Effect[];
  /** hand-written description; empty = generated from the effects */
  desc?: string;
  /** reward pools (like relics); empty = every character */
  pools?: string[];
  /** false = not listed in the codex */
  codex?: boolean;
}
export interface PotionRules {
  /** belt size at the start of a run */
  slots: number;
  /** chance (%) that a fight drops a potion; it goes down by step when one drops and up when none does */
  dropChance: number;
  dropStep: number;
  rarity: Partial<Record<PotionDef['rarity'], number>>;
  shop: { count: number; price: Partial<Record<PotionDef['rarity'], [number, number]>> };
}

/* ----- acts ----- */
export interface ActDef {
  name: string;
  /** map settings that differ from rules.map in this act */
  map?: Partial<Rules['map']>;
  /** % of missing HP healed when this act starts (not used for act 1) */
  healPercent?: number;
  /** screen ID → background asset key, for this act */
  backgrounds?: Record<string, string>;
  /** screen ID or battle / elite / boss → music asset key, for this act */
  bgm?: Record<string, string>;
  /** expression (run variables, e.g. "relic.key_a == 1 && relic.key_b == 1"): the run goes on to this act only when true
   *  after the previous boss; otherwise that boss ends the run as a win (Slay the Spire's act 4 and its keys) */
  when?: string;
  /** event shown when this act starts, before its map (Neow / Slay the Spire 2 Ancients). Act 1 falls back to rules.startEvent */
  startEvent?: string;
  /** narration shown line by line when this act starts, before its event and map: each entry is one version (a list of lines).
   *  One version is picked per run from the seed. Its background is backgrounds.PROLOGUE */
  prologues?: string[][];
  /** chance (0–1) that a card reward card is already upgraded in this act; missing = rules.rewards.upgradedChance */
  upgradedChance?: number;
  /** regions this act can be (one is chosen at random when the act starts). Encounters and events pick regions with "regions": [...] */
  regions?: ActRegion[];
}
export interface ActRegion {
  id: string;
  /** replaces the act's name */
  name?: string;
  weight?: number;
  backgrounds?: Record<string, string>;
  bgm?: Record<string, string>;
}

export interface CharacterDef {
  id: string;
  name: string;
  title?: string;
  hp: number;
  gold: number;
  energy: number;
  draw: number;
  deck: string[];
  relics: string[];
  /** reward pools (cards and relics) this character draws from, e.g. ["warrior", "colorless"] */
  cardPools: string[];
  /** expression name → asset key (normal / hurt / pinch / happy …) */
  portrait: Record<string, string>;
  /** class / job in one word, shown as a tag on the result screen */
  role?: string;
  /** large art for the character select screen (falls back to portrait.normal) */
  selectArt?: string;
  /** full-screen picture shown on the result screen after a win, before the numbers come up over it (falls back to theme.backgrounds.ENDING; none = the numbers right away) */
  endingArt?: string;
  /** face in the character select list (falls back to portrait.normal) */
  listArt?: string;
  intro?: string;
  /** UI accent colour for this character */
  color?: string;
  /** screen ID or battle / elite / boss → music asset key while this character's run is on.
   *  Wins over the act's and region's music; an encounter's own music still wins over this */
  bgm?: Record<string, string>;
  /** hidden until unlocked (future use) */
  locked?: boolean;
  /** potion belt size; missing = rules.potions.slots */
  potionSlots?: number;
  /** potions at the start of a run */
  potions?: string[];
  /** orb slots at the start of each fight (0 / missing = no orbs) */
  orbSlots?: number;
}

/** picked on its own screen before the character (a background / patron): only adds starting relics */
export interface OriginDef {
  id: string;
  name: string;
  title?: string;
  /** asset key of the picture on the select screen */
  art?: string;
  intro?: string;
  /** relics added at the start of a run (after the character's own) */
  relics: string[];
  /** characters that can go with it; empty = everyone */
  chars?: string[];
  /** UI accent colour */
  color?: string;
  /** hidden on the select screen */
  locked?: boolean;
}

export type NodeType = 'battle' | 'elite' | 'rest' | 'treasure' | 'shop' | 'event' | 'boss';
/** what a "?" (event) node turns into when entered */
export type UnknownOutcome = 'event' | 'battle' | 'elite' | 'shop' | 'treasure';
export interface Rules {
  maxHand: number;
  map: {
    floors: number;
    width: number;
    paths: number;
    restFloor: 'last' | number;
    treasureFloor: number;
    weights: Partial<Record<NodeType, number>>;
    eliteMinFloor: number;
    restMinFloor: number;
    /** first floor (0-based) each node type may appear on; overrides eliteMinFloor / restMinFloor */
    minFloor?: Partial<Record<NodeType, number>>;
    /** a fixed map: one node per floor in this order, then the boss (Slay the Spire's act 4).
     *  floors / paths / weights are not used. An encounter id fixes the fight of a battle / elite node */
    layout?: (NodeType | { type: NodeType; encounter?: string })[];
  };
  /** relics to collect for a later act (Slay the Spire's keys), offered while the player lacks them.
   *  A rest site can give one with rules.rest.actions; the act that needs them sets ActDef.when */
  keys?: {
    /** one elite on each map (not fixed maps) carries this relic; beating it adds the relic to the reward.
     *  Its enemies start with one of buffs (chosen at random) */
    elite?: { relic: string; buffs?: Record<string, number>[] };
    /** treasure rooms offer this relic in place of the chest's relic */
    treasure?: string;
  };
  /** "?" nodes: weights of what they turn into */
  unknown?: Partial<Record<UnknownOutcome, number>>;
  /** "?" nodes: each outcome other than an event that did not happen gets more likely by its own base weight,
   *  and goes back to its base when it happens (Slay the Spire). false / missing = fixed weights */
  unknownRamp?: boolean;
  /** event shown before the first map (Neow); see ActDef.startEvent */
  startEvent?: string;
  /** treasure rooms: chest sizes. Missing = one relic with rewards.relicRarity */
  chests?: ChestDef[];
  /** id → enchantment that events / relics can put on cards */
  enchantments?: Record<string, EnchantDef>;
  shop?: ShopRules;
  rewards: {
    cardChoices: number;
    rarity: Record<'normal' | 'elite' | 'boss', Partial<Record<Rarity, number>>>;
    gold: Record<'normal' | 'elite' | 'boss', [number, number]>;
    upgradedChance: number;
    /** rare-card pity: the rare weight starts at start (e.g. -5) and goes up by step for each common card offered; resets after a rare */
    rareOffset?: { start: number; step: number; max?: number };
    /** relic rarity weights (treasure, elite, events); missing = every relic equally likely */
    relicRarity?: Partial<Record<RelicDef['rarity'], number>>;
  };
  rest: { healPercent: number; /** extra actions every rest site offers */ actions?: RestAction[] };
  potions?: PotionRules;
  /** the run's acts in order; missing = one act. Encounters and events choose acts with "acts": [1, 2] */
  acts?: ActDef[];
  formations: Record<string, { x: number; y: number; scale?: number }[]>;
  sizes: Record<EnemySize, number>;
  /** in-game menu (☰) and codex; missing = both on with every option */
  ui?: UiRules;
  /** difficulty levels unlocked by winning; missing / empty = no ascension */
  ascension?: AscensionRules;
}

export type EnemyPool = EncounterDef['pool'];
/** one ascension level. Levels stack: level N applies levels[0] … levels[N-1].
 *  Percentages multiply (two levels of 110 = 121%). */
export interface AscensionLevel {
  name: string;
  desc?: string;
  /** rules.json changes (deep-merged in level order), e.g. { "map": { "weights": { "elite": 16 } } } */
  rules?: Record<string, unknown>;
  /** enemy max HP %, by encounter pool */
  enemyHp?: Partial<Record<EnemyPool, number>>;
  /** enemy attack damage % (before strength), by encounter pool */
  enemyDamage?: Partial<Record<EnemyPool, number>>;
  /** % of max HP the run starts with */
  startHp?: number;
  /** added to max HP at the start (negative = less) */
  maxHp?: number;
  /** cards added to the starting deck */
  startCards?: string[];
  /** % applied to the HP healed when a new act starts */
  actHealPercent?: number;
  /** shop price % */
  shopPrice?: number;
  /** % applied to the chance that card rewards are already upgraded, in every act (ActDef.upgradedChance too) */
  upgradedChance?: number;
}
export interface AscensionRules {
  levels: AscensionLevel[];
}

export type CodexTab = 'cards' | 'relics' | 'potions' | 'enemies';
export interface ChestDef {
  id: string;
  /** shown as the title of the treasure screen */
  name: string;
  weight: number;
  /** relic rarity weights */
  relic: Partial<Record<RelicDef['rarity'], number>>;
  /** chance (%) of gold too, and how much */
  goldChance?: number;
  gold?: [number, number];
}

export interface UiRules {
  /** the codex (図鑑): every card / relic / potion / enemy, opened from the title or the menu */
  codex?: {
    enabled?: boolean;
    /** tabs in order; missing = all four */
    tabs?: CodexTab[];
    /** true = only what the player has met so far is shown (the rest is "？？？") */
    discovery?: boolean;
    /** show the codex button on the title screen (needs a button with on="tap: openCodex") */
    fromTitle?: boolean;
    /** show the codex in the ☰ menu */
    fromMenu?: boolean;
  };
  /** the ☰ menu (settings) */
  menu?: {
    enabled?: boolean;
    /** game speed choices; missing = [1, 1.5, 2, 3]; [] hides the setting */
    speeds?: number[];
    /** music / sound volume sliders */
    volume?: boolean;
    /** "back to title" (the run is saved) */
    quit?: boolean;
  };
  /** small diamond outlines that burst from wherever the player taps; true = the defaults, an object = changed values. Missing / false = off */
  tapFx?: boolean | Partial<TapFxConfig>;
  /** screens shown when the game starts, before the loading screen and the title */
  splash?: SplashRules;
}

/** rules.json → ui.splash: start-up screens (author logo, notice …), then the loading screen, then the title */
export interface SplashRules {
  /** in order; a tap moves on to the next one */
  screens?: SplashScreen[];
  /** the loading screen stays at least this long (ms) after the last screen */
  loadingMs?: number;
  /** lines that come up one by one over the darkened title background, once, before the title. A tap closes it at once */
  prologue?: string[];
}
export interface SplashScreen {
  /** image key (assets/manifest.json), shown in the middle, shrunk to fit */
  image: string;
  /** how long it stays (ms, with the fades); default 2500 */
  ms?: number;
  /** behind the image (CSS colour or gradient); default black */
  background?: string;
}

/** rules.json → ui.tapFx. Angles in degrees on the screen (0 = right, 90 = straight down), lengths in screen px, time in ms */
export interface TapFxConfig {
  /** shapes per tap */
  count: number;
  /** directions; the shapes go to them in turn, spread evenly from one edge of `spread` to the other */
  groups: number;
  size: number;
  /** outline width */
  stroke: number;
  /** how far a shape flies */
  distance: number;
  duration: number;
  /** the most solid a shape gets (0..1) */
  opacity: number;
  /** colour: saturation and lightness in %, hue picked at random between hueMin and hueMax */
  sat: number;
  light: number;
  hueMin: number;
  hueMax: number;
  /** the middle direction */
  baseAngle: number;
  /** the angle between the first and the last direction */
  spread: number;
  /** each shape's direction is off by up to ± this */
  jitter: number;
  /** 0..1: size, distance and time each vary by up to ± this share */
  randomize: number;
  /** a shape turns by up to ± this while it flies */
  spin: number;
  /** glow radius (px); 0 = no glow */
  glow: number;
  /** 1 = a thin white line inside the outline, 0 = none */
  highlight: number;
}

export interface ShopRules {
  /** cards from the character's own pools, and from "colorless" */
  cards: number;
  colorless: number;
  /** rarity weights of the shop's cards */
  rarity: Partial<Record<Rarity, number>>;
  /** price range per card rarity (gold) */
  cardPrice: Partial<Record<Rarity, [number, number]>>;
  /** colorless cards cost this much more (1.2 = +20%) */
  colorlessMarkup: number;
  /** how many cards are on sale, and the price factor (0.5 = half price) */
  sale: { count: number; factor: number };
  relics: number;
  relicPrice: Partial<Record<RelicDef['rarity'], [number, number]>>;
  /** card removal: first price, and how much it goes up after each use */
  removal: { price: number; step: number };
}

/* ----- events ("?" rooms) ----- */
export interface EventOption {
  label: string;
  /** shown under the label; empty = generated from the effects */
  desc?: string;
  /** hide the option unless this is true */
  when?: string;
  /** show the option greyed out unless this is true */
  enableIf?: string;
  disabledText?: string;
  /** run effects (gainGold, removeCards, gainRelic, fight, chance, goto…) */
  effects?: Effect[];
  /** page to show after the effects; none = the event ends */
  next?: string;
}
export interface EventPage {
  text: string;
  /** art for this page (falls back to the event art) */
  art?: string;
  options: EventOption[];
}
export interface EventDef {
  id: string;
  name: string;
  art?: string;
  minFloor?: number;
  maxFloor?: number;
  /** acts (1, 2, 3…) this event appears in; empty = every act */
  acts?: number[];
  /** act regions this event appears in (see ActDef.regions); empty = every region */
  regions?: string[];
  /** only shown as an act's start event (never in "?" rooms) */
  startOnly?: boolean;
  weight?: number;
  /** only for these characters (empty = everyone) */
  chars?: string[];
  /** extra condition, e.g. "gold >= 50" */
  when?: string;
  /** can appear again in the same run */
  repeatable?: boolean;
  /** values fixed when the event starts, usable in expressions and text as {name}: { "cost": "floor(maxHp * 0.1)" }.
   *  "rand" is a new random number in [0, 1) for each value: { "pick": "floor(rand * 3)" } */
  vars?: Record<string, string | number>;
  /** must contain "start" */
  pages: Record<string, EventPage>;
}

export interface VfxStep { fx: string; [k: string]: unknown }
export type VfxPresets = Record<string, VfxStep[]>;

/** a UI part drawn from an image (9-slice) instead of CSS — see docs/asset-spec.md */
export interface SkinDef {
  image: string;                       // asset key
  slice: [number, number, number, number]; // top right bottom left, in source pixels
  /** source pixels per CSS pixel (2 = drawn at @2x) */
  scale?: number;
  fill?: boolean;
  repeat?: 'stretch' | 'round' | 'repeat' | 'space';
  /** extra CSS for this part (padding, colour of text on it…) */
  css?: Record<string, string>;
}

export interface Theme {
  fonts: { display: string; body: string; googleFonts?: string };
  colors: Record<string, string>;
  cardTypeColors: Record<CardType, string>;
  rarityColors: Partial<Record<Rarity, string>>;
  /** part name → 9-slice image; parts not listed are drawn with CSS */
  skins?: Record<string, SkinDef | null>;
  /** full-screen backgrounds per screen ID (asset keys); also ENDING / DEFEAT (the result screen after a win / a loss) */
  backgrounds?: Record<string, string>;
}

export interface AudioDef {
  /** moment name → sound asset key */
  se: Record<string, string>;
  /** screen ID or "battle" / "elite" / "boss" → music asset key */
  bgm: Record<string, string>;
  /** per-asset settings */
  tracks?: Record<string, { volume?: number; loopStart?: number; loopEnd?: number }>;
  volume?: { master?: number; se?: number; bgm?: number };
}

export interface TextTable {
  ui: Record<string, string>;
  keywords: Record<string, { name: string; desc: string }>;
  effects: Record<string, string>;
  intents: Record<string, string>;
  nodes: Record<string, string>;
  cardTypes: Record<string, string>;
  rarities: Record<string, string>;
}

export interface PackManifest {
  id: string;
  name: string;
  version: string;
  /** content files; each is an array of definitions (or an object for rules/theme/text/vfx/audio) */
  files: Partial<Record<ContentKind, string | string[]>>;
  layout?: string;
  assets?: string;
  /** JavaScript modules that register new effects, fx, widgets or actions */
  plugins?: string[];
  /** CSS files loaded after the built-in styles (see docs/css-guide.md) */
  styles?: string[];
}
export type ContentKind = 'cards' | 'statuses' | 'relics' | 'enemies' | 'encounters' | 'characters' | 'origins' | 'events' | 'potions' | 'orbs' | 'rules' | 'vfx' | 'theme' | 'text' | 'audio';

/* ===== Runtime state ===== */

export interface CardInst {
  uid: number;
  id: string;
  up: boolean;
  /** combat-only: cost set for the rest of combat / this turn / delta for the rest of combat */
  costSet?: number;
  costTurn?: number;
  costMod?: number;
  /** card-local counters (Rampage-like growth) */
  vars?: Record<string, number>;
  /** enchantment id (rules.enchantments) */
  ench?: string;
  /** created during combat; not added to the deck */
  temp?: boolean;
  /** combat-only: turns this card has stayed in hand (retained) since it was drawn; card.held in expressions */
  held?: number;
  /** combat-only: keywords given to this card (addKeyword) on top of its own */
  kw?: string[];
}

export interface Combatant {
  uid: number;
  side: 'player' | 'enemy';
  def: string;
  name: string;
  hp: number;
  maxHp: number;
  block: number;
  statuses: Record<string, number>;
  alive: boolean;
  intent?: string;
  history?: string[];
  /** per-turn tallies used by expressions */
  hpLostThisTurn?: number;
}

export type CombatEvent =
  | { t: 'damage'; target: number; source?: number; amount: number; blocked: number; hp: number; kind: 'attack' | 'raw' }
  | { t: 'loseHp'; target: number; amount: number; hp: number }
  | { t: 'block'; target: number; amount: number }
  | { t: 'heal'; target: number; amount: number }
  | { t: 'status'; target: number; status: string; delta: number }
  | { t: 'negated'; target: number; status: string; by: string }
  | { t: 'move'; actor: number; move: string; intent: Intent }
  | { t: 'card'; card: CardInst }
  | { t: 'draw'; cards: number[] }
  | { t: 'exhaust'; cards: number[] }
  | { t: 'death'; target: number }
  | { t: 'summon'; target: number }
  | { t: 'turn'; side: 'player' | 'enemy'; turn: number }
  | { t: 'energy'; amount: number }
  | { t: 'relic'; relic: string }
  | { t: 'potion'; potion: string; slot: number }
  | { t: 'orb'; action: 'channel' | 'evoke' | 'passive' | 'remove'; orb: string; uid: number }
  | { t: 'shuffle' }
  | { t: 'choice'; prompt: string }
  | { t: 'end'; result: 'won' | 'lost' };

export interface ShopState {
  cards: { card: CardInst; price: number; sold?: boolean; sale?: boolean }[];
  relics: { id: string; price: number; sold?: boolean }[];
  potions?: { id: string; price: number; sold?: boolean }[];
  removal: { price: number; used?: boolean };
}
export interface EventState {
  id: string;
  page: string;
  vars: Record<string, number>;
  /** where the current option leads (set by "next" or a goto effect; null = the event ends) */
  next?: string | null;
}
export type DeckChoiceOp = 'remove' | 'upgrade' | 'transform' | 'duplicate' | 'take' | 'enchant';
export interface DeckChoice {
  op: DeckChoiceOp;
  count: number;
  prompt: string;
  /** cards offered (op "take"); otherwise the deck is shown */
  cards?: CardInst[];
  filter?: string;
  canCancel?: boolean;
  /** gold to pay when confirmed (shop removal) */
  price?: number;
  from: 'shop' | 'event' | 'relic' | 'potion' | 'rest';
  /** effects still to run after the pick */
  then?: Effect[];
  /** op "enchant": which enchantment */
  ench?: string;
  /** the run as it was before the action that asked (JSON). Set = the player can go back and undo that action */
  undo?: string;
}

export interface MapNode {
  floor: number; col: number; type: NodeType; next: number[]; x: number;
  /** the encounter fought here (fixed maps: rules.map.layout) */
  encounter?: string;
  /** rules.keys.elite: the key relic this elite carries, and the statuses its enemies start with */
  key?: string;
  keyBuff?: Record<string, number>;
}
export interface MapData {
  floors: (MapNode | null)[][];
  boss: MapNode;
  /** this act's boss encounter, chosen with the map so it can be shown on it */
  bossEncounter?: string;
}

export interface RunState {
  v: 1;
  seed: number;
  char: string;
  /** OriginDef id picked before the character */
  origin?: string;
  hp: number;
  maxHp: number;
  gold: number;
  deck: CardInst[];
  relics: string[];
  map: MapData;
  at: { floor: number; col: number } | null;
  path: { floor: number; col: number }[];
  rng: { map: number; battle: number; reward: number; ai: number; event?: number };
  nextUid: number;
  phase: 'map' | 'battle' | 'reward' | 'rest' | 'treasure' | 'shop' | 'event' | 'won' | 'lost';
  /** rare-card pity offset (rules.rewards.rareOffset) */
  rareOffset?: number;
  /** "?" nodes: current extra weight of each non-event outcome (rules.unknownRamp) */
  unknownBonus?: Partial<Record<UnknownOutcome, number>>;
  /** this act's region id (ActDef.regions) */
  region?: string;
  /** the finished run is already in the record list */
  recorded?: boolean;
  pending?: {
    gold: number; cards: CardInst[]; relic?: string; cardTaken?: boolean; goldTaken?: boolean; relicTaken?: boolean;
    potion?: string; potionTaken?: boolean;
    /** boss reward: pick one of these relics */
    relicChoices?: string[];
    /** treasure room (rules.keys.treasure): this relic may be taken in place of relic */
    altRelic?: string;
    /** an elite with a key (rules.keys.elite): this relic comes on top of the rest */
    keyRelic?: string; keyTaken?: boolean;
    /** leaving this reward starts the next act */
    nextAct?: boolean;
    /** treasure room: which chest (rules.chests) */
    chest?: string;
    /** an event that starts when the reward screen is left (effect queueEvent) */
    thenEvent?: string;
  };
  /** potion belt (null = empty slot) */
  potions?: (string | null)[];
  /** current potion drop chance (%) */
  potionChance?: number;
  /** current act, 0-based (missing in old saves = 0) */
  act?: number;
  /** floors cleared in earlier acts (for the floor shown on screen) */
  floorBase?: number;
  encounter?: string;
  /** what the current "?" node turned into */
  resolved?: UnknownOutcome;
  /** a fight started by an event: which reward it gives */
  fight?: { reward: 'normal' | 'elite' | 'none' };
  shop?: ShopState;
  event?: EventState;
  /** a pending pick from the deck (or from offered cards) */
  choice?: DeckChoice;
  /** how many times a card was removed at a shop (raises the price) */
  removals?: number;
  seenEvents?: string[];
  /** named numbers kept for the whole run (effects setCounter / addCounter, `counter.<name>` in expressions) */
  counters?: Record<string, number>;
  /** statuses the player gets at the start of every fight for the rest of the run (effect gainBattleStatus) */
  battleStatuses?: Record<string, number>;
  /** relic id → times used so far (RelicDef.use with per 'run') */
  relicUses?: Record<string, number>;
  /** ascension level (missing = 0) */
  asc?: number;
  stats: { floors: number; kills: number; elites: number; startedAt: string };
}
