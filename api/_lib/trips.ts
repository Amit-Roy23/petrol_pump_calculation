import { randomUUID } from 'crypto';
import type { Json, Store, TripCylinders, TripRecord } from './store';
import { WorkError, dateAllowed } from './staffwork';
import { lpgCylinders } from './lpgwork';

/*
 * LPG delivery trips – the delivery boys' register from the notebook:
 *
 *   date and time · vehicle no. · delivery boy · helper boy · type of cylinder
 *   cylinders OUT (full) · IN (full, empty) · total sale
 *   vehicle no. · kilometre start · end kilometre · driver name · signature
 *
 * A trip is started by the delivery boy when the vehicle is loaded (cylinders
 * out, km start) and closed when it comes back (full and empty cylinders in,
 * km end, signature). Sale per cylinder = out full − in full.
 *
 * Trips are a register only: the godown stock still moves through the LPG
 * sheet (refills sold, TV in / out, received from the plant), so a trip never
 * changes the stock a second time. The LPG sheet compares the two.
 */

const MAX_COUNT = 10_000;
const MAX_KM = 9_999_999;

const str = (v: unknown, max: number) => (typeof v === 'string' ? v.trim().replace(/\s+/g, ' ').slice(0, max) : '');
const count = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? Math.min(MAX_COUNT, Math.max(0, Math.floor(v))) : 0);
const km = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) && v >= 0 ? Math.min(MAX_KM, Math.round(v)) : null);
/** Vehicle numbers are kept in one form: "WB 12 AB 3456" → "WB12AB3456". */
export const cleanVehicle = (v: unknown) => str(v, 20).toUpperCase().replace(/[^A-Z0-9]/g, '');

export interface TripTotals {
  outFull: number;
  inFull: number;
  inEmpty: number;
  /** Cylinders delivered: out full − in full. */
  sold: number;
  /** Kilometres driven (null until the trip is closed). */
  distance: number | null;
}

export function tripTotals(t: Pick<TripRecord, 'cylinders' | 'kmStart' | 'kmEnd'>): TripTotals {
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

/** Keep only known cylinder types and whole, non-negative counts. */
function cleanCylinders(settings: Json | null, raw: unknown): Record<string, TripCylinders> {
  const known = new Set(lpgCylinders(settings).map((c) => c.id));
  const out: Record<string, TripCylinders> = {};
  if (raw && typeof raw === 'object') {
    for (const [id, v] of Object.entries(raw as Record<string, Partial<TripCylinders>>)) {
      if (!known.has(id) || !v || typeof v !== 'object') continue;
      const row = { outFull: count(v.outFull), inFull: count(v.inFull), inEmpty: count(v.inEmpty) };
      if (row.outFull || row.inFull || row.inEmpty) out[id] = row;
    }
  }
  return out;
}

/** Problems that stop a trip from being closed (or saved by the office). */
export function tripProblems(t: Pick<TripRecord, 'cylinders' | 'kmStart' | 'kmEnd'>, closing: boolean): string[] {
  const p: string[] = [];
  for (const [id, c] of Object.entries(t.cylinders)) if (c.inFull > c.outFull) p.push(`${id}: more full cylinders back than went out`);
  if (closing) {
    if (t.kmEnd === null) p.push('End kilometre is required');
    else if (t.kmEnd < t.kmStart) p.push('End kilometre is less than start kilometre');
  }
  return p;
}

/**
 * Every cylinder sold should bring back one empty of the same type
 * (sale = equivalent empty return). Lists the types where it doesn't, with
 * empties − sold (negative = empties short).
 */
export function emptyMismatch(t: Pick<TripRecord, 'cylinders'>): { id: string; sold: number; inEmpty: number; diff: number }[] {
  return Object.entries(t.cylinders)
    .map(([id, c]) => ({ id, sold: c.outFull - c.inFull, inEmpty: c.inEmpty, diff: c.inEmpty - (c.outFull - c.inFull) }))
    .filter((x) => x.diff !== 0);
}

export interface TripStaff {
  id: string;
  name: string;
}

export interface TripStartBody {
  date?: string;
  vehicleNo?: string;
  driverName?: string;
  helperName?: string;
  kmStart?: number;
  cylinders?: Record<string, Partial<TripCylinders>>;
  note?: string;
}

export interface TripCloseBody {
  id?: string;
  cylinders?: Record<string, Partial<TripCylinders>>;
  kmEnd?: number;
  signature?: string;
  note?: string;
}

const isJpeg = (v: unknown, max: number): v is string => typeof v === 'string' && /^data:image\/jpeg;base64,[A-Za-z0-9+/=]+$/.test(v) && v.length <= max;

/** Delivery boy's screen: their trips of the last few days, cylinder list and name / vehicle suggestions. */
export async function tripsView(store: Store, me: TripStaff, now: Date) {
  const since = new Date(now.getTime() - 3 * 86400_000).toISOString().slice(0, 10);
  const [settings, mine, recent] = await Promise.all([store.settings(), store.trips({ staffId: me.id, from: since, limit: 100 }), store.trips({ limit: 200 })]);
  const uniq = (xs: string[]) => [...new Set(xs.filter(Boolean))].slice(0, 30);
  const lastKm = new Map<string, number>();
  for (const t of recent) {
    const k = t.kmEnd ?? t.kmStart;
    if (t.vehicleNo && !lastKm.has(t.vehicleNo)) lastKm.set(t.vehicleNo, k);
  }
  return {
    me,
    serverTime: now.toISOString(),
    cylinders: lpgCylinders(settings)
      .filter((c) => c.active)
      .map((c) => ({ id: c.id, name: c.name, nameBn: c.nameBn })),
    trips: mine,
    suggest: {
      vehicles: uniq(recent.map((t) => t.vehicleNo)),
      drivers: uniq(recent.map((t) => t.driverName)),
      helpers: uniq(recent.map((t) => t.helperName)),
      /** Last kilometre reading of each vehicle, to pre-fill the next start. */
      lastKm: Object.fromEntries(lastKm),
    },
  };
}

export async function tripStart(store: Store, me: TripStaff, body: TripStartBody, now: Date) {
  const date = String(body.date ?? '');
  if (!dateAllowed(date, now)) throw new WorkError(400, 'Pick today or yesterday');
  const open = (await store.trips({ staffId: me.id, limit: 20 })).find((t) => !t.closedAt);
  if (open) throw new WorkError(409, 'Finish your open trip first');
  const settings = await store.settings();
  const vehicleNo = cleanVehicle(body.vehicleNo);
  if (!vehicleNo) throw new WorkError(400, 'Vehicle number is required');
  const kmStart = km(body.kmStart);
  if (kmStart === null) throw new WorkError(400, 'Start kilometre is required');
  const driverName = str(body.driverName, 60);
  if (!driverName) throw new WorkError(400, 'Driver name is required');
  // Only cylinders out count when starting; nothing has come back yet.
  const cylinders = cleanCylinders(settings, body.cylinders);
  for (const c of Object.values(cylinders)) {
    c.inFull = 0;
    c.inEmpty = 0;
  }
  for (const id of Object.keys(cylinders)) if (!cylinders[id].outFull) delete cylinders[id];
  if (!Object.keys(cylinders).length) throw new WorkError(400, 'Enter the full cylinders loaded');
  const rec: TripRecord = {
    id: randomUUID(),
    date,
    staffId: me.id,
    staffName: me.name,
    startedAt: now.toISOString(),
    closedAt: null,
    vehicleNo,
    driverName,
    helperName: str(body.helperName, 60),
    kmStart,
    kmEnd: null,
    cylinders,
    signatureId: null,
    note: str(body.note, 200),
  };
  await store.putTrip(rec);
  return { ok: true as const, trip: rec };
}

/** While the trip is open the delivery boy may correct the loading (vehicle, names, km start, cylinders out). */
export async function tripUpdate(store: Store, me: TripStaff, body: TripStartBody & { id?: string }) {
  const t = await store.trip(String(body.id ?? ''));
  if (!t || t.staffId !== me.id) throw new WorkError(404, 'Trip not found');
  if (t.closedAt) throw new WorkError(409, 'This trip is closed – ask the office to correct it');
  const settings = await store.settings();
  if (body.vehicleNo !== undefined) t.vehicleNo = cleanVehicle(body.vehicleNo) || t.vehicleNo;
  if (body.driverName !== undefined) t.driverName = str(body.driverName, 60) || t.driverName;
  if (body.helperName !== undefined) t.helperName = str(body.helperName, 60);
  if (body.kmStart !== undefined) t.kmStart = km(body.kmStart) ?? t.kmStart;
  if (body.note !== undefined) t.note = str(body.note, 200);
  if (body.cylinders !== undefined) {
    const next = cleanCylinders(settings, body.cylinders);
    const out: Record<string, TripCylinders> = {};
    for (const [id, c] of Object.entries(next)) if (c.outFull) out[id] = { outFull: c.outFull, inFull: 0, inEmpty: 0 };
    if (!Object.keys(out).length) throw new WorkError(400, 'Enter the full cylinders loaded');
    t.cylinders = out;
  }
  await store.putTrip(t);
  return { ok: true as const, trip: t };
}

export async function tripClose(store: Store, me: TripStaff, body: TripCloseBody, now: Date, maxPhoto: number) {
  const t = await store.trip(String(body.id ?? ''));
  if (!t || t.staffId !== me.id) throw new WorkError(404, 'Trip not found');
  if (t.closedAt) throw new WorkError(409, 'This trip is already closed');
  if (!isJpeg(body.signature, maxPhoto)) throw new WorkError(400, 'Signature is required');
  const settings = await store.settings();
  // Only the "in" counts are taken; what went out stays as loaded.
  const incoming = cleanCylinders(settings, body.cylinders);
  const cylinders: Record<string, TripCylinders> = {};
  const ids = new Set([...Object.keys(t.cylinders), ...Object.keys(incoming)]);
  for (const id of ids) {
    const row = { outFull: t.cylinders[id]?.outFull ?? 0, inFull: incoming[id]?.inFull ?? 0, inEmpty: incoming[id]?.inEmpty ?? 0 };
    if (row.outFull || row.inFull || row.inEmpty) cylinders[id] = row;
  }
  const next: TripRecord = { ...t, cylinders, kmEnd: km(body.kmEnd), note: body.note !== undefined ? str(body.note, 200) : t.note };
  const problems = tripProblems(next, true);
  if (problems.length) throw new WorkError(400, problems[0]);
  // A new connection takes a cylinder without giving an empty, a customer may give the empty later… – the reason must be written.
  if (emptyMismatch(next).length && !next.note) throw new WorkError(400, "Empty cylinders don't match the sale – write the reason");
  const at = now.toISOString();
  next.signatureId = randomUUID();
  next.closedAt = at;
  await store.savePhoto(next.signatureId, body.signature as string, at);
  await store.putTrip(next);
  return { ok: true as const, trip: next };
}

export interface TripEditBody {
  id?: string;
  date?: string;
  vehicleNo?: string;
  driverName?: string;
  helperName?: string;
  kmStart?: number;
  kmEnd?: number | null;
  cylinders?: Record<string, Partial<TripCylinders>>;
  note?: string;
}

/** Owner / manager corrects a trip (any field except who made it and the signature). */
export async function tripEdit(store: Store, editor: string, body: TripEditBody, now: Date) {
  const t = await store.trip(String(body.id ?? ''));
  if (!t) throw new WorkError(404, 'Trip not found');
  const settings = await store.settings();
  if (body.date !== undefined) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(String(body.date))) throw new WorkError(400, 'Invalid date');
    t.date = String(body.date);
  }
  if (body.vehicleNo !== undefined) t.vehicleNo = cleanVehicle(body.vehicleNo) || t.vehicleNo;
  if (body.driverName !== undefined) t.driverName = str(body.driverName, 60);
  if (body.helperName !== undefined) t.helperName = str(body.helperName, 60);
  if (body.kmStart !== undefined) t.kmStart = km(body.kmStart) ?? t.kmStart;
  if (body.kmEnd !== undefined) t.kmEnd = body.kmEnd === null ? null : km(body.kmEnd);
  if (body.note !== undefined) t.note = str(body.note, 200);
  if (body.cylinders !== undefined) t.cylinders = cleanCylinders(settings, body.cylinders);
  const problems = tripProblems(t, !!t.closedAt);
  if (problems.length) throw new WorkError(400, problems[0]);
  t.editedBy = editor.slice(0, 60);
  t.editedAt = now.toISOString();
  await store.putTrip(t);
  return { ok: true as const, trip: t };
}

/** Trip counts for the godown keeper (no money is involved in trips anyway). */
export async function tripsForDay(store: Store, date: string) {
  return (await store.trips({ from: date, to: date })).map((t) => ({ id: t.id, staffName: t.staffName, vehicleNo: t.vehicleNo, startedAt: t.startedAt, closedAt: t.closedAt, cylinders: t.cylinders }));
}
