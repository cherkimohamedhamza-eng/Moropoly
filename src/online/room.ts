// One online table, as the game server runs it: it holds the game, takes requests from the players,
// moves for the computer players and the turn timer, and decides when to wake up next.
// No network or storage code here, so it can be tested directly and hosted anywhere.
import {botDecide} from '../engine/bots';
import {apply} from '../engine/engine';
import type {Game} from '../engine/types';
import {animMs, botDelay} from './pace';
import type {ClientMsg, TableSummary} from './protocol';
import {addBot, cleanSettings, handleRequest, lobbyJoin, newLobby, rematchLobby, removeSeat, startGame, timeUp, timerStamp, toggleBot, type Lobby, type Table} from './table';

/** the round an unfinished game was left at, and the day it was last played (for the anonymous stats) */
export interface StopMark { round: number; day: string }

/** everything the server keeps for a table */
export interface RoomData {
  v: 1;
  G: Table;
  /** the table code; only the server knows it */
  pin: string;
  /** when players' screens will have finished showing the latest changes */
  busyUntil: number;
  /** when the computer makes its next move */
  botAt: number | null;
  /** the last animation already counted in busyUntil */
  seenSeq: number;
  /** where this game is counted as left unfinished, until it goes on */
  stop?: StopMark;
}

/** finished games are kept for a day so people can look at the final board; others for 30 days */
export const KEEP_OVER = 24 * 3600e3, KEEP_IDLE = 30 * 24 * 3600e3;
const FALLBACK_NAME = 'Player';

export type Result = 'changed' | 'rejected' | 'none';

export class Room {
  constructor(public d: RoomData | null) {}

  get exists() { return !!this.d; }

  /** opens a new table with `cid` as host, sitting in the first seat */
  create(code: string, cid: string, seat: {name: unknown; token: unknown}, now: number): boolean {
    if (this.d) return false;
    const G = newLobby(code, cid, now);
    lobbyJoin(G, cid, {name: seat.name, token: seat.token, auto: true}, FALLBACK_NAME);
    this.d = {v: 1, G, pin: '', busyUntil: 0, botAt: null, seenSeq: 0};
    this.commit(now);
    return true;
  }

  isHost(cid: string) { return !!this.d && this.d.G.hostCid === cid; }

  /** a request from the player `cid` */
  handle(cid: string, m: ClientMsg, now: number): Result {
    const d = this.d; if (!d) return 'none';
    let ok = false;
    switch (m.t) {
      case 'join': ok = handleRequest(d.G, cid, {a: {t: 'join', name: m.name, token: m.token, pin: m.pin, auto: !!m.auto}}, p => !!d.pin && String(p || '') === d.pin, FALLBACK_NAME); break;
      case 'leave': ok = d.G.status === 'lobby' && handleRequest(d.G, cid, {a: {t: 'leave'}}, () => false, FALLBACK_NAME); break;
      case 'move': ok = !!m.a && typeof m.a === 'object' && handleRequest(d.G, cid, {seat: m.seat, a: m.a}, () => false, FALLBACK_NAME); break;
      case 'host': if (this.isHost(cid)) ok = this.hostOp(m, now); break;
      default: return 'none';
    }
    if (!ok) return 'rejected';
    this.commit(now);
    return 'changed';
  }

  private hostOp(m: Extract<ClientMsg, {t: 'host'}>, now: number): boolean {
    const d = this.d!; const G = d.G;
    if (G.status === 'lobby') {
      const L = G as Lobby;
      switch (m.op) {
        case 'settings': Object.assign(L.settings, cleanSettings((m.settings || {}) as Record<string, unknown>)); return true;
        case 'pin': {
          const pin = String(m.pin || '').replace(/\D/g, '');
          if (pin && (pin.length < 4 || pin.length > 6)) return false;
          d.pin = pin; L.pinOn = !!pin; return true;
        }
        case 'kick': return removeSeat(L, +m.index);
        case 'addBot': return addBot(L);
        case 'start': {
          const g = startGame(L); if (!g) return false;
          d.G = g; d.busyUntil = now; d.seenSeq = g.seq; delete d.stop;
          return true;
        }
      }
      return false;
    }
    if (m.op === 'bot') return toggleBot(G as Game, +m.seat);
    if (m.op === 'rematch') {
      const L = rematchLobby(G as Game, now); if (!L) return false;
      d.G = L; d.busyUntil = 0; d.botAt = null; d.seenSeq = 0;
      return true;
    }
    return false;
  }

  /** the computer's move or the turn timer, when one is due. Returns true when the table changed. */
  tick(now: number): boolean {
    const d = this.d; if (!d || d.G.status !== 'play') return false;
    const G = d.G as Game;
    let changed = false;
    if (timeUp(G, now)) changed = true;
    else if (d.botAt != null && now >= d.botAt) {
      d.botAt = null;
      const b = botDecide(G);
      if (b) changed = apply(G, b.seat, b.a);
    }
    if (changed) this.commit(now);
    else if (d.botAt == null) this.schedule(now); // a wake-up with nothing to do keeps the computer's slot
    return changed;
  }

  /** after every change: timestamps, the turn timer, how long screens need, and the computer's next move */
  private commit(now: number) {
    const d = this.d!; const G = d.G;
    G.updated = now;
    timerStamp(G, now);
    if (G.status === 'play') {
      const fast = !!G.settings.fast;
      const fresh = (G.anims || []).filter(a => (a.n || 0) > d.seenSeq);
      const ms = fresh.reduce((s, a) => s + animMs(a, fast), 0);
      d.busyUntil = Math.max(d.busyUntil, now) + ms;
      d.seenSeq = G.seq || 0;
    }
    this.schedule(now);
  }

  private schedule(now: number) {
    const d = this.d!; const G = d.G;
    d.botAt = null;
    if (G.status !== 'play' || (G as Game).over) return;
    const b = botDecide(G as Game);
    if (b) d.botAt = Math.max(d.busyUntil, now) + botDelay(b.a.t === 'manage', !!G.settings.fast);
  }

  /** wakes a paused room when a player reconnects, refreshing any expired turn clock so they don't time out immediately */
  resume(now: number): boolean {
    const d = this.d; if (!d || d.G.status !== 'play') return false;
    const G = d.G as Game;
    if (G.over) return false;
    let changed = false;
    if (G.tEnd != null && now >= G.tEnd) {
      G.tk = null; G.tPause = null; delete G.drafting;
      timerStamp(G, now);
      changed = true;
    }
    this.schedule(now);
    return changed;
  }

  /** everyone has left: where the game stands, and where it was counted before. Null when it has finished,
   *  has not started, or has not moved on since the last time everyone left. */
  leftAt(): (StopMark & {was?: StopMark}) | null {
    const d = this.d; if (!d || d.G.status !== 'play') return null;
    const G = d.G as Game, was = d.stop;
    if (G.over || was?.round === G.round) return null;
    d.stop = {round: G.round, day: new Date(G.updated || 0).toISOString().slice(0, 10)};
    return {...d.stop, was};
  }

  /** when to wake up for the computer, the turn timer, or to delete a finished or abandoned table.
   *  When nobody is connected (`active = false`), only the expiration alarm is armed so empty rooms hibernate. */
  nextWake(active = true): number | null {
    const d = this.d; if (!d) return null;
    if (!active) return this.expiresAt();
    const G = d.G as Game;
    const times = [d.botAt, G.status === 'play' && !G.over ? G.tEnd : null, this.expiresAt()].filter((x): x is number => typeof x === 'number');
    return times.length ? Math.min(...times) : null;
  }
  expiresAt(): number | null {
    const d = this.d; if (!d) return null;
    const G = d.G as Game;
    return (G.updated || 0) + (G.status === 'play' && G.over ? KEEP_OVER : KEEP_IDLE);
  }

  /** the table as players see it */
  view(now: number): Table {
    const G = this.d!.G;
    if (G.status === 'play') (G as Game).tNow = now;
    return G;
  }
  summary(): TableSummary | null {
    const d = this.d; if (!d) return null;
    const G = d.G as Game;
    return {code: String(G.code), status: G.status, round: G.status === 'play' ? G.round : 0, over: !!(G.status === 'play' && G.over), players: G.players.length, updated: G.updated || 0};
  }
}
