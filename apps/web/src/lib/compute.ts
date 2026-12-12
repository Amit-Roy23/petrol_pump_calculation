import { Decimal } from 'decimal.js';
import { calculateNozzleLitres, calculateProductTotals, RoundingMode } from '@petrolpump/shared';
import { defaultPaymentMethods, defaultShiftTemplates, UFILL } from './seed';
import type {
  AppData,
  PaymentMethod,
  DayRecord,
  Machine,
  MachineSheet,
  NozzleConfig,
  NozzleReading,
  Product,
  Settings,
  ShiftSheet,
  ShiftTemplate,
  Staff,
  Entry,
  Customer,
} from './types';
import { lubePaise as lubeSalePaise } from './shop';
import { isValidReading, sumPaise, uid } from './util';

/** A single nozzle dispensing more than this in one day is almost certainly a typo. */
export const SUSPICIOUS_LITRES = 5000;

export const NOTE_VALUES = ['2000', '500', '200', '100', '50', '20', '10', '5', '2', '1'] as const;

/** Station's extra payment methods; older saved data gets the defaults (PPM, PPS). */
export function paymentMethods(settings: Settings): PaymentMethod[] {
  const list = settings.paymentMethods ?? defaultPaymentMethods();
  // Stations set up before UFILL existed get it once (owner can switch it off or delete it).
  if ((settings.methodsVersion ?? 1) < 2 && !list.some((m) => m.id === 'ufill')) return [...list, UFILL()];
  return list;
}

/** Methods to show on a sheet: active ones, plus any inactive one that already has slips. */
export function visibleMethods(settings: Settings, sheets: { extra?: Record<string, Entry[]> }[]): PaymentMethod[] {
  return paymentMethods(settings).filter((m) => m.active || sheets.some((s) => (s.extra?.[m.id]?.length ?? 0) > 0));
}

export function staffList(settings: Settings): Staff[] {
  return settings.staff ?? [];
}

export function shiftTemplates(settings: Settings): ShiftTemplate[] {
  return settings.shiftTemplates ?? defaultShiftTemplates();
}

const blankReading = (): NozzleReading => ({ opening: '', closing: '', testing: '' });

/** Reads a pre-shift (single sheet) machine record as its one shift. */
function legacyShift(sheet: MachineSheet): ShiftSheet {
  return {
    id: `${sheet.machineId}-s1`,
    templateId: '',
    label: '',
    start: '',
    end: '',
    staffId: '',
    attendant: sheet.attendant ?? '',
    readings: sheet.readings ?? {},
    cashPaise: sheet.cashPaise ?? 0,
    online: sheet.online ?? [],
    card: sheet.card ?? [],
    dues: sheet.dues ?? [],
    extra: sheet.extra ?? {},
    expenses: [],
    remark: sheet.remark ?? '',
  };
}

/** The shifts of a machine's day (older data shows as a single shift). */
export function getShifts(sheet: MachineSheet): ShiftSheet[] {
  return sheet.shifts && sheet.shifts.length ? sheet.shifts : [legacyShift(sheet)];
}

/** Moves older single-sheet data into `shifts` so it can be edited. Mutates. */
export function ensureShifts(sheet: MachineSheet): ShiftSheet[] {
  if (!sheet.shifts || !sheet.shifts.length) {
    sheet.shifts = [legacyShift(sheet)];
    sheet.readings = {};
    sheet.cashPaise = 0;
    sheet.online = [];
    sheet.card = [];
    sheet.dues = [];
    sheet.extra = {};
    sheet.remark = '';
  }
  return sheet.shifts;
}

export function newShift(settings: Settings, machine: Machine, index: number, openings: Record<string, string>): ShiftSheet {
  const tpl = shiftTemplates(settings)[index];
  const readings: Record<string, NozzleReading> = {};
  for (const n of machine.nozzles) readings[n.id] = { opening: openings[n.id] ?? '', closing: '', testing: '' };
  return {
    id: uid(),
    templateId: tpl?.id ?? '',
    label: tpl?.name ?? '',
    start: tpl?.start ?? '',
    end: tpl?.end ?? '',
    staffId: '',
    attendant: '',
    readings,
    cashPaise: 0,
    online: [],
    card: [],
    dues: [],
    extra: {},
    expenses: [],
    remark: '',
  };
}

/** Appends the next shift; its openings are the previous shift's closings. Mutates. */
export function addShift(settings: Settings, sheet: MachineSheet, machine: Machine): ShiftSheet {
  const shifts = ensureShifts(sheet);
  // Splitting an untimed day: the first shift becomes the first timing (e.g. Morning).
  const first = shifts[0];
  const tpl0 = shiftTemplates(settings)[0];
  if (shifts.length === 1 && first && !first.templateId && !first.label && tpl0) {
    first.templateId = tpl0.id;
    first.label = tpl0.name;
    first.start ||= tpl0.start;
    first.end ||= tpl0.end;
  }
  const last = shifts[shifts.length - 1];
  const openings: Record<string, string> = {};
  for (const n of machine.nozzles) {
    const c = last?.readings[n.id]?.closing ?? '';
    openings[n.id] = isValidReading(c) ? c.trim() : '';
  }
  const shift = newShift(settings, machine, shifts.length, openings);
  shifts.push(shift);
  return shift;
}

/**
 * Sets one reading. The handover reading is one number: changing a shift's
 * closing also updates the next shift's opening (when blank or still equal to
 * the old closing), and an opening fills the previous shift's blank closing. Mutates.
 */
export function setShiftReading(sheet: MachineSheet, shiftIndex: number, nozzleId: string, field: keyof NozzleReading, value: string) {
  const shifts = ensureShifts(sheet);
  const sh = shifts[shiftIndex];
  if (!sh) return;
  const cur = sh.readings[nozzleId] ?? blankReading();
  sh.readings[nozzleId] = { ...cur, [field]: value };
  if (field === 'opening') {
    // Handover: the previous worker's missing closing is this opening.
    const prev = shifts[shiftIndex - 1];
    if (!prev) return;
    const pr = prev.readings[nozzleId] ?? blankReading();
    if (!pr.closing.trim() || pr.closing.trim() === cur.opening.trim()) prev.readings[nozzleId] = { ...pr, closing: value };
    return;
  }
  if (field !== 'closing') return;
  const next = shifts[shiftIndex + 1];
  if (!next) return;
  const nr = next.readings[nozzleId] ?? blankReading();
  if (!nr.opening.trim() || nr.opening.trim() === cur.closing.trim()) next.readings[nozzleId] = { ...nr, opening: value };
}

/** Worker name for a shift: the staff record if linked, else the typed name. */
export function shiftStaffName(settings: Settings, shift: ShiftSheet): string {
  const st = shift.staffId ? staffList(settings).find((x) => x.id === shift.staffId) : undefined;
  return st?.name ?? shift.attendant.trim();
}

export function shiftDisplayLabel(settings: Settings, shift: ShiftSheet, index: number): string {
  const lang = settings.language;
  const tpl = shiftTemplates(settings).find((x) => x.id === shift.templateId);
  const name = tpl ? (lang === 'bn' && tpl.nameBn ? tpl.nameBn : tpl.name) : shift.label;
  return name || `${lang === 'bn' ? 'শিফট' : 'Shift'} ${index + 1}`;
}

export type RowStatus = 'empty' | 'ok' | 'error';

export interface NozzleRow {
  nozzle: NozzleConfig;
  product: Product | undefined;
  reading: NozzleReading;
  status: RowStatus;
  error?: 'closingLess' | 'invalid' | 'testingTooHigh';
  warning?: 'carryMismatch' | 'bigJump';
  expectedOpening?: string;
  litresCenti: number;
}

export interface ProductLine {
  product: Product;
  litresCenti: number;
  ratePaise: number;
  amountPaise: number;
}

/** Money + litres for one shift (or, aggregated, for a whole machine). */
interface CalcCore {
  rows: NozzleRow[];
  products: ProductLine[];
  salePaise: number;
  cashPaise: number;
  onlinePaise: number;
  cardPaise: number;
  duePaise: number;
  extraPaise: Record<string, number>;
  extraTotalPaise: number;
  /** Expenses the worker paid from the shift's cash – they account for missing cash. */
  shiftExpensesPaise: number;
  /** Non-fuel money inside the handed-over cash / slips (other cash in). */
  otherInPaise: number;
  /** Customers' deposits towards dues taken during the shift (inside cash / P.T.M). */
  depositPaise: number;
  /** Lubricants sold in the shift (money inside the cash / slips). */
  lubePaise: number;
  /**
   * What the worker accounts for the fuel sold:
   * cash + P.T.M + card + other methods + dues + expenses − other cash in − deposits.
   */
  collectedPaise: number;
  /** Cash the worker should hand over: sale + other in + deposits − slips − dues − expenses. */
  expectedCashPaise: number;
  /** Note count of the cash (0 when not counted). */
  notesPaise: number;
  diffPaise: number;
  filledNozzles: number;
  hasError: boolean;
  complete: boolean;
}

export interface ShiftCalc extends CalcCore {
  shift: ShiftSheet;
  index: number;
  staffName: string;
  label: string;
}

export interface SheetCalc {
  machine: Machine;
  sheet: MachineSheet;
  /** One entry per worker shift; machine figures below are their sum. */
  shifts: ShiftCalc[];
  rows: NozzleRow[];
  products: ProductLine[];
  salePaise: number;
  cashPaise: number;
  onlinePaise: number;
  cardPaise: number;
  duePaise: number;
  /** PaymentMethod.id → paise for the extra methods (PPM, PPS …). */
  extraPaise: Record<string, number>;
  extraTotalPaise: number;
  shiftExpensesPaise: number;
  otherInPaise: number;
  depositPaise: number;
  lubePaise: number;
  collectedPaise: number;
  /** collected − sale. Negative = short, positive = excess. */
  diffPaise: number;
  filledNozzles: number;
  hasError: boolean;
  complete: boolean;
}

export interface DayCalc {
  day: DayRecord;
  sheets: SheetCalc[];
  products: ProductLine[];
  litresCenti: number;
  salePaise: number;
  cashPaise: number;
  onlinePaise: number;
  cardPaise: number;
  duePaise: number;
  extraPaise: Record<string, number>;
  extraTotalPaise: number;
  collectedPaise: number;
  diffPaise: number;
  receiptsCashPaise: number;
  receiptsOnlinePaise: number;
  otherCashPaise: number;
  /** Expenses paid from the cash drawer at day end (Day Closing). */
  expensesPaise: number;
  /** Expenses workers paid from their shift cash (meter sheet). */
  shiftExpensesPaise: number;
  /** Non-fuel money workers took in during shifts (already inside their cash). */
  shiftOtherInPaise: number;
  /** Due deposits workers took during shifts (already inside their cash / P.T.M). */
  shiftDepositPaise: number;
  /** Lubricants sold in shifts (already inside their cash / slips). */
  shiftLubePaise: number;
  /** All of today's expenses. */
  totalExpensesPaise: number;
  /** Today's sale minus all expenses. */
  netAfterExpensesPaise: number;
  /** Cash that should physically be in the drawer. */
  expectedCashPaise: number;
  /** Cash deposited in the bank today. */
  bankPaise: number;
  /** Today's total balance: cash in hand (counted, else expected) − bank deposit. */
  totalBalancePaise: number;
  countedCashPaise: number;
  /** counted − expected. */
  cashDiffPaise: number;
  /** All digital money: P.T.M/UPI from sheets + due received online. */
  totalOnlinePaise: number;
  denominationsEntered: boolean;
  complete: boolean;
  hasError: boolean;
}

export function sortedDates(data: AppData) {
  return Object.keys(data.days).sort();
}

/**
 * A shift somebody actually worked: has a worker, a closing reading or money.
 * Untouched placeholder shifts (e.g. the blank "Morning" of a day nobody used) are skipped.
 */
export function shiftWorked(sh: ShiftSheet): boolean {
  return (
    !!sh.staffId ||
    !!sh.attendant.trim() ||
    Object.values(sh.readings ?? {}).some((r) => r?.closing?.trim()) ||
    sh.cashPaise > 0 ||
    sh.online.length > 0 ||
    sh.card.length > 0 ||
    sh.dues.length > 0 ||
    Object.values(sh.extra ?? {}).some((x) => x.length > 0) ||
    (sh.expenses ?? []).length > 0 ||
    (sh.otherIn ?? []).length > 0 ||
    (sh.deposits ?? []).length > 0 ||
    (sh.lubes ?? []).length > 0 ||
    (sh.gifts ?? []).length > 0
  );
}

/**
 * Opening for the first shift of `date`: the closing of the last shift that was
 * worked on this nozzle's machine on an earlier day. If that worker never entered
 * the closing, the opening is left blank to be read off the meter – falling back
 * to an older reading would count the same litres twice.
 */
export function previousClosing(data: AppData, date: string, nozzle: NozzleConfig): string {
  const dates = sortedDates(data).filter((d) => d < date).reverse();
  for (const d of dates) {
    for (const sheet of Object.values(data.days[d].sheets)) {
      const shifts = getShifts(sheet);
      if (!shifts.some((sh) => sh.readings?.[nozzle.id])) continue; // another machine
      const last = [...shifts].reverse().find(shiftWorked);
      if (!last) continue; // machine not used that day
      const c = last.readings[nozzle.id]?.closing ?? '';
      return isValidReading(c) ? c.trim() : '';
    }
  }
  return nozzle.initialReading;
}

export function emptySheet(machine: Machine): MachineSheet {
  return {
    machineId: machine.id,
    shifts: [],
    attendant: '',
    readings: {},
    cashPaise: 0,
    online: [],
    card: [],
    dues: [],
    extra: {},
    remark: '',
  };
}

/** Builds a new day with openings carried forward and today's default rates. */
export function createDay(data: AppData, date: string): DayRecord {
  const rates: Record<string, number> = {};
  for (const p of data.settings.products) rates[p.id] = p.ratePaise;
  const sheets: Record<string, MachineSheet> = {};
  for (const m of data.settings.machines.filter((m) => m.active)) {
    const sheet = emptySheet(m);
    const openings: Record<string, string> = {};
    for (const n of m.nozzles) openings[n.id] = previousClosing(data, date, n);
    sheet.shifts = [newShift(data.settings, m, 0, openings)];
    sheets[m.id] = sheet;
  }
  return {
    date,
    rates,
    sheets,
    closing: { denominations: {}, otherCash: [], expenses: [] },
    locked: false,
    updatedAt: new Date().toISOString(),
  };
}

function computeRow(nozzle: NozzleConfig, reading: NozzleReading, settings: Settings, expected: string | undefined): NozzleRow {
  const product = settings.products.find((p) => p.id === nozzle.productId);
  const row: NozzleRow = { nozzle, product, reading, status: 'empty', litresCenti: 0 };

  if (expected && isValidReading(expected) && isValidReading(reading.opening) && !new Decimal(expected).eq(reading.opening)) {
    row.warning = 'carryMismatch';
    row.expectedOpening = expected;
  }

  if (!reading.closing.trim()) return row;
  if (!isValidReading(reading.opening) || !isValidReading(reading.closing) || (reading.testing.trim() && isNaN(Number(reading.testing)))) {
    return { ...row, status: 'error', error: 'invalid' };
  }
  if (new Decimal(reading.closing).lessThan(reading.opening)) {
    return { ...row, status: 'error', error: 'closingLess' };
  }
  try {
    const res = calculateNozzleLitres({
      productId: nozzle.productId,
      openingReading: reading.opening.trim(),
      closingReading: reading.closing.trim(),
      testingLitres: reading.testing.trim() || 0,
    });
    row.status = 'ok';
    row.litresCenti = res.litresCenti;
    if (res.litresCenti > SUSPICIOUS_LITRES * 100) row.warning = 'bigJump';
    return row;
  } catch {
    return { ...row, status: 'error', error: 'testingTooHigh' };
  }
}

function productLines(settings: Settings, day: DayRecord, machine: Machine, rows: NozzleRow[]): ProductLine[] {
  // Product subtotal, rounded per the station's notebook rule.
  const okRows = rows.filter((r) => r.status === 'ok' && r.product);
  const nozzleResults = okRows.map((r) => ({
    productId: r.nozzle.productId,
    openingReading: r.reading.opening,
    closingReading: r.reading.closing,
    testingLitres: '0',
    litres: new Decimal(r.litresCenti).dividedBy(100).toFixed(2),
    litresCenti: r.litresCenti,
  }));
  const usedProducts = settings.products.filter((p) => machine.nozzles.some((n) => n.productId === p.id));
  const totals = calculateProductTotals(
    nozzleResults,
    usedProducts.map((p) => ({ productId: p.id, ratePaise: day.rates[p.id] ?? p.ratePaise })),
    settings.roundingMode
  );
  return usedProducts.map((p) => {
    const t = totals.find((x) => x.productId === p.id);
    return { product: p, litresCenti: t?.litresCenti ?? 0, ratePaise: day.rates[p.id] ?? p.ratePaise, amountPaise: t?.amountPaise ?? 0 };
  });
}

function computeShift(data: AppData, day: DayRecord, machine: Machine, shift: ShiftSheet, index: number, prev: ShiftSheet | undefined): ShiftCalc {
  const settings = data.settings;
  const rows = machine.nozzles.map((n) => {
    // First shift continues from the previous day; later shifts from the shift before.
    const expected = prev ? prev.readings[n.id]?.closing : previousClosing(data, day.date, n);
    return computeRow(n, shift.readings[n.id] ?? { opening: prev ? '' : n.initialReading, closing: '', testing: '' }, settings, expected);
  });
  const products = productLines(settings, day, machine, rows);
  const salePaise = products.reduce((a, b) => a + b.amountPaise, 0);
  const onlinePaise = sumPaise(shift.online);
  const cardPaise = sumPaise(shift.card);
  const duePaise = sumPaise(shift.dues);
  const extraPaise: Record<string, number> = {};
  for (const [id, entries] of Object.entries(shift.extra ?? {})) extraPaise[id] = sumPaise(entries);
  const extraTotalPaise = Object.values(extraPaise).reduce((a, b) => a + b, 0);
  const shiftExpensesPaise = sumPaise(shift.expenses ?? []);
  const otherInPaise = sumPaise(shift.otherIn ?? []);
  const depositPaise = sumPaise(shift.deposits ?? []);
  const lubePaise = lubeSalePaise(shift.lubes);
  // Lubricant money is in the handed-over cash / slips but isn't fuel sale.
  const collectedPaise = shift.cashPaise + onlinePaise + cardPaise + duePaise + extraTotalPaise + shiftExpensesPaise - otherInPaise - depositPaise - lubePaise;
  const expectedCashPaise = salePaise + otherInPaise + depositPaise + lubePaise - onlinePaise - cardPaise - extraTotalPaise - duePaise - shiftExpensesPaise;
  const filledNozzles = rows.filter((r) => r.status === 'ok').length;
  return {
    shift,
    index,
    staffName: shiftStaffName(settings, shift),
    label: shiftDisplayLabel(settings, shift, index),
    rows,
    products,
    salePaise,
    cashPaise: shift.cashPaise,
    onlinePaise,
    cardPaise,
    duePaise,
    extraPaise,
    extraTotalPaise,
    shiftExpensesPaise,
    otherInPaise,
    depositPaise,
    lubePaise,
    collectedPaise,
    expectedCashPaise,
    notesPaise: denominationTotal(shift.cashNotes ?? {}),
    diffPaise: collectedPaise - salePaise,
    filledNozzles,
    hasError: rows.some((r) => r.status === 'error'),
    complete: filledNozzles === rows.length && rows.length > 0,
  };
}

export function computeSheet(data: AppData, day: DayRecord, machine: Machine): SheetCalc {
  const sheet = day.sheets[machine.id] ?? createDay(data, day.date).sheets[machine.id] ?? emptySheet(machine);
  const shiftList = getShifts(sheet);
  const shifts = shiftList.map((sh, i) => computeShift(data, day, machine, sh, i, shiftList[i - 1]));

  // Machine view of each nozzle across all shifts: first opening → last closing.
  const rows: NozzleRow[] = machine.nozzles.map((n, i) => {
    const per = shifts.map((sc) => sc.rows[i]);
    const first = per[0];
    const lastClosing = [...per].reverse().find((r) => r.reading.closing.trim())?.reading.closing ?? '';
    const err = per.find((r) => r.status === 'error');
    return {
      nozzle: n,
      product: first?.product,
      reading: { opening: first?.reading.opening ?? '', closing: lastClosing, testing: '' },
      status: err ? 'error' : per.length && per.every((r) => r.status === 'ok') ? 'ok' : 'empty',
      error: err?.error,
      warning: per.find((r) => r.warning)?.warning,
      expectedOpening: per.find((r) => r.warning)?.expectedOpening,
      litresCenti: per.reduce((a, r) => a + r.litresCenti, 0),
    };
  });

  const productMap = new Map<string, ProductLine>();
  for (const sc of shifts) {
    for (const pl of sc.products) {
      const cur = productMap.get(pl.product.id);
      if (cur) {
        cur.litresCenti += pl.litresCenti;
        cur.amountPaise += pl.amountPaise;
      } else productMap.set(pl.product.id, { ...pl });
    }
  }
  const products = [...productMap.values()];
  const sum = (k: keyof CalcCore) => shifts.reduce((a, sc) => a + (sc[k] as number), 0);
  const extraPaise: Record<string, number> = {};
  for (const sc of shifts) for (const [id, v] of Object.entries(sc.extraPaise)) extraPaise[id] = (extraPaise[id] ?? 0) + v;
  const salePaise = sum('salePaise');
  const collectedPaise = sum('collectedPaise');
  const filledNozzles = rows.filter((r) => r.status === 'ok').length;

  return {
    machine,
    sheet,
    shifts,
    rows,
    products,
    salePaise,
    cashPaise: sum('cashPaise'),
    onlinePaise: sum('onlinePaise'),
    cardPaise: sum('cardPaise'),
    duePaise: sum('duePaise'),
    extraPaise,
    extraTotalPaise: sum('extraTotalPaise'),
    shiftExpensesPaise: sum('shiftExpensesPaise'),
    otherInPaise: sum('otherInPaise'),
    depositPaise: sum('depositPaise'),
    lubePaise: sum('lubePaise'),
    collectedPaise,
    diffPaise: collectedPaise - salePaise,
    filledNozzles,
    hasError: shifts.some((sc) => sc.hasError),
    complete: shifts.length > 0 && shifts.every((sc) => sc.complete),
  };
}

export function denominationTotal(denoms: Record<string, number>) {
  let total = 0;
  for (const [note, count] of Object.entries(denoms)) {
    if (!count) continue;
    total += note === 'coins' ? Math.round(count * 100) : Number(note) * count * 100;
  }
  return total;
}

export function sheetMachines(data: AppData, day: DayRecord): Machine[] {
  // Machines that are active, plus any inactive machine that already has a sheet that day.
  return data.settings.machines.filter((m) => m.active || day.sheets[m.id]);
}

export function computeDay(data: AppData, day: DayRecord): DayCalc {
  const sheets = sheetMachines(data, day).map((m) => computeSheet(data, day, m));

  const productMap = new Map<string, ProductLine>();
  for (const s of sheets) {
    for (const pl of s.products) {
      const cur = productMap.get(pl.product.id);
      if (cur) {
        cur.litresCenti += pl.litresCenti;
        cur.amountPaise += pl.amountPaise;
      } else productMap.set(pl.product.id, { ...pl });
    }
  }
  const products = data.settings.products.map((p) => productMap.get(p.id)).filter(Boolean) as ProductLine[];

  const add = (k: keyof SheetCalc) => sheets.reduce((a, s) => a + (s[k] as number), 0);
  const salePaise = add('salePaise');
  const cashPaise = add('cashPaise');
  const onlinePaise = add('onlinePaise');
  const cardPaise = add('cardPaise');
  const duePaise = add('duePaise');
  const collectedPaise = add('collectedPaise');
  const extraTotalPaise = add('extraTotalPaise');
  const extraPaise: Record<string, number> = {};
  for (const s of sheets) for (const [id, v] of Object.entries(s.extraPaise)) extraPaise[id] = (extraPaise[id] ?? 0) + v;

  const receipts = data.receipts.filter((r) => r.date === day.date);
  const receiptsCashPaise = sumPaise(receipts.filter((r) => r.mode === 'cash'));
  const receiptsOnlinePaise = sumPaise(receipts.filter((r) => r.mode === 'online'));
  const otherCashPaise = sumPaise(day.closing.otherCash);
  const expensesPaise = sumPaise(day.closing.expenses);
  // Shift expenses were paid before the cash was handed over, so the handed-over
  // cash is already net of them – only drawer expenses reduce the expected cash.
  const shiftExpensesPaise = add('shiftExpensesPaise');
  const totalExpensesPaise = expensesPaise + shiftExpensesPaise;
  const expectedCashPaise = cashPaise + receiptsCashPaise + otherCashPaise - expensesPaise;
  const countedCashPaise = denominationTotal(day.closing.denominations);
  const bankPaise = sumPaise(day.closing.bank ?? []);

  return {
    day,
    sheets,
    products,
    litresCenti: products.reduce((a, b) => a + b.litresCenti, 0),
    salePaise,
    cashPaise,
    onlinePaise,
    cardPaise,
    duePaise,
    extraPaise,
    extraTotalPaise,
    collectedPaise,
    diffPaise: collectedPaise - salePaise,
    receiptsCashPaise,
    receiptsOnlinePaise,
    otherCashPaise,
    expensesPaise,
    shiftExpensesPaise,
    shiftOtherInPaise: add('otherInPaise'),
    shiftDepositPaise: add('depositPaise'),
    shiftLubePaise: add('lubePaise'),
    totalExpensesPaise,
    netAfterExpensesPaise: salePaise - totalExpensesPaise,
    expectedCashPaise,
    bankPaise,
    totalBalancePaise: (countedCashPaise > 0 ? countedCashPaise : expectedCashPaise) - bankPaise,
    countedCashPaise,
    cashDiffPaise: countedCashPaise - expectedCashPaise,
    totalOnlinePaise: onlinePaise + receiptsOnlinePaise,
    denominationsEntered: countedCashPaise > 0,
    complete: sheets.length > 0 && sheets.every((s) => s.complete),
    hasError: sheets.some((s) => s.hasError),
  };
}

export interface CustomerBalance {
  customerId: string;
  salesPaise: number;
  receivedPaise: number;
  balancePaise: number;
  lastDate?: string;
}

export function customerBalances(data: AppData): Map<string, CustomerBalance> {
  const map = new Map<string, CustomerBalance>();
  for (const c of data.customers) {
    map.set(c.id, { customerId: c.id, salesPaise: 0, receivedPaise: 0, balancePaise: c.openingDuePaise });
  }
  for (const day of Object.values(data.days)) {
    for (const sheet of Object.values(day.sheets)) {
      for (const sh of getShifts(sheet)) {
        for (const d of sh.dues) {
          const b = d.customerId ? map.get(d.customerId) : undefined;
          if (!b) continue;
          b.salesPaise += d.amountPaise;
          b.balancePaise += d.amountPaise;
          if (!b.lastDate || day.date > b.lastDate) b.lastDate = day.date;
        }
        // Deposit taken at the pump: pays off dues; more than owed becomes advance.
        for (const d of sh.deposits ?? []) {
          const b = d.customerId ? map.get(d.customerId) : undefined;
          if (!b) continue;
          b.receivedPaise += d.amountPaise;
          b.balancePaise -= d.amountPaise;
          if (!b.lastDate || day.date > b.lastDate) b.lastDate = day.date;
        }
      }
    }
  }
  for (const r of data.receipts) {
    const b = map.get(r.customerId);
    if (!b) continue;
    if (r.mode === 'credit') {
      // Due added by hand: increases what the customer owes.
      b.salesPaise += r.amountPaise;
      b.balancePaise += r.amountPaise;
    } else {
      b.receivedPaise += r.amountPaise;
      b.balancePaise -= r.amountPaise;
    }
    if (!b.lastDate || r.date > b.lastDate) b.lastDate = r.date;
  }
  return map;
}

/** Where a ledger line lives, so it can be edited or deleted. */
export type LedgerRef =
  | { type: 'sheet'; date: string; machineId: string; shiftId: string; entryId: string; locked: boolean; list?: 'dues' | 'deposits' }
  | { type: 'receipt'; id: string };

export type LedgerLine = {
  date: string;
  kind: 'sale' | 'receipt';
  amountPaise: number;
  note: string;
  machine?: string;
  /** cash / online for payments, credit for a due added by hand. */
  mode?: 'cash' | 'online' | 'credit';
  ref: LedgerRef;
};

export function customerLedger(data: AppData, customerId: string): LedgerLine[] {
  const lines: LedgerLine[] = [];
  for (const day of Object.values(data.days)) {
    for (const sheet of Object.values(day.sheets)) {
      const machine = data.settings.machines.find((m) => m.id === sheet.machineId)?.name;
      for (const sh of getShifts(sheet)) {
        for (const d of sh.dues) {
          if (d.customerId !== customerId) continue;
          lines.push({
            date: day.date,
            kind: 'sale',
            amountPaise: d.amountPaise,
            note: d.note ?? '',
            machine,
            ref: { type: 'sheet', date: day.date, machineId: sheet.machineId, shiftId: sh.id, entryId: d.id, locked: day.locked },
          });
        }
        for (const d of sh.deposits ?? []) {
          if (d.customerId !== customerId) continue;
          lines.push({
            date: day.date,
            kind: 'receipt',
            amountPaise: d.amountPaise,
            note: d.note ?? '',
            machine,
            mode: d.mode ?? 'cash',
            ref: { type: 'sheet', date: day.date, machineId: sheet.machineId, shiftId: sh.id, entryId: d.id, locked: day.locked, list: 'deposits' },
          });
        }
      }
    }
  }
  for (const r of data.receipts) {
    if (r.customerId !== customerId) continue;
    lines.push({
      date: r.date,
      kind: r.mode === 'credit' ? 'sale' : 'receipt',
      amountPaise: r.amountPaise,
      note: r.note,
      mode: r.mode,
      ref: { type: 'receipt', id: r.id },
    });
  }
  return lines.sort((a, b) => a.date.localeCompare(b.date));
}

/** Customers shown in lists (deleted ones hidden). */
export function liveCustomers(data: AppData): Customer[] {
  return data.customers.filter((c) => !c.deleted);
}

/** Has the customer any dues or payments recorded? */
export function customerHasHistory(data: AppData, customerId: string): boolean {
  return customerLedger(data, customerId).length > 0;
}

/**
 * Edits a due entry made on a meter sheet. Mutates the draft; returns false
 * if the day is locked or the entry can't be found.
 */
export function editSheetDue(draft: AppData, ref: Extract<LedgerRef, { type: 'sheet' }>, patch: { amountPaise?: number; note?: string } | null): boolean {
  const day = draft.days[ref.date];
  if (!day || day.locked) return false;
  const sheet = day.sheets[ref.machineId];
  if (!sheet) return false;
  const shifts = ensureShifts(sheet);
  const sh = shifts.find((x) => x.id === ref.shiftId) ?? shifts[0];
  const list = ref.list === 'deposits' ? (sh.deposits ??= []) : sh.dues;
  const i = list.findIndex((d) => d.id === ref.entryId);
  if (i < 0) return false;
  if (patch === null) list.splice(i, 1);
  else list[i] = { ...list[i], ...patch };
  day.updatedAt = new Date().toISOString();
  return true;
}

/* ---------------- expenses ---------------- */

export interface ExpenseLine {
  id: string;
  label: string;
  amountPaise: number;
  /** 'shift' = paid by a worker from shift cash; 'drawer' = paid at day end. */
  source: 'shift' | 'drawer';
  machineName?: string;
  shiftLabel?: string;
  staffName?: string;
}

/** Every expense of the day, worker-paid first, then drawer expenses. */
export function dayExpenseLines(calc: DayCalc): ExpenseLine[] {
  const out: ExpenseLine[] = [];
  for (const s of calc.sheets) {
    for (const sc of s.shifts) {
      for (const e of sc.shift.expenses ?? []) {
        out.push({ ...e, source: 'shift', machineName: s.machine.name, shiftLabel: sc.label, staffName: sc.staffName });
      }
    }
  }
  for (const e of calc.day.closing.expenses) out.push({ ...e, source: 'drawer' });
  return out;
}

/* ---------------- staff attendance ---------------- */

export interface ShiftRecord {
  date: string;
  machineId: string;
  machineName: string;
  index: number;
  label: string;
  start: string;
  end: string;
  /** Staff id, or "name:<lowercase name>" for a typed name not in the staff list. */
  staffKey: string;
  staffName: string;
  litresCenti: number;
  salePaise: number;
  collectedPaise: number;
  diffPaise: number;
  complete: boolean;
  hasError: boolean;
}

export function staffKeyFor(settings: Settings, shift: ShiftSheet): string {
  if (shift.staffId && staffList(settings).some((x) => x.id === shift.staffId)) return shift.staffId;
  const name = shift.attendant.trim().toLowerCase();
  if (!name) return '';
  const match = staffList(settings).find((x) => x.name.trim().toLowerCase() === name);
  return match ? match.id : `name:${name}`;
}

/** Every recorded shift between two dates (inclusive), for attendance & performance. */
export function shiftRecords(data: AppData, from: string, to: string): ShiftRecord[] {
  const out: ShiftRecord[] = [];
  for (const date of sortedDates(data)) {
    if (date < from || date > to) continue;
    const calc = computeDay(data, data.days[date]);
    for (const s of calc.sheets) {
      for (const sc of s.shifts) {
        const touched = sc.filledNozzles > 0 || sc.collectedPaise > 0 || !!sc.staffName;
        if (!touched) continue;
        out.push({
          date,
          machineId: s.machine.id,
          machineName: s.machine.name,
          index: sc.index,
          label: sc.label,
          start: sc.shift.start,
          end: sc.shift.end,
          staffKey: staffKeyFor(data.settings, sc.shift),
          staffName: sc.staffName,
          litresCenti: sc.rows.reduce((a, r) => a + r.litresCenti, 0),
          salePaise: sc.salePaise,
          collectedPaise: sc.collectedPaise,
          diffPaise: sc.diffPaise,
          complete: sc.complete,
          hasError: sc.hasError,
        });
      }
    }
  }
  return out;
}

export { RoundingMode };

/* ---------------- fuel (tank) stock ---------------- */

export interface StockLine {
  productId: string;
  /** All in centilitres. */
  openingCenti: number;
  receivedCenti: number;
  soldCenti: number;
  closingCenti: number;
  /** Opening was set by hand on this day (dip / first day). */
  setByHand: boolean;
}

/** Litres sold per product on a day (net of testing – test fuel goes back to the tank). */
export function soldByProduct(data: AppData, day: DayRecord): Record<string, number> {
  const out: Record<string, number> = {};
  for (const pl of computeDay(data, day).products) out[pl.product.id] = pl.litresCenti;
  return out;
}

/**
 * The day's stock from the stock carried in from the day before:
 * opening (hand-set opening wins) + received on invoices − sold = closing.
 */
export function stockFromOpening(products: { id: string }[], day: DayRecord, carried: Record<string, number>, sold: Record<string, number>): StockLine[] {
  const set = day.stock?.opening ?? {};
  return products.map((p) => {
    const hand = typeof set[p.id] === 'number';
    const openingCenti = hand ? set[p.id] : carried[p.id] ?? 0;
    const receivedCenti = (day.stock?.invoices ?? []).reduce((a, inv) => a + (inv.litres[p.id] ?? 0), 0);
    const soldCenti = sold[p.id] ?? 0;
    return { productId: p.id, openingCenti, receivedCenti, soldCenti, closingCenti: openingCenti + receivedCenti - soldCenti, setByHand: hand };
  });
}

const stockMemo = new WeakMap<AppData, Map<string, Record<string, number>>>();

/** Closing stock carried into `date` (the closing of the last earlier day), walking forward from the first day. */
export function carriedStock(data: AppData, date: string): Record<string, number> {
  let memo = stockMemo.get(data);
  if (!memo) stockMemo.set(data, (memo = new Map()));
  const hit = memo.get(date);
  if (hit) return hit;
  let running: Record<string, number> = {};
  for (const d of sortedDates(data)) {
    if (d >= date) break;
    const cached = memo.get(`close:${d}`);
    if (cached) {
      running = cached;
      continue;
    }
    const day = data.days[d];
    const lines = stockFromOpening(data.settings.products, day, running, soldByProduct(data, day));
    running = Object.fromEntries(lines.map((l) => [l.productId, l.closingCenti]));
    memo.set(`close:${d}`, running);
  }
  memo.set(date, running);
  return running;
}

/** Tank stock for a day: per product opening, received, sold and closing. */
export function fuelStock(data: AppData, day: DayRecord): StockLine[] {
  return stockFromOpening(data.settings.products, day, carriedStock(data, day.date), soldByProduct(data, day));
}

/** Has the station started keeping stock (any hand-set opening or invoice on or before this date)? */
export function stockStarted(data: AppData, upto: string): boolean {
  return Object.values(data.days).some((d) => d.date <= upto && (Object.keys(d.stock?.opening ?? {}).length > 0 || (d.stock?.invoices ?? []).length > 0));
}
