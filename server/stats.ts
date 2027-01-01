// Anonymous, zero-cookie gameplay analytics stored in a single reserved Durable Object ("__stats__").
// Tracks only aggregate counts (visits, solo vs online games, Grand vs Classic board, language, device,
// and the round games end or are left at).
import type { StopMark } from '../src/online/room';

export type LangKey = 'en' | 'fr' | 'ar';
export type DeviceKey = 'mobile' | 'desktop';
export type BoardKey = 'grand' | 'classic';

/** how many games ended, or were left unfinished, at each round: { "12": 3 } means three games at round 12.
 *  An unfinished game counts once, at the round it stood at when the last player left. */
export type RoundCounts = Record<string, number>;
export type RoundKey = 'onlineStops' | 'onlineEnds' | 'localStops' | 'localEnds';

export interface StatBucket {
  visits: number;
  localStarts: number;
  localEnds: number;
  onlineRooms: number;
  onlineStarts: number;
  onlineEnds: number;
  onlineHumans: number;
  boardGrand: number;
  boardClassic: number;
  lang: Record<LangKey, number>;
  device: Record<DeviceKey, number>;
  /** missing in days counted before rounds were */
  rounds?: Record<RoundKey, RoundCounts>;
}

export interface StatsStore {
  v: 1;
  since: string;
  totals: StatBucket;
  days: Record<string, StatBucket>;
}

export type ClientStatEvent =
  | { t: 'visit'; lang?: LangKey; device?: DeviceKey }
  | { t: 'localStart'; board?: BoardKey; humans?: number }
  | { t: 'localStop'; round: number; was?: StopMark }
  | { t: 'localEnd'; board?: BoardKey; round?: number; was?: StopMark };

export type ServerStatEvent =
  | { t: 'onlineRoom' }
  | { t: 'onlineStart'; board?: BoardKey; humans?: number }
  /** everyone left an unfinished game; `day` is when it was last played, `was` where it was counted before */
  | { t: 'onlineStop'; round: number; day?: string; was?: StopMark }
  | { t: 'onlineEnd'; board?: BoardKey; round?: number; was?: StopMark };

export type StatEvent = ClientStatEvent | ServerStatEvent;

const MAX_DAYS = 90;
/** games can run without a round limit; anything longer is counted here */
const MAX_ROUND = 99;
const emptyRounds = (): Record<RoundKey, RoundCounts> => ({ onlineStops: {}, onlineEnds: {}, localStops: {}, localEnds: {} });

export function emptyBucket(): StatBucket {
  return {
    visits: 0,
    localStarts: 0,
    localEnds: 0,
    onlineRooms: 0,
    onlineStarts: 0,
    onlineEnds: 0,
    onlineHumans: 0,
    boardGrand: 0,
    boardClassic: 0,
    lang: { en: 0, fr: 0, ar: 0 },
    device: { mobile: 0, desktop: 0 },
    rounds: emptyRounds(),
  };
}

export function emptyStore(day: string): StatsStore {
  return { v: 1, since: day, totals: emptyBucket(), days: {} };
}

const cleanLang = (v: unknown): LangKey | undefined => (v === 'en' || v === 'fr' || v === 'ar' ? v : undefined);
const cleanDevice = (v: unknown): DeviceKey | undefined => (v === 'mobile' || v === 'desktop' ? v : undefined);
const cleanBoard = (v: unknown): BoardKey | undefined => (v === 'grand' || v === 'classic' ? v : undefined);
const cleanHumans = (v: unknown): number => {
  const n = Math.floor(Number(v));
  return Number.isFinite(n) && n >= 1 && n <= 8 ? n : 1;
};

const cleanRound = (v: unknown): number | undefined => {
  const n = Math.floor(Number(v));
  return Number.isFinite(n) && n >= 1 ? Math.min(n, MAX_ROUND) : undefined;
};
const cleanDay = (v: unknown): string | undefined => (typeof v === 'string' && /^\d{4}-\d\d-\d\d$/.test(v) ? v : undefined);
const cleanMark = (v: unknown): StopMark | undefined => {
  const o = (v && typeof v === 'object' ? v : {}) as Record<string, unknown>;
  const round = cleanRound(o.round), day = cleanDay(o.day);
  return round && day ? { round, day } : undefined;
};
const cleanEnd = (o: Record<string, unknown>) => ({ board: cleanBoard(o.board), round: cleanRound(o.round), was: cleanMark(o.was) });

/** Validates an untrusted browser beacon payload (strict allowlist). */
export function parseClientEvent(raw: unknown): ClientStatEvent | null {
  if (!raw || typeof raw !== 'object') return null;
  const o = raw as Record<string, unknown>;
  if (o.t === 'visit') return { t: 'visit', lang: cleanLang(o.lang), device: cleanDevice(o.device) };
  if (o.t === 'localStart') return { t: 'localStart', board: cleanBoard(o.board), humans: cleanHumans(o.humans) };
  if (o.t === 'localStop') {
    const round = cleanRound(o.round);
    return round ? { t: 'localStop', round, was: cleanMark(o.was) } : null;
  }
  if (o.t === 'localEnd') return { t: 'localEnd', ...cleanEnd(o) };
  return null;
}

/** Validates an internal server-originated stat event. */
export function parseServerEvent(raw: unknown): ServerStatEvent | null {
  if (!raw || typeof raw !== 'object') return null;
  const o = raw as Record<string, unknown>;
  if (o.t === 'onlineRoom') return { t: 'onlineRoom' };
  if (o.t === 'onlineStart') return { t: 'onlineStart', board: cleanBoard(o.board), humans: cleanHumans(o.humans) };
  if (o.t === 'onlineStop') {
    const round = cleanRound(o.round);
    return round ? { t: 'onlineStop', round, day: cleanDay(o.day), was: cleanMark(o.was) } : null;
  }
  if (o.t === 'onlineEnd') return { t: 'onlineEnd', ...cleanEnd(o) };
  return null;
}

function addRound(b: StatBucket, key: RoundKey, round: number | undefined) {
  if (!round) return;
  const counts = (b.rounds ??= emptyRounds())[key];
  counts[round] = (counts[round] || 0) + 1;
}
/** the game went on after it was counted as left, so that count goes */
function dropRound(b: StatBucket | undefined, key: RoundKey, round: number) {
  const counts = b?.rounds?.[key];
  if (!counts?.[round]) return;
  if (--counts[round] <= 0) delete counts[round];
}

function addToBucket(b: StatBucket, ev: StatEvent) {
  switch (ev.t) {
    case 'visit':
      b.visits++;
      if (ev.lang) b.lang[ev.lang]++;
      if (ev.device) b.device[ev.device]++;
      break;
    case 'localStart':
      b.localStarts++;
      if (ev.board === 'classic') b.boardClassic++;
      else if (ev.board === 'grand') b.boardGrand++;
      break;
    case 'localEnd':
      b.localEnds++;
      addRound(b, 'localEnds', ev.round);
      break;
    case 'localStop':
      addRound(b, 'localStops', ev.round);
      break;
    case 'onlineRoom':
      b.onlineRooms++;
      break;
    case 'onlineStart':
      b.onlineStarts++;
      b.onlineHumans += cleanHumans(ev.humans);
      if (ev.board === 'classic') b.boardClassic++;
      else if (ev.board === 'grand') b.boardGrand++;
      break;
    case 'onlineEnd':
      b.onlineEnds++;
      addRound(b, 'onlineEnds', ev.round);
      break;
    case 'onlineStop':
      addRound(b, 'onlineStops', ev.round);
      break;
  }
}

export function applyStatEvent(store: StatsStore, ev: StatEvent, day: string): StatsStore {
  if (ev.t === 'onlineStop' && ev.day) day = ev.day;
  if ('was' in ev && ev.was) {
    const key = ev.t === 'onlineStop' || ev.t === 'onlineEnd' ? 'onlineStops' : 'localStops';
    dropRound(store.totals, key, ev.was.round);
    dropRound(store.days[ev.was.day], key, ev.was.round);
  }
  if (!store.days[day]) store.days[day] = emptyBucket();
  addToBucket(store.totals, ev);
  addToBucket(store.days[day], ev);
  const keys = Object.keys(store.days).sort();
  if (keys.length > MAX_DAYS) {
    for (const old of keys.slice(0, keys.length - MAX_DAYS)) delete store.days[old];
  }
  return store;
}

function sumRange(days: Record<string, StatBucket>, sinceDay: string): StatBucket {
  const out = emptyBucket();
  for (const [d, b] of Object.entries(days)) {
    if (d < sinceDay) continue;
    out.visits += b.visits;
    out.localStarts += b.localStarts;
    out.localEnds += b.localEnds;
    out.onlineRooms += b.onlineRooms;
    out.onlineStarts += b.onlineStarts;
    out.onlineEnds += b.onlineEnds;
    out.onlineHumans += b.onlineHumans;
    out.boardGrand += b.boardGrand;
    out.boardClassic += b.boardClassic;
    out.lang.en += b.lang.en;
    out.lang.fr += b.lang.fr;
    out.lang.ar += b.lang.ar;
    out.device.mobile += b.device.mobile;
    out.device.desktop += b.device.desktop;
    for (const [key, counts] of Object.entries(b.rounds ?? {})) {
      const sum = out.rounds![key as RoundKey];
      for (const [round, n] of Object.entries(counts)) sum[round] = (sum[round] || 0) + n;
    }
  }
  return out;
}

export function dayString(nowMs = Date.now()): string {
  return new Date(nowMs).toISOString().slice(0, 10);
}

export function buildStatsReport(store: StatsStore, nowMs = Date.now()) {
  const today = dayString(nowMs);
  const d7 = dayString(nowMs - 6 * 86400e3);
  const d30 = dayString(nowMs - 29 * 86400e3);
  const days = Object.entries(store.days)
    .sort((a, b) => (a[0] < b[0] ? 1 : -1))
    .slice(0, 30)
    .map(([date, stats]) => ({ date, ...stats }));
  return {
    since: store.since,
    updatedDay: today,
    today: store.days[today] ?? emptyBucket(),
    last7Days: sumRange(store.days, d7),
    last30Days: sumRange(store.days, d30),
    totals: { rounds: emptyRounds(), ...store.totals },
    days,
  };
}
