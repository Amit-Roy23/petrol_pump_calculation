import { Droplets, Gift, Plus, Trash2 } from 'lucide-react';
import { useStore } from '../lib/store';
import { pumpShop } from '../lib/shop';
import type { PumpShopSettings } from '../lib/types';
import { uid } from '../lib/util';
import { Card, MoneyInput, SectionTitle } from './ui';

const intVal = (v: string) => Math.max(0, Math.min(999999, Math.floor(Number(v.replace(/\D/g, '')) || 0)));

/** Settings: lubricants sold at the pump (name, price, opening stock) and the gift soap's opening stock. */
export function PumpShopSettingsCard() {
  const { data, update, t } = useStore();
  const shop = pumpShop(data.settings);
  const used = (id: string) => Object.values(data.days).some((d) => Object.values(d.sheets).some((sh) => (sh.shifts ?? []).some((s) => (s.lubes ?? []).some((l) => l.itemId === id))));
  const edit = (fn: (x: PumpShopSettings) => void) =>
    update((d) => {
      const next = structuredClone(pumpShop(d.settings));
      fn(next);
      d.settings.pumpShop = next;
    });
  return (
    <Card className="space-y-4 p-4 sm:p-5">
      <SectionTitle
        icon={<Droplets className="h-5 w-5 text-diesel" />}
        title={t('shopSettingsTitle')}
        sub={t('shopSettingsHint')}
        right={
          <button className="btn-ghost py-2" onClick={() => edit((x) => void x.lubricants.push({ id: uid(), name: '', pricePaise: 0, openingStock: 0, active: true }))}>
            <Plus className="h-4 w-4" /> {t('addLubricant')}
          </button>
        }
      />
      {shop.lubricants.length > 0 && (
        <div className="space-y-2">
          <div className="hidden grid-cols-[1fr_130px_100px_70px_36px] gap-2 px-1 text-[11px] font-bold uppercase tracking-wider text-ink-3 sm:grid">
            <span>{t('lubricant')}</span>
            <span>{t('pricePerPiece')}</span>
            <span>{t('openingStockPcs')}</span>
            <span>{t('active')}</span>
            <span />
          </div>
          {shop.lubricants.map((l, i) => (
            <div key={l.id} className="grid grid-cols-2 items-center gap-2 rounded-xl border border-line p-2 sm:grid-cols-[1fr_130px_100px_70px_36px] sm:border-0 sm:p-0">
              <input className="input col-span-2 py-2 sm:col-span-1" value={l.name} placeholder={t('lubricantPlaceholder')} aria-label={t('lubricant')} onChange={(e) => edit((x) => void (x.lubricants[i].name = e.target.value))} />
              <MoneyInput value={l.pricePaise} onCommit={(v) => edit((x) => void (x.lubricants[i].pricePaise = v))} ariaLabel={`${l.name} ${t('pricePerPiece')}`} />
              <input className="input num py-2 text-center" inputMode="numeric" value={l.openingStock || ''} placeholder="0" aria-label={`${l.name} ${t('openingStockPcs')}`} onChange={(e) => edit((x) => void (x.lubricants[i].openingStock = intVal(e.target.value)))} />
              <label className="flex items-center gap-1.5 text-sm">
                <input type="checkbox" checked={l.active} onChange={(e) => edit((x) => void (x.lubricants[i].active = e.target.checked))} /> <span className="sm:hidden">{t('active')}</span>
              </label>
              <button
                className="btn-quiet justify-self-end px-2 hover:text-bad disabled:opacity-30"
                aria-label={t('delete')}
                disabled={used(l.id)}
                title={used(l.id) ? t('lubricantInUse') : t('delete')}
                onClick={() => edit((x) => void x.lubricants.splice(i, 1))}
              >
                <Trash2 className="h-4 w-4" />
              </button>
            </div>
          ))}
        </div>
      )}
      <label className="flex flex-wrap items-center justify-between gap-3 rounded-xl bg-sunk/60 p-3 text-sm font-semibold">
        <span className="flex items-center gap-2">
          <Gift className="h-4 w-4 text-premium" /> {t('soapOpeningStock')}
        </span>
        <input className="input num w-28 py-2 text-center" inputMode="numeric" value={shop.soapOpeningStock || ''} placeholder="0" onChange={(e) => edit((x) => void (x.soapOpeningStock = intVal(e.target.value)))} />
      </label>
      <p className="text-[11px] text-ink-3">{t('shopStockReceivedHint')}</p>
    </Card>
  );
}
