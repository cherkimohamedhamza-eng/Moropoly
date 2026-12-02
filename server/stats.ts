// Anonymous, zero-cookie gameplay analytics stored in a single reserved Durable Object ("__stats__").
// Tracks only aggregate counts (visits, solo vs online games, Grand vs Classic board, language, device).

export type LangKey = 'en' | 'fr' | 'ar';
export type DeviceKey = 'mobile' | 'desktop';
export type BoardKey = 'grand' | 'classic';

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
  | { t: 'localEnd'; board?: BoardKey };

export type ServerStatEvent =
  | { t: 'onlineRoom' }
  | { t: 'onlineStart'; board?: BoardKey; humans?: number }
  | { t: 'onlineEnd'; board?: BoardKey };

export type StatEvent = ClientStatEvent | ServerStatEvent;

const MAX_DAYS = 90;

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

/** Validates an untrusted browser beacon payload (strict allowlist). */
export function parseClientEvent(raw: unknown): ClientStatEvent | null {
  if (!raw || typeof raw !== 'object') return null;
  const o = raw as Record<string, unknown>;
  if (o.t === 'visit') return { t: 'visit', lang: cleanLang(o.lang), device: cleanDevice(o.device) };
  if (o.t === 'localStart') return { t: 'localStart', board: cleanBoard(o.board), humans: cleanHumans(o.humans) };
  if (o.t === 'localEnd') return { t: 'localEnd', board: cleanBoard(o.board) };
  return null;
}

/** Validates an internal server-originated stat event. */
export function parseServerEvent(raw: unknown): ServerStatEvent | null {
  if (!raw || typeof raw !== 'object') return null;
  const o = raw as Record<string, unknown>;
  if (o.t === 'onlineRoom') return { t: 'onlineRoom' };
  if (o.t === 'onlineStart') return { t: 'onlineStart', board: cleanBoard(o.board), humans: cleanHumans(o.humans) };
  if (o.t === 'onlineEnd') return { t: 'onlineEnd', board: cleanBoard(o.board) };
  return null;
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
      break;
  }
}

export function applyStatEvent(store: StatsStore, ev: StatEvent, day: string): StatsStore {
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
    totals: store.totals,
    days,
  };
}
