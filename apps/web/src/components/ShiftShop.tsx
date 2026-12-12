import { useState } from 'react';
import { Droplets, Gift, Plus, Trash2, TriangleAlert } from 'lucide-react';
import { useStore } from '../lib/store';
import { giftQty, lubePaise, lubeQty, pumpShop, SOAP_ID } from '../lib/shop';
import type { GiftEntry, Lubricant, LubeSale, Settings, ShiftSheet } from '../lib/types';
import { cn, rupee, uid } from '../lib/util';
import { MoneyInput } from './ui';

const int = (v: string) => Math.max(0, Math.min(9999, Math.floor(Number(v.replace(/\D/g, '')) || 0)));

/**
 * The staff sheet's counter part of a shift:
 *  - Lubricants: stock (auto) · pieces sold · amount → total pieces + amount
 *  - Gift (soap): stock (auto) · car no. · oil amount · soaps → total soaps given
 * `avail` = pieces in stock before this shift's own sales (id → qty, soap under "soap").
 */
export function ShiftShop({ shift, settings, locked, edit, avail }: { shift: ShiftSheet; settings: Settings; locked: boolean; edit: (fn: (s: ShiftSheet) => void) => void; avail: Record<string, number> | null }) {
  const shop = pumpShop(settings);
  const items = shop.lubricants.filter((l) => l.active || (shift.lubes ?? []).some((x) => x.itemId === l.id));
  const lubes = shift.lubes ?? [];
  const gifts = shift.gifts ?? [];
  if (!items.length && !shop.soapOpeningStock && !gifts.length && avail?.[SOAP_ID] === undefined) return null;

  const stockOf = (id: string) => (avail && avail[id] !== undefined ? avail[id] - (id === SOAP_ID ? giftQty(gifts) : lubeQty(lubes, id)) : null);
  const name = (id: string) => shop.lubricants.find((l) => l.id === id)?.name ?? '—';

  return (
    <div className="col-span-full space-y-3">
      {items.length > 0 && <Lubes items={items} lubes={lubes} locked={locked} stockOf={stockOf} name={name} onChange={(next) => edit((s) => (s.lubes = next))} />}
      <Gifts gifts={gifts} locked={locked} stock={stockOf(SOAP_ID)} onChange={(next) => edit((s) => (s.gifts = next))} />
    </div>
  );
}

function Stock({ n }: { n: number | null }) {
  const { t } = useStore();
  if (n === null) return null;
  return (
    <span className={cn('chip px-2 py-0.5 text-[11px]', n < 0 ? 'bg-bad-soft text-bad' : n === 0 ? 'bg-warn-soft text-warn' : 'bg-surface text-ink-2')}>
      {t('stockAuto')}: <b className="num">{n}</b>
    </span>
  );
}

function Lubes({ items, lubes, locked, stockOf, name, onChange }: { items: Lubricant[]; lubes: LubeSale[]; locked: boolean; stockOf: (id: string) => number | null; name: (id: string) => string; onChange: (next: LubeSale[]) => void }) {
  const { t } = useStore();
  const [itemId, setItemId] = useState(items[0]?.id ?? '');
  const [qty, setQty] = useState('1');
  const [amount, setAmount] = useState<number | null>(null); // null = price × qty
  const item = items.find((l) => l.id === itemId);
  const n = int(qty);
  const auto = (item?.pricePaise ?? 0) * n;
  const amt = amount ?? auto;
  const add = () => {
    if (!item || n < 1 || amt <= 0) return;
    onChange([...lubes, { id: uid(), itemId: item.id, qty: n, amountPaise: amt }]);
    setQty('1');
    setAmount(null);
  };
  const negative = items.some((l) => (stockOf(l.id) ?? 0) < 0);
  return (
    <div className="rounded-xl border border-line bg-sunk/60 p-3">
      <div className="mb-1 flex items-center justify-between">
        <div className="flex items-center gap-2 text-sm font-bold">
          <span className="grid h-7 w-7 place-items-center rounded-lg bg-diesel text-white">
            <Droplets className="h-4 w-4" />
          </span>
          {t('lubricants')}
        </div>
        <div className="num text-base font-bold">{rupee(lubePaise(lubes))}</div>
      </div>
      <p className="mb-2 text-[11px] text-ink-3">{t('lubricantsHint')}</p>
      {!locked && (
        <div className="space-y-2">
          <div className="flex flex-wrap items-center gap-2">
            <select className="input min-w-0 flex-1 py-2" value={itemId} onChange={(e) => (setItemId(e.target.value), setAmount(null))} aria-label={t('lubricant')}>
              {items
                .filter((l) => l.active)
                .map((l) => (
                  <option key={l.id} value={l.id}>
                    {l.name} · {rupee(l.pricePaise)}
                  </option>
                ))}
            </select>
            <Stock n={stockOf(itemId)} />
          </div>
          <div className="grid grid-cols-[70px_1fr_auto] items-end gap-2">
            <label className="block">
              <span className="label">{t('qtySell')}</span>
              <input className="input num px-2 py-2 text-center" inputMode="numeric" value={qty} onChange={(e) => (setQty(e.target.value.replace(/\D/g, '').slice(0, 4)), setAmount(null))} aria-label={t('qtySell')} />
            </label>
            <label className="block">
              <span className="label">{t('amount')}</span>
              <MoneyInput key={`${itemId}-${n}-${amount === null}`} value={amt} onCommit={(v) => setAmount(v)} ariaLabel={`${t('lubricants')} ${t('amount')}`} />
            </label>
            <button type="button" className="btn-primary px-3 py-2.5" disabled={!item || n < 1 || amt <= 0} onClick={add}>
              <Plus className="h-4 w-4" /> {t('add')}
            </button>
          </div>
        </div>
      )}
      {lubes.length > 0 && (
        <div className="mt-2 divide-y divide-line rounded-lg border border-line bg-surface">
          {lubes.map((x) => (
            <div key={x.id} className="flex items-center gap-2 px-2.5 py-1.5 text-sm">
              <span className="min-w-0 flex-1 truncate">{name(x.itemId)}</span>
              <span className="num w-10 text-center">× {x.qty}</span>
              <span className="num w-24 text-right font-semibold">{rupee(x.amountPaise)}</span>
              {!locked && (
                <button className="btn-quiet px-1 hover:text-bad" aria-label={t('delete')} onClick={() => onChange(lubes.filter((y) => y.id !== x.id))}>
                  <Trash2 className="h-3.5 w-3.5" />
                </button>
              )}
            </div>
          ))}
          <div className="flex items-center justify-between bg-sunk/50 px-2.5 py-1.5 text-sm font-bold">
            <span>{t('totalSellAmt')}</span>
            <span className="num">
              {lubeQty(lubes)} {t('pcs')} · {rupee(lubePaise(lubes))}
            </span>
          </div>
        </div>
      )}
      {negative && (
        <p className="mt-1.5 flex items-center gap-1 text-[11px] font-semibold text-bad">
          <TriangleAlert className="h-3.5 w-3.5" /> {t('shopStockNegative')}
        </p>
      )}
    </div>
  );
}

function Gifts({ gifts, locked, stock, onChange }: { gifts: GiftEntry[]; locked: boolean; stock: number | null; onChange: (next: GiftEntry[]) => void }) {
  const { t } = useStore();
  const [carNo, setCarNo] = useState('');
  const [oil, setOil] = useState(0);
  const [qty, setQty] = useState('1');
  const n = int(qty);
  const ok = !!carNo.trim() && n >= 1;
  const add = () => {
    if (!ok) return;
    onChange([...gifts, { id: uid(), carNo: carNo.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 20), oilPaise: oil, qty: n }]);
    setCarNo('');
    setOil(0);
    setQty('1');
  };
  return (
    <div className="rounded-xl border border-line bg-sunk/60 p-3">
      <div className="mb-1 flex items-center justify-between gap-2">
        <div className="flex items-center gap-2 text-sm font-bold">
          <span className="grid h-7 w-7 place-items-center rounded-lg bg-premium text-white">
            <Gift className="h-4 w-4" />
          </span>
          {t('giftSoap')}
        </div>
        <Stock n={stock} />
      </div>
      <p className="mb-2 text-[11px] text-ink-3">{t('giftHint')}</p>
      {!locked && (
        <div className="grid grid-cols-2 items-end gap-2 sm:grid-cols-[1fr_1fr_70px_auto]">
          <label className="block">
            <span className="label">{t('carNo')}</span>
            <input className="input num py-2 uppercase" value={carNo} placeholder="WB 12 AB 3456" onChange={(e) => setCarNo(e.target.value)} aria-label={t('carNo')} />
          </label>
          <label className="block">
            <span className="label">{t('oilAmountGift')}</span>
            <MoneyInput key={`oil-${gifts.length}`} value={oil} onCommit={setOil} ariaLabel={t('oilAmountGift')} />
          </label>
          <label className="block">
            <span className="label">{t('quantity')}</span>
            <input className="input num px-2 py-2 text-center" inputMode="numeric" value={qty} onChange={(e) => setQty(e.target.value.replace(/\D/g, '').slice(0, 3))} aria-label={`${t('giftSoap')} ${t('quantity')}`} />
          </label>
          <button type="button" className="btn-primary px-3 py-2.5" disabled={!ok} onClick={add}>
            <Plus className="h-4 w-4" /> {t('add')}
          </button>
        </div>
      )}
      {gifts.length > 0 && (
        <div className="mt-2 divide-y divide-line rounded-lg border border-line bg-surface">
          {gifts.map((x) => (
            <div key={x.id} className="flex items-center gap-2 px-2.5 py-1.5 text-sm">
              <span className="num min-w-0 flex-1 truncate font-semibold">{x.carNo}</span>
              <span className="num w-24 text-right text-ink-2">{x.oilPaise ? rupee(x.oilPaise) : '—'}</span>
              <span className="num w-12 text-center">× {x.qty}</span>
              {!locked && (
                <button className="btn-quiet px-1 hover:text-bad" aria-label={t('delete')} onClick={() => onChange(gifts.filter((y) => y.id !== x.id))}>
                  <Trash2 className="h-3.5 w-3.5" />
                </button>
              )}
            </div>
          ))}
          <div className="flex items-center justify-between bg-sunk/50 px-2.5 py-1.5 text-sm font-bold">
            <span>{t('totalGiftQty')}</span>
            <span className="num">
              {giftQty(gifts)} {t('pcs')}
            </span>
          </div>
        </div>
      )}
      {stock !== null && stock < 0 && (
        <p className="mt-1.5 flex items-center gap-1 text-[11px] font-semibold text-bad">
          <TriangleAlert className="h-3.5 w-3.5" /> {t('shopStockNegative')}
        </p>
      )}
    </div>
  );
}
