import { MongoClient, type Db } from 'mongodb';
import { mongoUri } from './env';

export type Json = Record<string, unknown>;

export interface Snapshot {
  rev: number;
  settings: Json | null;
  customers: Json[];
  receipts: Json[];
  days: Record<string, Json>;
  /** LPG business days, keyed by date. */
  lpgDays: Record<string, Json>;
  /** Wine shop days, keyed by date. */
  wineDays: Record<string, Json>;
}

export interface Patch {
  settings?: Json;
  customers?: Json[];
  receipts?: Json[];
  days?: Json[];
  deleteDays?: string[];
  lpgDays?: Json[];
  deleteLpgDays?: string[];
  wineDays?: Json[];
  deleteWineDays?: string[];
}

/** One punch in or out. The photo is stored separately (photoId). */
export interface PunchRecord {
  id: string;
  staffId: string;
  staffName: string;
  type: 'in' | 'out';
  /** Server time (ISO) – staff can't change it. */
  at: string;
  /** Phone's own clock, for reference only. */
  clientAt: string;
  lat: number;
  lng: number;
  /** GPS accuracy in metres. */
  accuracy: number;
  /** Distance from the pump in metres (null if the pump location isn't set). */
  distanceM: number | null;
  inside: boolean | null;
  photoId: string;
  device: string;
  /** Which part of the business: petrol / lpg / wine (absent on early punches = petrol). */
  business?: string;
}

/** One cleaning job by a petrol staff member, with a photo before and after. */
export interface DutyRecord {
  id: string;
  staffId: string;
  staffName: string;
  business: string;
  taskId: string;
  /** Task name when it was done (English / Bengali), so renamed tasks keep their history. */
  taskName: string;
  taskNameBn: string;
  /** Server time (ISO). */
  startedAt: string;
  beforePhotoId: string;
  finishedAt: string | null;
  afterPhotoId: string | null;
  /** Whose list the job came from: petrol staff, LPG delivery boy or godown keeper (absent on early jobs = petrol). */
  group?: string;
  /** What was done, for an "Other" job. */
  note?: string;
}

/**
 * A photo record a staff member hands in: an LPG delivery boy's oil (fuel)
 * slip with the amount, or a photo of the godown keeper's SQC / IN-OUT
 * register page.
 */
export interface StaffDoc {
  id: string;
  kind: 'oil' | 'sqc' | 'inout';
  business: string;
  /** Business day (YYYY-MM-DD). */
  date: string;
  staffId: string;
  staffName: string;
  /** Server time (ISO). */
  at: string;
  photoId: string;
  /** Oil slips only. */
  amountPaise?: number;
  vehicleNo?: string;
  note: string;
  /** Oil slip already added to the LPG day's cost (D) by the office. */
  costAddedAt?: string | null;
}

export interface DocFilter {
  kind?: StaffDoc['kind'];
  staffId?: string;
  /** Inclusive dates (YYYY-MM-DD). */
  from?: string;
  to?: string;
  limit?: number;
}

/** Cylinders on one delivery trip, per cylinder type. */
export interface TripCylinders {
  /** Full cylinders loaded on the vehicle at the godown. */
  outFull: number;
  /** Full cylinders brought back unsold. */
  inFull: number;
  /** Empty cylinders brought back from customers. */
  inEmpty: number;
}

/** One LPG delivery trip: who, which vehicle, cylinders out / in, kilometres, signature. */
export interface TripRecord {
  id: string;
  /** Business day (YYYY-MM-DD). */
  date: string;
  staffId: string;
  staffName: string;
  /** Server time the trip was started / closed (ISO). */
  startedAt: string;
  closedAt: string | null;
  vehicleNo: string;
  driverName: string;
  helperName: string;
  kmStart: number;
  kmEnd: number | null;
  cylinders: Record<string, TripCylinders>;
  /** Delivery boy's signature (photo store id) when closing. */
  signatureId: string | null;
  note: string;
  /** Last correction by the owner / manager. */
  editedBy?: string;
  editedAt?: string;
}

export interface TripFilter {
  staffId?: string;
  /** Inclusive dates (YYYY-MM-DD). */
  from?: string;
  to?: string;
  limit?: number;
}

export interface DutyFilter {
  staffId?: string;
  from?: string;
  to?: string;
  limit?: number;
}

export interface PunchFilter {
  staffId?: string;
  /** ISO time bounds, inclusive from / exclusive to. */
  from?: string;
  to?: string;
  limit?: number;
}

export interface Store {
  rev(): Promise<number>;
  snapshot(): Promise<Snapshot>;
  apply(patch: Patch): Promise<number>;
  /** Shared settings only (cheaper than a full snapshot). */
  settings(): Promise<Json | null>;
  /** Shared customer list. */
  customers(): Promise<Json[]>;
  /** One petrol day, or null. */
  day(date: string): Promise<Json | null>;
  /** Up to `limit` petrol days before `date`, newest first. */
  daysBefore(date: string, limit: number): Promise<Json[]>;
  /** One LPG day, or null. */
  lpgDay(date: string): Promise<Json | null>;
  /** Every LPG day before `date` (for the running cylinder stock), oldest first. */
  lpgDaysBefore(date: string): Promise<Json[]>;
  addPunch(rec: PunchRecord, photo: string): Promise<void>;
  /** Newest first. */
  punches(filter: PunchFilter): Promise<PunchRecord[]>;
  photo(id: string): Promise<string | null>;
  deletePunch(id: string): Promise<boolean>;
  /** Cleaning duties: start stores the before photo, finish the after photo. */
  addDuty(rec: DutyRecord, beforePhoto: string): Promise<void>;
  finishDuty(id: string, finishedAt: string, afterPhotoId: string, afterPhoto: string): Promise<boolean>;
  /** Newest first. */
  duties(filter: DutyFilter): Promise<DutyRecord[]>;
  /** Store an image (e.g. a signature) in the photo store. */
  savePhoto(id: string, data: string, at: string): Promise<void>;
  /** Insert or replace a delivery trip. */
  putTrip(rec: TripRecord): Promise<void>;
  trip(id: string): Promise<TripRecord | null>;
  /** Newest first. */
  trips(filter: TripFilter): Promise<TripRecord[]>;
  deleteTrip(id: string): Promise<boolean>;
  /** Staff photo records (oil slips, register pages). */
  addDoc(rec: StaffDoc, photo: string): Promise<void>;
  doc(id: string): Promise<StaffDoc | null>;
  /** Newest first. */
  docs(filter: DocFilter): Promise<StaffDoc[]>;
  putDoc(rec: StaffDoc): Promise<void>;
  /** Removes the record and its photo. */
  deleteDoc(id: string): Promise<boolean>;
}

/* ---------------- MongoDB implementation ---------------- */

const g = globalThis as unknown as { __fuelLedgerMongo?: Promise<MongoClient> };

function client(): Promise<MongoClient> {
  const uri = mongoUri();
  if (!uri) throw new Error('MONGODB_URI is not set');
  // Reuse the connection across warm serverless invocations.
  if (!g.__fuelLedgerMongo) {
    g.__fuelLedgerMongo = new MongoClient(uri, { maxPoolSize: 5, serverSelectionTimeoutMS: 8000 })
      .connect()
      .catch((err) => {
        g.__fuelLedgerMongo = undefined;
        throw err;
      });
  }
  return g.__fuelLedgerMongo;
}

async function db(): Promise<Db> {
  const c = await client();
  if (process.env.MONGODB_DB) return c.db(process.env.MONGODB_DB);
  // Use the database named in the URI path, else a sensible default.
  try {
    const path = new URL(mongoUri()!).pathname.replace(/^\//, '');
    if (path) return c.db();
  } catch {
    /* unparsable – fall through */
  }
  return c.db('fuel_ledger');
}

type KvDoc = { _id: string; value: unknown; updatedAt?: Date };
type DayDoc = { _id: string; value: Json; updatedAt?: Date };

export function mongoStore(): Store {
  return {
    async rev() {
      const d = await db();
      const meta = await d.collection<KvDoc>('kv').findOne({ _id: 'meta' });
      return (meta?.value as { rev?: number } | undefined)?.rev ?? 0;
    },
    async snapshot() {
      const d = await db();
      const [kv, days, lpgDays] = await Promise.all([
        d.collection<KvDoc>('kv').find({}).toArray(),
        d.collection<DayDoc>('days').find({}).toArray(),
        d.collection<DayDoc>('lpg_days').find({}).toArray(),
      ]);
      const wineDays = await d.collection<DayDoc>('wine_days').find({}).toArray();
      const get = (id: string) => kv.find((x) => x._id === id)?.value;
      const out: Snapshot = {
        rev: (get('meta') as { rev?: number } | undefined)?.rev ?? 0,
        settings: (get('settings') as Json) ?? null,
        customers: (get('customers') as Json[]) ?? [],
        receipts: (get('receipts') as Json[]) ?? [],
        days: {},
        lpgDays: {},
        wineDays: {},
      };
      for (const day of days) out.days[day._id] = day.value;
      for (const day of lpgDays) out.lpgDays[day._id] = day.value;
      for (const day of wineDays) out.wineDays[day._id] = day.value;
      return out;
    },
    async apply(patch) {
      const d = await db();
      const now = new Date();
      const kv = d.collection<KvDoc>('kv');
      const ops: Promise<unknown>[] = [];
      for (const key of ['settings', 'customers', 'receipts'] as const) {
        if (patch[key] !== undefined) ops.push(kv.updateOne({ _id: key }, { $set: { value: patch[key], updatedAt: now } }, { upsert: true }));
      }
      const writes = [
        ...(patch.days ?? []).map((day) => ({
          replaceOne: { filter: { _id: String(day.date) }, replacement: { value: day, updatedAt: now }, upsert: true },
        })),
        ...(patch.deleteDays ?? []).map((date) => ({ deleteOne: { filter: { _id: date } } })),
      ];
      if (writes.length) ops.push(d.collection<DayDoc>('days').bulkWrite(writes, { ordered: false }));
      const lpgWrites = [
        ...(patch.lpgDays ?? []).map((day) => ({
          replaceOne: { filter: { _id: String(day.date) }, replacement: { value: day, updatedAt: now }, upsert: true },
        })),
        ...(patch.deleteLpgDays ?? []).map((date) => ({ deleteOne: { filter: { _id: date } } })),
      ];
      if (lpgWrites.length) ops.push(d.collection<DayDoc>('lpg_days').bulkWrite(lpgWrites, { ordered: false }));
      const wineWrites = [
        ...(patch.wineDays ?? []).map((day) => ({
          replaceOne: { filter: { _id: String(day.date) }, replacement: { value: day, updatedAt: now }, upsert: true },
        })),
        ...(patch.deleteWineDays ?? []).map((date) => ({ deleteOne: { filter: { _id: date } } })),
      ];
      if (wineWrites.length) ops.push(d.collection<DayDoc>('wine_days').bulkWrite(wineWrites, { ordered: false }));
      await Promise.all(ops);
      const meta = await kv.findOneAndUpdate(
        { _id: 'meta' },
        { $inc: { 'value.rev': 1 }, $set: { updatedAt: now } },
        { upsert: true, returnDocument: 'after' }
      );
      return (meta?.value as { rev?: number } | undefined)?.rev ?? 1;
    },
    async settings() {
      const d = await db();
      const doc = await d.collection<KvDoc>('kv').findOne({ _id: 'settings' });
      return (doc?.value as Json) ?? null;
    },
    async customers() {
      const d = await db();
      const doc = await d.collection<KvDoc>('kv').findOne({ _id: 'customers' });
      return Array.isArray(doc?.value) ? (doc!.value as Json[]) : [];
    },
    async day(date) {
      const d = await db();
      const doc = await d.collection<DayDoc>('days').findOne({ _id: date });
      return doc?.value ?? null;
    },
    async daysBefore(date, limit) {
      const d = await db();
      const rows = await d.collection<DayDoc>('days').find({ _id: { $lt: date } }).sort({ _id: -1 }).limit(limit).toArray();
      return rows.map((r) => r.value);
    },
    async lpgDay(date) {
      const d = await db();
      const doc = await d.collection<DayDoc>('lpg_days').findOne({ _id: date });
      return doc?.value ?? null;
    },
    async lpgDaysBefore(date) {
      const d = await db();
      const rows = await d.collection<DayDoc>('lpg_days').find({ _id: { $lt: date } }).sort({ _id: 1 }).toArray();
      return rows.map((r) => r.value);
    },
    async addPunch(rec, photo) {
      const d = await db();
      await d.collection<{ _id: string; data: string; at: string }>('attendance_photos').insertOne({ _id: rec.photoId, data: photo, at: rec.at });
      await d.collection<PunchRecord & { _id: string }>('attendance').insertOne({ ...rec, _id: rec.id });
    },
    async punches(f) {
      const d = await db();
      const q: Record<string, unknown> = {};
      if (f.staffId) q.staffId = f.staffId;
      if (f.from || f.to) q.at = { ...(f.from ? { $gte: f.from } : {}), ...(f.to ? { $lt: f.to } : {}) };
      const rows = await d
        .collection<PunchRecord & { _id: string }>('attendance')
        .find(q)
        .sort({ at: -1 })
        .limit(Math.min(f.limit ?? 2000, 5000))
        .toArray();
      return rows.map(({ _id, ...r }) => ({ ...r, id: _id }));
    },
    async photo(id) {
      const d = await db();
      const doc = await d.collection<{ _id: string; data: string }>('attendance_photos').findOne({ _id: id });
      return doc?.data ?? null;
    },
    async addDuty(rec, photo) {
      const d = await db();
      await d.collection<{ _id: string; data: string; at: string }>('attendance_photos').insertOne({ _id: rec.beforePhotoId, data: photo, at: rec.startedAt });
      await d.collection<DutyRecord & { _id: string }>('duties').insertOne({ ...rec, _id: rec.id });
    },
    async finishDuty(id, finishedAt, afterPhotoId, photo) {
      const d = await db();
      const r = await d.collection<DutyRecord & { _id: string }>('duties').updateOne({ _id: id, finishedAt: null }, { $set: { finishedAt, afterPhotoId } });
      if (!r.modifiedCount) return false;
      await d.collection<{ _id: string; data: string; at: string }>('attendance_photos').insertOne({ _id: afterPhotoId, data: photo, at: finishedAt });
      return true;
    },
    async duties(f) {
      const d = await db();
      const q: Record<string, unknown> = {};
      if (f.staffId) q.staffId = f.staffId;
      if (f.from || f.to) q.startedAt = { ...(f.from ? { $gte: f.from } : {}), ...(f.to ? { $lt: f.to } : {}) };
      const rows = await d
        .collection<DutyRecord & { _id: string }>('duties')
        .find(q)
        .sort({ startedAt: -1 })
        .limit(Math.min(f.limit ?? 2000, 5000))
        .toArray();
      return rows.map(({ _id, ...r }) => ({ ...r, id: _id }));
    },
    async savePhoto(id, data, at) {
      const d = await db();
      await d.collection<{ _id: string; data: string; at: string }>('attendance_photos').replaceOne({ _id: id }, { data, at }, { upsert: true });
    },
    async putTrip(rec) {
      const d = await db();
      await d.collection<TripRecord & { _id: string }>('delivery_trips').replaceOne({ _id: rec.id }, { ...rec }, { upsert: true });
    },
    async trip(id) {
      const d = await db();
      const doc = await d.collection<TripRecord & { _id: string }>('delivery_trips').findOne({ _id: id });
      if (!doc) return null;
      const { _id, ...r } = doc;
      return { ...r, id: _id };
    },
    async trips(f) {
      const d = await db();
      const q: Record<string, unknown> = {};
      if (f.staffId) q.staffId = f.staffId;
      if (f.from || f.to) q.date = { ...(f.from ? { $gte: f.from } : {}), ...(f.to ? { $lte: f.to } : {}) };
      const rows = await d
        .collection<TripRecord & { _id: string }>('delivery_trips')
        .find(q)
        .sort({ startedAt: -1 })
        .limit(Math.min(f.limit ?? 2000, 5000))
        .toArray();
      return rows.map(({ _id, ...r }) => ({ ...r, id: _id }));
    },
    async deleteTrip(id) {
      const d = await db();
      const rec = await d.collection<TripRecord & { _id: string }>('delivery_trips').findOneAndDelete({ _id: id });
      if (!rec) return false;
      if (rec.signatureId) await d.collection<{ _id: string }>('attendance_photos').deleteOne({ _id: rec.signatureId });
      return true;
    },
    async addDoc(rec, photo) {
      const d = await db();
      await d.collection<{ _id: string; data: string; at: string }>('attendance_photos').insertOne({ _id: rec.photoId, data: photo, at: rec.at });
      await d.collection<StaffDoc & { _id: string }>('staff_docs').insertOne({ ...rec, _id: rec.id });
    },
    async doc(id) {
      const d = await db();
      const r = await d.collection<StaffDoc & { _id: string }>('staff_docs').findOne({ _id: id }, { projection: { _id: 0 } });
      return (r as StaffDoc | null) ?? null;
    },
    async docs(f) {
      const d = await db();
      const q: Record<string, unknown> = {};
      if (f.kind) q.kind = f.kind;
      if (f.staffId) q.staffId = f.staffId;
      if (f.from || f.to) q.date = { ...(f.from ? { $gte: f.from } : {}), ...(f.to ? { $lte: f.to } : {}) };
      return (await d
        .collection<StaffDoc & { _id: string }>('staff_docs')
        .find(q, { projection: { _id: 0 } })
        .sort({ at: -1 })
        .limit(f.limit ?? 500)
        .toArray()) as StaffDoc[];
    },
    async putDoc(rec) {
      const d = await db();
      await d.collection<StaffDoc & { _id: string }>('staff_docs').replaceOne({ _id: rec.id }, { ...rec }, { upsert: true });
    },
    async deleteDoc(id) {
      const d = await db();
      const rec = await d.collection<StaffDoc & { _id: string }>('staff_docs').findOneAndDelete({ _id: id });
      if (!rec) return false;
      await d.collection<{ _id: string }>('attendance_photos').deleteOne({ _id: rec.photoId });
      return true;
    },
    async deletePunch(id) {
      const d = await db();
      const rec = await d.collection<PunchRecord & { _id: string }>('attendance').findOneAndDelete({ _id: id });
      if (!rec) return false;
      await d.collection<{ _id: string }>('attendance_photos').deleteOne({ _id: rec.photoId });
      return true;
    },
  };
}

/* ---------------- In-memory implementation (tests / local) ---------------- */

export function memoryStore(): Store {
  const s: Snapshot = { rev: 0, settings: null, customers: [], receipts: [], days: {}, lpgDays: {}, wineDays: {} };
  const punchRows: PunchRecord[] = [];
  const dutyRows: DutyRecord[] = [];
  const docRows = new Map<string, StaffDoc>();
  const tripRows = new Map<string, TripRecord>();
  const photos = new Map<string, string>();
  return {
    async settings() {
      return s.settings ? structuredClone(s.settings) : null;
    },
    async customers() {
      return structuredClone(s.customers);
    },
    async day(date) {
      return s.days[date] ? structuredClone(s.days[date]) : null;
    },
    async daysBefore(date, limit) {
      return Object.keys(s.days)
        .filter((d) => d < date)
        .sort()
        .reverse()
        .slice(0, limit)
        .map((d) => structuredClone(s.days[d]));
    },
    async lpgDay(date) {
      return s.lpgDays[date] ? structuredClone(s.lpgDays[date]) : null;
    },
    async lpgDaysBefore(date) {
      return Object.keys(s.lpgDays)
        .filter((d) => d < date)
        .sort()
        .map((d) => structuredClone(s.lpgDays[d]));
    },
    async addPunch(rec, photo) {
      punchRows.push(structuredClone(rec));
      photos.set(rec.photoId, photo);
    },
    async punches(f) {
      return punchRows
        .filter((r) => (!f.staffId || r.staffId === f.staffId) && (!f.from || r.at >= f.from) && (!f.to || r.at < f.to))
        .sort((a, b) => b.at.localeCompare(a.at))
        .slice(0, f.limit ?? 2000)
        .map((r) => structuredClone(r));
    },
    async photo(id) {
      return photos.get(id) ?? null;
    },
    async addDuty(rec, photo) {
      dutyRows.push(structuredClone(rec));
      photos.set(rec.beforePhotoId, photo);
    },
    async finishDuty(id, finishedAt, afterPhotoId, photo) {
      const r = dutyRows.find((x) => x.id === id && !x.finishedAt);
      if (!r) return false;
      r.finishedAt = finishedAt;
      r.afterPhotoId = afterPhotoId;
      photos.set(afterPhotoId, photo);
      return true;
    },
    async duties(f) {
      return dutyRows
        .filter((r) => (!f.staffId || r.staffId === f.staffId) && (!f.from || r.startedAt >= f.from) && (!f.to || r.startedAt < f.to))
        .sort((a, b) => b.startedAt.localeCompare(a.startedAt))
        .slice(0, f.limit ?? 2000)
        .map((r) => structuredClone(r));
    },
    async savePhoto(id, data) {
      photos.set(id, data);
    },
    async putTrip(rec) {
      tripRows.set(rec.id, structuredClone(rec));
    },
    async trip(id) {
      const r = tripRows.get(id);
      return r ? structuredClone(r) : null;
    },
    async trips(f) {
      return [...tripRows.values()]
        .filter((r) => (!f.staffId || r.staffId === f.staffId) && (!f.from || r.date >= f.from) && (!f.to || r.date <= f.to))
        .sort((a, b) => b.startedAt.localeCompare(a.startedAt))
        .slice(0, f.limit ?? 2000)
        .map((r) => structuredClone(r));
    },
    async deleteTrip(id) {
      const r = tripRows.get(id);
      if (!r) return false;
      if (r.signatureId) photos.delete(r.signatureId);
      tripRows.delete(id);
      return true;
    },
    async addDoc(rec, photo) {
      docRows.set(rec.id, structuredClone(rec));
      photos.set(rec.photoId, photo);
    },
    async doc(id) {
      const r = docRows.get(id);
      return r ? structuredClone(r) : null;
    },
    async docs(f) {
      return [...docRows.values()]
        .filter((r) => (!f.kind || r.kind === f.kind) && (!f.staffId || r.staffId === f.staffId) && (!f.from || r.date >= f.from) && (!f.to || r.date <= f.to))
        .sort((a, b) => b.at.localeCompare(a.at))
        .slice(0, f.limit ?? 500)
        .map((r) => structuredClone(r));
    },
    async putDoc(rec) {
      docRows.set(rec.id, structuredClone(rec));
    },
    async deleteDoc(id) {
      const r = docRows.get(id);
      if (!r) return false;
      photos.delete(r.photoId);
      docRows.delete(id);
      return true;
    },
    async deletePunch(id) {
      const i = punchRows.findIndex((r) => r.id === id);
      if (i < 0) return false;
      photos.delete(punchRows[i].photoId);
      punchRows.splice(i, 1);
      return true;
    },
    async rev() {
      return s.rev;
    },
    async snapshot() {
      return structuredClone(s);
    },
    async apply(p) {
      if (p.settings !== undefined) s.settings = structuredClone(p.settings);
      if (p.customers !== undefined) s.customers = structuredClone(p.customers);
      if (p.receipts !== undefined) s.receipts = structuredClone(p.receipts);
      for (const day of p.days ?? []) s.days[String(day.date)] = structuredClone(day);
      for (const date of p.deleteDays ?? []) delete s.days[date];
      for (const day of p.lpgDays ?? []) s.lpgDays[String(day.date)] = structuredClone(day);
      for (const date of p.deleteLpgDays ?? []) delete s.lpgDays[date];
      for (const day of p.wineDays ?? []) s.wineDays[String(day.date)] = structuredClone(day);
      for (const date of p.deleteWineDays ?? []) delete s.wineDays[date];
      return ++s.rev;
    },
  };
}
