import { useMemo, useState } from 'react';
import { ArrowDownLeft, ArrowUpRight, Banknote, Calculator, Clock, Coins, CreditCard, Lock, PiggyBank, Plus, QrCode, Receipt, Smartphone, Trash2, UserRound, X } from 'lucide-react';
import { useStore } from '../lib/store';
import { customerBalances, denominationTotal, NOTE_VALUES, type ShiftCalc } from '../lib/compute';
import type { Entry, PaymentMethod, Settings, ShiftSheet } from '../lib/types';
import { cn, litresFmt, parseAmountExpr, rupee, uid } from '../lib/util';
import { DiffBadge, Lcd, Modal, MoneyInput, ProductTag, Segmented } from './ui';
import { LineItemsEditor, QuickAmountList } from './EntryList';
import { ShiftShop } from './ShiftShop';

/*
 * The money side of one worker's shift, shared by the owner's Meter Sheet and
 * the staff app so both always show and calculate the same thing.
 */

export const METHOD_ACCENTS = ['bg-diesel', 'bg-petrol', 'bg-brand', 'bg-ink'];

type CustomerOpt = { id: string; name: string; deleted?: boolean };

/* ---------------- note count ---------------- */

/** ₹500 × 12 … grid; `notes` keys are note values, "coins" holds rupees. */
export function NoteCounter({ notes, onChange, disabled }: { notes: Record<string, number>; onChange: (next: Record<string, number>) => void; disabled?: boolean }) {
  const { t } = useStore();
  const set = (note: string, raw: string) => {
    const n = note === 'coins' ? Math.max(0, Number(raw) || 0) : Math.max(0, Math.floor(Number(raw) || 0));
    const next = { ...notes };
    if (n) next[note] = n;
    else delete next[note];
    onChange(next);
  };
  const total = denominationTotal(notes);
  const count = NOTE_VALUES.reduce((a, n) => a + (notes[n] ?? 0), 0);
  return (
    <div>
      <div className="grid grid-cols-2 gap-x-3 gap-y-1.5">
        {NOTE_VALUES.map((note) => {
          const c = notes[note] ?? 0;
          return (
            <div key={note} className="grid grid-cols-[56px_1fr] items-center gap-1.5">
              <span className={cn('num rounded-lg px-1.5 py-1.5 text-center text-xs font-bold', c ? 'bg-ok-soft text-ok' : 'bg-sunk text-ink-2')}>₹{note}</span>
              <input
                className="input num px-2 py-1.5 text-right text-sm"
                type="number"
                inputMode="numeric"
                min={0}
                disabled={disabled}
                value={c || ''}
                placeholder="0"
                onChange={(e) => set(note, e.target.value)}
                aria-label={`₹${note} ${t('notes')}`}
              />
            </div>
          );
        })}
        <div className="col-span-2 grid grid-cols-[56px_1fr] items-center gap-1.5">
          <span className="grid place-items-center rounded-lg bg-sunk py-1.5 text-ink-2">
            <Coins className="h-4 w-4" />
          </span>
          <input
            className="input num px-2 py-1.5 text-right text-sm"
            type="number"
            inputMode="decimal"
            min={0}
            disabled={disabled}
            value={notes.coins || ''}
            placeholder={t('coins')}
            onChange={(e) => set('coins', e.target.value)}
            aria-label={t('coins')}
          />
        </div>
      </div>
      <div className="mt-2 flex items-center justify-between border-t border-line pt-2 text-sm">
        <span className="text-ink-3">
          {count} {t('notes')}
        </span>
        <span className="num font-bold">{rupee(total)}</span>
      </div>
    </div>
  );
}

/** Cash handed over: type it, or count the notes (the count then sets the cash). */
export function CashField({ shift, disabled, onChange }: { shift: ShiftSheet; disabled: boolean; onChange: (patch: { cashPaise: number; cashNotes?: Record<string, number> }) => void }) {
  const { t } = useStore();
  const notes = shift.cashNotes ?? {};
  const counted = denominationTotal(notes) > 0;
  const [open, setOpen] = useState(false);
  const show = open || (counted && !disabled && open);
  return (
    <div className="mb-4">
      <div className="mb-1 flex items-center justify-between gap-2">
        <span className="label mb-0 flex items-center gap-1.5">
          <Banknote className="h-3.5 w-3.5" /> {t('cash')}
        </span>
        <button className={cn('chip border px-2.5 py-1 transition', show ? 'border-ink bg-ink text-bg' : counted ? 'border-ok/40 bg-ok-soft text-ok' : 'border-line bg-surface text-ink-2 hover:border-ink-3')} onClick={() => setOpen((v) => !v)} aria-expanded={show}>
          <Calculator className="h-3.5 w-3.5" /> {t('noteCount')}
          {counted && !show && ' ✓'}
        </button>
      </div>
      {counted ? (
        <div className="flex items-center justify-between gap-2 rounded-xl border border-ok/40 bg-ok-soft/40 px-3 py-2.5">
          <span className="text-xs font-semibold text-ok">{t('fromNoteCount')}</span>
          <span className="num text-lg font-bold">{rupee(shift.cashPaise)}</span>
        </div>
      ) : (
        <MoneyInput key={shift.id} value={shift.cashPaise} disabled={disabled} onCommit={(v) => onChange({ cashPaise: v })} className="[&_input]:py-3 [&_input]:text-lg [&_input]:font-bold" ariaLabel={t('cash')} />
      )}
      {show && (
        <div className="rise mt-2 rounded-xl border border-line bg-surface p-3">
          <NoteCounter
            notes={notes}
            disabled={disabled}
            onChange={(next) => {
              const total = denominationTotal(next);
              onChange(total > 0 ? { cashPaise: total, cashNotes: next } : { cashPaise: 0, cashNotes: undefined });
            }}
          />
          {counted && !disabled && (
            <button className="btn-quiet mt-1 px-2 text-xs text-ink-3" onClick={() => onChange({ cashPaise: shift.cashPaise, cashNotes: undefined })}>
              <X className="h-3.5 w-3.5" /> {t('typeCashInstead')}
            </button>
          )}
        </div>
      )}
      {!show && !counted && <span className="mt-1 block text-[11px] text-ink-3">{t('cashHint')}</span>}
    </div>
  );
}

/* ---------------- dues given + deposits received ---------------- */

/**
 * Credit given (fuel taken now, paid later) and deposits received (customer pays
 * towards dues; more than owed becomes advance and is adjusted against later dues).
 * The staff app passes its own name-only customer list and `onNewCustomer`.
 */
export function DueDepositEditor({
  dues,
  deposits,
  locked,
  onDues,
  onDeposits,
  customers: customerList,
  onNewCustomer,
}: {
  dues: Entry[];
  deposits: Entry[];
  locked: boolean;
  onDues: (next: Entry[]) => void;
  onDeposits: (next: Entry[]) => void;
  customers?: CustomerOpt[];
  /** Returns the new customer's id. */
  onNewCustomer?: (name: string, vehicle: string) => string;
}) {
  const { data, update, t, toast } = useStore();
  const [tab, setTab] = useState<'due' | 'deposit'>('due');
  const [name, setName] = useState('');
  const [amount, setAmount] = useState('');
  const [note, setNote] = useState('');
  const [mode, setMode] = useState<'cash' | 'online'>('cash');
  const owner = !customerList;
  const customers: CustomerOpt[] = customerList ?? data.customers;
  const balances = useMemo(() => (owner ? customerBalances(data) : null), [owner, data]);
  const dueTotal = dues.reduce((a, b) => a + b.amountPaise, 0);
  const depTotal = deposits.reduce((a, b) => a + b.amountPaise, 0);

  const match = customers.find((c) => !(onNewCustomer && c.deleted) && c.name.trim().toLowerCase() === name.trim().toLowerCase());
  const balance = match && balances ? balances.get(match.id)?.balancePaise ?? 0 : null;
  const typed = parseAmountExpr(amount) ?? 0;

  const add = () => {
    const paise = parseAmountExpr(amount);
    if (!name.trim() || !paise || paise <= 0) return;
    let customerId = match?.id;
    if (match?.deleted) update((d) => void (d.customers = d.customers.map((x) => (x.id === match.id ? { ...x, deleted: false } : x))));
    if (!customerId && onNewCustomer) customerId = onNewCustomer(name.trim(), tab === 'due' ? note.trim() : '');
    if (!customerId) {
      const id = uid();
      customerId = id;
      update((d) => {
        d.customers.push({ id, name: name.trim(), phone: '', vehicle: tab === 'due' ? note.trim() : '', openingDuePaise: 0 });
      });
    }
    if (tab === 'due') onDues([...dues, { id: uid(), amountPaise: paise, customerId, note: note.trim() }]);
    else onDeposits([...deposits, { id: uid(), amountPaise: paise, customerId, note: note.trim(), mode }]);
    setName('');
    setAmount('');
    setNote('');
  };

  const row = (d: Entry, kind: 'due' | 'deposit') => {
    const c = customers.find((x) => x.id === d.customerId);
    const list = kind === 'due' ? dues : deposits;
    const set = kind === 'due' ? onDues : onDeposits;
    return (
      <div key={d.id} className="flex items-center justify-between gap-2 rounded-lg border border-line bg-surface px-3 py-2 text-sm">
        <div className="flex min-w-0 items-center gap-2">
          {kind === 'due' ? <ArrowUpRight className="h-4 w-4 shrink-0 text-warn" /> : <ArrowDownLeft className="h-4 w-4 shrink-0 text-ok" />}
          <div className="min-w-0">
            <div className="truncate font-semibold">{c?.name ?? '—'}</div>
            <div className="truncate text-xs text-ink-3">
              {kind === 'deposit' && (d.mode === 'online' ? t('online') : t('cash'))}
              {kind === 'deposit' && d.note ? ' · ' : ''}
              {d.note}
            </div>
          </div>
        </div>
        <div className="flex items-center gap-1">
          <span className={cn('num font-bold', kind === 'deposit' && 'text-ok')}>
            {kind === 'deposit' ? '−' : ''}
            {rupee(d.amountPaise)}
          </span>
          {!locked && (
            <button
              className="btn-quiet px-1.5 hover:text-bad"
              onClick={() => {
                const before = list;
                set(list.filter((x) => x.id !== d.id));
                toast(`${t('removed')} ${rupee(d.amountPaise)}`, 'ok', { label: t('undo'), run: () => set(before) });
              }}
              aria-label={t('delete')}
            >
              <Trash2 className="h-3.5 w-3.5" />
            </button>
          )}
        </div>
      </div>
    );
  };

  return (
    <div className="rounded-xl border border-line bg-sunk/60 p-3">
      <div className="mb-2 flex items-center justify-between gap-2">
        <div className="flex items-center gap-2 text-sm font-bold">
          <span className="grid h-7 w-7 place-items-center rounded-lg bg-warn text-white">
            <UserRound className="h-4 w-4" />
          </span>
          {t('due')}
        </div>
        <div className="text-right">
          <div className="num text-base font-bold">{rupee(dueTotal)}</div>
          {depTotal > 0 && <div className="num text-[11px] font-semibold text-ok">{t('depositShort')} −{rupee(depTotal)}</div>}
        </div>
      </div>
      {(dues.length > 0 || deposits.length > 0) && (
        <div className="mb-2 space-y-1.5">
          {dues.map((d) => row(d, 'due'))}
          {deposits.map((d) => row(d, 'deposit'))}
        </div>
      )}
      {!locked && (
        <>
          <Segmented
            className="mb-2 w-full [&>button]:flex-1"
            value={tab}
            onChange={setTab}
            options={[
              { value: 'due', label: t('dueGiven') },
              { value: 'deposit', label: t('depositReceived') },
            ]}
          />
          <div className="grid grid-cols-[1fr_120px] gap-2">
            <input className="input py-2" list="due-customers" placeholder={t('dueCustomer')} value={name} onChange={(e) => setName(e.target.value)} aria-label={t('dueCustomer')} />
            <datalist id="due-customers">
              {customers
                .filter((c) => !c.deleted)
                .map((c) => (
                  <option key={c.id} value={c.name} />
                ))}
            </datalist>
            <input className="input num py-2 text-right" inputMode="decimal" placeholder="₹ 0" value={amount} onChange={(e) => setAmount(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && add()} aria-label={t('amount')} />
            {tab === 'deposit' ? (
              <Segmented
                className="[&>button]:flex-1"
                value={mode}
                onChange={setMode}
                options={[
                  { value: 'cash', label: t('cash') },
                  { value: 'online', label: t('online') },
                ]}
              />
            ) : (
              <input className="input py-2" placeholder={t('dueVehicle')} value={note} onChange={(e) => setNote(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && add()} />
            )}
            <button className="btn-ghost px-3" onClick={add}>
              <Plus className="h-4 w-4" /> {t('add')}
            </button>
          </div>
          {/* Owner / manager: what this does to the customer's balance */}
          {balance !== null && (
            <p className="mt-2 text-xs text-ink-2">
              {balance > 0 ? `${t('balance')} ${rupee(balance)}` : balance < 0 ? `${t('advance')} ${rupee(-balance)}` : `${t('balance')} ${rupee(0)}`}
              {typed > 0 && (() => {
                const after = balance + (tab === 'due' ? typed : -typed);
                return ` → ${after >= 0 ? `${t('balance')} ${rupee(after)}` : `${t('advance')} ${rupee(-after)}`}`;
              })()}
            </p>
          )}
          {tab === 'deposit' && <p className="mt-2 text-[11px] text-ink-3">{t('depositHint')}</p>}
        </>
      )}
    </div>
  );
}

/* ---------------- the whole money card ---------------- */

export function ShiftMoney({
  shift,
  sc,
  settings,
  methods,
  locked,
  edit,
  customers,
  onNewCustomer,
  twoUp,
  shopAvail = null,
}: {
  shift: ShiftSheet;
  sc: ShiftCalc;
  settings: Settings;
  methods: PaymentMethod[];
  locked: boolean;
  edit: (fn: (s: ShiftSheet) => void) => void;
  customers?: CustomerOpt[];
  onNewCustomer?: (name: string, vehicle: string) => string;
  /** Put the slip boxes two per row (wide column). */
  twoUp?: string;
  /** Lubricant / soap stock before this shift's own sales (null = not known). */
  shopAvail?: Record<string, number> | null;
}) {
  const { t } = useStore();
  const methodName = (m: { name: string; nameBn: string }) => (settings.language === 'bn' && m.nameBn ? m.nameBn : m.name);
  const wide = twoUp ?? 'sm:grid-cols-2';
  const full = 'col-span-full';
  return (
    <>
      <CashField
        shift={shift}
        disabled={locked}
        onChange={(p) =>
          edit((s) => {
            s.cashPaise = p.cashPaise;
            if (p.cashNotes) s.cashNotes = p.cashNotes;
            else delete s.cashNotes;
          })
        }
      />
      <div className={cn('grid gap-3', wide)}>
        <QuickAmountList key={`on-${shift.id}`} title={t('online')} icon={<Smartphone className="h-4 w-4" />} accent="bg-cng" entries={shift.online} disabled={locked} onChange={(next) => edit((s) => (s.online = next))}>
          <div className="mb-2">
            <div className="mb-1 flex items-center gap-1 text-[11px] font-semibold text-ink-2">
              <Clock className="h-3.5 w-3.5 shrink-0" /> {t('ptmTime')}
            </div>
            <div className="grid grid-cols-2 gap-1.5">
              <input type="time" className="input num min-w-0 px-2 py-1.5 text-xs" value={shift.ptmStart ?? ''} disabled={locked} onChange={(e) => edit((s) => (s.ptmStart = e.target.value))} aria-label={`${t('ptmTime')} ${t('shiftStart')}`} />
              <input type="time" className="input num min-w-0 px-2 py-1.5 text-xs" value={shift.ptmEnd ?? ''} disabled={locked} onChange={(e) => edit((s) => (s.ptmEnd = e.target.value))} aria-label={`${t('ptmTime')} ${t('shiftEnd')}`} />
            </div>
          </div>
        </QuickAmountList>
        <QuickAmountList key={`card-${shift.id}`} title={t('card')} icon={<CreditCard className="h-4 w-4" />} accent="bg-premium" entries={shift.card} disabled={locked} onChange={(next) => edit((s) => (s.card = next))} />
        {methods.map((m, i) => (
          <QuickAmountList
            key={`${m.id}-${shift.id}`}
            title={methodName(m)}
            icon={<QrCode className="h-4 w-4" />}
            accent={METHOD_ACCENTS[i % METHOD_ACCENTS.length]}
            entries={shift.extra?.[m.id] ?? []}
            disabled={locked}
            onChange={(next) => edit((s) => (s.extra = { ...(s.extra ?? {}), [m.id]: next }))}
          />
        ))}
        <div className={full}>
          <DueDepositEditor
            key={`due-${shift.id}`}
            dues={shift.dues}
            deposits={shift.deposits ?? []}
            locked={locked}
            customers={customers}
            onNewCustomer={onNewCustomer}
            onDues={(next) => edit((s) => (s.dues = next))}
            onDeposits={(next) => edit((s) => (s.deposits = next))}
          />
        </div>
        <LineBox
          className={full}
          icon={<PiggyBank className="h-4 w-4" />}
          accent="bg-ok"
          title={t('otherCashIn')}
          hint={t('otherCashInHint')}
          total={sc.otherInPaise}
        >
          <LineItemsEditor key={`oi-${shift.id}`} items={shift.otherIn ?? []} disabled={locked} placeholder={t('otherInPlaceholder')} onChange={(next) => edit((s) => (s.otherIn = next))} />
        </LineBox>
        <ShiftShop shift={shift} settings={settings} locked={locked} edit={edit} avail={shopAvail} />
        <LineBox className={full} icon={<Receipt className="h-4 w-4" />} accent="bg-bad" title={t('shiftExpenses')} hint={t('shiftExpensesHint')} total={sc.shiftExpensesPaise}>
          <LineItemsEditor key={`exp-${shift.id}`} items={shift.expenses ?? []} disabled={locked} placeholder={t('expensePlaceholder')} onChange={(next) => edit((s) => (s.expenses = next))} />
        </LineBox>
      </div>
      <input className="input mt-4 text-sm" placeholder={t('remark')} value={shift.remark} disabled={locked} maxLength={200} onChange={(e) => edit((s) => (s.remark = e.target.value))} />
    </>
  );
}

function LineBox({ icon, accent, title, hint, total, children, className }: { icon: React.ReactNode; accent: string; title: string; hint: string; total: number; children: React.ReactNode; className?: string }) {
  return (
    <div className={cn('rounded-xl border border-line bg-sunk/60 p-3', className)}>
      <div className="mb-1 flex items-center justify-between">
        <div className="flex items-center gap-2 text-sm font-bold">
          <span className={cn('grid h-7 w-7 place-items-center rounded-lg text-white', accent)}>{icon}</span>
          {title}
        </div>
        <div className="num text-base font-bold">{rupee(total)}</div>
      </div>
      <p className="mb-2 text-[11px] text-ink-3">{hint}</p>
      {children}
    </div>
  );
}

/* ---------------- breakdown + short / excess ---------------- */

export function ShiftBreakdown({ sc, methods, settings, cols = 1 }: { sc: ShiftCalc; methods: PaymentMethod[]; settings: Settings; cols?: 1 | 2 }) {
  const { t } = useStore();
  const tol = settings.tolerancePaise;
  const methodName = (m: { name: string; nameBn: string }) => (settings.language === 'bn' && m.nameBn ? m.nameBn : m.name);
  const lines: [string, number][] = [
    [t('cash'), sc.cashPaise],
    [t('online'), sc.onlinePaise],
    [t('card'), sc.cardPaise],
    ...methods.map((m) => [methodName(m), sc.extraPaise[m.id] ?? 0] as [string, number]),
    [t('due'), sc.duePaise],
    [t('shiftExpenses'), sc.shiftExpensesPaise],
  ];
  const less: [string, number][] = [
    [t('otherCashIn'), sc.otherInPaise],
    [t('lubricants'), sc.lubePaise],
    [t('depositReceived'), sc.depositPaise],
  ].filter(([, v]) => (v as number) > 0) as [string, number][];
  return (
    <div className="overflow-hidden">
      <div className={cn('grid gap-x-6 gap-y-1.5 px-4 py-4 text-sm', cols === 2 && 'grid-cols-2')}>
        {lines.map(([label, v]) => (
          <div key={label} className="flex justify-between gap-2">
            <span className="truncate text-ink-2">{label}</span>
            <span className="num">{rupee(v)}</span>
          </div>
        ))}
        {less.map(([label, v]) => (
          <div key={label} className="col-span-full flex justify-between gap-2 text-ok">
            <span className="truncate">− {label}</span>
            <span className="num">−{rupee(v)}</span>
          </div>
        ))}
        <div className="col-span-full mt-1 flex justify-between border-t border-dashed border-line pt-2 font-bold">
          <span>{t('collected')}</span>
          <span className="num">{rupee(sc.collectedPaise)}</span>
        </div>
        <div className="col-span-full flex justify-between font-bold">
          <span>{t('sale')}</span>
          <span className="num">{rupee(sc.salePaise)}</span>
        </div>
      </div>
      <div className={cn('flex items-center justify-between gap-3 px-4 py-3', sc.diffPaise === 0 ? 'bg-ok-soft' : Math.abs(sc.diffPaise) <= tol ? 'bg-warn-soft' : 'bg-bad-soft')}>
        <span className="flex items-center gap-1.5 text-sm font-semibold">
          <UserRound className="h-4 w-4" /> {sc.complete ? t('status') : t('incomplete')}
          {sc.staffName && <span className="font-normal text-ink-2">· {sc.staffName}</span>}
        </span>
        {sc.salePaise > 0 || sc.collectedPaise > 0 ? <DiffBadge paise={sc.diffPaise} tolerance={tol} size="lg" /> : <span className="text-sm text-ink-3">—</span>}
      </div>
    </div>
  );
}

/* ---------------- shift end (like the day closing, for one shift) ---------------- */

export function ShiftEndModal({
  sc,
  machineName,
  methods,
  settings,
  requireComplete,
  onClose,
  onConfirm,
}: {
  sc: ShiftCalc;
  machineName: string;
  methods: PaymentMethod[];
  settings: Settings;
  /** Staff must have every closing reading; the owner may close anyway. */
  requireComplete: boolean;
  onClose: () => void;
  onConfirm: (notes: Record<string, number> | undefined) => void;
}) {
  const { t } = useStore();
  const [notes, setNotes] = useState<Record<string, number>>(sc.shift.cashNotes ?? {});
  const methodName = (m: { name: string; nameBn: string }) => (settings.language === 'bn' && m.nameBn ? m.nameBn : m.name);
  const tol = settings.tolerancePaise;
  const counted = denominationTotal(notes);
  const cash = counted > 0 ? counted : sc.cashPaise;
  // Same as sc.diffPaise, with the cash from the note count.
  const diff = cash - sc.expectedCashPaise;
  const missing = sc.rows.filter((r) => r.status !== 'ok').length;
  const blocked = sc.hasError || (requireComplete && missing > 0);

  const line = (label: React.ReactNode, v: number, sign: '+' | '−' | '' = '', cls = '') => (
    <div className={cn('flex justify-between gap-2', cls)}>
      <span className="text-ink-2">{label}</span>
      <span className="num">
        {sign && v ? `${sign} ` : ''}
        {rupee(v)}
      </span>
    </div>
  );

  return (
    <Modal
      open
      onClose={onClose}
      title={`${t('endShift')} · ${machineName} · ${sc.label}${sc.staffName ? ` · ${sc.staffName}` : ''}`}
      footer={
        <>
          <button className="btn-ghost" onClick={onClose}>
            {t('cancel')}
          </button>
          <button className="btn-primary" disabled={blocked} onClick={() => onConfirm(counted > 0 ? notes : undefined)}>
            <Lock className="h-4 w-4" /> {t('closeShift')}
          </button>
        </>
      }
    >
      <div className="space-y-4 text-sm">
        {/* 1. Sale */}
        <div>
          <div className="label">{t('sale')}</div>
          <div className="space-y-1.5">
            {sc.products.map((pl) => (
              <div key={pl.product.id} className="flex items-center justify-between gap-2">
                <ProductTag product={pl.product} />
                <span className="num">
                  {litresFmt(pl.litresCenti)} L × {rupee(pl.ratePaise, { symbol: false })} = <b>{rupee(pl.amountPaise)}</b>
                </span>
              </div>
            ))}
            <div className="flex items-center justify-between border-t border-line pt-2 font-bold">
              <span>{t('shiftTotal')}</span>
              <Lcd value={rupee(sc.salePaise)} size="sm" />
            </div>
          </div>
        </div>

        {/* 2. Cash that should be in hand */}
        <div className="rounded-xl border border-line bg-sunk/50 p-3">
          <div className="label">{t('expectedInHand')}</div>
          <div className="space-y-1">
            {line(t('sale'), sc.salePaise)}
            {sc.otherInPaise > 0 && line(t('otherCashIn'), sc.otherInPaise, '+')}
            {sc.depositPaise > 0 && line(t('depositReceived'), sc.depositPaise, '+')}
            {sc.lubePaise > 0 && line(t('lubricants'), sc.lubePaise, '+')}
            {sc.onlinePaise > 0 && line(t('online'), sc.onlinePaise, '−')}
            {sc.cardPaise > 0 && line(t('card'), sc.cardPaise, '−')}
            {methods.filter((m) => (sc.extraPaise[m.id] ?? 0) > 0).map((m) => line(methodName(m), sc.extraPaise[m.id], '−'))}
            {sc.duePaise > 0 && line(t('due'), sc.duePaise, '−')}
            {sc.shiftExpensesPaise > 0 && line(t('shiftExpenses'), sc.shiftExpensesPaise, '−')}
            <div className="flex justify-between border-t border-dashed border-line pt-1.5 font-bold">
              <span>{t('cashToHandOver')}</span>
              <span className="num">{rupee(sc.expectedCashPaise)}</span>
            </div>
          </div>
        </div>

        {/* 3. Note count */}
        <div>
          <div className="label flex items-center gap-1.5">
            <Calculator className="h-3.5 w-3.5" /> {t('noteCount')}
          </div>
          <NoteCounter notes={notes} onChange={setNotes} />
          {counted === 0 && <p className="mt-1 text-xs text-ink-3">{`${t('noNoteCount')} ${rupee(sc.cashPaise)}`}</p>}
        </div>

        <div className={cn('flex items-center justify-between gap-3 rounded-xl px-3 py-3', diff === 0 ? 'bg-ok-soft' : Math.abs(diff) <= tol ? 'bg-warn-soft' : 'bg-bad-soft')}>
          <div>
            <div className="text-xs text-ink-2">
              {t('cashInHand')} <b className="num">{rupee(cash)}</b>
            </div>
            <div className="font-semibold">{t('kpiDiff')}</div>
          </div>
          <DiffBadge paise={diff} tolerance={tol} size="lg" />
        </div>

        {blocked && <p className="text-xs font-semibold text-bad">{sc.hasError ? t('fixReadingsFirst') : `${t('enterAllClosings')} (${missing})`}</p>}
        {!blocked && missing > 0 && <p className="text-xs font-semibold text-warn">⚠ {`${t('enterAllClosings')} (${missing})`}</p>}
        <p className="text-[11px] text-ink-3">{t('closeShiftHint')}</p>
      </div>
    </Modal>
  );
}
