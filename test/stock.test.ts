import { describe, it, expect } from 'vitest';
import { Readable } from 'stream';
import { memoryStore } from '../api/_lib/store';
import { hashPin } from '../api/_lib/auth';
import { attendanceHandler } from '../api/_lib/attendance';
import { carriedStockFor, soldCenti } from '../api/_lib/staffwork';
import { carriedStock, createDay, fuelStock, setShiftReading, ensureShifts, soldByProduct } from '../apps/web/src/lib/compute';
import { sampleData } from '../apps/web/src/lib/seed';

function call(handler: (req: any, res: any) => Promise<unknown>, opts: { method?: string; url?: string; body?: unknown; token?: string } = {}): Promise<{ status: number; body: any }> {
  const req: any = Readable.from(opts.body !== undefined ? [Buffer.from(JSON.stringify(opts.body))] : []);
  req.method = opts.method ?? 'GET';
  req.url = opts.url ?? '/';
  req.headers = opts.token ? { authorization: `Bearer ${opts.token}` } : {};
  return new Promise((resolve) => {
    const res: any = { statusCode: 200, setHeader() {}, end(s: string) { resolve({ status: this.statusCode, body: JSON.parse(s) }); } };
    handler(req, res);
  });
}

/** Sample station: 19/06 with a dip, 20/06 with a tanker and sales, 21/06 open. */
function stockData() {
  const data = sampleData();
  const d19 = data.days['2026-06-19'];
  d19.stock = { opening: { petrol: 1_000_000, diesel: 2_000_000 } }; // 10,000 L petrol, 20,000 L diesel
  const d20 = createDay(data, '2026-06-20');
  data.days['2026-06-20'] = d20;
  const sheet = d20.sheets.m219;
  ensureShifts(sheet);
  const r = sheet.shifts![0].readings;
  setShiftReading(sheet, 0, 'm219-n1', 'closing', String((Number(r['m219-n1'].opening) + 123.456).toFixed(3)));
  setShiftReading(sheet, 0, 'm219-n3', 'closing', String((Number(r['m219-n3'].opening) + 50.005).toFixed(3)));
  setShiftReading(sheet, 0, 'm219-n3', 'testing', '5');
  d20.stock = { invoices: [{ id: 'i1', invoiceNo: 'IOC-881', amountPaise: 90_000_000, litres: { diesel: 900_000 } }] };
  return data;
}

describe('fuel stock', () => {
  it('opening (dip) + invoices − meter sales, carried day to day', () => {
    const data = stockData();
    const sold19 = soldByProduct(data, data.days['2026-06-19']);
    const s19 = fuelStock(data, data.days['2026-06-19']);
    expect(s19.find((l) => l.productId === 'petrol')).toMatchObject({ openingCenti: 1_000_000, setByHand: true, soldCenti: sold19.petrol, closingCenti: 1_000_000 - sold19.petrol });

    const s20 = fuelStock(data, data.days['2026-06-20']);
    const petrol = s20.find((l) => l.productId === 'petrol')!;
    const diesel = s20.find((l) => l.productId === 'diesel')!;
    expect(petrol.openingCenti).toBe(1_000_000 - sold19.petrol);
    expect(petrol.soldCenti).toBe(12346); // 123.456 L → 123.46
    expect(diesel.receivedCenti).toBe(900_000);
    expect(diesel.soldCenti).toBe(4501); // 50.005 − 5 test L → 45.01 (test fuel goes back to the tank)
    expect(diesel.closingCenti).toBe(2_000_000 - sold19.diesel + 900_000 - 4501);
    expect(carriedStock(data, '2026-06-21')).toEqual({ petrol: petrol.closingCenti, diesel: diesel.closingCenti });
  });

  it('the server works out the same stock as the app (staff phones get it from the server)', async () => {
    const data = stockData();
    for (const d of Object.values(data.days)) expect(soldCenti(data.settings as any, d as any)).toEqual(soldByProduct(data, d));
    const store = memoryStore();
    await store.apply({ settings: data.settings as any, days: Object.values(data.days) as any });
    expect(await carriedStockFor(store, data.settings as any, '2026-06-21')).toEqual(carriedStock(data, '2026-06-21'));
    expect(await carriedStockFor(store, data.settings as any, '2026-06-20')).toEqual(carriedStock(data, '2026-06-20'));
  });

  it('staff see stock litres but not invoice amounts', async () => {
    process.env.MONGODB_URI = 'mongodb://example/fuel';
    process.env.APP_PASSWORD = 'secret-pass';
    const data = stockData();
    const store = memoryStore();
    const settings = { ...data.settings, staff: [{ id: 'st1', name: 'Ramesh', phone: '9000000001', active: true, pinHash: hashPin('st1', '1111') }] };
    await store.apply({ settings: settings as any, days: Object.values(data.days) as any });
    const att = attendanceHandler(() => store, () => new Date('2026-06-20T08:00:00Z'));
    const token = (await call(att, { method: 'POST', url: '/?action=staff-login', body: { phone: '9000000001', pin: '1111' } })).body.token;
    const v = (await call(att, { url: '/?action=petrol&date=2026-06-20', token })).body;
    expect(v.stockCarried).toEqual(carriedStock(data, '2026-06-20'));
    expect(v.day.stock.invoices[0]).toMatchObject({ litres: { diesel: 900_000 }, amountPaise: 0, invoiceNo: '' });
  });
});
