// The game server's table logic, with a pretend clock.
import { describe, expect, it } from 'vitest';
import { Room, KEEP_OVER, KEEP_IDLE } from '../src/online/room';
import type { Game } from '../src/engine/types';
import { cleanSettings, DRAFT_AFTER, DRAFT_MAX, type Lobby } from '../src/online/table';
import { applyStatEvent, buildStatsReport, emptyStore, parseClientEvent, parseServerEvent } from '../server/stats';
import { deriveDiscordSeatSecret, handleDiscordConfig, handleDiscordToken } from '../server/discord';
import { clientIdFromHost, discordRoomCode, isCode } from '../src/online/protocol';

const HOST = 'khost', ANA = 'kana', BOB = 'kbob';
const T0 = 1_000_000;

function lobby() {
  const r = new Room(null);
  expect(r.create('abcd2345', HOST, { name: 'Hamza', token: 0 }, T0)).toBe(true);
  return r;
}
function started(...others: string[]) {
  const r = lobby();
  others.forEach((cid, i) => r.handle(cid, { t: 'join', name: 'P' + i, token: i + 1 }, T0));
  expect(r.handle(HOST, { t: 'host', op: 'start' }, T0)).toBe('changed');
  return r;
}
const G = (r: Room) => r.d!.G as Game;
const L = (r: Room) => r.d!.G as Lobby;
/** runs the clock forward, letting the computer and the turn timer move, until `until` is true */
function runUntil(r: Room, until: () => boolean, maxSteps = 5000) {
  let now = T0;
  for (let i = 0; i < maxSteps && !until(); i++) {
    const at = r.nextWake();
    if (at == null) break;
    now = Math.max(now, at);
    r.tick(now);
  }
  return now;
}

describe('a new table', () => {
  it('seats the host and can only be created once', () => {
    const r = lobby();
    expect(L(r)).toMatchObject({ status: 'lobby', code: 'abcd2345', hostCid: HOST });
    expect(L(r).players).toEqual([{ cid: HOST, name: 'Hamza', token: 0, human: true }]);
    expect(r.create('abcd2345', ANA, { name: 'x', token: 1 }, T0)).toBe(false);
  });
  it('lets players sit down, picks a free token when theirs is taken, and stops at 8', () => {
    const r = lobby();
    expect(r.handle(ANA, { t: 'join', name: '  Salma  ', token: 0, auto: true }, T0)).toBe('changed');
    expect(L(r).players[1]).toMatchObject({ cid: ANA, name: 'Salma', token: 1 });
    for (let i = 0; i < 6; i++) r.handle('k' + i, { t: 'join', name: 'p' + i, token: 2 + i }, T0);
    expect(L(r).players).toHaveLength(8);
    expect(r.handle('kextra', { t: 'join', name: 'late', token: 9 }, T0)).toBe('rejected');
  });
  it('lets a player leave before the game starts', () => {
    const r = lobby();
    r.handle(ANA, { t: 'join', name: 'Salma', token: 1 }, T0);
    expect(r.handle(ANA, { t: 'leave' }, T0)).toBe('changed');
    expect(L(r).players).toHaveLength(1);
  });
});

describe('the table code', () => {
  it('is set by the host, checked by the server, and never sent to players', () => {
    const r = lobby();
    expect(r.handle(ANA, { t: 'host', op: 'pin', pin: '1234' }, T0)).toBe('rejected');
    expect(r.handle(HOST, { t: 'host', op: 'pin', pin: '12' }, T0)).toBe('rejected');
    expect(r.handle(HOST, { t: 'host', op: 'pin', pin: '4321' }, T0)).toBe('changed');
    expect(L(r).pinOn).toBe(true);
    r.handle(ANA, { t: 'join', name: 'Salma', token: 1, pin: '0000' }, T0);
    expect(L(r).denied).toEqual({ [ANA]: 1 });
    expect(L(r).players).toHaveLength(1);
    r.handle(ANA, { t: 'join', name: 'Salma', token: 1, pin: '4321' }, T0);
    expect(L(r).players).toHaveLength(2);
    expect(JSON.stringify(r.view(T0))).not.toContain('4321');
  });
});

describe('host controls', () => {
  it('only the host changes the rules, adds computers, removes seats and starts', () => {
    const r = lobby();
    for (const op of [{ op: 'addBot' }, { op: 'start' }, { op: 'kick', index: 0 }] as const) {
      expect(r.handle(ANA, { t: 'host', ...op }, T0)).toBe('rejected');
    }
    expect(r.handle(HOST, { t: 'host', op: 'start' }, T0)).toBe('rejected'); // needs 2 players
    r.handle(HOST, { t: 'host', op: 'settings', settings: { rounds: 15, timer: 999 as never, daret: 'yes' as never, fast: true, board: 'grand' } }, T0);
    expect(L(r).settings).toEqual({ daret: true, dlala: true, rounds: 15, fast: true, timer: 0, fairStart: true, credit: true, shufa: true, bills: true, train: true, chrika: true, board: 'grand' });
    expect(cleanSettings({ board: 'huge' as never })).toEqual({});
    r.handle(HOST, { t: 'host', op: 'addBot' }, T0);
    expect(L(r).players[1]).toMatchObject({ cid: null, human: false, name: 'Salma' });
    r.handle(HOST, { t: 'host', op: 'start' }, T0);
    expect(G(r)).toMatchObject({ status: 'play', code: 'abcd2345', hostCid: HOST });
    expect(G(r).settings.rounds).toBe(15);
  });
  it('can let the computer play for someone, and hand the seat back', () => {
    const r = started(ANA);
    expect(r.handle(ANA, { t: 'host', op: 'bot', seat: 1 }, T0)).toBe('rejected');
    r.handle(HOST, { t: 'host', op: 'bot', seat: 1 }, T0);
    expect(G(r).players[1].human).toBe(false);
    r.handle(HOST, { t: 'host', op: 'bot', seat: 1 }, T0);
    expect(G(r).players[1].human).toBe(true);
  });
});

describe('moves', () => {
  it('are only taken from the device in that seat, on its turn', () => {
    const r = started(ANA);
    expect(r.handle(ANA, { t: 'move', seat: 0, a: { t: 'roll' } }, T0)).toBe('rejected');
    expect(r.handle(ANA, { t: 'move', seat: 1, a: { t: 'roll' } }, T0)).toBe('rejected');
    expect(r.handle(HOST, { t: 'move', seat: 0, a: { t: 'roll' } }, T0)).toBe('changed');
    expect(G(r).turn === 1 && G(r).log.some(e => e[0] === 'rolls')).toBe(true);
  });
  it('lets someone join after the game has started', () => {
    const r = started(ANA);
    expect(r.handle(BOB, { t: 'join', name: 'Youssef', token: 0, auto: true }, T0)).toBe('changed');
    expect(G(r).players[2]).toMatchObject({ cid: BOB, name: 'Youssef', cash: 15000, lateRound: 1 });
    expect(G(r).players[2].token).not.toBe(0);
  });
});

describe('computer players', () => {
  it('move on their own, waiting for screens to finish the previous move', () => {
    const r = lobby();
    r.handle(HOST, { t: 'host', op: 'addBot' }, T0);
    r.handle(HOST, { t: 'host', op: 'addBot' }, T0);
    r.handle(HOST, { t: 'host', op: 'start' }, T0);
    expect(r.d!.botAt).toBeNull(); // the host goes first
    for (let i = 0; i < 20 && G(r).phase !== 'end'; i++) { // roll (again after a double), buying whatever is for sale
      const a = G(r).phase === 'buy' ? 'buy' : G(r).auction ? 'pass' : 'roll';
      r.handle(HOST, { t: 'move', seat: 0, a: { t: a } }, T0);
    }
    expect(G(r).phase).toBe('end');
    r.handle(HOST, { t: 'move', seat: 0, a: { t: 'end' } }, T0);
    const firstBot = r.d!.botAt!;
    expect(firstBot).toBeGreaterThan(r.d!.busyUntil - 1); // after the animations
    expect(firstBot - T0).toBeGreaterThan(1000); // at least the dice and the pawn's walk
    expect(r.tick(firstBot - 1)).toBe(false);
    expect(r.tick(firstBot)).toBe(true);
    runUntil(r, () => G(r).cur === 0 && !G(r).auction && !G(r).trade);
    expect(G(r).turn).toBeGreaterThanOrEqual(3);
  });
  it('play a whole game among themselves', () => {
    const r = lobby();
    r.handle(HOST, { t: 'host', op: 'settings', settings: { rounds: 15 } }, T0);
    r.handle(HOST, { t: 'host', op: 'addBot' }, T0);
    r.handle(HOST, { t: 'host', op: 'addBot' }, T0);
    r.handle(HOST, { t: 'host', op: 'start' }, T0);
    r.handle(HOST, { t: 'host', op: 'bot', seat: 0 }, T0); // the host lets the computer play for them too
    const end = runUntil(r, () => G(r).over, 20000);
    expect(G(r).over).toBe(true);
    expect(end - T0).toBeGreaterThan(15 * 3 * 2000); // paced like a real game, not instant
    expect(r.expiresAt()).toBe(G(r).updated! + KEEP_OVER);
    expect(r.summary()).toMatchObject({ code: 'abcd2345', status: 'play', over: true, players: 3 });
  });
});

describe('the turn timer', () => {
  it('moves for a player who lets the clock run out', () => {
    const r = lobby();
    r.handle(ANA, { t: 'join', name: 'Salma', token: 1 }, T0);
    r.handle(HOST, { t: 'host', op: 'settings', settings: { timer: 30 } }, T0);
    r.handle(HOST, { t: 'host', op: 'start' }, T0);
    expect(G(r).tEnd).toBe(T0 + 33000);
    expect(r.nextWake()).toBe(T0 + 33000);
    expect(r.tick(T0 + 32999)).toBe(false);
    expect(r.tick(T0 + 33000)).toBe(true);
    expect(G(r).log.some(e => e[0] === 'timeUp')).toBe(true);
    expect(G(r).log.some(e => e[0] === 'rolls')).toBe(true);
  });
  const timed = () => {
    const r = lobby();
    r.handle(ANA, { t: 'join', name: 'Salma', token: 1 }, T0);
    r.handle(HOST, { t: 'host', op: 'settings', settings: { timer: 30 } }, T0);
    r.handle(HOST, { t: 'host', op: 'start' }, T0);
    return r;
  };
  it('stops while the player writes a trade offer, and gives the time left back afterwards', () => {
    const r = timed();
    expect(r.handle(HOST, { t: 'move', seat: 0, a: { t: 'drafting', on: true } }, T0 + 13000)).toBe('changed');
    expect(G(r).tPause).toEqual({ left: 20000, until: T0 + 13000 + DRAFT_MAX });
    expect(r.tick(T0 + 33000)).toBe(false);                 // the clock would have run out by now
    expect(r.handle(HOST, { t: 'move', seat: 0, a: { t: 'drafting', on: false } }, T0 + 60000)).toBe('changed');
    expect(G(r).tPause).toBe(null);
    expect(G(r).tEnd).toBe(T0 + 80000);                      // the 20 seconds that were left
    expect(r.tick(T0 + 80000)).toBe(true);
    expect(G(r).log.some(e => e[0] === 'timeUp')).toBe(true);
  });
  it('gives at least ' + DRAFT_AFTER / 1000 + ' seconds after an offer, and a sent offer ends the pause', () => {
    const r = timed();
    r.handle(HOST, { t: 'move', seat: 0, a: { t: 'drafting', on: true } }, T0 + 30000);   // 3 seconds left
    r.handle(HOST, { t: 'move', seat: 0, a: { t: 'drafting', on: false } }, T0 + 40000);
    expect(G(r).tEnd).toBe(T0 + 40000 + DRAFT_AFTER);
    r.handle(HOST, { t: 'move', seat: 0, a: { t: 'drafting', on: true } }, T0 + 41000);
    expect(r.handle(HOST, { t: 'move', seat: 0, a: { t: 'trade', to: 1, cashGive: 100 } }, T0 + 42000)).toBe('changed');
    expect(G(r).drafting).toBeUndefined();
    expect(G(r).tPause).toBe(null);
    expect(G(r).tEnd).toBe(T0 + 42000 + 33000);              // Salma's clock to answer
  });
  it('stops for ' + DRAFT_MAX / 60000 + ' minutes at most', () => {
    const r = timed();
    r.handle(HOST, { t: 'move', seat: 0, a: { t: 'drafting', on: true } }, T0 + 13000);
    expect(r.nextWake()).toBe(T0 + 13000 + DRAFT_MAX + 20000);
    expect(r.tick(T0 + 13000 + DRAFT_MAX + 20000)).toBe(true);
    expect(G(r).log.some(e => e[0] === 'timeUp')).toBe(true);
    expect(G(r).drafting).toBeUndefined();
  });
  it('is refused without a timer, or for a player whose turn it is not', () => {
    const r = timed();
    expect(r.handle(ANA, { t: 'move', seat: 1, a: { t: 'drafting', on: true } }, T0)).toBe('rejected');
    const r2 = started(ANA);
    expect(r2.handle(HOST, { t: 'move', seat: 0, a: { t: 'drafting', on: true } }, T0)).toBe('rejected');
  });
});

describe('the house rules a host sends', () => {
  it('keeps the choices on offer and drops anything else', () => {
    expect(cleanSettings({ board: 'grand', chrika: true, cash: 30000, salary: 3000, fine: 250, goDouble: true, riadNow: false, jailRent: false }))
      .toEqual({ board: 'grand', chrika: true, cash: 30000, salary: 3000, fine: 250, goDouble: true, riadNow: false, jailRent: false });
    expect(cleanSettings({ cash: 999999, salary: -5, fine: 0, goDouble: 'yes' as unknown as boolean, chrika: 1 as unknown as boolean })).toEqual({});
  });
});

describe('empty room hibernation', () => {
  it('only arms the expiration alarm when nobody is connected, and refreshes the turn timer on reconnect', () => {
    const r = lobby();
    r.handle(ANA, { t: 'join', name: 'Salma', token: 1 }, T0);
    r.handle(HOST, { t: 'host', op: 'settings', settings: { timer: 30 } }, T0);
    r.handle(HOST, { t: 'host', op: 'start' }, T0);
    expect(r.nextWake(true)).toBe(T0 + 33000);
    expect(r.nextWake(false)).toBe(T0 + KEEP_IDLE);
    // Player returns 2 hours later: resume gives them a fresh turn clock instead of instant timeout
    const later = T0 + 2 * 3600e3;
    expect(r.resume(later)).toBe(true);
    expect(G(r).tEnd).toBe(later + 33000);
    expect(r.nextWake(true)).toBe(later + 33000);
  });
});

describe('anonymous gameplay stats', () => {
  it('validates client vs server events and aggregates daily and total counts', () => {
    expect(parseClientEvent({ t: 'onlineStart' })).toBeNull(); // client cannot spoof server events
    expect(parseClientEvent({ t: 'visit', lang: 'fr', device: 'mobile' })).toEqual({ t: 'visit', lang: 'fr', device: 'mobile' });
    expect(parseServerEvent({ t: 'onlineStart', board: 'grand', humans: 3 })).toEqual({ t: 'onlineStart', board: 'grand', humans: 3 });

    const store = emptyStore('2026-11-29');
    applyStatEvent(store, { t: 'visit', lang: 'en', device: 'desktop' }, '2026-11-29');
    applyStatEvent(store, { t: 'localStart', board: 'grand', humans: 1 }, '2026-11-29');
    applyStatEvent(store, { t: 'localEnd', board: 'grand' }, '2026-11-29');
    applyStatEvent(store, { t: 'onlineRoom' }, '2026-11-29');
    applyStatEvent(store, { t: 'onlineStart', board: 'classic', humans: 2 }, '2026-11-29');
    applyStatEvent(store, { t: 'onlineEnd', board: 'classic' }, '2026-11-29');

    const report = buildStatsReport(store, Date.parse('2026-11-29T16:00:00Z'));
    expect(report.today).toMatchObject({
      visits: 1, localStarts: 1, localEnds: 1, onlineRooms: 1, onlineStarts: 1, onlineEnds: 1, onlineHumans: 2,
      boardGrand: 1, boardClassic: 1, lang: { en: 1, fr: 0, ar: 0 }, device: { mobile: 0, desktop: 1 },
    });
    expect(report.totals.visits).toBe(1);
    expect(report.days).toHaveLength(1);
  });
});

describe('the round games stop at', () => {
  const day = '2027-01-02', later = '2027-01-03';
  const NOW = Date.parse('2027-01-02T12:00:00Z');
  /** a game for one player and a computer, standing at a given round */
  const playing = (round: number) => {
    const r = new Room(null);
    r.create('abcd1234', 'host', { name: 'H', token: 0 }, NOW);
    r.handle('host', { t: 'host', op: 'addBot' }, NOW);
    r.handle('host', { t: 'host', op: 'start' }, NOW);
    (r.d!.G as Game).round = round;
    return r;
  };

  it('counts a game once, where the last player left it', () => {
    const r = playing(7);
    expect(r.leftAt()).toEqual({ round: 7, day, was: undefined });
    expect(r.leftAt()).toBeNull(); // came back and left again in the same round
    (r.d!.G as Game).round = 9;
    expect(r.leftAt()).toEqual({ round: 9, day, was: { round: 7, day } });
  });
  it('does not count a lobby or a finished game, and forgets the last game on a rematch', () => {
    const lobby = new Room(null);
    expect(lobby.leftAt()).toBeNull();
    lobby.create('abcd1234', 'host', { name: 'H', token: 0 }, NOW);
    expect(lobby.leftAt()).toBeNull();
    const r = playing(5);
    r.leftAt();
    (r.d!.G as Game).over = true;
    expect(r.leftAt()).toBeNull();
    r.handle('host', { t: 'host', op: 'rematch' }, NOW);
    r.handle('host', { t: 'host', op: 'start' }, NOW);
    expect(r.leftAt()).toEqual({ round: 1, day, was: undefined });
  });
  it('moves the count when the game goes on, and clears it when it ends', () => {
    const s = emptyStore(day);
    applyStatEvent(s, { t: 'onlineStop', round: 7, day }, day);
    applyStatEvent(s, { t: 'onlineStop', round: 7, day }, day); // another game
    applyStatEvent(s, { t: 'onlineStop', round: 9, day: later, was: { round: 7, day } }, later);
    expect(s.totals.rounds!.onlineStops).toEqual({ 7: 1, 9: 1 });
    expect(s.days[day].rounds!.onlineStops).toEqual({ 7: 1 });
    expect(s.days[later].rounds!.onlineStops).toEqual({ 9: 1 });
    applyStatEvent(s, { t: 'onlineEnd', round: 25, was: { round: 9, day: later } }, later);
    expect(s.totals.rounds).toEqual({ onlineStops: { 7: 1 }, onlineEnds: { 25: 1 }, localStops: {}, localEnds: {} });
    expect(s.totals.onlineEnds).toBe(1);
    const report = buildStatsReport(s, Date.parse('2027-01-03T10:00:00Z'));
    expect(report.last7Days.rounds).toEqual(s.totals.rounds);
    expect(report.today.rounds!.onlineEnds).toEqual({ 25: 1 });
  });
  it('dates a game found abandoned weeks later to the day it was last played', () => {
    const s = emptyStore(day);
    applyStatEvent(s, { t: 'onlineStop', round: 4, day }, '2027-02-01');
    expect(Object.keys(s.days)).toEqual([day]);
  });
  it('keeps working on counts saved before rounds were', () => {
    const s = emptyStore(day);
    applyStatEvent(s, { t: 'onlineEnd' }, day); // an older page or server sends no round
    delete s.totals.rounds; delete s.days[day].rounds;
    expect(buildStatsReport(s, NOW).totals.rounds!.onlineStops).toEqual({});
    expect(buildStatsReport(s, NOW).last7Days.onlineEnds).toBe(1);
    applyStatEvent(s, { t: 'localStop', round: 3, was: { round: 2, day } }, day); // never goes below zero
    expect(s.totals.rounds!.localStops).toEqual({ 3: 1 });
  });
  it('cleans what browsers send', () => {
    expect(parseClientEvent({ t: 'localStop', round: 6 })).toEqual({ t: 'localStop', round: 6, was: undefined });
    expect(parseClientEvent({ t: 'localStop', round: '__proto__' })).toBeNull();
    expect(parseClientEvent({ t: 'localStop', round: 5000, was: { round: 2, day: 'x' } })).toEqual({ t: 'localStop', round: 99, was: undefined });
    expect(parseClientEvent({ t: 'onlineStop', round: 6 })).toBeNull();
    expect(parseServerEvent({ t: 'onlineStop', round: 6, day })).toEqual({ t: 'onlineStop', round: 6, day, was: undefined });
  });
});

describe('online rematch', () => {
  it('lets only the host reset a finished match back to a fresh lobby with the same seats and rules', () => {
    const r = started(ANA);
    expect(r.handle(HOST, { t: 'host', op: 'rematch' }, T0 + 1000)).toBe('rejected'); // cannot rematch mid-game
    G(r).over = true;
    expect(r.handle(ANA, { t: 'host', op: 'rematch' }, T0 + 2000)).toBe('rejected'); // only host
    expect(r.handle(HOST, { t: 'host', op: 'rematch' }, T0 + 2000)).toBe('changed');
    expect(L(r).status).toBe('lobby');
    expect(L(r).code).toBe('abcd2345');
    expect(L(r).players.map(p => p.cid)).toEqual([HOST, ANA]);
    expect(r.handle(HOST, { t: 'host', op: 'start' }, T0 + 3000)).toBe('changed');
    expect(G(r).status).toBe('play');
    expect(G(r).over).toBe(false);
  });
});

describe('Discord Activity integration', () => {
  it('derives deterministic valid room codes and parses discordsays hostnames', async () => {
    const c1 = await discordRoomCode('inst-voice-channel-123');
    const c2 = await discordRoomCode('inst-voice-channel-123');
    const c3 = await discordRoomCode('inst-voice-channel-999');
    expect(c1).toBe(c2);
    expect(c1).not.toBe(c3);
    expect(c1.startsWith('dc')).toBe(true);
    expect(c1).toHaveLength(12);
    expect(isCode(c1)).toBe(true);
    expect(clientIdFromHost('123456789012345678.discordsays.com')).toBe('123456789012345678');
    expect(clientIdFromHost('moropoly.win')).toBeNull();
  });

  it('handles /api/discord/config and /api/discord/token OAuth2 exchange with HMAC seat secrets', async () => {
    const cfgOff = await handleDiscordConfig({}).json();
    expect(cfgOff).toEqual({ enabled: false, clientId: null });

    const env = { DISCORD_CLIENT_ID: '123456789012345678', DISCORD_CLIENT_SECRET: 'super-secret-value' };
    const cfgOn = await handleDiscordConfig(env).json();
    expect(cfgOn).toEqual({ enabled: true, clientId: '123456789012345678' });

    const unconf = await handleDiscordToken(new Request('https://moropoly.win/api/discord/token', { method: 'POST', body: '{"code":"abc123"}' }), {});
    expect(unconf.status).toBe(503);

    const bad = await handleDiscordToken(new Request('https://moropoly.win/api/discord/token', { method: 'POST', body: '{"code":""}' }), env);
    expect(bad.status).toBe(400);

    const mockFetch = (async (url: string | URL | Request) => {
      const u = String(url);
      if (u.endsWith('/oauth2/token')) return Response.json({ access_token: 'tok_xyz' });
      if (u.endsWith('/users/@me')) return Response.json({ id: '9988776655', global_name: 'Hamza', username: 'hamza_ma' });
      return new Response('not found', { status: 404 });
    }) as typeof fetch;

    const okRes = await handleDiscordToken(
      new Request('https://moropoly.win/api/discord/token', { method: 'POST', body: JSON.stringify({ code: 'valid_code_123' }) }),
      env,
      mockFetch,
    );
    expect(okRes.status).toBe(200);
    const body = (await okRes.json()) as { access_token: string; seatSecret: string; user: { id: string; name: string } };
    expect(body.access_token).toBe('tok_xyz');
    expect(body.user).toEqual({ id: '9988776655', name: 'Hamza' });
    expect(body.seatSecret).toBe(await deriveDiscordSeatSecret(env.DISCORD_CLIENT_SECRET, '9988776655'));
    expect(body.seatSecret.length).toBeGreaterThanOrEqual(20);
    expect(body.seatSecret).not.toBe(await deriveDiscordSeatSecret(env.DISCORD_CLIENT_SECRET, '1111111111'));
  });
});
