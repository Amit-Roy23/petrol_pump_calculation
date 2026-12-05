import { useMemo, useState } from 'react';
import { Container, FileText, PackagePlus, Pencil, Trash2 } from 'lucide-react';
import { useStore } from '../lib/store';
import { fuelStock, stockStarted, type StockLine } from '../lib/compute';
import type { DayRecord, Product, StockInvoice } from '../lib/types';
import { cn, litresFmt, parseAmountExpr, rupee, uid } from '../lib/util';
import { Card, Field, Modal, ProductTag } from './ui';

/*
 * Tank stock of petrol / diesel:
 *   opening (yesterday's closing, or set by hand after a dip)
 *   + received on invoices (tanker deliveries)
 *   − sold on the meters (net of test litres, which go back to the tank)
 *   = stock now.
 */

const L = (centi: number) => `${litresFmt(centi)} L`;
/** "500" / "4000+2000" → centilitres (same parser as money: ×100). */
const parseLitres = (s: string) => parseAmountExpr(s);
const centiToInput = (c: number) => (c ? (c / 100).toFixed(2).replace(/\.00$/, '') : '');

/** "Today's stock  Diesel 8,120.50 L  Petrol 5,400.00 L" – read-only (staff sheet). */
export function StockStrip({ lines, products, className }: { lines: StockLine[]; products: Product[]; className?: string }) {
  const { t } = useStore();
  return (
    <div className={cn('card flex flex-wrap items-center gap-x-5 gap-y-2 px-4 py-3', className)}>
      <span className="label mb-0 flex items-center gap-1.5">
        <Container className="h-3.5 w-3.5" /> {t('todaysStock')}
      </span>
      {lines.map((l) => {
        const p = products.find((x) => x.id === l.productId);
        if (!p) return null;
        return (
          <div key={l.productId} className="flex items-center gap-2">
            <ProductTag product={p} />
            <span className={cn('num text-base font-bold', l.closingCenti < 0 && 'text-bad')}>{L(l.closingCenti)}</span>
          </div>
        );
      })}
    </div>
  );
}

/** Owner / manager: the day's stock with stock entry (invoice) and opening (dip). */
export function StockCard({ day, locked }: { day: DayRecord; locked: boolean }) {
  const { data, date, updateDay, t, toast, role, userName } = useStore();
  const products = data.settings.products;
  const lines = useMemo(() => fuelStock(data, day), [data, day]);
  const started = stockStarted(data, date);
  const [entry, setEntry] = useState<StockInvoice | 'new' | null>(null);
  const [dip, setDip] = useState(false);
  const invoices = day.stock?.invoices ?? [];
  const who = role === 'manager' ? userName || t('roleManager') : t('roleAdmin');

  const saveInvoice = (inv: StockInvoice) => {
    updateDay(date, (d) => {
      d.stock = d.stock ?? {};
      const list = d.stock.invoices ?? [];
      d.stock.invoices = list.some((x) => x.id === inv.id) ? list.map((x) => (x.id === inv.id ? inv : x)) : [...list, inv];
    });
    toast(t('saved'));
  };
  const removeInvoice = (inv: StockInvoice) => {
    if (!confirm(t('deleteEntryConfirm'))) return;
    const before = invoices;
    updateDay(date, (d) => {
      if (d.stock) d.stock.invoices = (d.stock.invoices ?? []).filter((x) => x.id !== inv.id);
    });
    toast(`${t('removed')} ${inv.invoiceNo || t('invoice')}`, 'ok', {
      label: t('undo'),
      run: () =>
        updateDay(date, (d) => {
          d.stock = { ...(d.stock ?? {}), invoices: before };
        }),
    });
  };

  return (
    <Card className="overflow-hidden">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line px-4 py-3">
        <div className="flex items-center gap-2 font-display font-bold">
          <Container className="h-4 w-4 text-brand" /> {t('fuelStock')}
        </div>
        {!locked && (
          <div className="no-print flex gap-2">
            <button className="btn-quiet px-2.5 text-xs" onClick={() => setDip(true)}>
              <Pencil className="h-3.5 w-3.5" /> {t('setOpeningStock')}
            </button>
            <button className="btn-primary px-3 py-2 text-sm" onClick={() => setEntry('new')}>
              <PackagePlus className="h-4 w-4" /> {t('stockEntry')}
            </button>
          </div>
        )}
      </div>

      {!started && <p className="border-b border-line bg-warn-soft px-4 py-2.5 text-xs font-semibold text-warn">{t('stockNotStarted')}</p>}

      <div className="-mx-px overflow-x-auto">
        <table className="w-full min-w-[520px] text-sm">
          <thead className="bg-sunk text-[11px] uppercase tracking-wider text-ink-3">
            <tr>
              <th className="px-4 py-2 text-left">{t('product')}</th>
              <th className="px-2 py-2 text-right">{t('opening')}</th>
              <th className="px-2 py-2 text-right">+ {t('stockReceived')}</th>
              <th className="px-2 py-2 text-right">− {t('sold')}</th>
              <th className="px-4 py-2 text-right">{t('stockNow')}</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-line">
            {lines.map((l) => {
              const p = products.find((x) => x.id === l.productId)!;
              return (
                <tr key={l.productId}>
                  <td className="px-4 py-2.5">
                    <ProductTag product={p} />
                  </td>
                  <td className="num px-2 py-2.5 text-right">
                    {L(l.openingCenti)}
                    {l.setByHand && <span className="ml-1 text-[10px] font-semibold text-cng">{t('dip')}</span>}
                  </td>
                  <td className="num px-2 py-2.5 text-right text-ok">{l.receivedCenti ? `+${L(l.receivedCenti)}` : '—'}</td>
                  <td className="num px-2 py-2.5 text-right text-ink-2">{l.soldCenti ? `−${L(l.soldCenti)}` : '—'}</td>
                  <td className={cn('num px-4 py-2.5 text-right text-base font-bold', l.closingCenti < 0 && 'text-bad')}>{L(l.closingCenti)}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      {invoices.length > 0 && (
        <div className="space-y-1.5 border-t border-line bg-sunk/50 px-4 py-3">
          {invoices.map((inv) => (
            <div key={inv.id} className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-line bg-surface px-3 py-2 text-sm">
              <div className="flex min-w-0 items-center gap-2">
                <FileText className="h-4 w-4 shrink-0 text-ink-3" />
                <div className="min-w-0">
                  <div className="truncate font-semibold">
                    {t('invoiceNo')} {inv.invoiceNo || '—'} · <span className="num">{rupee(inv.amountPaise)}</span>
                  </div>
                  <div className="num truncate text-xs text-ink-3">
                    {products
                      .filter((p) => inv.litres[p.id])
                      .map((p) => `${p.name} ${L(inv.litres[p.id])}`)
                      .join(' · ')}
                    {inv.addedBy && ` · ${inv.addedBy}`}
                    {inv.note && ` · ${inv.note}`}
                  </div>
                </div>
              </div>
              {!locked && (
                <span className="no-print inline-flex">
                  <button className="btn-quiet px-1.5" onClick={() => setEntry(inv)} aria-label={t('edit')}>
                    <Pencil className="h-3.5 w-3.5" />
                  </button>
                  <button className="btn-quiet px-1.5 hover:text-bad" onClick={() => removeInvoice(inv)} aria-label={t('delete')}>
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </span>
              )}
            </div>
          ))}
        </div>
      )}

      {entry && (
        <InvoiceModal
          products={products}
          invoice={entry === 'new' ? null : entry}
          onClose={() => setEntry(null)}
          onSave={(inv) => {
            saveInvoice(entry === 'new' ? { ...inv, addedAt: new Date().toISOString(), addedBy: who } : { ...entry, ...inv });
            setEntry(null);
          }}
        />
      )}
      {dip && (
        <DipModal
          products={products}
          lines={lines}
          onClose={() => setDip(false)}
          onSave={(opening) => {
            updateDay(date, (d) => {
              d.stock = d.stock ?? {};
              if (Object.keys(opening).length) d.stock.opening = opening;
              else delete d.stock.opening;
            });
            setDip(false);
            toast(t('saved'));
          }}
        />
      )}
    </Card>
  );
}

function InvoiceModal({ products, invoice, onClose, onSave }: { products: Product[]; invoice: StockInvoice | null; onClose: () => void; onSave: (inv: StockInvoice) => void }) {
  const { t } = useStore();
  const [no, setNo] = useState(invoice?.invoiceNo ?? '');
  const [amount, setAmount] = useState(invoice ? (invoice.amountPaise / 100).toString() : '');
  const [litres, setLitres] = useState<Record<string, string>>(() => Object.fromEntries(products.map((p) => [p.id, centiToInput(invoice?.litres[p.id] ?? 0)])));
  const [note, setNote] = useState(invoice?.note ?? '');
  const parsed = Object.fromEntries(products.map((p) => [p.id, parseLitres(litres[p.id] ?? '') ?? 0]).filter(([, v]) => (v as number) > 0)) as Record<string, number>;
  const amountPaise = parseAmountExpr(amount) ?? 0;
  const ok = Object.keys(parsed).length > 0;
  return (
    <Modal
      open
      onClose={onClose}
      title={invoice ? `${t('edit')} · ${t('stockEntry')}` : t('stockEntry')}
      footer={
        <>
          <button className="btn-ghost" onClick={onClose}>
            {t('cancel')}
          </button>
          <button className="btn-primary" disabled={!ok} onClick={() => onSave({ id: invoice?.id ?? uid(), invoiceNo: no.trim(), amountPaise, litres: parsed, note: note.trim() })}>
            {t('save')}
          </button>
        </>
      }
    >
      <div className="space-y-4">
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label={t('invoiceNo')}>
            <input className="input num" autoFocus value={no} onChange={(e) => setNo(e.target.value)} maxLength={40} />
          </Field>
          <Field label={t('invoiceAmount')}>
            <input className="input num text-right" inputMode="decimal" placeholder="₹ 0" value={amount} onChange={(e) => setAmount(e.target.value)} />
          </Field>
        </div>
        <div>
          <span className="label">{t('stockReceived')}</span>
          <div className="space-y-2">
            {products.map((p) => (
              <div key={p.id} className="grid grid-cols-[110px_1fr_auto] items-center gap-2">
                <ProductTag product={p} />
                <input
                  className="input num text-right"
                  inputMode="decimal"
                  placeholder="0"
                  value={litres[p.id] ?? ''}
                  onChange={(e) => setLitres({ ...litres, [p.id]: e.target.value })}
                  aria-label={`${p.name} ${t('litres')}`}
                />
                <span className="text-sm text-ink-3">L</span>
              </div>
            ))}
          </div>
          {!ok && <p className="mt-1 text-xs text-ink-3">{t('stockEntryHint')}</p>}
        </div>
        <Field label={t('note')}>
          <input className="input" value={note} onChange={(e) => setNote(e.target.value)} maxLength={120} placeholder={t('stockNotePlaceholder')} />
        </Field>
      </div>
    </Modal>
  );
}

function DipModal({ products, lines, onClose, onSave }: { products: Product[]; lines: StockLine[]; onClose: () => void; onSave: (opening: Record<string, number>) => void }) {
  const { t } = useStore();
  const [vals, setVals] = useState<Record<string, string>>(() => Object.fromEntries(lines.map((l) => [l.productId, l.setByHand ? centiToInput(l.openingCenti) : ''])));
  return (
    <Modal
      open
      onClose={onClose}
      title={t('setOpeningStock')}
      footer={
        <>
          <button className="btn-ghost" onClick={onClose}>
            {t('cancel')}
          </button>
          <button
            className="btn-primary"
            onClick={() => {
              const out: Record<string, number> = {};
              for (const p of products) {
                const raw = (vals[p.id] ?? '').trim();
                if (!raw) continue;
                const v = parseLitres(raw);
                if (v !== null && v >= 0) out[p.id] = v;
              }
              onSave(out);
            }}
          >
            {t('save')}
          </button>
        </>
      }
    >
      <p className="mb-3 text-sm text-ink-2">{t('openingStockHint')}</p>
      <div className="space-y-2">
        {products.map((p) => {
          const carried = lines.find((l) => l.productId === p.id);
          return (
            <div key={p.id} className="grid grid-cols-[110px_1fr_auto] items-center gap-2">
              <ProductTag product={p} />
              <input
                className="input num text-right"
                inputMode="decimal"
                placeholder={carried && !carried.setByHand ? (carried.openingCenti / 100).toFixed(2) : '0'}
                value={vals[p.id] ?? ''}
                onChange={(e) => setVals({ ...vals, [p.id]: e.target.value })}
                aria-label={`${p.name} ${t('opening')}`}
              />
              <span className="text-sm text-ink-3">L</span>
            </div>
          );
        })}
      </div>
      <p className="mt-2 text-xs text-ink-3">{t('openingStockBlank')}</p>
    </Modal>
  );
}
