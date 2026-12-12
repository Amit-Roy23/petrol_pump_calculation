import { Droplets, Gift } from 'lucide-react';
import { useStore } from '../lib/store';
import { lubePaise, pumpShop, shopStock, SOAP_ID } from '../lib/shop';
import { shiftDisplayLabel, shiftStaffName } from '../lib/compute';
import { cn, rupee } from '../lib/util';
import { Card } from './ui';

/**
 * Day Closing: lubricants and gift soap for the day – stock opening,
 * received (owner / manager enter it), sold / given in the shifts, closing –
 * plus each shift's lubricant money and the soaps given out.
 */
export function ShopStockCard({ date, locked }: { date: string; locked: boolean }) {
  const { data, t, getDay, updateDay } = useStore();
  const shop = pumpShop(data.settings);
  const { day } = getDay(date);
  if (!shop.lubricants.length && !shop.soapOpeningStock && !day.shopIn) return null;
  const lines = shopStock(data, date);
  const shifts = Object.values(day.sheets).flatMap((sh) => (sh.shifts ?? []).map((s, i) => ({ s, i })));
  const lubeTotal = shifts.reduce((a, { s }) => a + lubePaise(s.lubes), 0);
  const gifts = shifts.flatMap(({ s, i }) => (s.gifts ?? []).map((g) => ({ g, who: shiftStaffName(data.settings, s) || shiftDisplayLabel(data.settings, s, i) })));
  const setIn = (id: string, raw: string) =>
    updateDay(date, (d) => {
      const n = Math.max(0, Math.min(99999, Math.floor(Number(raw.replace(/\D/g, '')) || 0)));
      const cur = d.shopIn ?? { lubes: {}, soap: 0 };
      d.shopIn = id === SOAP_ID ? { ...cur, soap: n } : { ...cur, lubes: { ...cur.lubes, [id]: n } };
    });
  const name = (id: string) => (id === SOAP_ID ? t('giftSoap') : lines.find((l) => l.id === id)?.name ?? id);
  const shown = lines.filter((l) => l.id === SOAP_ID || shop.lubricants.find((x) => x.id === l.id)?.active || l.opening || l.received || l.out);

  return (
    <Card className="overflow-hidden">
      <div className="flex items-center justify-between gap-2 border-b border-line px-4 py-3 sm:px-5">
        <span className="flex items-center gap-2 font-display font-bold">
          <Droplets className="h-5 w-5 text-diesel" /> {t('shopStockTitle')}
        </span>
        <span className="text-sm">
          {t('lubricants')}: <b className="num">{rupee(lubeTotal)}</b>
        </span>
      </div>
      <div className="overflow-x-auto">
        <table className="w-full min-w-[520px] text-sm">
          <thead className="bg-sunk text-[11px] uppercase tracking-wider text-ink-3">
            <tr>
              <th className="px-4 py-2 text-left sm:px-5">{t('item')}</th>
              <th className="px-2 py-2 text-right">{t('opening')}</th>
              <th className="px-2 py-2 text-center">{t('received')}</th>
              <th className="px-2 py-2 text-right">{t('soldGiven')}</th>
              <th className="px-4 py-2 text-right sm:px-5">{t('closing')}</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-line">
            {shown.map((l) => (
              <tr key={l.id}>
                <td className="px-4 py-2 font-semibold sm:px-5">
                  {l.id === SOAP_ID && <Gift className="mr-1 inline h-3.5 w-3.5 text-premium" />}
                  {name(l.id)}
                </td>
                <td className="num px-2 py-2 text-right">{l.opening}</td>
                <td className="px-2 py-1.5 text-center">
                  <input className="input num mx-auto w-20 px-1 py-1 text-center" inputMode="numeric" value={l.received || ''} placeholder="0" disabled={locked} aria-label={`${name(l.id)} ${t('received')}`} onChange={(e) => setIn(l.id, e.target.value)} />
                </td>
                <td className="num px-2 py-2 text-right">{l.out}</td>
                <td className={cn('num px-4 py-2 text-right font-bold sm:px-5', l.closing < 0 && 'text-bad')}>{l.closing}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {gifts.length > 0 && (
        <div className="border-t border-line px-4 py-3 sm:px-5">
          <div className="mb-1.5 text-xs font-bold uppercase tracking-wider text-ink-3">
            {t('giftSoap')} · {gifts.reduce((a, x) => a + x.g.qty, 0)} {t('pcs')}
          </div>
          <div className="flex flex-wrap gap-1.5">
            {gifts.map(({ g, who }) => (
              <span key={g.id} className="chip bg-sunk px-2 py-1 text-[11px] text-ink-2">
                <b className="num">{g.carNo}</b> · {g.oilPaise ? rupee(g.oilPaise) : '—'} · ×{g.qty} · {who}
              </span>
            ))}
          </div>
        </div>
      )}
      {lines.some((l) => l.closing < 0) && <p className="px-4 pb-3 text-[11px] font-semibold text-bad sm:px-5">{t('shopStockNegativeOwner')}</p>}
    </Card>
  );
}
