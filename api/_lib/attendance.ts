import { randomUUID } from 'crypto';
import { hashPin, issueManagerToken, issueStaffToken, readToken } from './auth';
import { ledgerAccess } from './access';
import { missingEnv } from './env';
import { bearer, queryParam, readJson, send, type Req, type Res } from './http';
import type { DutyRecord, Json, PunchRecord, Store } from './store';
import { DUTY_GROUPS, dutyGroupOf, dutyTasks, groupBusiness, OTHER_TASK } from './duties';
import { docAdd, docDeleteOwn, docMarkCost, docsView, type DocAddBody } from './staffdocs';
import { tripClose, tripEdit, tripStart, tripUpdate, tripsForDay, tripsView, type TripCloseBody, type TripEditBody, type TripStartBody } from './trips';
import { WorkError, petrolSave, petrolView, type SaveBody } from './staffwork';
import { lpgSave, lpgView, type GodownSaveBody } from './lpgwork';

interface StaffRow {
  id: string;
  name: string;
  phone: string;
  active: boolean;
  pinHash?: string;
  businesses?: string[];
  role?: string;
}

export const BUSINESSES = ['petrol', 'lpg', 'wine'] as const;

/** staff (default), manager, godown (LPG godown keeper) or delivery (LPG delivery boy). */
export const STAFF_ROLES = ['staff', 'manager', 'godown', 'delivery'] as const;
export function staffRole(s: { role?: string }): (typeof STAFF_ROLES)[number] {
  return (STAFF_ROLES as readonly string[]).includes(s.role ?? '') ? (s.role as (typeof STAFF_ROLES)[number]) : 'staff';
}

/** Parts a staff member works in (older records = petrol only). Godown keepers and delivery boys are LPG only. */
export function staffBusinesses(s: Pick<StaffRow, 'businesses' | 'role'>): string[] {
  const role = staffRole(s);
  if (role === 'godown' || role === 'delivery') return ['lpg'];
  const b = (s.businesses ?? []).filter((x) => (BUSINESSES as readonly string[]).includes(x));
  return b.length ? b : ['petrol'];
}

/** Display names of the three parts, from shared settings. */
function businessNames(settings: Json | null): Record<string, string> {
  const lpg = settings?.lpg as { businessName?: string } | undefined;
  const wine = settings?.wine as { shopName?: string } | undefined;
  return { petrol: String(settings?.stationName ?? 'Petrol pump'), lpg: lpg?.businessName || 'LPG', wine: wine?.shopName || 'Wine shop' };
}
interface Geofence {
  lat: number;
  lng: number;
  radiusM: number;
}

/** A punch-in older than this without a punch-out counts as forgotten. */
export const OPEN_SHIFT_HOURS = 16;
/** ~300 KB of base64 is plenty for a 480 px JPEG selfie. */
const MAX_PHOTO = 400_000;
const isJpeg = (v: unknown): v is string => typeof v === 'string' && /^data:image\/jpeg;base64,[A-Za-z0-9+/=]+$/.test(v) && v.length <= MAX_PHOTO;

const last10 = (phone: string) => phone.replace(/\D/g, '').slice(-10);

function staffList(settings: Json | null): StaffRow[] {
  const list = (settings?.staff as StaffRow[] | undefined) ?? [];
  return Array.isArray(list) ? list : [];
}

function geofence(settings: Json | null): Geofence | null {
  const g = (settings?.attendance as { lat?: number; lng?: number; radiusM?: number } | undefined) ?? undefined;
  if (!g || typeof g.lat !== 'number' || typeof g.lng !== 'number' || (!g.lat && !g.lng)) return null;
  return { lat: g.lat, lng: g.lng, radiusM: typeof g.radiusM === 'number' && g.radiusM > 0 ? g.radiusM : 200 };
}

/** Great-circle distance in metres. */
export function distanceM(a: { lat: number; lng: number }, b: { lat: number; lng: number }): number {
  const R = 6371000;
  const toRad = (x: number) => (x * Math.PI) / 180;
  const dLat = toRad(b.lat - a.lat);
  const dLng = toRad(b.lng - a.lng);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(toRad(a.lat)) * Math.cos(toRad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return Math.round(2 * R * Math.asin(Math.sqrt(h)));
}

const fail = (res: Res, status: number, error: string) => send(res, status, { error });

/**
 * /api/attendance?action=…
 *   staff-login (POST, public)  {phone, pin, as?: 'manager' | 'godown' | 'delivery'} → staff token, or a manager token
 *   status      (GET, staff)    → staff, last punch, recent punches, pump location
 *   punch       (POST, staff)   {type, photo, lat, lng, accuracy, clientAt}
 *   list        (GET, owner)    ?from&to → punches (no photos)
 *   photo       (GET, owner)    ?id → {data}
 *   delete      (POST, owner)   ?id
 *   petrol      (GET, staff)    ?date → meter sheet with only the staff member's own money
 *   petrol-save (POST, staff)   {date, machineId, shift, newCustomers?, submit?}
 *   lpg         (GET, godown)   ?date → cylinder stock, TV in / TV out counts (no money)
 *   lpg-save    (POST, godown)  {date, stock?, connections?, refunds?}
 *   duties      (GET, staff)    → cleaning task list + the staff member's recent duties
 *   duty-start  (POST, staff)   {taskId, photo} → before photo
 *   duty-finish (POST, staff)   {id, photo} → after photo
 *   duty-list   (GET, owner / manager) ?from&to&business=petrol|lpg → everyone's jobs (no photos)
 *   docs        (GET, delivery / godown) → own oil slips / register photos of the last days
 *   doc-add     (POST, delivery: kind oil {amountPaise, vehicleNo}; godown: kind sqc | inout) {date, photo, note}
 *   doc-delete  (POST, the same staff) ?id – today / yesterday, not yet used by the office
 *   doc-list    (GET, owner / LPG manager) ?from&to → oil slips and register photos
 *   doc-cost    (POST, owner / LPG manager) ?id&added=1|0 – oil slip added to cost (D)
 *   doc-remove  (POST, owner) ?id
 *   trips       (GET, delivery) → own recent trips, cylinder list, vehicle / name suggestions
 *   trip-start  (POST, delivery) {date, vehicleNo, driverName, helperName, kmStart, cylinders: {id: {outFull}}}
 *   trip-update (POST, delivery) {id, …same} – only while the trip is open
 *   trip-close  (POST, delivery) {id, cylinders: {id: {inFull, inEmpty}}, kmEnd, signature}
 *   trip-list   (GET, owner / LPG manager) ?from&to (dates) → trips
 *   trip-edit   (POST, owner / LPG manager) {id, …} – correct a trip
 *   trip-delete (POST, owner) ?id
 */
export function attendanceHandler(getStore: () => Store, now: () => Date = () => new Date()) {
  return async function attendance(req: Req, res: Res) {
    const missing = missingEnv();
    if (missing.length) return fail(res, 503, `Server not configured: set ${missing.join(', ')}`);
    const action = queryParam(req, 'action') ?? '';
    const store = getStore();

    try {
      /* ---------- staff login (no token yet) ---------- */
      if (action === 'staff-login') {
        if (req.method !== 'POST') return fail(res, 405, 'Method not allowed');
        const body = ((await readJson(req)) ?? {}) as { phone?: string; pin?: string; as?: string };
        const phone = last10(String(body.phone ?? ''));
        const pin = String(body.pin ?? '');
        const staff = staffList(await store.settings()).find((s) => s.active !== false && s.pinHash && last10(s.phone ?? '') === phone && phone.length === 10);
        if (!staff || !/^\d{4,6}$/.test(pin) || hashPin(staff.id, pin) !== staff.pinHash) {
          await new Promise((r) => setTimeout(r, 700)); // slow down guessing
          return fail(res, 401, 'Wrong mobile number or PIN');
        }
        const role = staffRole(staff);
        if (body.as === 'manager') {
          if (role !== 'manager') return fail(res, 403, 'This login is not a manager – use the Staff tab');
          return send(res, 200, { ...issueManagerToken(staff.id, staff.pinHash!), role: 'manager', staff: { id: staff.id, name: staff.name } });
        }
        if (body.as === 'godown' && role !== 'godown') return fail(res, 403, 'This login is not a godown keeper – use the Staff tab');
        if (body.as === 'delivery' && role !== 'delivery') return fail(res, 403, 'This login is not a delivery boy – use the Staff tab');
        return send(res, 200, { ...issueStaffToken(staff.id, staff.pinHash!), staff: { id: staff.id, name: staff.name, businesses: staffBusinesses(staff), role } });
      }

      const token = readToken(bearer(req));
      if (!token) return fail(res, 401, 'Login required');

      /* ---------- staff actions ---------- */
      if (['status', 'punch', 'petrol', 'petrol-save', 'lpg', 'lpg-save', 'duties', 'duty-start', 'duty-finish', 'trips', 'trip-start', 'trip-update', 'trip-close', 'docs', 'doc-add', 'doc-delete'].includes(action)) {
        if (token.role !== 'staff') return fail(res, 403, 'Staff login required');
        const settings = await store.settings();
        const staff = staffList(settings).find((s) => s.id === token.sid);
        // Deactivated or PIN changed → signed out.
        if (!staff || staff.active === false || !staff.pinHash || staff.pinHash.slice(0, 12) !== token.ph) return fail(res, 401, 'Login required');
        const fence = geofence(settings);

        /* LPG godown: cylinder stock and TV in / TV out, for the godown keeper only. */
        if (action === 'lpg' || action === 'lpg-save') {
          if (staffRole(staff) !== 'godown') return fail(res, 403, 'Only the godown keeper can fill the cylinder stock');
          const me = { id: staff.id, name: staff.name };
          try {
            if (action === 'lpg') {
              const date = queryParam(req, 'date') ?? '';
              const view = await lpgView(store, me, date, now());
              return send(res, 200, { ...view, trips: await tripsForDay(store, date) });
            }
            if (req.method !== 'POST') return fail(res, 405, 'Method not allowed');
            return send(res, 200, await lpgSave(store, me, ((await readJson(req)) ?? {}) as GodownSaveBody, now()));
          } catch (e) {
            if (e instanceof WorkError) return fail(res, e.status, e.message);
            throw e;
          }
        }

        /* LPG delivery trips: the delivery boy's own register. */
        if (action === 'trips' || action === 'trip-start' || action === 'trip-update' || action === 'trip-close') {
          if (staffRole(staff) !== 'delivery') return fail(res, 403, 'Only delivery boys keep delivery trips');
          const me = { id: staff.id, name: staff.name };
          try {
            if (action === 'trips') return send(res, 200, await tripsView(store, me, now()));
            if (req.method !== 'POST') return fail(res, 405, 'Method not allowed');
            const body = ((await readJson(req)) ?? {}) as TripStartBody & TripCloseBody & { id?: string };
            if (action === 'trip-start') return send(res, 200, await tripStart(store, me, body, now()));
            if (action === 'trip-update') return send(res, 200, await tripUpdate(store, me, body));
            return send(res, 200, await tripClose(store, me, body, now(), MAX_PHOTO));
          } catch (e) {
            if (e instanceof WorkError) return fail(res, e.status, e.message);
            throw e;
          }
        }

        /* LPG photo records: delivery boy's oil slips, godown keeper's register pages. */
        if (action === 'docs' || action === 'doc-add' || action === 'doc-delete') {
          const me = { id: staff.id, name: staff.name, role: staffRole(staff) };
          try {
            if (action === 'docs') {
              if (me.role !== 'delivery' && me.role !== 'godown') return fail(res, 403, 'Not allowed for your login');
              return send(res, 200, await docsView(store, me, now()));
            }
            if (req.method !== 'POST') return fail(res, 405, 'Method not allowed');
            if (action === 'doc-delete') return send(res, 200, await docDeleteOwn(store, me, queryParam(req, 'id') ?? '', now()));
            return send(res, 200, await docAdd(store, me, ((await readJson(req)) ?? {}) as DocAddBody, now(), isJpeg));
          } catch (e) {
            if (e instanceof WorkError) return fail(res, e.status, e.message);
            throw e;
          }
        }

        /* Activities with a photo before and after: petrol staff's cleaning, the delivery boy's vehicle, the godown keeper's checks. */
        if (action === 'duties' || action === 'duty-start' || action === 'duty-finish') {
          const group = dutyGroupOf(staffRole(staff), staffBusinesses(staff));
          if (!group) return fail(res, 403, 'You are not set up to work at the petrol pump');
          const tasks = dutyTasks(settings, group);
          if (action === 'duties') {
            const recent = await store.duties({ staffId: staff.id, from: new Date(now().getTime() - 3 * 86400_000).toISOString(), limit: 60 });
            return send(res, 200, { tasks, duties: recent, serverTime: now().toISOString() });
          }
          if (req.method !== 'POST') return fail(res, 405, 'Method not allowed');
          const b = ((await readJson(req)) ?? {}) as { taskId?: string; id?: string; photo?: string; note?: string };
          if (typeof b.photo !== 'string' || !/^data:image\/jpeg;base64,[A-Za-z0-9+/=]+$/.test(b.photo) || b.photo.length > MAX_PHOTO) return fail(res, 400, 'A photo is required');
          const at = now().toISOString();
          if (action === 'duty-start') {
            const task = tasks.find((x) => x.id === b.taskId);
            if (!task) return fail(res, 400, 'Pick a job from the list');
            // "Other": what was done is typed in, and becomes the job's name.
            const note = typeof b.note === 'string' ? b.note.trim().replace(/\s+/g, ' ').slice(0, 100) : '';
            if (task.id === OTHER_TASK.id && note.length < 2) return fail(res, 400, 'Write what you are doing');
            const named = task.id === OTHER_TASK.id ? { taskName: note, taskNameBn: note, note } : { taskName: task.name, taskNameBn: task.nameBn };
            const rec: DutyRecord = { id: randomUUID(), staffId: staff.id, staffName: staff.name, business: groupBusiness(group), group, taskId: task.id, ...named, startedAt: at, beforePhotoId: randomUUID(), finishedAt: null, afterPhotoId: null };
            await store.addDuty(rec, b.photo);
            return send(res, 200, { ok: true, duty: rec });
          }
          // duty-finish: only your own job, only once.
          const mine = (await store.duties({ staffId: staff.id, from: new Date(now().getTime() - 2 * 86400_000).toISOString(), limit: 200 })).find((x) => x.id === b.id);
          if (!mine) return fail(res, 404, 'Job not found – start it again');
          if (mine.finishedAt) return fail(res, 409, 'This job is already finished');
          const afterPhotoId = randomUUID();
          if (!(await store.finishDuty(mine.id, at, afterPhotoId, b.photo))) return fail(res, 409, 'This job is already finished');
          return send(res, 200, { ok: true, duty: { ...mine, finishedAt: at, afterPhotoId } });
        }

        /* Petrol pump work: the staff member's own shift on the meter sheet. */
        if (action === 'petrol' || action === 'petrol-save') {
          if (!staffBusinesses(staff).includes('petrol')) return fail(res, 403, 'You are not set up to work at the petrol pump');
          const me = { id: staff.id, name: staff.name };
          try {
            if (action === 'petrol') return send(res, 200, await petrolView(store, me, queryParam(req, 'date') ?? '', now()));
            if (req.method !== 'POST') return fail(res, 405, 'Method not allowed');
            return send(res, 200, await petrolSave(store, me, ((await readJson(req)) ?? {}) as SaveBody, now()));
          } catch (e) {
            if (e instanceof WorkError) return fail(res, e.status, e.message);
            throw e;
          }
        }

        if (action === 'status') {
          const recent = await store.punches({ staffId: staff.id, limit: 20 });
          return send(res, 200, { staff: { id: staff.id, name: staff.name, businesses: staffBusinesses(staff), role: staffRole(staff) }, businessNames: businessNames(settings), stationName: String(settings?.stationName ?? ''), last: recent[0] ?? null, recent, geofence: fence, serverTime: now().toISOString(), openShiftHours: OPEN_SHIFT_HOURS });
        }

        // punch
        if (req.method !== 'POST') return fail(res, 405, 'Method not allowed');
        const b = ((await readJson(req)) ?? {}) as Partial<{ type: string; photo: string; lat: number; lng: number; accuracy: number; clientAt: string; device: string; business: string }>;
        const allowed = staffBusinesses(staff);
        const business = b.business ?? allowed[0];
        if (!allowed.includes(business)) return fail(res, 403, 'You are not set up to work in this business');
        if (b.type !== 'in' && b.type !== 'out') return fail(res, 400, 'Invalid punch type');
        if (typeof b.photo !== 'string' || !/^data:image\/jpeg;base64,[A-Za-z0-9+/=]+$/.test(b.photo) || b.photo.length > MAX_PHOTO) return fail(res, 400, 'A photo is required');
        if (typeof b.lat !== 'number' || typeof b.lng !== 'number' || Math.abs(b.lat) > 90 || Math.abs(b.lng) > 180 || (b.lat === 0 && b.lng === 0)) return fail(res, 400, 'Location is required');

        const at = now();
        const last = (await store.punches({ staffId: staff.id, limit: 1 }))[0];
        const lastIsOpenIn = !!last && last.type === 'in' && at.getTime() - new Date(last.at).getTime() < OPEN_SHIFT_HOURS * 3600_000;
        if (b.type === 'in' && lastIsOpenIn) return send(res, 409, { error: 'Already punched in – punch out first', last });
        if (b.type === 'out' && (!last || last.type !== 'in')) return send(res, 409, { error: 'Punch in first', last: last ?? null });

        const dist = fence ? distanceM(fence, { lat: b.lat, lng: b.lng }) : null;
        const rec: PunchRecord = {
          id: randomUUID(),
          staffId: staff.id,
          staffName: staff.name,
          type: b.type,
          at: at.toISOString(),
          clientAt: typeof b.clientAt === 'string' ? b.clientAt.slice(0, 40) : '',
          lat: Math.round(b.lat * 1e6) / 1e6,
          lng: Math.round(b.lng * 1e6) / 1e6,
          accuracy: typeof b.accuracy === 'number' ? Math.round(b.accuracy) : -1,
          distanceM: dist,
          inside: fence && dist !== null ? dist <= fence.radiusM : null,
          photoId: randomUUID(),
          device: String(b.device ?? req.headers['user-agent'] ?? '').slice(0, 120),
          business,
        };
        await store.addPunch(rec, b.photo);
        return send(res, 200, { ok: true, punch: rec });
      }

      /* ---------- owner (and manager: viewing only) actions ---------- */
      const access = await ledgerAccess(bearer(req), store);
      if (!access) return fail(res, 403, 'Owner login required');
      // A manager sees only the parts they work in.
      const parts = access.role === 'manager' ? staffBusinesses(access.staff) : [...BUSINESSES];
      if (action === 'list') {
        const rows = await store.punches({ from: queryParam(req, 'from') || undefined, to: queryParam(req, 'to') || undefined, staffId: queryParam(req, 'staffId') || undefined });
        return send(res, 200, { punches: rows.filter((p) => parts.includes(p.business ?? 'petrol')), openShiftHours: OPEN_SHIFT_HOURS });
      }
      if (action === 'trip-list' || action === 'trip-edit' || action === 'trip-delete') {
        if (!parts.includes('lpg')) return fail(res, 403, 'LPG only');
        if (action === 'trip-list') {
          const isDate = (v: string | undefined) => !!v && /^\d{4}-\d{2}-\d{2}$/.test(v);
          const from = queryParam(req, 'from');
          const to = queryParam(req, 'to');
          return send(res, 200, { trips: await store.trips({ from: isDate(from) ? from : undefined, to: isDate(to) ? to : undefined }) });
        }
        if (req.method !== 'POST') return fail(res, 405, 'Method not allowed');
        if (action === 'trip-delete') {
          if (access.role !== 'owner') return fail(res, 403, 'Only the owner can delete trips');
          return (await store.deleteTrip(queryParam(req, 'id') ?? '')) ? send(res, 200, { ok: true }) : fail(res, 404, 'Not found');
        }
        try {
          const editor = access.role === 'manager' ? access.staff.name : 'Owner';
          return send(res, 200, await tripEdit(store, editor, ((await readJson(req)) ?? {}) as TripEditBody, now()));
        } catch (e) {
          if (e instanceof WorkError) return fail(res, e.status, e.message);
          throw e;
        }
      }
      if (action === 'duty-list') {
        // ?business=petrol (default) or lpg (delivery boys + godown keeper).
        const business = queryParam(req, 'business') === 'lpg' ? 'lpg' : 'petrol';
        if (!parts.includes(business)) return fail(res, 403, business === 'lpg' ? 'LPG only' : 'Petrol pump only');
        const rows = await store.duties({ from: queryParam(req, 'from') || undefined, to: queryParam(req, 'to') || undefined, staffId: queryParam(req, 'staffId') || undefined });
        const settings = await store.settings();
        const groups = DUTY_GROUPS.filter((g) => groupBusiness(g) === business);
        return send(res, 200, {
          duties: rows.filter((r) => (r.business ?? 'petrol') === business),
          tasks: groups.flatMap((g) => dutyTasks(settings, g).filter((x) => x.id !== OTHER_TASK.id || g === groups[groups.length - 1])),
          groups: Object.fromEntries(groups.map((g) => [g, dutyTasks(settings, g)])),
        });
      }
      if (action === 'doc-list' || action === 'doc-cost' || action === 'doc-remove') {
        if (!parts.includes('lpg')) return fail(res, 403, 'LPG only');
        if (action === 'doc-list') {
          const isDate = (v: string | undefined) => !!v && /^\d{4}-\d{2}-\d{2}$/.test(v);
          const from = queryParam(req, 'from');
          const to = queryParam(req, 'to');
          return send(res, 200, { docs: await store.docs({ from: isDate(from) ? from : undefined, to: isDate(to) ? to : undefined }) });
        }
        if (req.method !== 'POST') return fail(res, 405, 'Method not allowed');
        try {
          if (action === 'doc-cost') return send(res, 200, await docMarkCost(store, queryParam(req, 'id') ?? '', queryParam(req, 'added') !== '0', now()));
        } catch (e) {
          if (e instanceof WorkError) return fail(res, e.status, e.message);
          throw e;
        }
        if (access.role !== 'owner') return fail(res, 403, 'Only the owner can delete');
        return (await store.deleteDoc(queryParam(req, 'id') ?? '')) ? send(res, 200, { ok: true }) : fail(res, 404, 'Not found');
      }
      if (action === 'photo') {
        const data = await store.photo(queryParam(req, 'id') ?? '');
        return data ? send(res, 200, { data }) : fail(res, 404, 'Photo not found');
      }
      if (action === 'delete') {
        if (access.role !== 'owner') return fail(res, 403, 'Only the owner can delete punches');
        if (req.method !== 'POST') return fail(res, 405, 'Method not allowed');
        const ok = await store.deletePunch(queryParam(req, 'id') ?? '');
        return ok ? send(res, 200, { ok: true }) : fail(res, 404, 'Not found');
      }
      return fail(res, 400, 'Unknown action');
    } catch (e) {
      console.error('[fuel-ledger] attendance error', e);
      return fail(res, 500, 'Database error – try again');
    }
  };
}

