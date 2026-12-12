import { describe, it, expect, beforeEach } from 'vitest';
import { Readable } from 'stream';
import { memoryStore, type Store } from '../api/_lib/store';
import { hashPin, issueToken } from '../api/_lib/auth';
import { attendanceHandler } from '../api/_lib/attendance';
import { tripTotals } from '../api/_lib/trips';

type Result = { status: number; body: any };

function call(handler: (req: any, res: any) => Promise<unknown>, opts: { method?: string; url?: string; body?: unknown; token?: string } = {}): Promise<Result> {
  const req: any = Readable.from(opts.body !== undefined ? [Buffer.from(JSON.stringify(opts.body))] : []);
  req.method = opts.method ?? 'GET';
  req.url = opts.url ?? '/';
  req.headers = opts.token ? { authorization: `Bearer ${opts.token}` } : {};
  return new Promise((resolve) => {
    const res: any = {
      statusCode: 200,
      setHeader() {},
      end(s: string) {
        resolve({ status: this.statusCode, body: JSON.parse(s) });
      },
    };
    handler(req, res);
  });
}

const sig = 'data:image/jpeg;base64,' + 'B'.repeat(300);
const cyl = (id: string, extra: Record<string, unknown> = {}) => ({ id, name: id, nameBn: '', refillRatePaise: 90000, active: true, openingFull: 0, openingEmpty: 0, openingDefective: 0, ...extra });

describe('LPG delivery trips (the delivery boys register)', () => {
  let store: Store;
  let clock: Date;
  let att: ReturnType<typeof attendanceHandler>;

  beforeEach(async () => {
    process.env.MONGODB_URI = 'mongodb://example/fuel';
    process.env.APP_PASSWORD = 'secret-pass';
    store = memoryStore();
    clock = new Date('2026-11-20T04:00:00.000Z');
    att = attendanceHandler(() => store, () => clock);
    await store.apply({
      settings: {
        stationName: 'Demo',
        products: [],
        machines: [],
        lpg: { businessName: 'Demo LPG', newConnectionRatePaise: 450000, items: [], cylinders: [cyl('dom142', { openingFull: 100 }), cyl('com19'), cyl('ftl5')], version: 2 },
        staff: [
          { id: 'dl1', name: 'Dilip', phone: '9222222222', active: true, role: 'delivery', businesses: ['lpg'], pinHash: hashPin('dl1', '2222') },
          { id: 'dl2', name: 'Bablu', phone: '9555555555', active: true, role: 'delivery', businesses: ['lpg'], pinHash: hashPin('dl2', '5555') },
          { id: 'gd1', name: 'Gopal', phone: '9111111111', active: true, role: 'godown', businesses: ['lpg'], pinHash: hashPin('gd1', '1111') },
          { id: 'st1', name: 'Ramesh', phone: '9333333333', active: true, businesses: ['petrol'], pinHash: hashPin('st1', '3333') },
          { id: 'mg1', name: 'Mona', phone: '9444444444', active: true, role: 'manager', businesses: ['lpg'], pinHash: hashPin('mg1', '4444') },
          { id: 'mg2', name: 'Pinto', phone: '9666666666', active: true, role: 'manager', businesses: ['petrol'], pinHash: hashPin('mg2', '6666') },
        ],
      },
      days: [{ date: '2026-11-20', rates: {}, sheets: {}, closing: {}, locked: false }],
    });
  });

  const tokenOf = async (phone: string, pin: string, as?: string) => (await call(att, { method: 'POST', url: '/api/attendance?action=staff-login', body: { phone, pin, ...(as ? { as } : {}) } })).body.token as string;
  const post = (action: string, token: string, body: unknown) => call(att, { method: 'POST', url: `/api/attendance?action=${action}`, token, body });
  const loading = { date: '2026-11-20', vehicleNo: 'wb 12 ab-3456', driverName: 'Sukumar', helperName: 'Raju', kmStart: 45210, cylinders: { dom142: { outFull: 40, inFull: 9 }, com19: { outFull: 5 }, ftl5: { outFull: 0 }, bogus: { outFull: 3 } } };

  it('start → close: time stamp, vehicle, crew, km, cylinders out / in, sale and signature', async () => {
    const d = await tokenOf('9222222222', '2222', 'delivery');
    const s = await post('trip-start', d, loading);
    expect(s.status).toBe(200);
    const trip = s.body.trip;
    expect(trip).toMatchObject({ date: '2026-11-20', staffName: 'Dilip', startedAt: clock.toISOString(), closedAt: null, vehicleNo: 'WB12AB3456', driverName: 'Sukumar', helperName: 'Raju', kmStart: 45210, kmEnd: null });
    // Only known cylinders with a count; nothing has come back yet when starting.
    expect(trip.cylinders).toEqual({ dom142: { outFull: 40, inFull: 0, inEmpty: 0 }, com19: { outFull: 5, inFull: 0, inEmpty: 0 } });

    // One open trip at a time.
    expect((await post('trip-start', d, loading)).status).toBe(409);

    // Correct the loading while on the road.
    const u = await post('trip-update', d, { id: trip.id, cylinders: { dom142: { outFull: 42 }, com19: { outFull: 5 } } });
    expect(u.body.trip.cylinders.dom142.outFull).toBe(42);

    clock = new Date('2026-11-20T09:30:00.000Z');
    const back = { id: trip.id, kmEnd: 45262, signature: sig, cylinders: { dom142: { outFull: 99, inFull: 4, inEmpty: 37 }, com19: { inFull: 1, inEmpty: 4 } } };
    // Signature and km end are required; km end can't go backwards; more full back than out is refused.
    expect((await post('trip-close', d, { ...back, signature: undefined })).status).toBe(400);
    expect((await post('trip-close', d, { ...back, kmEnd: 45000 })).body.error).toMatch(/less than start/);
    expect((await post('trip-close', d, { ...back, cylinders: { dom142: { inFull: 43 } } })).body.error).toMatch(/more full cylinders back/);

    // 14.2 kg: 38 sold but 37 empties back – the reason must be written (sale = equivalent empty return).
    expect((await post('trip-close', d, back)).body.error).toMatch(/don't match the sale/);
    const c = await post('trip-close', d, { ...back, note: '1 new connection at Kalitala' });
    expect(c.status).toBe(200);
    // What went out stays as loaded (the 99 sent with the close is ignored).
    expect(c.body.trip.cylinders).toEqual({ dom142: { outFull: 42, inFull: 4, inEmpty: 37 }, com19: { outFull: 5, inFull: 1, inEmpty: 4 } });
    expect(c.body.trip.closedAt).toBe(clock.toISOString());
    expect(tripTotals(c.body.trip)).toEqual({ outFull: 47, inFull: 5, inEmpty: 41, sold: 42, distance: 52 });
    expect(await store.photo(c.body.trip.signatureId)).toBe(sig);

    // Closed trips can't be changed by the delivery boy; a new trip can start now.
    expect((await post('trip-update', d, { id: trip.id, helperName: 'X' })).status).toBe(409);
    expect((await post('trip-close', d, back)).status).toBe(409);
    const next = await post('trip-start', d, { ...loading, kmStart: 45262 });
    expect(next.status).toBe(200);

    // The delivery boy's screen: own trips, suggestions and the vehicle's last km.
    const v = await call(att, { url: '/api/attendance?action=trips', token: d });
    expect(v.body.trips).toHaveLength(2);
    expect(v.body.suggest).toMatchObject({ vehicles: ['WB12AB3456'], drivers: ['Sukumar'], helpers: ['Raju'] });
    expect(v.body.suggest.lastKm.WB12AB3456).toBe(45262);
    expect(v.body.cylinders.map((x: { id: string }) => x.id)).toEqual(['dom142', 'com19', 'ftl5']);
  });

  it('checks the start: vehicle, driver, km start and at least one full cylinder; today or yesterday only', async () => {
    const d = await tokenOf('9222222222', '2222', 'delivery');
    expect((await post('trip-start', d, { ...loading, vehicleNo: ' - ' })).body.error).toMatch(/Vehicle/);
    expect((await post('trip-start', d, { ...loading, driverName: '' })).body.error).toMatch(/Driver/);
    expect((await post('trip-start', d, { ...loading, kmStart: undefined })).body.error).toMatch(/Start kilometre/);
    expect((await post('trip-start', d, { ...loading, cylinders: { dom142: { outFull: 0 } } })).body.error).toMatch(/full cylinders/);
    expect((await post('trip-start', d, { ...loading, date: '2026-11-10' })).status).toBe(400);
    expect((await post('trip-start', d, { ...loading, date: '2026-11-19' })).status).toBe(200);
  });

  it("a delivery boy can't touch someone else's trip; other roles have no trips", async () => {
    const d1 = await tokenOf('9222222222', '2222', 'delivery');
    const d2 = await tokenOf('9555555555', '5555', 'delivery');
    const { trip } = (await post('trip-start', d1, loading)).body;
    expect((await post('trip-update', d2, { id: trip.id, helperName: 'X' })).status).toBe(404);
    expect((await post('trip-close', d2, { id: trip.id, kmEnd: 45300, signature: sig })).status).toBe(404);
    for (const [phone, pin] of [
      ['9111111111', '1111'],
      ['9333333333', '3333'],
    ]) {
      const tk = await tokenOf(phone, pin);
      expect((await call(att, { url: '/api/attendance?action=trips', token: tk })).status).toBe(403);
      expect((await post('trip-start', tk, loading)).status).toBe(403);
    }
  });

  it('the office lists, corrects and (owner only) deletes trips; the godown keeper sees the day read-only', async () => {
    const d = await tokenOf('9222222222', '2222', 'delivery');
    const { trip } = (await post('trip-start', d, loading)).body;
    expect((await post('trip-close', d, { id: trip.id, kmEnd: 45250, signature: sig, cylinders: { dom142: { inFull: 2, inEmpty: 38 }, com19: { inEmpty: 5 } } })).status).toBe(200);

    const { token: owner } = issueToken();
    const mona = await tokenOf('9444444444', '4444', 'manager');
    const pinto = await tokenOf('9666666666', '6666', 'manager');

    const list = await call(att, { url: '/api/attendance?action=trip-list&from=2026-11-20&to=2026-11-20', token: owner });
    expect(list.body.trips).toHaveLength(1);
    expect((await call(att, { url: '/api/attendance?action=trip-list&from=2026-11-21&to=2026-11-21', token: owner })).body.trips).toHaveLength(0);
    expect((await call(att, { url: '/api/attendance?action=trip-list', token: mona })).status).toBe(200);
    // A petrol-only manager has no LPG trips.
    expect((await call(att, { url: '/api/attendance?action=trip-list', token: pinto })).status).toBe(403);
    expect((await call(att, { url: '/api/attendance?action=trip-list' })).status).toBe(401);

    // The LPG manager corrects a count; the change is signed with their name.
    const e = await post('trip-edit', mona, { id: trip.id, cylinders: { dom142: { outFull: 40, inFull: 3, inEmpty: 37 }, com19: { outFull: 5 } } });
    expect(e.status).toBe(200);
    expect(e.body.trip).toMatchObject({ editedBy: 'Mona', cylinders: { dom142: { outFull: 40, inFull: 3, inEmpty: 37 } } });
    expect((await post('trip-edit', owner, { id: trip.id, kmEnd: 100 })).body.error).toMatch(/less than start/);
    expect((await post('trip-edit', owner, { id: trip.id, cylinders: { dom142: { outFull: 1, inFull: 2 } } })).status).toBe(400);
    expect((await post('trip-edit', pinto, { id: trip.id, helperName: 'X' })).status).toBe(403);

    // The godown keeper sees the counts with the day's stock.
    const g = await tokenOf('9111111111', '1111', 'godown');
    const view = await call(att, { url: '/api/attendance?action=lpg&date=2026-11-20', token: g });
    expect(view.body.trips).toEqual([{ id: trip.id, staffName: 'Dilip', vehicleNo: 'WB12AB3456', startedAt: trip.startedAt, closedAt: expect.any(String), cylinders: e.body.trip.cylinders }]);
    // Trips never change the godown stock (sales move it through the LPG sheet).
    expect(view.body.opening.dom142.full).toBe(100);

    // Only the owner deletes, and the signature goes with the trip.
    expect((await post(`trip-delete&id=${trip.id}`, mona, {})).status).toBe(403);
    expect((await post(`trip-delete&id=${trip.id}`, owner, {})).status).toBe(200);
    expect(await store.photo(e.body.trip.signatureId)).toBeNull();
    expect((await post(`trip-delete&id=${trip.id}`, owner, {})).status).toBe(404);
  });
});
