import { randomUUID } from 'crypto';
import type { StaffDoc, Store } from './store';
import { WorkError, dateAllowed } from './staffwork';
import { cleanVehicle } from './trips';

/*
 * Photo records handed in by LPG staff:
 *   - delivery boy: oil (fuel) purchase for the vehicle – amount + photo of the slip
 *   - godown keeper: photo of the day's SQC register page and IN / OUT register page
 * The date is the phone's business day (today, or yesterday when handing in late).
 */

export const DOC_KINDS_BY_ROLE: Record<string, StaffDoc['kind'][]> = { delivery: ['oil'], godown: ['sqc', 'inout'] };
/** ₹10 lakh – far above any fuel slip, stops typos with extra zeros. */
const MAX_AMOUNT_PAISE = 100_000_000;

export interface DocStaff {
  id: string;
  name: string;
  role: string;
}

export interface DocAddBody {
  kind?: string;
  date?: string;
  amountPaise?: number;
  vehicleNo?: string;
  note?: string;
  photo?: string;
}

const str = (v: unknown, max: number) => (typeof v === 'string' ? v.trim().replace(/\s+/g, ' ').slice(0, max) : '');

/** The staff member's own records of the last few days. */
export async function docsView(store: Store, me: DocStaff, now: Date) {
  const since = new Date(now.getTime() - 3 * 86400_000).toISOString().slice(0, 10);
  return { kinds: DOC_KINDS_BY_ROLE[me.role] ?? [], docs: await store.docs({ staffId: me.id, from: since, limit: 100 }) };
}

export async function docAdd(store: Store, me: DocStaff, body: DocAddBody, now: Date, isPhoto: (v: unknown) => v is string) {
  const kinds = DOC_KINDS_BY_ROLE[me.role] ?? [];
  const kind = body.kind as StaffDoc['kind'];
  if (!kinds.includes(kind)) throw new WorkError(403, 'Not allowed for your login');
  const date = String(body.date ?? '');
  if (!dateAllowed(date, now)) throw new WorkError(400, 'Pick today or yesterday');
  if (!isPhoto(body.photo)) throw new WorkError(400, 'A photo is required');
  const rec: StaffDoc = { id: randomUUID(), kind, business: 'lpg', date, staffId: me.id, staffName: me.name, at: now.toISOString(), photoId: randomUUID(), note: str(body.note, 200) };
  if (kind === 'oil') {
    const amt = body.amountPaise;
    if (typeof amt !== 'number' || !Number.isFinite(amt) || amt <= 0 || amt > MAX_AMOUNT_PAISE) throw new WorkError(400, 'Enter the oil amount');
    rec.amountPaise = Math.round(amt);
    rec.vehicleNo = cleanVehicle(body.vehicleNo);
    rec.costAddedAt = null;
  }
  await store.addDoc(rec, body.photo as string);
  return { ok: true as const, doc: rec };
}

/** A staff member may take back their own record while it is still today / yesterday and the office hasn't used it. */
export async function docDeleteOwn(store: Store, me: DocStaff, id: string, now: Date) {
  const d = await store.doc(id);
  if (!d || d.staffId !== me.id) throw new WorkError(404, 'Not found');
  if (!dateAllowed(d.date, now)) throw new WorkError(409, 'Too old – ask the office');
  if (d.costAddedAt) throw new WorkError(409, 'The office has already added this to the cost');
  await store.deleteDoc(id);
  return { ok: true as const };
}

/** Office: mark an oil slip as added to (or taken out of) the LPG day's cost (D). */
export async function docMarkCost(store: Store, id: string, added: boolean, now: Date) {
  const d = await store.doc(id);
  if (!d || d.kind !== 'oil') throw new WorkError(404, 'Not found');
  d.costAddedAt = added ? now.toISOString() : null;
  await store.putDoc(d);
  return { ok: true as const, doc: d };
}
