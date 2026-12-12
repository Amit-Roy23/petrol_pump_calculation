import { randomUUID } from 'crypto';
import type { Json, Store } from './store';

/*
 * Lubricants and gift soap at the petrol pump – server side of
 * apps/web/src/lib/shop.ts (same stock rule):
 *   stock = opening stock (settings) + received (day.shopIn) − sold / given (shifts' lubes / gifts)
 */

export const SOAP_ID = 'soap';
const MAX_ROWS = 200;
const MAX_QTY = 9999;
const MAX_PAISE = 100_000_000_00;

export interface LubeSale {
  id: string;
  itemId: string;
  qty: number;
  amountPaise: number;
}
export interface GiftEntry {
  id: string;
  carNo: string;
  oilPaise: number;
  qty: number;
}

interface ShopSettings {
  lubricants: { id: string; name: string; pricePaise: number; openingStock: number; active: boolean }[];
  soapOpeningStock: number;
}

export function shopSettings(settings: Json | null): ShopSettings {
  const s = settings?.pumpShop as Partial<ShopSettings> | undefined;
  const lubricants = Array.isArray(s?.lubricants) ? s.lubricants.filter((l) => l && typeof l.id === 'string') : [];
  return { lubricants, soapOpeningStock: typeof s?.soapOpeningStock === 'number' ? s.soapOpeningStock : 0 };
}

const int = (v: unknown, max: number) => (typeof v === 'number' && Number.isFinite(v) ? Math.min(max, Math.max(0, Math.floor(v))) : 0);
const str = (v: unknown, max: number) => (typeof v === 'string' ? v.trim().slice(0, max) : '');

/** A staff member's lubricant sales: known items, whole pieces, an amount. */
export function cleanLubes(settings: Json | null, v: unknown): LubeSale[] {
  if (!Array.isArray(v)) return [];
  const known = new Set(shopSettings(settings).lubricants.map((l) => l.id));
  const out: LubeSale[] = [];
  for (const raw of v.slice(0, MAX_ROWS)) {
    const x = raw as Partial<LubeSale> | null;
    if (!x || !known.has(String(x.itemId))) continue;
    const qty = int(x.qty, MAX_QTY);
    const amountPaise = int(x.amountPaise, MAX_PAISE);
    if (!qty || !amountPaise) continue;
    out.push({ id: str(x.id, 64) || randomUUID(), itemId: String(x.itemId), qty, amountPaise });
  }
  return out;
}

export function cleanGifts(v: unknown): GiftEntry[] {
  if (!Array.isArray(v)) return [];
  const out: GiftEntry[] = [];
  for (const raw of v.slice(0, MAX_ROWS)) {
    const x = raw as Partial<GiftEntry> | null;
    const carNo = str(x?.carNo, 20)
      .toUpperCase()
      .replace(/[^A-Z0-9]/g, '');
    const qty = int(x?.qty, 999);
    if (!x || !carNo || !qty) continue;
    out.push({ id: str(x.id, 64) || randomUUID(), carNo, oilPaise: int(x.oilPaise, MAX_PAISE), qty });
  }
  return out;
}

interface ShopDay {
  date: string;
  shopIn?: { lubes?: Record<string, number>; soap?: number };
  sheets?: Record<string, { shifts?: { staffId?: string; lubes?: LubeSale[]; gifts?: GiftEntry[] }[] }>;
}

/**
 * Pieces in stock for `date` before the sales of `staffId`'s own shifts that
 * day (the phone takes those off itself): lubricant id → qty, soap under "soap".
 * Null when the pump doesn't keep lubricants / soap.
 */
export async function shopAvailFor(store: Store, settings: Json | null, date: string, staffId: string): Promise<Record<string, number> | null> {
  const shop = shopSettings(settings);
  if (!shop.lubricants.length && !shop.soapOpeningStock) return null;
  const ids = [...shop.lubricants.map((l) => l.id), SOAP_ID];
  const stock: Record<string, number> = Object.fromEntries(shop.lubricants.map((l) => [l.id, int(l.openingStock, 1e9)]));
  stock[SOAP_ID] = int(shop.soapOpeningStock, 1e9);
  const [before, today] = await Promise.all([store.daysBefore(date, 5000), store.day(date)]);
  const days = [...(before as unknown as ShopDay[])].reverse();
  if (today) days.push(today as unknown as ShopDay);
  for (const d of days) {
    for (const id of ids) stock[id] += int(id === SOAP_ID ? d.shopIn?.soap : d.shopIn?.lubes?.[id], 1e9);
    for (const sheet of Object.values(d.sheets ?? {})) {
      for (const sh of sheet?.shifts ?? []) {
        if (d.date === date && sh.staffId === staffId) continue;
        for (const l of sh.lubes ?? []) if (l.itemId in stock) stock[l.itemId] -= int(l.qty, MAX_QTY);
        for (const g of sh.gifts ?? []) stock[SOAP_ID] -= int(g.qty, 999);
      }
    }
  }
  return stock;
}
