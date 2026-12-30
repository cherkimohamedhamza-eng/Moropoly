// Types for the game state. The engine is pure: it only reads and changes a Game object, so the
// same code can run in the browser (local games) and, later, on the game server.

export type BoardId = 'classic' | 'grand';
export type GroupId = 'brown' | 'lblue' | 'pink' | 'orange' | 'red' | 'yellow' | 'green' | 'dblue';
export interface Group { city: string; ar: string; color: string; house: number }

/** `art` is the square's full card picture; `tile` (with `tileSet`, the same picture at two widths) is just its painting, for the board's tile */
interface BaseSpace { id?: string; name: string; ar: string; art?: string; tile?: string; tileSet?: string }
export interface PropSpace extends BaseSpace { t: 'prop'; g: GroupId; price: number; rent: number[]; note: string }
export interface RailSpace extends BaseSpace { t: 'rail'; price: number }
export interface UtilSpace extends BaseSpace { t: 'util'; price: number; kind: string; glyph: string }
export interface TaxSpace extends BaseSpace { t: 'tax'; amount: number; why: string }
export interface PlainSpace extends BaseSpace { t: 'go' | 'jail' | 'parking' | 'gojail' | 'mektoub' | 'baraka' }
export type Space = PropSpace | RailSpace | UtilSpace | TaxSpace | PlainSpace;
export type OwnableSpace = PropSpace | RailSpace | UtilSpace;

/** a player piece: `img` is its portrait for the round coins, `piece` the picture of it standing on the board, `g` an emoji if
 *  neither loads. `set` and `pieceSet` list the same pictures at several widths (an img srcset), so the browser takes the one
 *  nearest the size it is shown at: a picture shrunk a lot looks blurred. scripts/finish-renders.mjs makes those sizes. */
export interface Token { name: string; img: string; set: string; piece: string; pieceSet: string; g: string }

export type Deck = 'mektoub' | 'baraka';
export interface CardRef { deck: Deck; id: number }
export interface Card { text: string; act?: (G: Game, p: Player) => void; goojf?: true }

/** who gets paid: a seat number, -1 for the bank, or the Daret pot */
export type Payee = number | 'daret';
export interface Debt { to: Payee; amt: number }

export interface Player {
  id: number;
  cid: string | null;
  name: string;
  token: number;
  human: boolean;
  color: string;
  cash: number;
  pos: number;
  inJail: boolean;
  jailTurns: number;
  /** "get out of 3okacha free" cards held */
  goojf: CardRef[];
  bankrupt: boolean;
  owes: Payee;
  /** computer players: the turn and phase they last managed their properties in */
  mt: string;
  debts?: Debt[];
  /** set when someone joins a game that has already started */
  lateRound?: number;
  /** what the player owes the bank (house rule: credit) */
  loan?: number;
  /** the player has used their Shufa (house rule: shufa) */
  shufaUsed?: boolean;
  /** permanent traitor mark after trying L'Ghedr, which a player can do once a game (house rule: chrika) */
  gheddar?: boolean;
  /** seat ids betrayed via L'Ghedr (they collect +25% revenge rent from this player) */
  ghedrVictims?: number[];
  /** computer players: the turn they last proposed a Chrika */
  chrikaTried?: number;
}

export interface PropState {
  owner: number;
  houses: number;
  mort: boolean;
  /** utilities: how many times its owner has passed Al Inṭilāq with it, up to the top bill rate (house rule: bills) */
  lv?: number;
}

export interface Settings {
  /* The rules added later are optional: a game saved before them, or started without them, plays as it always did.
     Read them through the helpers in engine.ts (startCash, salary, jailFine), which fall back to the classic values. */
  /** which map to play on: 'classic' (40 squares) or 'grand' (52 squares) */
  board?: BoardId;
  /** money each player starts with (classic: START_CASH) */
  cash?: number;
  /** paid for passing Al Inṭilāq (classic: SALARY) */
  salary?: number;
  /** landing exactly on Al Inṭilāq pays the salary a second time */
  goDouble?: boolean;
  /** the fine for leaving 3okacha (classic: JAIL_FINE) */
  fine?: number;
  /** the "Riad now" shortcut can be used (on unless set to false) */
  riadNow?: boolean;
  /** players in 3okacha still collect rent (on unless set to false) */
  jailRent?: boolean;
  /** players can borrow from the bank, and pay interest on it each time they pass Al Inṭilāq */
  credit?: boolean;
  /** once per game, a player with the fewest properties can force-buy one from another player (the Shufa) */
  shufa?: boolean;
  /** players further down the turn order start with a little more money, to make up for playing later */
  fairStart?: boolean;
  /** the poorest player collects double at Al Inṭilāq */
  solidarity?: boolean;
  /** each player is dealt two properties at the start, of about the same total value */
  deeds?: boolean;
  /** passing Al Inṭilāq, a player pays each utility's owner a bill for the dars and riads they have built */
  bills?: boolean;
  /** a player who stops on a station they own may take the train to another station of theirs */
  train?: boolean;
  /** players who together own a city may form a Chrika (shared partnership) and later pull L'Ghedr */
  chrika?: boolean;
  /** taxes and fines go into a pot that whoever lands on Qahwa collects */
  daret: boolean;
  /** unbought properties go to auction */
  dlala: boolean;
  /** the game ends after this many rounds (0: no limit) */
  rounds: number;
  fast: boolean;
  /** seconds per move for human players (0: off) */
  timer: number;
}

export interface Auction { idx: number; bidders: number[]; turn: number; high: number; highBidder: number }
export interface Trade { from: number; to: number; give: number[]; get: number[]; cashGive: number; cashGet: number }
/** an active city partnership between players `a` and `b`; `shareA` is a's % of outsider rent (20..80) */
export interface Chrika { g: GroupId; a: number; b: number; shareA: number }
/** a pending Chrika proposal: forming a partnership, a clean exit, or `from`, who is in debt, selling `to` their part */
export interface ChrikaOffer { kind: 'form' | 'exit' | 'sell'; g: GroupId; from: number; to: number; shareFrom?: number }

/** a log line as [key, params]; the view turns it into text in the viewer's language */
export type LogEntry = [string, Record<string, unknown>];
/** an animation cue for the view (dice, moves, money effects) */
export interface Anim { k: string; n?: number; [field: string]: unknown }

export type Phase = 'roll' | 'buy' | 'end' | 'auction' | 'over';

export interface Game {
  gid: string;
  status: 'play';
  mode: string;
  code: string | null;
  hostCid: string | null;
  players: Player[];
  props: Record<number, PropState>;
  cur: number;
  phase: Phase;
  dice: [number, number];
  doubles: number;
  rollAgain: boolean;
  /** money in the Daret pot */
  daret: number;
  round: number;
  turn: number;
  log: LogEntry[];
  settings: Settings;
  decks: Record<Deck, number[]>;
  pending: { type: 'buy'; idx: number } | null;
  auction: Auction | null;
  trade: Trade | null;
  /** active city partnerships (house rule: chrika) */
  chrikas?: Chrika[];
  /** pending Chrika proposal awaiting the partner's reply */
  chrikaOffer?: ChrikaOffer | null;
  /** streets the bank took from a partner in debt, waiting to be auctioned one after the other */
  sales?: { idx: number; from: number }[];
  /** true once L'Ghedr has unlocked, for the rest of the game */
  ghedrOpen?: boolean;
  /** the current player has the trade window open, writing an offer (stops the turn timer) */
  drafting?: number;
  /** the turn in which the current player took the train (once a turn) */
  rode?: number;
  /** the turn in which the current player stopped on a station they already owned (house rule "train") */
  atOwnStation?: number;
  card: CardRef | null;
  event: LogEntry | '';
  winner: number | null;
  over: boolean;
  landed: number;
  seq: number;
  anims: Anim[];
  /** online games: the last move number handled for each player */
  ack: Record<string, number>;

  // set outside the engine, by whoever runs the game (this device, the in-browser host or the server)
  updated?: number;
  /** turn timer: when the current move times out, and the server's clock when the state was sent */
  tEnd?: number | null;
  /** the clock is stopped while the current player writes a trade offer: the time they had left, and when the pause runs out */
  tPause?: { left: number; until: number } | null;
  tk?: string | null;
  tNow?: number;
  /** the table needs a code to join, and how many wrong codes each device has tried */
  pinOn?: boolean;
  denied?: Record<string, number>;
}

export interface Seat { name: string; token: number; human?: boolean; cid?: string | null }

type IndexAction = { t: 'build' | 'riad' | 'sell' | 'mort' | 'unmort'; i: number | string };
/** a move. Online moves arrive from other devices, so the engine checks and converts every field. */
export type Action =
  | { t: 'roll' | 'buy' | 'decline' | 'pass' | 'end' | 'fine' | 'card' | 'manage' | 'bankrupt' | 'tradeCancel' }
  | { t: 'bid'; inc?: number }
  | IndexAction
  | {
      t: 'trade';
      to: number | string;
      give?: (number | string)[];
      get?: (number | string)[];
      cashGive?: number | string;
      cashGet?: number | string;
    }
  | { t: 'tradeReply'; accept?: boolean }
  | { t: 'borrow' | 'repay'; a: number | string }
  | { t: 'shufa'; i: number | string }
  /** the current player opens (on) or closes the trade window, so the turn timer can stop meanwhile */
  | { t: 'drafting'; on?: boolean }
  /** house rule "train": ride from the station the player stopped on to another one of theirs */
  | { t: 'ride'; to: number | string }
  /** house rule "chrika": propose a city partnership with `share`% of outsider rent going to the proposer */
  | { t: 'chrikaPropose'; g: GroupId; share: number | string }
  /** house rule "chrika": propose a clean 50/50 exit (sell all streets & buildings to bank at 80%) */
  | { t: 'chrikaExit'; g: GroupId }
  /** house rule "chrika": answer a pending partnership or clean-exit offer */
  | { t: 'chrikaReply'; accept?: boolean }
  /** house rule "chrika": withdraw a pending partnership or clean-exit offer */
  | { t: 'chrikaCancel' }
  /** house rule "chrika": a player in debt sells their part of the city, to their partner or else to the bank */
  | { t: 'chrikaSell'; g: GroupId }
  /** house rule "chrika": buy out a partner marked Gheddar */
  | { t: 'chrikaKick'; g: GroupId }
  /** house rule "chrika": L'Ghedr — both partners roll; the higher takes the whole city, a tie goes to the partner */
  | { t: 'ghedr'; g: GroupId };
