import type { Json, Store } from './store';
import { WorkError, dateAllowed } from './staffwork';

/*
 * The LPG godown keeper's view of the agency: cylinder stock only.
 *
 * They see and fill the stock part of the LPG sheet (cylinders received from
 * the plant, empties / defectives sent back) and record TV in (cylinders given
 * out) and TV out / TV return (cylinders taken back). Money never reaches
 * their phone: entries they add carry no amount, and the owner or manager
 * prices them later on the LPG sheet.
 *
 * The stock arithmetic must match apps/web/src/lib/lpg.ts (applyStock).
 */

export interface GodownStaff {
  id: string;
  name: string;
}

interface Cylinder {
  id: string;
  name: string;
  nameBn: string;
  refillRatePaise: number;
  active: boolean;
  openingFull: number;
  openingEmpty: number;
  openingDefective: number;
}

interface Move {
  received: number;
  emptySent: number;
  defectiveFound: number;
  defectiveSent: number;
}

interface Connection {
  id: string;
  kind: 'new' | 'tvin';
  cylinderId: string;
  qty?: number;
  amountPaise: number;
  mode: 'cash' | 'online' | 'due';
  note: string;
  by?: string;
  byName?: string;
}

interface Refund {
  id: string;
  cylinderId: string;
  qty?: number;
  amountPaise: number;
  note: string;
  by?: string;
  byName?: string;
}

interface LpgDay {
  date: string;
  refills: Record<string, { ratePaise: number; qty: number; onlinePaise: number; duePaise: number }>;
  items: Record<string, { ratePaise: number; qty: number; onlinePaise: number; duePaise: number }>;
  connections: Connection[];
  refunds: Refund[];
  costs: unknown[];
  stock: Record<string, Move>;
  currentAccountPaise: number;
  edfsAccountPaise: number;
  remark: string;
  locked: boolean;
  updatedAt: string;
  godownAt?: string;
  godownBy?: string;
}

type Count = { full: number; empty: number; defective: number };

const MAX_COUNT = 100_000;
const MAX_ENTRIES = 300;

const str = (v: unknown, max: number) => (typeof v === 'string' ? v.trim().slice(0, max) : '');
const count = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? Math.min(MAX_COUNT, Math.max(0, Math.floor(v))) : 0);
const blankMove = (): Move => ({ received: 0, emptySent: 0, defectiveFound: 0, defectiveSent: 0 });
export const entryQty = (x: { qty?: unknown }) => (typeof x.qty === 'number' && x.qty >= 0 ? Math.floor(x.qty) : 1);

const DEFAULT_CYLINDERS: Cylinder[] = [
  { id: 'dom142', name: 'Domestic 14.2 kg', nameBn: 'ঘরোয়া ১৪.২ কেজি', refillRatePaise: 90500, active: true, openingFull: 0, openingEmpty: 0, openingDefective: 0 },
  { id: 'dom5', name: 'Domestic 5 kg', nameBn: 'ঘরোয়া ৫ কেজি', refillRatePaise: 33900, active: true, openingFull: 0, openingEmpty: 0, openingDefective: 0 },
  { id: 'com19', name: 'Commercial 19 kg', nameBn: 'বাণিজ্যিক ১৯ কেজি', refillRatePaise: 178000, active: true, openingFull: 0, openingEmpty: 0, openingDefective: 0 },
  { id: 'ftl5', name: 'FTL 5 kg', nameBn: 'এফটিএল ৫ কেজি', refillRatePaise: 55000, active: true, openingFull: 0, openingEmpty: 0, openingDefective: 0 },
  { id: 'zip10', name: 'Zip lite 10 kg', nameBn: 'জিপ লাইট ১০ কেজি', refillRatePaise: 0, active: true, openingFull: 0, openingEmpty: 0, openingDefective: 0 },
];

/** Cylinder list from settings, upgraded the same way the web app does (v2: FTL 5 kg on, Zip lite 10 kg added). */
export function lpgCylinders(settings: Json | null): Cylinder[] {
  const lpg = settings?.lpg as { cylinders?: Cylinder[]; version?: number } | undefined;
  if (!lpg || !Array.isArray(lpg.cylinders)) return DEFAULT_CYLINDERS.map((c) => ({ ...c }));
  const list = lpg.cylinders.map((c) => ({ ...c }));
  if ((lpg.version ?? 1) < 2) {
    const ftl = list.find((c) => c.id === 'ftl5');
    if (ftl) {
      ftl.active = true;
      if (ftl.name === '5 kg FTL') ftl.name = 'FTL 5 kg';
    } else list.push({ ...DEFAULT_CYLINDERS[3] });
    if (!list.some((c) => c.id === 'zip10')) list.push({ ...DEFAULT_CYLINDERS[4] });
  }
  return list;
}

function flows(day: LpgDay, cylId: string) {
  const refilled = count(day.refills?.[cylId]?.qty);
  let out = 0;
  for (const x of day.connections ?? []) if (x.cylinderId === cylId) out += entryQty(x);
  let back = 0;
  for (const x of day.refunds ?? []) if (x.cylinderId === cylId) back += entryQty(x);
  return { refilled, out, back, move: day.stock?.[cylId] ?? blankMove() };
}

/** Same rule as the web app: full − refills − connections/TV in − defective found; empty + refills + TV out. */
export function applyStock(day: LpgDay, cylId: string, open: Count): Count {
  const { refilled, out, back, move } = flows(day, cylId);
  return {
    full: open.full + (move.received ?? 0) - refilled - out - (move.defectiveFound ?? 0),
    empty: open.empty + refilled + back - (move.emptySent ?? 0),
    defective: open.defective + (move.defectiveFound ?? 0) - (move.defectiveSent ?? 0),
  };
}

function openingStock(cylinders: Cylinder[], before: LpgDay[]): Record<string, Count> {
  let cur: Record<string, Count> = {};
  for (const c of cylinders) cur[c.id] = { full: c.openingFull ?? 0, empty: c.openingEmpty ?? 0, defective: c.openingDefective ?? 0 };
  for (const day of before) {
    const next: Record<string, Count> = {};
    for (const c of cylinders) next[c.id] = applyStock(day, c.id, cur[c.id]);
    cur = next;
  }
  return cur;
}

function blankDay(settings: Json | null, date: string, at: string): LpgDay {
  const lpg = settings?.lpg as { items?: { id: string; ratePaise: number; active: boolean }[] } | undefined;
  const refills: LpgDay['refills'] = {};
  for (const c of lpgCylinders(settings)) if (c.active) refills[c.id] = { ratePaise: c.refillRatePaise ?? 0, qty: 0, onlinePaise: 0, duePaise: 0 };
  const items: LpgDay['items'] = {};
  for (const it of lpg?.items ?? []) if (it.active) items[it.id] = { ratePaise: it.ratePaise ?? 0, qty: 0, onlinePaise: 0, duePaise: 0 };
  return { date, refills, items, connections: [], refunds: [], costs: [], stock: {}, currentAccountPaise: 0, edfsAccountPaise: 0, remark: '', locked: false, updatedAt: at };
}

/** What the godown keeper's phone may see of a day: counts only, no money. */
function godownDay(day: LpgDay | null, me: GodownStaff) {
  if (!day) return null;
  return {
    date: day.date,
    locked: day.locked === true,
    stock: day.stock ?? {},
    refills: Object.fromEntries(Object.entries(day.refills ?? {}).map(([k, r]) => [k, { qty: count(r?.qty) }])),
    connections: (day.connections ?? []).map((x) => ({ id: x.id, kind: x.kind, cylinderId: x.cylinderId, qty: entryQty(x), note: x.note ?? '', byName: x.byName ?? '', mine: x.by === me.id, priced: (x.amountPaise ?? 0) > 0 })),
    refunds: (day.refunds ?? []).map((x) => ({ id: x.id, cylinderId: x.cylinderId, qty: entryQty(x), note: x.note ?? '', byName: x.byName ?? '', mine: x.by === me.id, priced: (x.amountPaise ?? 0) > 0 })),
    godownAt: day.godownAt ?? null,
  };
}

export async function lpgView(store: Store, me: GodownStaff, date: string, now: Date) {
  if (!dateAllowed(date, now)) throw new WorkError(400, 'Pick today or yesterday');
  const [settings, day, before] = await Promise.all([store.settings(), store.lpgDay(date), store.lpgDaysBefore(date)]);
  const all = lpgCylinders(settings);
  const d = day as unknown as LpgDay | null;
  const used = (id: string) => !!d && (!!d.stock?.[id] || !!d.refills?.[id]?.qty || d.connections?.some((x) => x.cylinderId === id) || d.refunds?.some((x) => x.cylinderId === id));
  const cylinders = all.filter((c) => c.active || used(c.id));
  const lpg = settings?.lpg as { businessName?: string } | undefined;
  return {
    me,
    date,
    serverTime: now.toISOString(),
    businessName: lpg?.businessName || 'LPG',
    cylinders: cylinders.map((c) => ({ id: c.id, name: c.name, nameBn: c.nameBn })),
    opening: openingStock(all, before as unknown as LpgDay[]),
    day: godownDay(d, me),
  };
}

export interface GodownSaveBody {
  date?: string;
  stock?: Record<string, Partial<Move>>;
  /** The keeper's own TV-in entries (whole list); others' entries are left alone. */
  connections?: { id?: string; kind?: string; cylinderId?: string; qty?: number; note?: string }[];
  /** The keeper's own TV-out / TV-return entries (whole list). */
  refunds?: { id?: string; cylinderId?: string; qty?: number; note?: string }[];
}

const isId = (v: unknown): v is string => typeof v === 'string' && /^[A-Za-z0-9_-]{1,64}$/.test(v);

export async function lpgSave(store: Store, me: GodownStaff, body: GodownSaveBody, now: Date) {
  const date = String(body.date ?? '');
  if (!dateAllowed(date, now)) throw new WorkError(400, 'Pick today or yesterday');
  const [settings, stored] = await Promise.all([store.settings(), store.lpgDay(date)]);
  const at = now.toISOString();
  const day: LpgDay = (stored as unknown as LpgDay) ?? blankDay(settings, date, at);
  if (day.locked) throw new WorkError(409, 'This day is locked by the owner');
  day.connections = Array.isArray(day.connections) ? day.connections : [];
  day.refunds = Array.isArray(day.refunds) ? day.refunds : [];
  day.stock = day.stock && typeof day.stock === 'object' ? day.stock : {};
  const known = new Set(lpgCylinders(settings).map((c) => c.id));

  /* stock moves */
  if (body.stock && typeof body.stock === 'object') {
    for (const [cyl, m] of Object.entries(body.stock)) {
      if (!known.has(cyl) || !m || typeof m !== 'object') continue;
      day.stock[cyl] = { received: count(m.received), emptySent: count(m.emptySent), defectiveFound: count(m.defectiveFound), defectiveSent: count(m.defectiveSent) };
    }
  }

  /* own TV in / new connection entries */
  if (Array.isArray(body.connections)) {
    if (body.connections.length > MAX_ENTRIES) throw new WorkError(400, 'Too many entries');
    const mineBefore = new Map(day.connections.filter((x) => x.by === me.id).map((x) => [x.id, x]));
    const next: Connection[] = [];
    const seen = new Set<string>();
    for (const raw of body.connections) {
      if (!raw || !known.has(String(raw.cylinderId)) || !isId(raw.id) || seen.has(raw.id)) continue;
      const qty = count(raw.qty);
      if (qty < 1) continue;
      seen.add(raw.id);
      const old = mineBefore.get(raw.id);
      if (!old && day.connections.some((x) => x.id === raw.id)) continue; // someone else's entry – not theirs to change
      next.push({
        id: raw.id,
        kind: raw.kind === 'new' ? 'new' : 'tvin',
        cylinderId: String(raw.cylinderId),
        qty,
        // Money is the owner's: kept as the owner set it, 0 on a new entry.
        amountPaise: old?.amountPaise ?? 0,
        mode: old?.mode ?? 'cash',
        note: str(raw.note, 120),
        by: me.id,
        byName: me.name,
      });
    }
    // An entry the owner has already priced can't be removed from the phone.
    for (const old of mineBefore.values()) if (!seen.has(old.id) && (old.amountPaise ?? 0) > 0) next.push(old);
    const order = new Map(day.connections.map((x, i) => [x.id, i]));
    const others = day.connections.filter((x) => x.by !== me.id);
    day.connections = [...others, ...next].sort((a, b) => (order.get(a.id) ?? 1e9) - (order.get(b.id) ?? 1e9));
  }

  /* own TV out / TV return entries */
  if (Array.isArray(body.refunds)) {
    if (body.refunds.length > MAX_ENTRIES) throw new WorkError(400, 'Too many entries');
    const mineBefore = new Map(day.refunds.filter((x) => x.by === me.id).map((x) => [x.id, x]));
    const next: Refund[] = [];
    const seen = new Set<string>();
    for (const raw of body.refunds) {
      if (!raw || !known.has(String(raw.cylinderId)) || !isId(raw.id) || seen.has(raw.id)) continue;
      const qty = count(raw.qty);
      if (qty < 1) continue;
      seen.add(raw.id);
      const old = mineBefore.get(raw.id);
      if (!old && day.refunds.some((x) => x.id === raw.id)) continue;
      next.push({ id: raw.id, cylinderId: String(raw.cylinderId), qty, amountPaise: old?.amountPaise ?? 0, note: str(raw.note, 120), by: me.id, byName: me.name });
    }
    for (const old of mineBefore.values()) if (!seen.has(old.id) && (old.amountPaise ?? 0) > 0) next.push(old);
    const order = new Map(day.refunds.map((x, i) => [x.id, i]));
    const others = day.refunds.filter((x) => x.by !== me.id);
    day.refunds = [...others, ...next].sort((a, b) => (order.get(a.id) ?? 1e9) - (order.get(b.id) ?? 1e9));
  }

  day.godownAt = at;
  day.godownBy = me.name;
  day.updatedAt = at;
  await store.apply({ lpgDays: [day as unknown as Json] });
  return { ok: true as const, day: godownDay(day, me) };
}

/* ---------------- owner / manager pushes: never drop the godown keeper's newer save ---------------- */

/**
 * The web app sends whole LPG days. If the godown keeper saved after that copy
 * was loaded (different `godownAt`), their part wins: stock moves, and the
 * count, cylinder and note of their own entries. The owner's prices stay.
 * Returns true if the incoming day was changed.
 */
export function mergeGodown(incoming: Json, stored: Json | null): boolean {
  if (!stored || !stored.godownAt || stored.godownAt === incoming.godownAt) return false;
  const inc = incoming as unknown as LpgDay;
  const st = stored as unknown as LpgDay;
  inc.stock = { ...(inc.stock ?? {}), ...(st.stock ?? {}) };
  const mergeList = <T extends { id: string; by?: string }>(incList: T[] | undefined, stList: T[] | undefined, keepMoney: (from: T, to: T) => T): T[] => {
    const list = [...(incList ?? [])];
    const storedGodown = (stList ?? []).filter((x) => x.by);
    const storedIds = new Set((stList ?? []).map((x) => x.id));
    const out: T[] = [];
    for (const x of list) {
      // Entry the keeper deleted since this copy was loaded.
      if (x.by && !storedIds.has(x.id)) continue;
      const s = storedGodown.find((y) => y.id === x.id);
      out.push(s ? keepMoney(x, s) : x);
    }
    for (const s of storedGodown) if (!out.some((x) => x.id === s.id)) out.push(structuredClone(s));
    return out;
  };
  inc.connections = mergeList(inc.connections, st.connections, (mine, theirs) => ({ ...theirs, amountPaise: mine.amountPaise, mode: mine.mode }));
  inc.refunds = mergeList(inc.refunds, st.refunds, (mine, theirs) => ({ ...theirs, amountPaise: mine.amountPaise }));
  inc.godownAt = st.godownAt;
  inc.godownBy = st.godownBy;
  return true;
}
