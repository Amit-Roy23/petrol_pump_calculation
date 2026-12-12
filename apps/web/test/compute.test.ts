import { describe, it, expect } from 'vitest';
import {
  addShift,
  customerHasHistory,
  customerLedger,
  editSheetDue,
  liveCustomers,
  dayExpenseLines,
  computeDay,
  createDay,
  customerBalances,
  denominationTotal,
  ensureShifts,
  getShifts,
  paymentMethods,
  setShiftReading,
  shiftRecords,
} from '../src/lib/compute';
import { sampleData, emptyData } from '../src/lib/seed';
import { parseAmountExpr, splitAmounts } from '../src/lib/util';
import { computeLpgDay, createLpgDay, lpgOpeningStock, lpgSettings, sampleLpg } from '../src/lib/lpg';
import { buildDueMessage, normalizePhone, waLink } from '../src/lib/whatsapp';
import { fmtMinutes, hashPin as hashPinWeb, toSessions } from '../src/lib/attendance';
import { staffFor, validateStaff } from '../src/lib/staff';
import { computeWineDay, createWineDay, productUsed, sampleWine, wineCategoryOptions, wineOpeningStock } from '../src/lib/wine';
import { availableTo, shopStock, SOAP_ID, staffAvail } from '../src/lib/shop';

describe('notebook page 19/06/2026', () => {
  const data = sampleData();
  const calc = computeDay(data, data.days['2026-06-19']);
  const [m219, m285] = calc.sheets;

  it('machine 219 matches the left page', () => {
    expect(m219.rows.map((r) => r.litresCenti)).toEqual([717, 11460, 982, 12958]);
    expect(m219.products.map((p) => [p.litresCenti, p.amountPaise])).toEqual([
      [12177, 1223179],
      [13940, 1591251],
    ]);
    expect(m219.salePaise).toBe(2814430);
    expect(m219.onlinePaise).toBe(528200);
    expect(m219.collectedPaise).toBe(2814000);
    expect(m219.diffPaise).toBe(-430);
  });

  it('machine 285 matches the right page', () => {
    expect(m285.products.map((p) => [p.litresCenti, p.amountPaise])).toEqual([
      [48182, 4839881],
      [11143, 1271973],
    ]);
    expect(m285.salePaise).toBe(6111854);
    expect(m285.onlinePaise).toBe(577500);
    expect(m285.collectedPaise).toBe(6111100);
    expect(m285.diffPaise).toBe(-754);
  });

  it('day closing balances the cash drawer', () => {
    expect(calc.totalOnlinePaise).toBe(1105700);
    expect(calc.expectedCashPaise).toBe(6646000);
    expect(calc.countedCashPaise).toBe(6646000);
    expect(calc.cashDiffPaise).toBe(0);
  });

  it('tracks the due customer balance', () => {
    const b = [...customerBalances(data).values()][0];
    expect(b.balancePaise).toBe(1145100);
  });

  it('carries closing readings forward as next day openings', () => {
    const next = createDay(data, '2026-06-20');
    expect(getShifts(next.sheets.m219)[0].readings['m219-n1'].opening).toBe('2127216.665');
    expect(getShifts(next.sheets.m285)[0].readings['m285-n4'].opening).toBe('270788.978');
  });

  it('flags closing below opening as an error', () => {
    const d = structuredClone(data);
    d.days['2026-06-19'].sheets.m219.readings['m219-n1'].closing = '2127200.000';
    const c = computeDay(d, d.days['2026-06-19']);
    expect(c.sheets[0].rows[0].status).toBe('error');
    expect(c.sheets[0].hasError).toBe(true);
  });
});

describe('input helpers', () => {
  it('parses notebook style amounts', () => {
    expect(parseAmountExpr('22,525')).toBe(2252500);
    expect(parseAmountExpr('1160+114+500')).toBe(177400);
    expect(parseAmountExpr('500x92')).toBe(4600000);
    expect(parseAmountExpr('abc')).toBeNull();
    expect(splitAmounts('1160 + 114+500')).toEqual([116000, 11400, 50000]);
  });

  it('counts denominations including coins', () => {
    expect(denominationTotal({ '500': 92, '200': 35, '100': 133, '20': 6, '10': 4 })).toBe(6646000);
    expect(denominationTotal({ coins: 12.5 })).toBe(1250);
  });

  it('new station without history leaves openings blank', () => {
    const d = createDay(emptyData(), '2026-01-01');
    expect(getShifts(d.sheets.m219)[0].readings['m219-n1'].opening).toBe('');
  });
});

describe('extra payment methods (PPM, PPS)', () => {
  it('count toward collected but not toward cash in the drawer', () => {
    const data = sampleData();
    const day = data.days['2026-06-19'];
    day.sheets.m219.extra = { ppm: [{ id: 'a', amountPaise: 300 }], pps: [{ id: 'b', amountPaise: 130 }] };
    const calc = computeDay(data, day);
    const m219 = calc.sheets[0];
    expect(m219.extraPaise).toEqual({ ppm: 300, pps: 130 });
    expect(m219.collectedPaise).toBe(2814430);
    expect(m219.diffPaise).toBe(0); // the ₹4.30 short is now covered
    expect(calc.extraTotalPaise).toBe(430);
    expect(calc.expectedCashPaise).toBe(6646000); // unchanged – not cash
  });

  it('older saved data without the new fields still works and gets PPM/PPS/UFILL', () => {
    const data = sampleData();
    delete data.settings.paymentMethods;
    for (const s of Object.values(data.days['2026-06-19'].sheets)) delete s.extra;
    const calc = computeDay(data, data.days['2026-06-19']);
    expect(calc.sheets[0].diffPaise).toBe(-430);
    expect(calc.extraTotalPaise).toBe(0);
    expect(paymentMethods(data.settings).map((m) => m.name)).toEqual(['PPM', 'PPS', 'UFILL']);
  });

  it('UFILL is added once to an older list, never forced back after the owner removes it', () => {
    const data = sampleData();
    data.settings.paymentMethods = [{ id: 'ppm', name: 'PPM', nameBn: '', active: true }];
    delete data.settings.methodsVersion;
    expect(paymentMethods(data.settings).map((m) => m.id)).toEqual(['ppm', 'ufill']);
    data.settings.methodsVersion = 2; // saved from Settings after UFILL existed
    expect(paymentMethods(data.settings).map((m) => m.id)).toEqual(['ppm']);
    expect(paymentMethods(emptyData().settings).map((m) => m.id)).toEqual(['ppm', 'pps', 'ufill']);
  });
});

describe('attendant other cash in, due deposits and note count', () => {
  function shiftOf() {
    const data = sampleData();
    const day = data.days['2026-06-19'];
    ensureShifts(day.sheets.m219);
    const sh = day.sheets.m219.shifts![0];
    return { data, day, sh };
  }

  it('other cash in must be handed over on top of the sale', () => {
    const { data, day, sh } = shiftOf();
    const before = computeDay(data, day).sheets[0].shifts[0];
    // Sold ₹150 of lube for cash and handed it over with the fuel cash.
    sh.otherIn = [{ id: 'o1', label: 'Lube', amountPaise: 15000 }];
    sh.cashPaise += 15000;
    const calc = computeDay(data, day);
    const sc = calc.sheets[0].shifts[0];
    expect(sc.otherInPaise).toBe(15000);
    expect(sc.diffPaise).toBe(before.diffPaise); // not short, not excess
    expect(sc.expectedCashPaise).toBe(before.expectedCashPaise + 15000);
    expect(calc.shiftOtherInPaise).toBe(15000);
    expect(calc.salePaise).toBe(computeDay(sampleData(), sampleData().days['2026-06-19']).salePaise); // not fuel sale
  });

  it('a cash deposit is cash to hand over; a P.T.M deposit sits inside the P.T.M total', () => {
    const { data, day, sh } = shiftOf();
    const base = computeDay(data, day).sheets[0].shifts[0];
    const cid = data.customers[0].id;
    sh.deposits = [
      { id: 'd1', amountPaise: 200000, customerId: cid, note: '', mode: 'cash' },
      { id: 'd2', amountPaise: 50000, customerId: cid, note: '', mode: 'online' },
    ];
    sh.cashPaise += 200000;
    sh.online = [...sh.online, { id: 'p', amountPaise: 50000 }];
    const sc = computeDay(data, day).sheets[0].shifts[0];
    expect(sc.depositPaise).toBe(250000);
    expect(sc.diffPaise).toBe(base.diffPaise);
    expect(sc.salePaise).toBe(base.salePaise);
  });

  it('a deposit above the due becomes advance and adjusts against the next due', () => {
    const { data, sh } = shiftOf();
    const cid = data.customers[0].id;
    const owed = customerBalances(data).get(cid)!.balancePaise;
    sh.deposits = [{ id: 'd1', amountPaise: owed + 100000, customerId: cid, note: '', mode: 'cash' }];
    expect(customerBalances(data).get(cid)!.balancePaise).toBe(-100000); // ₹1,000 advance
    sh.dues = [...sh.dues, { id: 'n', amountPaise: 60000, customerId: cid, note: '' }];
    expect(customerBalances(data).get(cid)!.balancePaise).toBe(-40000);
    const ledger = customerLedger(data, cid);
    const dep = ledger.find((l) => l.ref.type === 'sheet' && l.ref.list === 'deposits')!;
    expect(dep.kind).toBe('receipt');
    expect(dep.mode).toBe('cash');
    // Editing / deleting the deposit from the ledger hits the deposit list, not dues.
    expect(dep.ref.type === 'sheet' && editSheetDue(data, dep.ref, { amountPaise: 1000 })).toBe(true);
    expect(sh.deposits[0].amountPaise).toBe(1000);
    expect(dep.ref.type === 'sheet' && editSheetDue(data, dep.ref, null)).toBe(true);
    expect(sh.deposits).toHaveLength(0);
  });

  it('note count totals the notes and coins', () => {
    const { data, day, sh } = shiftOf();
    sh.cashNotes = { '500': 10, '100': 2, coins: 3.5 };
    sh.cashPaise = denominationTotal(sh.cashNotes);
    const sc = computeDay(data, day).sheets[0].shifts[0];
    expect(sc.notesPaise).toBe(520350);
    expect(sc.cashPaise).toBe(520350);
  });
});

describe('worker shifts', () => {
  /** Machine 219 of the sample day split into a morning and an evening shift. */
  function twoShiftDay() {
    const data = sampleData();
    const day = data.days['2026-06-19'];
    const sheet = day.sheets.m219;
    const machine = data.settings.machines[0];
    ensureShifts(sheet);
    // Morning shift ends part-way through N1/N2 and before N3/N4 moved.
    setShiftReading(sheet, 0, 'm219-n1', 'closing', '2127212.495');
    setShiftReading(sheet, 0, 'm219-n2', 'closing', '1566500.455');
    setShiftReading(sheet, 0, 'm219-n3', 'closing', '209343.220');
    setShiftReading(sheet, 0, 'm219-n4', 'closing', '440779.120');
    const evening = addShift(data.settings, sheet, machine);
    evening.staffId = 'st-bikash';
    return { data, day, sheet, machine, evening };
  }

  it('older single-sheet data reads as one shift with the typed attendant', () => {
    const data = sampleData();
    const sheet = data.days['2026-06-19'].sheets.m219;
    const shifts = getShifts(sheet);
    expect(shifts).toHaveLength(1);
    expect(shifts[0].attendant).toBe('Ramesh');
    expect(computeDay(data, data.days['2026-06-19']).sheets[0].shifts[0].staffName).toBe('Ramesh');
  });

  it("a new shift opens at the previous shift's closing", () => {
    const { evening } = twoShiftDay();
    expect(evening.readings['m219-n1'].opening).toBe('2127212.495');
    expect(evening.readings['m219-n4'].opening).toBe('440779.120');
  });

  it("changing a shift's closing updates the next shift's opening", () => {
    const { sheet } = twoShiftDay();
    setShiftReading(sheet, 0, 'm219-n1', 'closing', '2127213.000');
    expect(sheet.shifts![1].readings['m219-n1'].opening).toBe('2127213.000');
  });

  it('machine totals are the sum of shifts and still match the notebook', () => {
    const { data, day, evening } = twoShiftDay();
    // Evening closes at the notebook's final readings.
    evening.readings['m219-n1'].closing = '2127216.665';
    evening.readings['m219-n2'].closing = '1566562.055';
    evening.readings['m219-n3'].closing = '209353.040';
    evening.readings['m219-n4'].closing = '440908.700';
    const m = computeDay(data, day).sheets[0];
    expect(m.shifts).toHaveLength(2);
    expect(m.shifts[0].rows.map((r) => r.litresCenti)).toEqual([300, 5300, 0, 0]);
    expect(m.shifts[1].rows.map((r) => r.litresCenti)).toEqual([417, 6160, 982, 12958]);
    expect(m.rows.map((r) => r.litresCenti)).toEqual([717, 11460, 982, 12958]);
    expect(m.products.map((p) => p.litresCenti)).toEqual([12177, 13940]);
    expect(m.complete).toBe(true);
  });

  it('money and short/excess are tracked per shift', () => {
    const { data, day, sheet, evening } = twoShiftDay();
    evening.readings['m219-n1'].closing = '2127216.665';
    evening.readings['m219-n2'].closing = '1566562.055';
    evening.readings['m219-n3'].closing = '209353.040';
    evening.readings['m219-n4'].closing = '440908.700';
    // The original money stays with the morning shift; give the evening ₹1,000 cash.
    evening.cashPaise = 100000;
    const m = computeDay(data, day).sheets[0];
    const [morning, eve] = m.shifts;
    expect(morning.collectedPaise).toBe(2814000);
    expect(eve.collectedPaise).toBe(100000);
    expect(morning.diffPaise + eve.diffPaise).toBe(m.diffPaise);
    expect(sheet.shifts![0].cashPaise).toBe(2252500);
  });

  it('next day carries forward from the last shift', () => {
    const { data, evening } = twoShiftDay();
    evening.readings['m219-n1'].closing = '2127216.665';
    const next = createDay(data, '2026-06-20');
    expect(getShifts(next.sheets.m219)[0].readings['m219-n1'].opening).toBe('2127216.665');
  });

  it('attendance records each worker shift', () => {
    const { data } = twoShiftDay();
    const recs = shiftRecords(data, '2026-06-01', '2026-06-30');
    const byName = recs.map((r) => [r.machineName, r.index, r.staffName, r.staffKey]);
    expect(byName).toEqual([
      ['219', 0, 'Ramesh', 'st-ramesh'],
      ['219', 1, 'Bikash', 'st-bikash'],
      ['285', 0, 'Suresh', 'st-suresh'],
    ]);
  });

  it('dues inside shifts still reach the customer balance', () => {
    const data = sampleData();
    ensureShifts(data.days['2026-06-19'].sheets.m285);
    expect([...customerBalances(data).values()][0].balancePaise).toBe(1145100);
  });
});

describe('expenses', () => {
  it('worker-paid expenses count as accounted for the shift, not as short', () => {
    const data = sampleData();
    const day = data.days['2026-06-19'];
    const sheet = day.sheets.m219;
    ensureShifts(sheet);
    // Machine 219 was ₹4.30 short; the worker had paid ₹4.30 for tea from the cash.
    sheet.shifts![0].expenses = [{ id: 'e1', label: 'Tea', amountPaise: 430 }];
    const calc = computeDay(data, day);
    expect(calc.sheets[0].shifts[0].shiftExpensesPaise).toBe(430);
    expect(calc.sheets[0].diffPaise).toBe(0);
    // Cash handed over is already net of it – expected drawer cash unchanged.
    expect(calc.expectedCashPaise).toBe(6646000);
    expect(calc.shiftExpensesPaise).toBe(430);
  });

  it('drawer expenses reduce expected cash; all expenses reduce the net', () => {
    const data = sampleData();
    const day = data.days['2026-06-19'];
    day.closing.expenses = [{ id: 'd1', label: 'Generator diesel', amountPaise: 50000 }];
    ensureShifts(day.sheets.m285).at(0)!.expenses = [{ id: 'e2', label: 'Repairs', amountPaise: 20000 }];
    const calc = computeDay(data, day);
    expect(calc.expectedCashPaise).toBe(6646000 - 50000);
    expect(calc.totalExpensesPaise).toBe(70000);
    expect(calc.netAfterExpensesPaise).toBe(8926284 - 70000);
    expect(dayExpenseLines(calc).map((l) => [l.label, l.source])).toEqual([
      ['Repairs', 'shift'],
      ['Generator diesel', 'drawer'],
    ]);
  });
});

describe('LPG – handwritten page 24/10/2018', () => {
  function lpgData() {
    const data = sampleData();
    const s = sampleLpg();
    data.settings.lpg = s.settings;
    data.lpgDays = s.days;
    return data;
  }

  it('reproduces the notebook net cash of ₹4,06,148', () => {
    const data = lpgData();
    const calc = computeLpgDay(data, data.lpgDays!['2018-10-24']);
    expect(calc.A).toBe(41017600); // 928 × 442
    expect(calc.C).toBe(720000); // 4500 + 2700
    expect(calc.A + calc.C).toBe(41737600); // 4,17,376
    expect(calc.R).toBe(83200);
    expect(calc.duePaise).toBe(649600);
    expect(calc.D).toBe(390000);
    expect(calc.cashInHandPaise).toBe(40614800); // 4,06,148 net cash
  });

  it('follows the printed form totals', () => {
    const data = lpgData();
    const day = data.lpgDays!['2018-10-24'];
    day.refills.dom142.onlinePaise = 100000; // ₹1,000 by PhonePe
    day.items.hose = { ratePaise: 19000, qty: 2, onlinePaise: 19000, duePaise: 0 };
    day.currentAccountPaise = 500000;
    day.edfsAccountPaise = 200000;
    const c = computeLpgDay(data, day);
    expect(c.B).toBe(38000);
    expect(c.onlinePaise).toBe(100000 + 19000); // a + b + c
    expect(c.cashPaise).toBe(c.d + c.e + c.f);
    expect(c.finalPaise).toBe(c.A + c.B + c.C - c.R - c.D);
    expect(c.finalBalancePaise).toBe(c.finalPaise + 500000 + 200000);
    expect(c.hasError).toBe(false);
  });

  it('tracks cylinder stock and carries it to the next day', () => {
    const data = lpgData();
    const c = computeLpgDay(data, data.lpgDays!['2018-10-24']);
    const dom = c.stock.find((s) => s.cylinder.id === 'dom142')!;
    // Full: 1050 + 612 received − 928 refills − 2 new connections
    expect(dom.closeFull).toBe(732);
    // Empty: 120 + 928 back from refills + 1 TV return − 600 sent
    expect(dom.closeEmpty).toBe(449);
    expect(dom.closeDefective).toBe(4);
    const next = lpgOpeningStock(data, '2018-10-25');
    expect(next.dom142).toEqual({ full: 732, empty: 449, defective: 4 });
  });

  it('flags online + due higher than the amount', () => {
    const data = lpgData();
    const day = createLpgDay(data, '2018-10-25');
    day.refills.dom142 = { ratePaise: 44200, qty: 1, onlinePaise: 50000, duePaise: 0 };
    expect(computeLpgDay(data, day).hasError).toBe(true);
  });
});

describe('LPG – TV in / TV return counts and new cylinders', () => {
  function lpgData() {
    const data = sampleData();
    const s = sampleLpg();
    data.settings.lpg = s.settings;
    data.lpgDays = s.days;
    return data;
  }

  it('TV in takes its cylinders off full stock; TV return adds them back as empty', () => {
    const data = lpgData();
    const day = createLpgDay(data, '2018-10-25');
    day.connections = [
      { id: 'a', kind: 'tvin', cylinderId: 'dom142', qty: 5, amountPaise: 0, mode: 'cash', note: '' },
      { id: 'b', kind: 'new', cylinderId: 'dom142', amountPaise: 450000, mode: 'cash', note: '' }, // old entry, no qty = 1
    ];
    day.refunds = [{ id: 'r', cylinderId: 'dom142', qty: 3, amountPaise: 0, note: '' }];
    data.lpgDays!['2018-10-25'] = day;
    const c = computeLpgDay(data, day);
    const dom = c.stock.find((s) => s.cylinder.id === 'dom142')!;
    expect(dom.openFull).toBe(732);
    expect(dom.tvIn).toBe(5);
    expect(dom.newConnections).toBe(1);
    expect(dom.closeFull).toBe(732 - 5 - 1);
    expect(dom.closeEmpty).toBe(449 + 3);
    expect(c.tvInCount).toBe(5);
    expect(c.newConnectionCount).toBe(1);
    expect(c.tvOutCount).toBe(3);
    // Godown entries carry no money until the office prices them.
    expect(c.C).toBe(450000);
    expect(c.R).toBe(0);
    expect(lpgOpeningStock(data, '2018-10-26').dom142).toEqual({ full: 726, empty: 452, defective: 4 });
  });

  it('adds FTL 5 kg and Zip lite 10 kg to saved settings without touching rates or stock', () => {
    const data = lpgData();
    const old = structuredClone(data.settings.lpg!);
    delete old.version;
    old.cylinders = old.cylinders.filter((c) => c.id !== 'zip10').map((c) => (c.id === 'ftl5' ? { ...c, active: false, name: '5 kg FTL' } : c));
    data.settings.lpg = old;
    const st = lpgSettings(data);
    expect(st.version).toBe(2);
    expect(st.cylinders.find((c) => c.id === 'ftl5')).toMatchObject({ active: true, name: 'FTL 5 kg' });
    expect(st.cylinders.find((c) => c.id === 'zip10')).toMatchObject({ active: true, name: 'Zip lite 10 kg', refillRatePaise: 0 });
    expect(st.cylinders[0].openingFull).toBe(1050);
    // A new day has refill rows for both.
    expect(Object.keys(createLpgDay(data, '2018-10-26').refills)).toEqual(expect.arrayContaining(['ftl5', 'zip10']));
    // Once saved as version 2, switching one off sticks.
    const v2 = structuredClone(st);
    v2.cylinders.find((c) => c.id === 'zip10')!.active = false;
    data.settings.lpg = v2;
    expect(lpgSettings(data).cylinders.find((c) => c.id === 'zip10')!.active).toBe(false);
  });

  it('godown keepers and delivery boys are LPG staff only', () => {
    const data = sampleData();
    data.settings.staff!.push({ id: 'g', name: 'Gopal', phone: '', active: true, role: 'godown', businesses: ['petrol'] });
    data.settings.staff!.push({ id: 'd', name: 'Dilip', phone: '', active: true, role: 'delivery' });
    expect(staffFor(data, 'lpg').map((s) => s.name)).toEqual(expect.arrayContaining(['Gopal', 'Dilip']));
    expect(staffFor(data, 'petrol').map((s) => s.name)).not.toContain('Gopal');
  });
});

describe('day balance: shift cash, bank and other cost', () => {
  it('total balance = cash in hand − bank deposit (counted cash when counted)', () => {
    const data = sampleData();
    const day = data.days[Object.keys(data.days).sort().pop()!];
    day.closing.denominations = {};
    day.closing.bank = [{ id: 'b1', label: 'SBI', amountPaise: 1000000 }];
    let c = computeDay(data, day);
    expect(c.bankPaise).toBe(1000000);
    expect(c.totalBalancePaise).toBe(c.expectedCashPaise - 1000000);
    day.closing.denominations = { '500': 40 };
    c = computeDay(data, day);
    expect(c.totalBalancePaise).toBe(2000000 - 1000000);
    // Other cost paid from the office cash lowers the expected cash.
    const before = c.expectedCashPaise;
    day.closing.expenses = [...day.closing.expenses, { id: 'x', label: 'Tea', amountPaise: 5000 }];
    expect(computeDay(data, day).expectedCashPaise).toBe(before - 5000);
  });
});

describe('wine shop', () => {
  function wineData() {
    const data = sampleData();
    const w = sampleWine();
    data.settings.wine = w.settings;
    data.wineDays = w.days;
    return data;
  }

  it('sold = opening + received − breakage − closing, amount = sold × MRP', () => {
    const data = wineData();
    const c = computeWineDay(data, data.wineDays!['2026-06-19']);
    const byName = (n: string, size: string) => c.rows.find((r) => r.product.name === n && r.product.size === size)!;
    expect(byName('Classic Whisky', '750 ml').sold).toBe(7); // 48 − 41
    expect(byName('Classic Whisky', '180 ml').sold).toBe(36); // 120 + 48 − 132
    const strong = byName('Strong Beer', '650 ml');
    expect(strong.sold).toBe(70); // 144 + 96 − 2 broken − 168
    expect(strong.amountPaise).toBe(70 * 18000);
    expect(c.bottlesBroken).toBe(2);
    expect(c.salePaise).toBe(c.rows.reduce((a, r) => a + r.amountPaise, 0));
  });

  it('works out expected cash and short/excess', () => {
    const data = wineData();
    const day = data.wineDays!['2026-06-19'];
    const c0 = computeWineDay(data, day);
    expect(c0.expectedCashPaise).toBe(c0.salePaise - c0.onlinePaise - c0.cardPaise - c0.duePaise - c0.expensesPaise);
    day.cashCountedPaise = c0.expectedCashPaise - 5000;
    expect(computeWineDay(data, day).cashDiffPaise).toBe(-5000);
  });

  it('carries closing stock to the next day and treats uncounted as no sale', () => {
    const data = wineData();
    const next = createWineDay(data, '2026-06-20');
    const w750 = data.settings.wine!.products[0];
    expect(wineOpeningStock(data, '2026-06-20')[w750.id]).toBe(41);
    const c = computeWineDay(data, next);
    expect(c.rows[0].opening).toBe(41);
    expect(c.rows[0].sold).toBe(0); // not counted yet
    expect(c.salePaise).toBe(0);
  });

  it('flags a closing count higher than available stock', () => {
    const data = wineData();
    const day = createWineDay(data, '2026-06-20');
    const id = data.settings.wine!.products[0].id;
    day.rows[id].closing = '999';
    const c = computeWineDay(data, day);
    expect(c.rows[0].error).toBe(true);
    expect(c.hasError).toBe(true);
    expect(c.rows[0].sold).toBe(0);
  });

  it('profit uses purchase cost', () => {
    const data = wineData();
    const c = computeWineDay(data, data.wineDays!['2026-06-19']);
    expect(c.hasCost).toBe(true);
    expect(c.profitPaise).toBe(c.rows.reduce((a, r) => a + r.sold * (r.row.mrpPaise - r.product.costPaise), 0));
  });
});

describe('wine categories', () => {
  it('dropdown offers built-in, own and used categories without duplicates', () => {
    const opts = wineCategoryOptions({
      shopName: 'x',
      customCategories: ['Bhang', 'whisky'],
      products: [{ id: 'p', name: 'A', size: '750 ml', category: 'Toddy', mrpPaise: 1, costPaise: 0, openingStock: 0, lowStock: 0, active: true }],
    });
    expect(opts).toContain('Scotch Whisky');
    expect(opts).toContain('Breezer / RTD');
    expect(opts).toContain('Bhang');
    expect(opts).toContain('Toddy');
    expect(opts.filter((c) => c.toLowerCase() === 'whisky')).toHaveLength(1);
  });
});

describe('wine invoices, delete and day-end split', () => {
  function wineData() {
    const data = sampleData();
    const w = sampleWine();
    data.settings.wine = w.settings;
    data.wineDays = w.days;
    return data;
  }

  it('invoice bottles add to the old stock and to the next day', () => {
    const data = wineData();
    const w750 = data.settings.wine!.products[0];
    const day = createWineDay(data, '2026-06-20');
    day.invoices = [{ id: 'i1', number: 'INV-101', supplier: 'Depot', note: '', lines: [{ id: 'l1', productId: w750.id, qty: 24, costPaise: 70000 }] }];
    data.wineDays!['2026-06-20'] = day;
    const c = computeWineDay(data, day);
    const row = c.rows.find((r) => r.product.id === w750.id)!;
    expect(row.opening).toBe(41);
    expect(row.invoiceQty).toBe(24);
    expect(row.available).toBe(65); // old 41 + new 24
    expect(c.invoiceBottles).toBe(24);
    expect(c.invoiceAmountPaise).toBe(24 * 70000);
    // Not counted yet → nothing sold, all 65 carry to the next day.
    expect(wineOpeningStock(data, '2026-06-21')[w750.id]).toBe(65);
    // Counted 60 → 5 sold.
    day.rows[w750.id].closing = '60';
    expect(computeWineDay(data, day).rows.find((r) => r.product.id === w750.id)!.sold).toBe(5);
  });

  it('day-end split: cash = sale − online − card − due', () => {
    const data = wineData();
    const c = computeWineDay(data, data.wineDays!['2026-06-19']);
    expect(c.cashSalePaise).toBe(c.salePaise - c.onlinePaise - c.cardPaise - c.duePaise);
    expect(c.cashSalePaise + c.onlinePaise + c.cardPaise + c.duePaise).toBe(c.salePaise);
  });

  it('a deleted brand with history still counts in past days but not new ones', () => {
    const data = wineData();
    const p = data.settings.wine!.products[0];
    expect(productUsed(data, p.id)).toBe(true);
    p.deleted = true;
    p.active = false;
    const past = computeWineDay(data, data.wineDays!['2026-06-19']);
    expect(past.rows.some((r) => r.product.id === p.id)).toBe(true);
    const fresh = computeWineDay(data, createWineDay(data, '2026-06-25'));
    expect(fresh.rows.some((r) => r.product.id === p.id)).toBe(false);
  });
});

describe('wine counter sales (Sell screen)', () => {
  function setup() {
    const data = sampleData();
    const w = sampleWine();
    data.settings.wine = w.settings;
    data.wineDays = w.days;
    const [w750, , , , , strong] = data.settings.wine.products;
    const day = createWineDay(data, '2026-06-20');
    day.sales = [
      { id: 's1', time: '10:05', mode: 'cash', customer: '', lines: [{ productId: w750.id, qty: 2, mrpPaise: 82000 }] },
      { id: 's2', time: '11:40', mode: 'online', customer: '', lines: [{ productId: w750.id, qty: 1, mrpPaise: 82000 }, { productId: strong.id, qty: 6, mrpPaise: 18000 }] },
      { id: 's3', time: '18:20', mode: 'due', customer: 'Hotel', lines: [{ productId: strong.id, qty: 12, mrpPaise: 18000 }] },
    ];
    data.wineDays['2026-06-20'] = day;
    return { data, day, w750, strong };
  }

  it('bills reduce stock and make the sale without any count', () => {
    const { data, day, w750, strong } = setup();
    const c = computeWineDay(data, day);
    const wr = c.rows.find((r) => r.product.id === w750.id)!;
    expect(wr.billed).toBe(3);
    expect(wr.sold).toBe(3);
    expect(wr.inStock).toBe(41 - 3);
    expect(c.rows.find((r) => r.product.id === strong.id)!.inStock).toBe(168 - 18);
    expect(c.billCount).toBe(3);
    expect(c.salePaise).toBe(3 * 82000 + 18 * 18000);
    expect(wineOpeningStock(data, '2026-06-21')[w750.id]).toBe(38);
  });

  it('payment split follows the bills', () => {
    const { data, day } = setup();
    const c = computeWineDay(data, day);
    expect(c.onlinePaise).toBe(82000 + 6 * 18000);
    expect(c.duePaise).toBe(12 * 18000);
    expect(c.cardPaise).toBe(0);
    expect(c.cashSalePaise).toBe(2 * 82000);
  });

  it('a count after billing shows bottles gone without a bill', () => {
    const { data, day, w750 } = setup();
    day.rows[w750.id].closing = '36'; // 41 − 36 = 5 gone, only 3 billed
    const r = computeWineDay(data, day).rows.find((x) => x.product.id === w750.id)!;
    expect(r.sold).toBe(5);
    expect(r.unbilled).toBe(2);
  });

  it('cannot bill more than in stock', () => {
    const { data, day, w750 } = setup();
    day.sales!.push({ id: 's4', time: '20:00', mode: 'cash', customer: '', lines: [{ productId: w750.id, qty: 100, mrpPaise: 82000 }] });
    expect(computeWineDay(data, day).rows.find((x) => x.product.id === w750.id)!.error).toBe(true);
  });
});

describe('WhatsApp due reminders', () => {
  it('normalises Indian and international numbers', () => {
    expect(normalizePhone('98765 43210')).toBe('919876543210');
    expect(normalizePhone('098765-43210')).toBe('919876543210');
    expect(normalizePhone('+91 98765 43210')).toBe('919876543210');
    expect(normalizePhone('919876543210')).toBe('919876543210');
    expect(normalizePhone('+44 7700 900123')).toBe('447700900123');
    expect(normalizePhone('12345')).toBeNull();
    expect(normalizePhone('033 2222 3333')).toBeNull(); // landline – no WhatsApp
    expect(normalizePhone('')).toBeNull();
  });

  it('builds a message with balance, recent credit, payment and UPI', () => {
    const data = sampleData();
    data.settings.reminders = { stationPhone: '98300 00000', upiId: 'demofuel@okaxis', lang: 'en' };
    const c = data.customers[0];
    data.receipts.push({ id: 'r', customerId: c.id, date: '2026-06-25', amountPaise: 145100, mode: 'cash', note: '' });
    const msg = buildDueMessage(data, c);
    expect(msg).toContain('Namaskar Ghosh Transport');
    expect(msg).toContain('₹10,000.00'); // 11,451 − 1,451
    expect(msg).toContain('₹11,451.00 (Machine 285)');
    expect(msg).toContain('Last payment: ₹1,451.00');
    expect(msg).toContain('demofuel@okaxis');
    expect(msg).toContain('Contact: 98300 00000');
    expect(buildDueMessage(data, c, 'bn')).toContain('মোট বাকি');
  });

  it('makes a click-to-chat link with the text encoded', () => {
    expect(waLink('919876543210', 'Hi ₹10 & thanks')).toBe('https://wa.me/919876543210?text=Hi%20%E2%82%B910%20%26%20thanks');
  });
});

describe('dues CRUD', () => {
  it('a due added by hand increases the balance and is not a payment', () => {
    const data = sampleData();
    const c = data.customers[0];
    data.receipts.push({ id: 'cr', customerId: c.id, date: '2026-06-20', amountPaise: 50000, mode: 'credit', note: 'old due' });
    const b = customerBalances(data).get(c.id)!;
    expect(b.balancePaise).toBe(1145100 + 50000);
    expect(b.receivedPaise).toBe(0);
    // Day closing ignores it (it isn't cash or online money in).
    const day = computeDay(data, data.days['2026-06-19']);
    expect(day.receiptsCashPaise + day.receiptsOnlinePaise).toBe(0);
    const line = customerLedger(data, c.id).find((l) => l.ref.type === 'receipt')!;
    expect(line.kind).toBe('sale');
  });

  it('edits and deletes a due that was entered on the meter sheet', () => {
    const data = sampleData();
    const c = data.customers[0];
    const line = customerLedger(data, c.id)[0];
    expect(line.ref.type).toBe('sheet');
    if (line.ref.type !== 'sheet') return;
    expect(editSheetDue(data, line.ref, { amountPaise: 1000000, note: 'corrected' })).toBe(true);
    expect(customerBalances(data).get(c.id)!.balancePaise).toBe(1000000);
    // Machine 285 money follows the edit.
    expect(computeDay(data, data.days['2026-06-19']).sheets[1].duePaise).toBe(1000000);
    expect(editSheetDue(data, line.ref, null)).toBe(true);
    expect(customerBalances(data).get(c.id)!.balancePaise).toBe(0);
  });

  it('will not edit a due on a locked day', () => {
    const data = sampleData();
    data.days['2026-06-19'].locked = true;
    const line = customerLedger(data, data.customers[0].id)[0];
    if (line.ref.type !== 'sheet') throw new Error('expected sheet ref');
    expect(line.ref.locked).toBe(true);
    expect(editSheetDue(data, line.ref, null)).toBe(false);
  });

  it('deleted customers are hidden but their history stays', () => {
    const data = sampleData();
    data.customers[0].deleted = true;
    expect(liveCustomers(data)).toHaveLength(0);
    expect(customerHasHistory(data, data.customers[0].id)).toBe(true);
    expect(customerBalances(data).get(data.customers[0].id)!.balancePaise).toBe(1145100);
  });
});

describe('staff attendance (app side)', () => {
  it('PIN hash matches the server', async () => {
    const { createHash } = await import('crypto');
    expect(await hashPinWeb('st1', '1234')).toBe(createHash('sha256').update('fuel-ledger:st1:1234').digest('hex'));
  });

  it('pairs punches into sessions with hours and flags a forgotten punch-out', () => {
    const p = (id: string, staffId: string, type: 'in' | 'out', at: string) =>
      ({ id, staffId, staffName: staffId, type, at, clientAt: '', lat: 0, lng: 0, accuracy: 0, distanceM: null, inside: null, photoId: id, device: '' }) as const;
    const now = new Date('2026-11-21T10:00:00Z').getTime();
    const s = toSessions(
      [
        p('1', 'a', 'in', '2026-11-20T03:30:00Z'),
        p('2', 'a', 'out', '2026-11-20T12:15:00Z'),
        p('3', 'b', 'in', '2026-11-20T04:00:00Z'), // never punched out
        p('4', 'a', 'in', '2026-11-21T03:30:00Z'), // working now
      ],
      16,
      now
    );
    const a1 = s.find((x) => x.in?.id === '1')!;
    expect(a1.minutes).toBe(525); // 8h 45m
    expect(fmtMinutes(a1.minutes!)).toBe('8h 45m');
    expect(s.find((x) => x.in?.id === '3')!.missingOut).toBe(true);
    expect(s.find((x) => x.in?.id === '4')!.open).toBe(true);
  });
});

describe('staff for petrol / LPG / wine', () => {
  it('older staff count as petrol; staff can be in several parts', () => {
    const data = sampleData();
    expect(staffFor(data, 'petrol').map((s) => s.name)).toEqual(['Ramesh', 'Suresh', 'Bikash']);
    expect(staffFor(data, 'lpg').map((s) => s.name)).toEqual(['Rafiq']);
    expect(staffFor(data, 'wine').map((s) => s.name)).toEqual(['Bikash', 'Priya']);
  });

  it('validates name, parts, PIN and unique mobile numbers', () => {
    const data = sampleData();
    const all = data.settings.staff!;
    const base = { id: '', name: 'New', phone: '', active: true, businesses: ['wine'] as ('petrol' | 'lpg' | 'wine')[] };
    expect(validateStaff(all, base, '')).toBeNull();
    expect(validateStaff(all, { ...base, name: 'ramesh' }, '')).toBe('alreadyExists');
    expect(validateStaff(all, { ...base, businesses: [] }, '')).toBe('partsRequired');
    expect(validateStaff(all, base, '12')).toBe('pinInvalid');
    expect(validateStaff(all, base, '1234')).toBe('phoneNeededForPin');
    all[0].phone = '98765 43210';
    expect(validateStaff(all, { ...base, phone: '+91 98765-43210' }, '1234')).toBe('duplicatePhone');
    expect(validateStaff(all, { ...base, phone: '91234 56789' }, '1234')).toBeNull();
  });
});

describe('petrol pump lubricants and gift soap', () => {
  function shopData() {
    const data = sampleData();
    data.settings.pumpShop = {
      lubricants: [
        { id: 'servo', name: 'Servo 4T', pricePaise: 42000, openingStock: 20, active: true },
        { id: 'gear', name: 'Gear oil', pricePaise: 30000, openingStock: 5, active: true },
      ],
      soapOpeningStock: 50,
    };
    const day = data.days['2026-06-19'];
    ensureShifts(day.sheets.m219);
    return { data, day, sh: day.sheets.m219.shifts![0] };
  }

  it('lubricant money is handed over on top of the fuel sale – not short, not fuel sale', () => {
    const { data, day, sh } = shopData();
    const before = computeDay(data, day);
    sh.lubes = [{ id: 'l1', itemId: 'servo', qty: 2, amountPaise: 84000 }];
    sh.cashPaise += 84000;
    const calc = computeDay(data, day);
    const sc = calc.sheets[0].shifts[0];
    expect(sc.lubePaise).toBe(84000);
    expect(sc.expectedCashPaise).toBe(before.sheets[0].shifts[0].expectedCashPaise + 84000);
    expect(sc.diffPaise).toBe(before.sheets[0].shifts[0].diffPaise);
    expect(calc.salePaise).toBe(before.salePaise);
    expect(calc.shiftLubePaise).toBe(84000);
    // Gifts are free: no money effect.
    sh.gifts = [{ id: 'g', carNo: 'WB1', oilPaise: 100000, qty: 2 }];
    expect(computeDay(data, day).sheets[0].shifts[0].diffPaise).toBe(sc.diffPaise);
  });

  it('stock = opening + received − sold / given, carried day to day; a shift sees stock before its own sales', () => {
    const { data, day, sh } = shopData();
    day.shopIn = { lubes: { servo: 12 }, soap: 10 };
    sh.lubes = [{ id: 'l1', itemId: 'servo', qty: 3, amountPaise: 126000 }];
    sh.gifts = [{ id: 'g', carNo: 'WB1', oilPaise: 0, qty: 4 }];
    const lines = shopStock(data, '2026-06-19');
    const by = (id: string) => lines.find((l) => l.id === id)!;
    expect(by('servo')).toMatchObject({ opening: 20, received: 12, out: 3, closing: 29 });
    expect(by('gear')).toMatchObject({ opening: 5, received: 0, out: 0, closing: 5 });
    expect(by(SOAP_ID)).toMatchObject({ opening: 50, received: 10, out: 4, closing: 56 });
    // Next day opens with yesterday's closing.
    const next = shopStock(data, '2026-06-20');
    expect(next.find((l) => l.id === 'servo')!.opening).toBe(29);
    expect(next.find((l) => l.id === SOAP_ID)!.opening).toBe(56);
    // The shift being filled: its own sales are not yet taken off.
    expect(availableTo(shopStock(data, '2026-06-19', sh.id))).toMatchObject({ servo: 32, soap: 60 });
  });

  it('staff phone: server stock minus my other shifts of the day', () => {
    const { day, sh } = shopData();
    sh.staffId = 'me';
    sh.lubes = [{ id: 'l1', itemId: 'servo', qty: 1, amountPaise: 42000 }];
    expect(staffAvail({ servo: 30, soap: 5 }, day, 'me', 'other-shift')).toEqual({ servo: 29, soap: 5 });
    expect(staffAvail({ servo: 30, soap: 5 }, day, 'me', sh.id)).toEqual({ servo: 30, soap: 5 });
    expect(staffAvail(null, day, 'me', sh.id)).toBeNull();
  });
});

describe('wine balance sheet', () => {
  it('cash in hand + bank (deposit + UPI + card) = total balance; a deposit only moves money', () => {
    const data = sampleData();
    const w = sampleWine();
    data.settings.wine = w.settings;
    data.wineDays = w.days;
    const day = data.wineDays['2026-06-19'];
    const c0 = computeWineDay(data, day);
    expect(c0.cashInHandPaise).toBe(day.cashCountedPaise > 0 ? day.cashCountedPaise : c0.expectedCashPaise);
    expect(c0.bankTotalPaise).toBe(c0.onlinePaise + c0.cardPaise);
    expect(c0.totalBalancePaise).toBe(c0.cashInHandPaise + c0.bankTotalPaise);
    day.bank = [{ id: 'b', label: 'SBI', amountPaise: 500000 }];
    const c1 = computeWineDay(data, day);
    expect(c1.cashInHandPaise).toBe(c0.cashInHandPaise - 500000);
    expect(c1.bankTotalPaise).toBe(c0.bankTotalPaise + 500000);
    expect(c1.totalBalancePaise).toBe(c0.totalBalancePaise);
  });
});
