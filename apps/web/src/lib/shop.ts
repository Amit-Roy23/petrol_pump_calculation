import type { AppData, DayRecord, GiftEntry, LubeSale, PumpShopSettings, Settings, ShiftSheet } from './types';

/*
 * The petrol pump's small counter: lubricants sold by the staff in their
 * shift, and soap given free as a gift. Stock is counted in pieces:
 *
 *   stock = opening stock (settings) + received (each day) − sold / given (every shift)
 *
 * The lubricant money is part of the cash / slips the worker hands over, so
 * it adds to the cash the shift should hand over (like "other cash in").
 */

export const SOAP_ID = 'soap';

export function pumpShop(settings: Pick<Settings, 'pumpShop'>): PumpShopSettings {
  const s = settings.pumpShop;
  return { lubricants: Array.isArray(s?.lubricants) ? s.lubricants : [], soapOpeningStock: typeof s?.soapOpeningStock === 'number' ? s.soapOpeningStock : 0 };
}

export const lubePaise = (lubes: LubeSale[] | undefined) => (lubes ?? []).reduce((a, x) => a + (x.amountPaise || 0), 0);
export const lubeQty = (lubes: LubeSale[] | undefined, itemId?: string) => (lubes ?? []).filter((x) => !itemId || x.itemId === itemId).reduce((a, x) => a + (x.qty || 0), 0);
export const giftQty = (gifts: GiftEntry[] | undefined) => (gifts ?? []).reduce((a, x) => a + (x.qty || 0), 0);

/** Every shift of a day (all machines). */
function dayShifts(day: DayRecord): ShiftSheet[] {
  return Object.values(day.sheets ?? {}).flatMap((sh) => sh.shifts ?? []);
}

/** Pieces moved in a set of shifts: lubricant id → qty, plus soaps under SOAP_ID. */
export function shiftsOut(shifts: ShiftSheet[]): Record<string, number> {
  const out: Record<string, number> = {};
  for (const sh of shifts) {
    for (const l of sh.lubes ?? []) out[l.itemId] = (out[l.itemId] ?? 0) + (l.qty || 0);
    out[SOAP_ID] = (out[SOAP_ID] ?? 0) + giftQty(sh.gifts);
  }
  return out;
}

export interface ShopStockLine {
  id: string;
  name: string;
  /** Stock at the start of the day. */
  opening: number;
  received: number;
  /** Sold (lubricants) or given (soap) in the day's shifts. */
  out: number;
  closing: number;
}

/**
 * Stock for `date`, per lubricant and soap. `exceptShift` leaves one shift's
 * sales out of the day (what is available to that shift as it is being filled).
 */
export function shopStock(data: AppData, date: string, exceptShift?: string): ShopStockLine[] {
  const shop = pumpShop(data.settings);
  const items = [...shop.lubricants.map((l) => ({ id: l.id, name: l.name, opening: l.openingStock || 0 })), { id: SOAP_ID, name: '', opening: shop.soapOpeningStock || 0 }];
  const running: Record<string, number> = Object.fromEntries(items.map((i) => [i.id, i.opening]));
  const days = Object.values(data.days)
    .filter((d) => d.date < date)
    .sort((a, b) => a.date.localeCompare(b.date));
  for (const d of days) {
    for (const i of items) running[i.id] += i.id === SOAP_ID ? d.shopIn?.soap ?? 0 : d.shopIn?.lubes?.[i.id] ?? 0;
    const out = shiftsOut(dayShifts(d));
    for (const i of items) running[i.id] -= out[i.id] ?? 0;
  }
  const today = data.days[date];
  const out = today ? shiftsOut(dayShifts(today).filter((s) => s.id !== exceptShift)) : {};
  return items.map((i) => {
    const received = i.id === SOAP_ID ? today?.shopIn?.soap ?? 0 : today?.shopIn?.lubes?.[i.id] ?? 0;
    return { id: i.id, name: i.name, opening: running[i.id], received, out: out[i.id] ?? 0, closing: running[i.id] + received - (out[i.id] ?? 0) };
  });
}

/**
 * Staff phone: the server sends stock before all of my shifts of the day; take
 * off my other shifts (this one's sales are taken off by the form itself).
 */
export function staffAvail(serverAvail: Record<string, number> | null | undefined, day: DayRecord, meId: string, shiftId: string): Record<string, number> | null {
  if (!serverAvail) return null;
  const out = shiftsOut(dayShifts(day).filter((s) => s.staffId === meId && s.id !== shiftId));
  return Object.fromEntries(Object.entries(serverAvail).map(([id, n]) => [id, n - (out[id] ?? 0)]));
}

/** Pieces available to a shift: id → stock before this shift's own sales. */
export function availableTo(lines: ShopStockLine[]): Record<string, number> {
  return Object.fromEntries(lines.map((l) => [l.id, l.closing]));
}
