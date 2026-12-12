import { describe, it, expect, beforeEach } from 'vitest';
import { Readable } from 'stream';
import { memoryStore, type Store } from '../api/_lib/store';
import { hashPin, issueToken } from '../api/_lib/auth';
import { attendanceHandler } from '../api/_lib/attendance';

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

const photo = 'data:image/jpeg;base64,' + 'C'.repeat(400);

describe('LPG oil slips and godown register photos', () => {
  let store: Store;
  let att: ReturnType<typeof attendanceHandler>;
  const NOW = new Date('2026-12-12T06:00:00.000Z');

  beforeEach(async () => {
    process.env.MONGODB_URI = 'mongodb://example/fuel';
    process.env.APP_PASSWORD = 'secret-pass';
    store = memoryStore();
    att = attendanceHandler(() => store, () => NOW);
    await store.apply({
      settings: {
        stationName: 'Demo',
        staff: [
          { id: 'dl1', name: 'Dilip', phone: '9222222222', active: true, role: 'delivery', pinHash: hashPin('dl1', '2222') },
          { id: 'gd1', name: 'Gopal', phone: '9111111111', active: true, role: 'godown', pinHash: hashPin('gd1', '1111') },
          { id: 'st1', name: 'Ramesh', phone: '9333333333', active: true, pinHash: hashPin('st1', '3333') },
          { id: 'mg1', name: 'Mona', phone: '9444444444', active: true, role: 'manager', businesses: ['lpg'], pinHash: hashPin('mg1', '4444') },
          { id: 'mg2', name: 'Pinto', phone: '9666666666', active: true, role: 'manager', businesses: ['petrol'], pinHash: hashPin('mg2', '6666') },
        ],
      },
    });
  });

  const tokenOf = async (phone: string, pin: string, as?: string) => (await call(att, { method: 'POST', url: '/?action=staff-login', body: { phone, pin, ...(as ? { as } : {}) } })).body.token as string;
  const post = (action: string, token: string, body: unknown = {}) => call(att, { method: 'POST', url: `/?action=${action}`, token, body });

  it('delivery boy: oil amount + slip photo, date automatic; only oil slips', async () => {
    const d = await tokenOf('9222222222', '2222');
    expect((await post('doc-add', d, { kind: 'oil', date: '2026-12-12', photo })).body.error).toMatch(/oil amount/);
    expect((await post('doc-add', d, { kind: 'oil', date: '2026-12-12', amountPaise: 150000 })).body.error).toMatch(/photo/);
    expect((await post('doc-add', d, { kind: 'oil', date: '2026-12-01', amountPaise: 150000, photo })).status).toBe(400);
    expect((await post('doc-add', d, { kind: 'sqc', date: '2026-12-12', photo })).status).toBe(403);
    const r = await post('doc-add', d, { kind: 'oil', date: '2026-12-12', amountPaise: 150000, vehicleNo: 'wb 12 ab 3456', photo });
    expect(r.status).toBe(200);
    expect(r.body.doc).toMatchObject({ kind: 'oil', business: 'lpg', date: '2026-12-12', staffName: 'Dilip', at: NOW.toISOString(), amountPaise: 150000, vehicleNo: 'WB12AB3456', costAddedAt: null });
    expect(await store.photo(r.body.doc.photoId)).toBe(photo);
    const mine = await call(att, { url: '/?action=docs', token: d });
    expect(mine.body).toMatchObject({ kinds: ['oil'], docs: [{ id: r.body.doc.id }] });
  });

  it('godown keeper: SQC and IN / OUT register pages; petrol staff have none', async () => {
    const g = await tokenOf('9111111111', '1111');
    expect((await post('doc-add', g, { kind: 'oil', date: '2026-12-12', amountPaise: 100, photo })).status).toBe(403);
    expect((await post('doc-add', g, { kind: 'sqc', date: '2026-12-12', photo })).status).toBe(200);
    expect((await post('doc-add', g, { kind: 'sqc', date: '2026-12-12', photo })).status).toBe(200); // a second page
    expect((await post('doc-add', g, { kind: 'inout', date: '2026-12-11', photo })).status).toBe(200);
    expect((await call(att, { url: '/?action=docs', token: g })).body.docs).toHaveLength(3);
    const s = await tokenOf('9333333333', '3333');
    expect((await call(att, { url: '/?action=docs', token: s })).status).toBe(403);
    expect((await post('doc-add', s, { kind: 'sqc', date: '2026-12-12', photo })).status).toBe(403);
  });

  it('the office adds an oil slip to cost; then the delivery boy can no longer delete it; only the owner removes', async () => {
    const d = await tokenOf('9222222222', '2222');
    const g = await tokenOf('9111111111', '1111');
    const oil = (await post('doc-add', d, { kind: 'oil', date: '2026-12-12', amountPaise: 90000, photo })).body.doc;
    const page = (await post('doc-add', g, { kind: 'inout', date: '2026-12-12', photo })).body.doc;
    const owner = issueToken().token;
    const mona = await tokenOf('9444444444', '4444', 'manager');
    const pinto = await tokenOf('9666666666', '6666', 'manager');

    const list = await call(att, { url: '/?action=doc-list&from=2026-12-12&to=2026-12-12', token: mona });
    expect(list.body.docs.map((x: any) => x.kind).sort()).toEqual(['inout', 'oil']);
    expect((await call(att, { url: '/?action=doc-list', token: pinto })).status).toBe(403);

    // Someone else's record can't be deleted from a staff phone.
    expect((await post(`doc-delete&id=${oil.id}`, g)).status).toBe(404);
    const c = await post(`doc-cost&id=${oil.id}&added=1`, mona);
    expect(c.body.doc.costAddedAt).toBe(NOW.toISOString());
    expect((await post(`doc-delete&id=${oil.id}`, d)).body.error).toMatch(/already added/);
    expect((await post(`doc-cost&id=${page.id}&added=1`, owner)).status).toBe(404); // only oil slips go to cost
    expect((await post(`doc-cost&id=${oil.id}&added=0`, owner)).body.doc.costAddedAt).toBeNull();
    expect((await post(`doc-delete&id=${oil.id}`, d)).status).toBe(200);
    expect(await store.photo(oil.photoId)).toBeNull();

    expect((await post(`doc-remove&id=${page.id}`, mona)).status).toBe(403);
    expect((await post(`doc-remove&id=${page.id}`, owner)).status).toBe(200);
    expect((await call(att, { url: '/?action=doc-list', token: owner })).body.docs).toHaveLength(0);
  });
});

describe('petrol staff sheet: lubricants and gift soap', () => {
  let store: Store;
  let att: ReturnType<typeof attendanceHandler>;
  const NOW = new Date('2026-06-20T08:00:00Z');
  const nozzles = [{ id: 'n1', label: 'N1', productId: 'petrol', initialReading: '1000.000' }];

  beforeEach(async () => {
    process.env.MONGODB_URI = 'mongodb://example/fuel';
    process.env.APP_PASSWORD = 'secret-pass';
    store = memoryStore();
    att = attendanceHandler(() => store, () => NOW);
    await store.apply({
      settings: {
        stationName: 'Test',
        products: [{ id: 'petrol', name: 'Petrol', ratePaise: 10000 }],
        machines: [
          { id: 'm1', name: '219', active: true, attendant: '', nozzles },
          { id: 'm2', name: '285', active: true, attendant: '', nozzles: [{ id: 'n2', label: 'N2', productId: 'petrol', initialReading: '0' }] },
        ],
        pumpShop: {
          lubricants: [
            { id: 'servo', name: 'Servo 4T 1L', pricePaise: 42000, openingStock: 20, active: true },
            { id: 'gear', name: 'Gear oil', pricePaise: 30000, openingStock: 5, active: true },
          ],
          soapOpeningStock: 50,
        },
        staff: [
          { id: 'st-a', name: 'Ramesh', phone: '9000000001', active: true, pinHash: hashPin('st-a', '1111') },
          { id: 'st-b', name: 'Suresh', phone: '9000000002', active: true, pinHash: hashPin('st-b', '2222') },
        ],
      },
      days: [
        {
          date: '2026-06-19',
          rates: { petrol: 10000 },
          shopIn: { lubes: { servo: 12 }, soap: 10 },
          sheets: { m1: { machineId: 'm1', shifts: [{ id: 'old', staffId: 'st-b', attendant: 'Suresh', readings: {}, cashPaise: 0, online: [], card: [], dues: [], remark: '', lubes: [{ id: 'l0', itemId: 'servo', qty: 2, amountPaise: 84000 }], gifts: [{ id: 'g0', carNo: 'X1', oilPaise: 50000, qty: 3 }] }] } },
          closing: { denominations: {}, otherCash: [], expenses: [] },
          locked: false,
          updatedAt: '',
        },
      ],
    });
  });

  const loginAs = async (phone: string, pin: string) => (await call(att, { method: 'POST', url: '/?action=staff-login', body: { phone, pin } })).body.token as string;
  const view = (token: string) => call(att, { url: '/?action=petrol&date=2026-06-20', token });
  const save = (token: string, body: unknown) => call(att, { method: 'POST', url: '/?action=petrol-save', token, body });

  it('saves lubricant sales and soap gifts with the shift; stock is carried automatically', async () => {
    const a = await loginAs('9000000001', '1111');
    const v = await view(a);
    // servo 20 + 12 − 2 = 30, gear 5, soap 50 + 10 − 3 = 57
    expect(v.body.shopAvail).toEqual({ servo: 30, gear: 5, soap: 57 });
    expect(v.body.settings.pumpShop.lubricants).toHaveLength(2);

    const r = await save(a, {
      date: '2026-06-20',
      machineId: 'm1',
      shift: {
        id: 'sa',
        lubes: [
          { id: 'l1', itemId: 'servo', qty: 2, amountPaise: 84000 },
          { id: 'l2', itemId: 'ghost', qty: 1, amountPaise: 100 },
          { id: 'l3', itemId: 'gear', qty: 0, amountPaise: 100 },
          { id: 'l4', itemId: 'gear', qty: 1.7, amountPaise: 30000 },
        ],
        gifts: [
          { id: 'g1', carNo: 'wb-12 ab 3456', oilPaise: 100000, qty: 2 },
          { id: 'g2', carNo: '', oilPaise: 100000, qty: 1 },
        ],
      },
    });
    expect(r.status).toBe(200);
    const mine = r.body.day.sheets.m1.shifts.find((s: any) => s.id === 'sa');
    // Unknown items, zero pieces and gifts without a car number are dropped; pieces are whole.
    expect(mine.lubes).toEqual([
      { id: 'l1', itemId: 'servo', qty: 2, amountPaise: 84000 },
      { id: 'l4', itemId: 'gear', qty: 1, amountPaise: 30000 },
    ]);
    expect(mine.gifts).toEqual([{ id: 'g1', carNo: 'WB12AB3456', oilPaise: 100000, qty: 2 }]);

    // My own shift isn't taken off by the server (the phone does it) …
    expect((await view(a)).body.shopAvail).toEqual({ servo: 30, gear: 5, soap: 57 });
    // … but another worker sees it gone, and can't see my lubricant money.
    const b = await loginAs('9000000002', '2222');
    const vb = await view(b);
    expect(vb.body.shopAvail).toEqual({ servo: 28, gear: 4, soap: 55 });
    const other = vb.body.day.sheets.m1.shifts.find((s: any) => s.id === 'sa');
    expect(other.lubes).toBeUndefined();
    expect(other.gifts).toBeUndefined();
  });

  it('no lubricants or soap set up → no stock sent', async () => {
    const s = (await store.settings())!;
    await store.apply({ settings: { ...s, pumpShop: { lubricants: [], soapOpeningStock: 0 } } });
    const a = await loginAs('9000000001', '1111');
    expect((await view(a)).body.shopAvail).toBeNull();
  });

  it('staff logins cannot read the office list of oil slips / register photos', async () => {
    const a = await loginAs('9000000001', '1111');
    expect((await call(att, { url: '/?action=doc-list', token: a })).status).toBe(403);
  });
});
