import { tokenStore } from './api';
import type { DayRecord, LpgStockMove, Machine, PaymentMethod, Product, PumpShopSettings, ShiftSheet, ShiftTemplate } from './types';
import type { RoundingMode } from '@petrolpump/shared';

/** One punch as returned by the server (photo loaded separately). */
export interface Punch {
  id: string;
  staffId: string;
  staffName: string;
  type: 'in' | 'out';
  at: string;
  clientAt: string;
  lat: number;
  lng: number;
  accuracy: number;
  distanceM: number | null;
  inside: boolean | null;
  photoId: string;
  device: string;
  /** petrol / lpg / wine (absent on early punches = petrol). */
  business?: 'petrol' | 'lpg' | 'wine';
}

export interface Geofence {
  lat: number;
  lng: number;
  radiusM: number;
}

export type StaffLoginRole = 'staff' | 'manager' | 'godown' | 'delivery';

export interface StaffStatus {
  staff: { id: string; name: string; businesses: ('petrol' | 'lpg' | 'wine')[]; role?: StaffLoginRole };
  businessNames: Record<string, string>;
  stationName: string;
  last: Punch | null;
  recent: Punch[];
  geofence: Geofence | null;
  serverTime: string;
  openShiftHours: number;
}

/** What the server sends a petrol staff phone: their own shifts in full, others' readings only. */
export interface PetrolWork {
  me: { id: string; name: string };
  date: string;
  serverTime: string;
  settings: {
    stationName: string;
    products: Product[];
    machines: Machine[];
    roundingMode: RoundingMode;
    tolerancePaise: number;
    paymentMethods: PaymentMethod[];
    shiftTemplates: ShiftTemplate[];
    staff: { id: string; name: string; phone: string; active: boolean }[];
    pumpShop?: PumpShopSettings;
  };
  /** Lubricant / soap pieces in stock before my own shifts of the day (null = not kept). */
  shopAvail?: Record<string, number> | null;
  customers: { id: string; name: string }[];
  day: DayRecord | null;
  /** Tank stock carried in from the day before (centilitres per product); null when the station doesn't keep stock. */
  stockCarried?: Record<string, number> | null;
  previousDays: DayRecord[];
}

export interface PetrolSaveResult {
  ok: true;
  shiftId: string;
  day: DayRecord;
  /** Due customers the server added from this save. */
  customers: { id: string; name: string }[];
  /** Typed name matched an existing customer: sent id → real id. */
  aliases: Record<string, string>;
}

/** Stock counts of one cylinder type. */
export interface CylCount {
  full: number;
  empty: number;
  defective: number;
}

/** A TV-in / new-connection or TV-out entry as the godown keeper sees it (no money). */
export interface GodownEntry {
  id: string;
  kind?: 'new' | 'tvin';
  cylinderId: string;
  qty: number;
  note: string;
  /** Godown keeper who entered it ('' = the office). */
  byName: string;
  /** Entered by this keeper (they may change it until it is priced). */
  mine: boolean;
  /** The office has put an amount on it. */
  priced: boolean;
}

/** What the server sends the LPG godown keeper: cylinder stock only. */
export interface GodownWork {
  me: { id: string; name: string };
  date: string;
  serverTime: string;
  businessName: string;
  cylinders: { id: string; name: string; nameBn: string }[];
  opening: Record<string, CylCount>;
  day: {
    date: string;
    locked: boolean;
    stock: Record<string, LpgStockMove>;
    refills: Record<string, { qty: number }>;
    connections: GodownEntry[];
    refunds: GodownEntry[];
    godownAt: string | null;
  } | null;
  /** The day's delivery trips (counts only). */
  trips?: Pick<DeliveryTrip, 'id' | 'staffName' | 'vehicleNo' | 'startedAt' | 'closedAt' | 'cylinders'>[];
}

export interface GodownSave {
  date: string;
  stock: Record<string, LpgStockMove>;
  connections: { id: string; kind: 'new' | 'tvin'; cylinderId: string; qty: number; note: string }[];
  refunds: { id: string; cylinderId: string; qty: number; note: string }[];
}

/** A cleaning job at the petrol pump (see api/_lib/duties.ts). */
export interface DutyTask {
  id: string;
  name: string;
  nameBn: string;
}

export interface DutyRecord {
  id: string;
  staffId: string;
  staffName: string;
  business: string;
  taskId: string;
  taskName: string;
  taskNameBn: string;
  startedAt: string;
  beforePhotoId: string;
  finishedAt: string | null;
  afterPhotoId: string | null;
  /** petrol | delivery | godown (absent on early jobs = petrol). */
  group?: 'petrol' | 'delivery' | 'godown';
  note?: string;
}

/** LPG staff photo records: the delivery boy's oil slip, the godown keeper's SQC / IN-OUT register page. */
export interface StaffDoc {
  id: string;
  kind: 'oil' | 'sqc' | 'inout';
  business: string;
  date: string;
  staffId: string;
  staffName: string;
  at: string;
  photoId: string;
  amountPaise?: number;
  vehicleNo?: string;
  note: string;
  costAddedAt?: string | null;
}

/** Cylinders of one type on a delivery trip. */
export interface TripCylinders {
  outFull: number;
  inFull: number;
  inEmpty: number;
}

/** One LPG delivery trip (see api/_lib/trips.ts). */
export interface DeliveryTrip {
  id: string;
  date: string;
  staffId: string;
  staffName: string;
  startedAt: string;
  closedAt: string | null;
  vehicleNo: string;
  driverName: string;
  helperName: string;
  kmStart: number;
  kmEnd: number | null;
  cylinders: Record<string, TripCylinders>;
  signatureId: string | null;
  note: string;
  editedBy?: string;
  editedAt?: string;
}

export interface TripsWork {
  me: { id: string; name: string };
  serverTime: string;
  cylinders: { id: string; name: string; nameBn: string }[];
  trips: DeliveryTrip[];
  suggest: { vehicles: string[]; drivers: string[]; helpers: string[]; lastKm: Record<string, number> };
}

export type TripInput = { date?: string; vehicleNo?: string; driverName?: string; helperName?: string; kmStart?: number; kmEnd?: number | null; cylinders?: Record<string, Partial<TripCylinders>>; note?: string };

/** Totals of a trip: sale = out full − in full. */
export function tripTotals(t: Pick<DeliveryTrip, 'cylinders' | 'kmStart' | 'kmEnd'>) {
  let outFull = 0;
  let inFull = 0;
  let inEmpty = 0;
  for (const c of Object.values(t.cylinders ?? {})) {
    outFull += c.outFull ?? 0;
    inFull += c.inFull ?? 0;
    inEmpty += c.inEmpty ?? 0;
  }
  return { outFull, inFull, inEmpty, sold: outFull - inFull, distance: t.kmEnd === null || t.kmEnd === undefined ? null : t.kmEnd - t.kmStart };
}

export class AttendanceError extends Error {
  constructor(public status: number, message: string) {
    super(message);
  }
}

const STAFF_TOKEN = 'fuel-ledger:staff-token';
const STAFF_NAME = 'fuel-ledger:staff-name';

/** Staff login is kept apart from the owner login on the same device. */
export const staffSession = {
  get(): { token: string; name: string } | null {
    try {
      const token = localStorage.getItem(STAFF_TOKEN);
      return token ? { token, name: localStorage.getItem(STAFF_NAME) ?? '' } : null;
    } catch {
      return null;
    }
  },
  set(token: string | null, name = '') {
    try {
      if (token) {
        localStorage.setItem(STAFF_TOKEN, token);
        localStorage.setItem(STAFF_NAME, name);
      } else {
        localStorage.removeItem(STAFF_TOKEN);
        localStorage.removeItem(STAFF_NAME);
      }
    } catch {
      /* ignore */
    }
  },
};

async function call<T>(action: string, opts: { token?: string | null; method?: string; body?: unknown; query?: Record<string, string> } = {}): Promise<T> {
  const qs = new URLSearchParams({ action, ...(opts.query ?? {}) }).toString();
  let res: Response;
  try {
    res = await fetch(`/api/attendance?${qs}`, {
      method: opts.method ?? 'GET',
      headers: { 'Content-Type': 'application/json', ...(opts.token ? { Authorization: `Bearer ${opts.token}` } : {}) },
      body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
    });
  } catch {
    throw new AttendanceError(0, 'offline');
  }
  const json = res.headers.get('content-type')?.includes('application/json') ? await res.json() : null;
  if (!res.ok || !json) throw new AttendanceError(res.ok ? 404 : res.status, (json as { error?: string } | null)?.error ?? res.statusText);
  return json as T;
}

export const attendanceApi = {
  staffLogin: (phone: string, pin: string, as?: 'godown' | 'delivery') =>
    call<{ token: string; staff: { id: string; name: string; businesses: string[]; role?: StaffLoginRole } }>('staff-login', { method: 'POST', body: { phone, pin, ...(as ? { as } : {}) } }),
  managerLogin: (phone: string, pin: string) => call<{ token: string; role: 'manager'; staff: { id: string; name: string } }>('staff-login', { method: 'POST', body: { phone, pin, as: 'manager' } }),
  status: (token: string) => call<StaffStatus>('status', { token }),
  punch: (token: string, body: { type: 'in' | 'out'; photo: string; lat: number; lng: number; accuracy: number; business: 'petrol' | 'lpg' | 'wine' }) =>
    call<{ ok: true; punch: Punch }>('punch', { token, method: 'POST', body: { ...body, clientAt: new Date().toString(), device: navigator.userAgent } }),
  petrol: (token: string, date: string) => call<PetrolWork>('petrol', { token, query: { date } }),
  petrolSave: (token: string, body: { date: string; machineId: string; shift: Partial<ShiftSheet>; newCustomers?: { id: string; name: string }[]; submit?: boolean }) =>
    call<PetrolSaveResult>('petrol-save', { token, method: 'POST', body }),
  lpg: (token: string, date: string) => call<GodownWork>('lpg', { token, query: { date } }),
  lpgSave: (token: string, body: GodownSave) => call<{ ok: true; day: GodownWork['day'] }>('lpg-save', { token, method: 'POST', body }),
  duties: (token: string) => call<{ tasks: DutyTask[]; duties: DutyRecord[]; serverTime: string }>('duties', { token }),
  dutyStart: (token: string, taskId: string, photo: string, note?: string) => call<{ ok: true; duty: DutyRecord }>('duty-start', { token, method: 'POST', body: { taskId, photo, ...(note ? { note } : {}) } }),
  docs: (token: string) => call<{ kinds: StaffDoc['kind'][]; docs: StaffDoc[] }>('docs', { token }),
  docAdd: (token: string, body: { kind: StaffDoc['kind']; date: string; photo: string; amountPaise?: number; vehicleNo?: string; note?: string }) => call<{ ok: true; doc: StaffDoc }>('doc-add', { token, method: 'POST', body }),
  docDelete: (token: string, id: string) => call<{ ok: true }>('doc-delete', { token, method: 'POST', query: { id } }),
  dutyFinish: (token: string, id: string, photo: string) => call<{ ok: true; duty: DutyRecord }>('duty-finish', { token, method: 'POST', body: { id, photo } }),
  trips: (token: string) => call<TripsWork>('trips', { token }),
  tripStart: (token: string, body: TripInput) => call<{ ok: true; trip: DeliveryTrip }>('trip-start', { token, method: 'POST', body }),
  tripUpdate: (token: string, id: string, body: TripInput) => call<{ ok: true; trip: DeliveryTrip }>('trip-update', { token, method: 'POST', body: { ...body, id } }),
  tripClose: (token: string, id: string, body: { cylinders: Record<string, Partial<TripCylinders>>; kmEnd: number; signature: string; note?: string }) =>
    call<{ ok: true; trip: DeliveryTrip }>('trip-close', { token, method: 'POST', body: { ...body, id } }),
  // Owner
  tripList: (from: string, to: string) => call<{ trips: DeliveryTrip[] }>('trip-list', { token: tokenStore.get(), query: { from, to } }),
  tripEdit: (id: string, body: TripInput) => call<{ ok: true; trip: DeliveryTrip }>('trip-edit', { token: tokenStore.get(), method: 'POST', body: { ...body, id } }),
  tripDelete: (id: string) => call<{ ok: true }>('trip-delete', { token: tokenStore.get(), method: 'POST', query: { id } }),
  dutyList: (from: string, to: string, business: 'petrol' | 'lpg' = 'petrol') =>
    call<{ duties: DutyRecord[]; tasks: DutyTask[]; groups: Record<string, DutyTask[]> }>('duty-list', { token: tokenStore.get(), query: { from, to, business } }),
  docList: (from: string, to: string) => call<{ docs: StaffDoc[] }>('doc-list', { token: tokenStore.get(), query: { from, to } }),
  docCost: (id: string, added: boolean) => call<{ ok: true; doc: StaffDoc }>('doc-cost', { token: tokenStore.get(), method: 'POST', query: { id, added: added ? '1' : '0' } }),
  docRemove: (id: string) => call<{ ok: true }>('doc-remove', { token: tokenStore.get(), method: 'POST', query: { id } }),
  list: (from: string, to: string) => call<{ punches: Punch[]; openShiftHours: number }>('list', { token: tokenStore.get(), query: { from, to } }),
  photo: (id: string) => call<{ data: string }>('photo', { token: tokenStore.get(), query: { id } }),
  remove: (id: string) => call<{ ok: true }>('delete', { token: tokenStore.get(), method: 'POST', query: { id } }),
};

/** Same scheme the server checks: sha256("fuel-ledger:<staffId>:<pin>"). */
export async function hashPin(staffId: string, pin: string): Promise<string> {
  const bytes = new TextEncoder().encode(`fuel-ledger:${staffId}:${pin}`);
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

/** Metres between two points (same formula as the server). */
export function distanceM(a: { lat: number; lng: number }, b: { lat: number; lng: number }): number {
  const R = 6371000;
  const r = (x: number) => (x * Math.PI) / 180;
  const h = Math.sin(r(b.lat - a.lat) / 2) ** 2 + Math.cos(r(a.lat)) * Math.cos(r(b.lat)) * Math.sin(r(b.lng - a.lng) / 2) ** 2;
  return Math.round(2 * R * Math.asin(Math.sqrt(h)));
}

export const mapLink = (lat: number, lng: number) => `https://www.google.com/maps?q=${lat},${lng}`;

export function fmtDistance(m: number): string {
  return m >= 1000 ? `${(m / 1000).toFixed(1)} km` : `${m} m`;
}

export interface Session {
  staffId: string;
  staffName: string;
  in: Punch | null;
  out: Punch | null;
  /** Worked minutes (complete sessions only). */
  minutes: number | null;
  /** Punched in long ago with no punch out. */
  missingOut: boolean;
  /** Punched in and still working. */
  open: boolean;
}

/** Pair punches into in → out sessions per staff (input in any order). */
export function toSessions(punches: Punch[], openShiftHours: number, nowMs = Date.now()): Session[] {
  const byStaff = new Map<string, Punch[]>();
  for (const p of punches) byStaff.set(p.staffId, [...(byStaff.get(p.staffId) ?? []), p]);
  const out: Session[] = [];
  for (const list of byStaff.values()) {
    list.sort((a, b) => a.at.localeCompare(b.at));
    let cur: Session | null = null;
    for (const p of list) {
      if (p.type === 'in') {
        if (cur) out.push(closeOpen(cur, openShiftHours, nowMs));
        cur = { staffId: p.staffId, staffName: p.staffName, in: p, out: null, minutes: null, missingOut: false, open: false };
      } else if (cur && cur.in) {
        cur.out = p;
        cur.minutes = Math.round((new Date(p.at).getTime() - new Date(cur.in.at).getTime()) / 60000);
        out.push(cur);
        cur = null;
      } else {
        // Punch out whose punch in is outside the period.
        out.push({ staffId: p.staffId, staffName: p.staffName, in: null, out: p, minutes: null, missingOut: false, open: false });
      }
    }
    if (cur) out.push(closeOpen(cur, openShiftHours, nowMs));
  }
  return out.sort((a, b) => ((b.in ?? b.out)!.at).localeCompare((a.in ?? a.out)!.at));
}

function closeOpen(s: Session, openShiftHours: number, nowMs: number): Session {
  const age = nowMs - new Date(s.in!.at).getTime();
  return { ...s, open: age < openShiftHours * 3600_000, missingOut: age >= openShiftHours * 3600_000 };
}

export function fmtMinutes(min: number): string {
  const h = Math.floor(min / 60);
  const m = min % 60;
  return `${h}h ${String(m).padStart(2, '0')}m`;
}
