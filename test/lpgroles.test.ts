import { describe, it, expect, beforeEach } from 'vitest';
import { Readable } from 'stream';
import { dataHandler } from '../api/_lib/handlers';
import { memoryStore, type Store } from '../api/_lib/store';
import { hashPin, issueToken } from '../api/_lib/auth';
import { attendanceHandler } from '../api/_lib/attendance';
import { lpgCylinders } from '../api/_lib/lpgwork';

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

const photo = 'data:image/jpeg;base64,' + 'A'.repeat(400);
const cyl = (id: string, extra: Record<string, unknown> = {}) => ({ id, name: id, nameBn: '', refillRatePaise: 90000, active: true, openingFull: 0, openingEmpty: 0, openingDefective: 0, ...extra });
const lpgDay = (date: string, extra: Record<string, unknown> = {}) => ({
  date,
  refills: {},
  items: {},
  connections: [],
  refunds: [],
  costs: [],
  stock: {},
  currentAccountPaise: 0,
  edfsAccountPaise: 0,
  remark: '',
  locked: false,
  updatedAt: '2026-11-19T10:00:00.000Z',
  ...extra,
});

describe('LPG godown keeper, delivery boy and per-business managers', () => {
  let store: Store;
  let clock: Date;
  let att: ReturnType<typeof attendanceHandler>;
  let data: ReturnType<typeof dataHandler>;

  beforeEach(async () => {
    process.env.MONGODB_URI = 'mongodb://example/fuel';
    process.env.APP_PASSWORD = 'secret-pass';
    store = memoryStore();
    clock = new Date('2026-11-20T06:30:00.000Z');
    att = attendanceHandler(() => store, () => clock);
    data = dataHandler(() => store);
    await store.apply({
      settings: {
        stationName: 'Demo',
        products: [],
        machines: [],
        lpg: { businessName: 'Demo LPG', newConnectionRatePaise: 450000, items: [], cylinders: [cyl('dom142', { openingFull: 100, openingEmpty: 20, openingDefective: 1 }), cyl('com19', { openingFull: 10 })], version: 2 },
        staff: [
          { id: 'gd1', name: 'Gopal', phone: '9111111111', active: true, role: 'godown', businesses: ['lpg'], pinHash: hashPin('gd1', '1111') },
          { id: 'dl1', name: 'Dilip', phone: '9222222222', active: true, role: 'delivery', businesses: ['lpg'], pinHash: hashPin('dl1', '2222') },
          { id: 'st1', name: 'Ramesh', phone: '9333333333', active: true, businesses: ['petrol'], pinHash: hashPin('st1', '3333') },
          { id: 'mg1', name: 'Mona', phone: '9444444444', active: true, role: 'manager', businesses: ['lpg'], pinHash: hashPin('mg1', '4444') },
        ],
      },
      // Yesterday: 30 refills, 2 TV-in cylinders out, 1 TV return back, 50 full received, 40 empties sent.
      lpgDays: [
        lpgDay('2026-11-19', {
          refills: { dom142: { ratePaise: 90000, qty: 30, onlinePaise: 0, duePaise: 0 } },
          connections: [{ id: 'c0', kind: 'tvin', cylinderId: 'dom142', qty: 2, amountPaise: 300000, mode: 'cash', note: '' }],
          refunds: [{ id: 'r0', cylinderId: 'dom142', amountPaise: 150000, note: '' }],
          stock: { dom142: { received: 50, emptySent: 40, defectiveFound: 0, defectiveSent: 0 } },
        }),
      ],
      days: [{ date: '2026-11-20', rates: {}, sheets: {}, closing: {}, locked: false }],
    });
  });

  const login = (phone: string, pin: string, as?: string) => call(att, { method: 'POST', url: '/api/attendance?action=staff-login', body: { phone, pin, ...(as ? { as } : {}) } });
  const tokenOf = async (phone: string, pin: string, as?: string) => (await login(phone, pin, as)).body.token as string;

  it('the godown and delivery tabs only let in that role; roles are LPG only', async () => {
    const g = await login('9111111111', '1111', 'godown');
    expect(g.status).toBe(200);
    expect(g.body.staff).toMatchObject({ role: 'godown', businesses: ['lpg'] });
    expect((await login('9333333333', '3333', 'godown')).status).toBe(403);
    expect((await login('9111111111', '1111', 'delivery')).status).toBe(403);
    expect((await login('9222222222', '2222', 'delivery')).body.staff).toMatchObject({ role: 'delivery', businesses: ['lpg'] });
    // The plain Staff tab works for everyone.
    expect((await login('9222222222', '2222')).status).toBe(200);
    const status = await call(att, { url: '/api/attendance?action=status', token: g.body.token });
    expect(status.body.staff.role).toBe('godown');
  });

  it('the godown keeper sees running stock and counts but never money', async () => {
    const token = await tokenOf('9111111111', '1111', 'godown');
    const r = await call(att, { url: '/api/attendance?action=lpg&date=2026-11-20', token });
    expect(r.status).toBe(200);
    // full 100 + 50 − 30 − 2 = 118; empty 20 + 30 + 1 − 40 = 11
    expect(r.body.opening.dom142).toEqual({ full: 118, empty: 11, defective: 1 });
    expect(r.body.opening.com19).toEqual({ full: 10, empty: 0, defective: 0 });
    expect(r.body.day).toBeNull();
    const y = await call(att, { url: '/api/attendance?action=lpg&date=2026-11-19', token });
    expect(y.body.day.connections[0]).toMatchObject({ qty: 2, mine: false, priced: true });
    expect(JSON.stringify(y.body)).not.toMatch(/Paise/);
    // Too far back.
    expect((await call(att, { url: '/api/attendance?action=lpg&date=2026-11-10', token })).status).toBe(400);
  });

  it('only the godown keeper can open the stock; delivery and petrol staff cannot', async () => {
    for (const [phone, pin] of [
      ['9222222222', '2222'],
      ['9333333333', '3333'],
    ]) {
      const token = await tokenOf(phone, pin);
      expect((await call(att, { url: '/api/attendance?action=lpg&date=2026-11-20', token })).status).toBe(403);
      expect((await call(att, { method: 'POST', url: '/api/attendance?action=lpg-save', token, body: { date: '2026-11-20' } })).status).toBe(403);
    }
    // A delivery boy has no petrol shift either.
    const d = await tokenOf('9222222222', '2222');
    expect((await call(att, { url: '/api/attendance?action=petrol&date=2026-11-20', token: d })).status).toBe(403);
  });

  it('saves stock moves and TV in / TV out with cylinder counts; the office prices them later', async () => {
    const token = await tokenOf('9111111111', '1111', 'godown');
    const save = (body: Record<string, unknown>) => call(att, { method: 'POST', url: '/api/attendance?action=lpg-save', token, body: { date: '2026-11-20', ...body } });
    const r = await save({
      stock: { dom142: { received: 100, emptySent: 30, defectiveFound: 1, defectiveSent: 0 }, bogus: { received: 5 } },
      connections: [
        { id: 'g1', kind: 'tvin', cylinderId: 'dom142', qty: 3, note: 'Consumer 77' },
        { id: 'g2', kind: 'tvin', cylinderId: 'com19', qty: 0, note: 'zero is ignored' },
      ],
      refunds: [{ id: 'g3', cylinderId: 'dom142', qty: 2, note: '' }],
    });
    expect(r.status).toBe(200);
    let day = (await store.lpgDay('2026-11-20')) as any;
    expect(day.stock).toEqual({ dom142: { received: 100, emptySent: 30, defectiveFound: 1, defectiveSent: 0 } });
    expect(day.connections).toEqual([{ id: 'g1', kind: 'tvin', cylinderId: 'dom142', qty: 3, amountPaise: 0, mode: 'cash', note: 'Consumer 77', by: 'gd1', byName: 'Gopal' }]);
    expect(day.refunds).toEqual([{ id: 'g3', cylinderId: 'dom142', qty: 2, amountPaise: 0, note: '', by: 'gd1', byName: 'Gopal' }]);
    expect(day.godownBy).toBe('Gopal');
    // Default refill rows come from settings so the office sheet is complete.
    expect(day.refills.dom142).toMatchObject({ ratePaise: 90000, qty: 0 });

    // Office prices g1 and adds its own entry (with a fresh copy: same godownAt).
    const { token: owner } = issueToken();
    day.connections[0].amountPaise = 450000;
    day.connections[0].mode = 'online';
    day.connections.push({ id: 'o1', kind: 'new', cylinderId: 'dom142', qty: 1, amountPaise: 450000, mode: 'cash', note: 'office' });
    expect((await call(data, { method: 'PUT', token: owner, body: { lpgDays: [day] } })).body.merged).toBeUndefined();

    // Keeper edits the count of g1 and tries to delete it, and to change the office entry.
    await save({ connections: [{ id: 'o1', kind: 'tvin', cylinderId: 'com19', qty: 9, note: 'hijack' }], refunds: [] });
    day = (await store.lpgDay('2026-11-20')) as any;
    expect(day.connections.find((x: any) => x.id === 'o1')).toMatchObject({ kind: 'new', qty: 1, amountPaise: 450000, note: 'office' });
    // g1 was priced, so it stays; g3 had no amount, so the keeper could remove it.
    expect(day.connections.find((x: any) => x.id === 'g1')).toMatchObject({ qty: 3, amountPaise: 450000, mode: 'online' });
    expect(day.refunds).toEqual([]);

    await save({ connections: [{ id: 'g1', kind: 'tvin', cylinderId: 'dom142', qty: 4, note: 'Consumer 77' }] });
    day = (await store.lpgDay('2026-11-20')) as any;
    expect(day.connections.find((x: any) => x.id === 'g1')).toMatchObject({ qty: 4, amountPaise: 450000, mode: 'online' });
    expect(day.connections.map((x: any) => x.id)).toEqual(['g1', 'o1']);

    // Locked by the owner → no more changes.
    day.locked = true;
    await store.apply({ lpgDays: [day] });
    expect((await save({ stock: { dom142: { received: 1 } } })).status).toBe(409);
  });

  it("an owner's stale copy never wipes the godown keeper's newer save", async () => {
    const token = await tokenOf('9111111111', '1111', 'godown');
    const { token: owner } = issueToken();
    // The owner opened the day before the keeper saved.
    const stale = lpgDay('2026-11-20', { refills: { dom142: { ratePaise: 90000, qty: 12, onlinePaise: 0, duePaise: 0 } } });
    await call(att, {
      method: 'POST',
      url: '/api/attendance?action=lpg-save',
      token,
      body: { date: '2026-11-20', stock: { dom142: { received: 60, emptySent: 0, defectiveFound: 0, defectiveSent: 0 } }, connections: [{ id: 'g1', kind: 'tvin', cylinderId: 'dom142', qty: 2, note: '' }] },
    });
    const r = await call(data, { method: 'PUT', token: owner, body: { lpgDays: [stale] } });
    expect(r.body.merged).toBe(true);
    const day = (await store.lpgDay('2026-11-20')) as any;
    expect(day.refills.dom142.qty).toBe(12); // owner's part kept
    expect(day.stock.dom142.received).toBe(60); // keeper's part kept
    expect(day.connections.map((x: any) => x.id)).toEqual(['g1']);

    // With the fresh copy (same godownAt) the owner's deletion wins.
    const fresh = structuredClone(day);
    fresh.connections = [];
    expect((await call(data, { method: 'PUT', token: owner, body: { lpgDays: [fresh] } })).body.merged).toBeUndefined();
    expect(((await store.lpgDay('2026-11-20')) as any).connections).toEqual([]);
  });

  it('a manager sees and changes only the parts they work in', async () => {
    const { token } = (await login('9444444444', '4444', 'manager')).body;
    const snap = await call(data, { token });
    expect(snap.body.days).toEqual({});
    expect(Object.keys(snap.body.lpgDays)).toEqual(['2026-11-19']);
    const r = await call(data, { method: 'PUT', token, body: { days: [{ date: '2026-11-20', rates: {}, sheets: {}, closing: {}, locked: true }], lpgDays: [lpgDay('2026-11-20', { remark: 'ok' })] } });
    expect(r.body.merged).toBe(true);
    expect(((await store.day('2026-11-20')) as any).locked).toBe(false);
    expect(((await store.lpgDay('2026-11-20')) as any).remark).toBe('ok');
    // Petrol cleaning register is not theirs.
    expect((await call(att, { url: '/api/attendance?action=duty-list', token })).status).toBe(403);
  });

  it('upgrades old LPG settings: FTL 5 kg switched on, Zip lite 10 kg added', () => {
    const old = { lpg: { cylinders: [cyl('dom142'), cyl('ftl5', { active: false, name: '5 kg FTL' })] } };
    const list = lpgCylinders(old);
    expect(list.map((c) => [c.id, c.active])).toEqual([
      ['dom142', true],
      ['ftl5', true],
      ['zip10', true],
    ]);
    expect(list[1].name).toBe('FTL 5 kg');
    expect(list[2].name).toBe('Zip lite 10 kg');
    // Version 2: the owner's own choice is respected.
    expect(lpgCylinders({ lpg: { version: 2, cylinders: [cyl('ftl5', { active: false })] } }).map((c) => c.active)).toEqual([false]);
  });
});

describe('cleaning duties', () => {
  let store: Store;
  let clock: Date;
  let att: ReturnType<typeof attendanceHandler>;

  beforeEach(async () => {
    process.env.MONGODB_URI = 'mongodb://example/fuel';
    process.env.APP_PASSWORD = 'secret-pass';
    store = memoryStore();
    clock = new Date('2026-11-20T03:30:00.000Z');
    att = attendanceHandler(() => store, () => clock);
    await store.apply({
      settings: {
        stationName: 'Demo',
        staff: [
          { id: 'st1', name: 'Ramesh', phone: '9333333333', active: true, pinHash: hashPin('st1', '3333') },
          { id: 'st2', name: 'Suresh', phone: '9555555555', active: true, pinHash: hashPin('st2', '5555') },
          { id: 'gd1', name: 'Gopal', phone: '9111111111', active: true, role: 'godown', pinHash: hashPin('gd1', '1111') },
          { id: 'dl1', name: 'Dilip', phone: '9666666666', active: true, role: 'delivery', pinHash: hashPin('dl1', '6666') },
          { id: 'lp1', name: 'Lalu', phone: '9777777777', active: true, businesses: ['lpg'], pinHash: hashPin('lp1', '7777') },
        ],
      },
    });
  });

  const tokenOf = async (phone: string, pin: string) => (await call(att, { method: 'POST', url: '/api/attendance?action=staff-login', body: { phone, pin } })).body.token as string;
  const post = (action: string, token: string, body: unknown) => call(att, { method: 'POST', url: `/api/attendance?action=${action}`, token, body });

  it('before photo starts a job, after photo finishes it; the owner sees both', async () => {
    const token = await tokenOf('9333333333', '3333');
    const list = await call(att, { url: '/api/attendance?action=duties', token });
    expect(list.body.tasks.map((x: any) => x.name)).toEqual([
      'Watering the driveway',
      'Watering the garden',
      'Cleaning dirt on the driveway',
      'Dusting on the driveway',
      'Cleaning the toilet',
      'Cleaning the salesroom',
      'Cleaning the bedding',
      'Other (write what you did)',
    ]);
    expect((await post('duty-start', token, { taskId: 'nope', photo })).status).toBe(400);
    expect((await post('duty-start', token, { taskId: 'clean-toilet', photo: 'data:image/png;base64,AAA' })).status).toBe(400);
    const s = await post('duty-start', token, { taskId: 'clean-toilet', photo });
    expect(s.status).toBe(200);
    expect(s.body.duty).toMatchObject({ staffName: 'Ramesh', taskName: 'Cleaning the toilet', finishedAt: null, startedAt: clock.toISOString() });

    // Someone else can't finish Ramesh's job.
    const other = await tokenOf('9555555555', '5555');
    expect((await post('duty-finish', other, { id: s.body.duty.id, photo })).status).toBe(404);

    clock = new Date('2026-11-20T04:00:00.000Z');
    const f = await post('duty-finish', token, { id: s.body.duty.id, photo });
    expect(f.status).toBe(200);
    expect(f.body.duty.finishedAt).toBe('2026-11-20T04:00:00.000Z');
    expect((await post('duty-finish', token, { id: s.body.duty.id, photo })).status).toBe(409);

    const { token: owner } = issueToken();
    const reg = await call(att, { url: '/api/attendance?action=duty-list&from=2026-11-19T18:30:00.000Z&to=2026-11-20T18:30:00.000Z', token: owner });
    expect(reg.body.duties).toHaveLength(1);
    const d = reg.body.duties[0];
    expect((await call(att, { url: `/api/attendance?action=photo&id=${d.beforePhotoId}`, token: owner })).body.data).toBe(photo);
    expect((await call(att, { url: `/api/attendance?action=photo&id=${d.afterPhotoId}`, token: owner })).body.data).toBe(photo);
    // Staff can't read the register.
    expect((await call(att, { url: '/api/attendance?action=duty-list', token })).status).toBe(403);
  });

  it('each role has its own activity list; "Other" needs the job written; LPG jobs go to the LPG register', async () => {
    const g = await tokenOf('9111111111', '1111');
    const gl = await call(att, { url: '/api/attendance?action=duties', token: g });
    expect(gl.body.tasks.map((x: any) => x.id)).toEqual(['godown-clean', 'cyl-weight', 'oring-valve', 'other']);
    // A petrol job isn't on the godown keeper's list.
    expect((await post('duty-start', g, { taskId: 'clean-toilet', photo })).status).toBe(400);
    expect((await post('duty-start', g, { taskId: 'other', photo, note: ' ' })).body.error).toMatch(/Write what/);
    const o = await post('duty-start', g, { taskId: 'other', photo, note: 'Painted   the gate' });
    expect(o.body.duty).toMatchObject({ business: 'lpg', group: 'godown', taskId: 'other', taskName: 'Painted the gate', note: 'Painted the gate' });
    await post('duty-start', g, { taskId: 'oring-valve', photo });

    const d = await tokenOf('9666666666', '6666');
    const dl = await call(att, { url: '/api/attendance?action=duties', token: d });
    expect(dl.body.tasks.map((x: any) => x.id)).toEqual(['car-wash', 'car-clean', 'other']);
    expect((await post('duty-start', d, { taskId: 'car-wash', photo })).body.duty).toMatchObject({ business: 'lpg', group: 'delivery', taskName: 'Car washing' });
    // LPG counter staff have no activity list.
    expect((await call(att, { url: '/api/attendance?action=duties', token: await tokenOf('9777777777', '7777') })).status).toBe(403);

    const s1 = await tokenOf('9333333333', '3333');
    await post('duty-start', s1, { taskId: 'clean-toilet', photo });
    const { token: owner } = issueToken();
    const lpg = await call(att, { url: '/api/attendance?action=duty-list&business=lpg', token: owner });
    expect(lpg.body.duties.map((x: any) => x.taskName).sort()).toEqual(['Car washing', 'O-ring / valve checking', 'Painted the gate']);
    expect(lpg.body.tasks.map((x: any) => x.id)).toEqual(['car-wash', 'car-clean', 'godown-clean', 'cyl-weight', 'oring-valve', 'other']);
    expect(Object.keys(lpg.body.groups)).toEqual(['delivery', 'godown']);
    const petrol = await call(att, { url: '/api/attendance?action=duty-list', token: owner });
    expect(petrol.body.duties.map((x: any) => x.taskName)).toEqual(['Cleaning the toilet']);
  });
});
