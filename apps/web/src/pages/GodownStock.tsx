import { useCallback, useEffect, useMemo, useState } from 'react';
import { CheckCircle2, Loader2, Lock, Package, Plus, RefreshCw, RotateCcw, Save, Trash2, TriangleAlert, Truck } from 'lucide-react';
import { useStore } from '../lib/store';
import { AttendanceError, attendanceApi, type CylCount, type GodownEntry, type GodownSave, type GodownWork } from '../lib/attendance';
import type { LpgStockMove } from '../lib/types';
import { cn, shiftDate, todayISO, uid } from '../lib/util';
import { Card, Segmented } from '../components/ui';
import { RegisterPhotos } from '../components/StaffDocs';

type MyConn = GodownSave['connections'][number] & { priced?: boolean };
type MyRefund = GodownSave['refunds'][number] & { priced?: boolean };

const blankMove = (): LpgStockMove => ({ received: 0, emptySent: 0, defectiveFound: 0, defectiveSent: 0 });
const int = (v: string) => Math.max(0, Math.min(100000, Math.floor(Number(v.replace(/\D/g, '')) || 0)));

/**
 * The LPG godown keeper's only screen: cylinder stock. They enter what came
 * from the plant and what went back, and the cylinders given out on TV in /
 * new connection and taken back on TV out / TV return. No money is shown;
 * the office prices TV entries on the LPG sheet.
 */
export function GodownStock({ token, name, onLogout }: { token: string; name: string; onLogout: () => void }) {
  const { t, data, toast } = useStore();
  const lang = data.settings.language;
  const today = todayISO();
  const [date, setDate] = useState(today);
  const [work, setWork] = useState<GodownWork | null>(null);
  const [stock, setStock] = useState<Record<string, LpgStockMove>>({});
  const [conns, setConns] = useState<MyConn[]>([]);
  const [refunds, setRefunds] = useState<MyRefund[]>([]);
  const [dirty, setDirty] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const adopt = useCallback((w: GodownWork) => {
    setWork(w);
    setStock(structuredClone(w.day?.stock ?? {}));
    setConns((w.day?.connections ?? []).filter((x) => x.mine).map((x) => ({ id: x.id, kind: x.kind ?? 'tvin', cylinderId: x.cylinderId, qty: x.qty, note: x.note, priced: x.priced })));
    setRefunds((w.day?.refunds ?? []).filter((x) => x.mine).map((x) => ({ id: x.id, cylinderId: x.cylinderId, qty: x.qty, note: x.note, priced: x.priced })));
    setDirty(false);
  }, []);

  const load = useCallback(async () => {
    setError('');
    try {
      adopt(await attendanceApi.lpg(token, date));
    } catch (e) {
      if (e instanceof AttendanceError && e.status === 401) return onLogout();
      setError(e instanceof AttendanceError && e.status !== 0 ? e.message : t('cantReach'));
    }
  }, [token, date, adopt, onLogout, t]);

  useEffect(() => {
    setWork(null);
    void load();
  }, [load]);

  const locked = !!work?.day?.locked;
  const cylName = (id: string) => {
    const c = work?.cylinders.find((x) => x.id === id);
    return c ? (lang === 'bn' && c.nameBn ? c.nameBn : c.name) : '—';
  };
  const others = (list: GodownEntry[] | undefined) => (list ?? []).filter((x) => !x.mine);

  /** Same rule as the LPG sheet: full − refills − TV in/new − defective found; empty + refills + TV out − empty sent. */
  const rows = useMemo(() => {
    if (!work) return [];
    return work.cylinders.map((c) => {
      const open: CylCount = work.opening[c.id] ?? { full: 0, empty: 0, defective: 0 };
      const move = stock[c.id] ?? blankMove();
      const refilled = work.day?.refills[c.id]?.qty ?? 0;
      const out = [...others(work.day?.connections), ...conns].filter((x) => x.cylinderId === c.id).reduce((a, x) => a + x.qty, 0);
      const back = [...others(work.day?.refunds), ...refunds].filter((x) => x.cylinderId === c.id).reduce((a, x) => a + x.qty, 0);
      const close: CylCount = {
        full: open.full + move.received - refilled - out - move.defectiveFound,
        empty: open.empty + refilled + back - move.emptySent,
        defective: open.defective + move.defectiveFound - move.defectiveSent,
      };
      return { c, open, move, refilled, out, back, close };
    });
  }, [work, stock, conns, refunds]);

  const setMove = (cyl: string, k: keyof LpgStockMove, v: number) => {
    setStock((s) => ({ ...s, [cyl]: { ...(s[cyl] ?? blankMove()), [k]: v } }));
    setDirty(true);
  };

  const save = async () => {
    setBusy(true);
    setError('');
    try {
      const r = await attendanceApi.lpgSave(token, {
        date,
        stock,
        connections: conns.map(({ id, kind, cylinderId, qty, note }) => ({ id, kind, cylinderId, qty, note })),
        refunds: refunds.map(({ id, cylinderId, qty, note }) => ({ id, cylinderId, qty, note })),
      });
      if (work) adopt({ ...work, day: r.day });
      toast(t('saved'));
    } catch (e) {
      if (e instanceof AttendanceError && e.status === 401) return onLogout();
      setError(e instanceof AttendanceError && e.status !== 0 ? e.message : t('cantReach'));
    } finally {
      setBusy(false);
    }
  };

  const trio = (x: CylCount, strong?: boolean) => (
    <span className={cn('num grid grid-cols-3 gap-1 text-center', strong && 'font-bold')}>
      <span className={cn(x.full < 0 && 'text-bad')}>{x.full}</span>
      <span className={cn('text-ink-2', x.empty < 0 && 'text-bad')}>{x.empty}</span>
      <span className={cn('text-ink-3', x.defective < 0 && 'text-bad')}>{x.defective}</span>
    </span>
  );

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <Segmented
          value={date === today ? 'today' : 'yesterday'}
          onChange={(v) => {
            if (dirty && !confirm(t('unsavedLeave'))) return;
            setDate(v === 'today' ? today : shiftDate(today, -1));
          }}
          options={[
            { value: 'today', label: t('today') },
            { value: 'yesterday', label: t('yesterday') },
          ]}
        />
        <button className="btn-quiet px-2" onClick={() => void load()} aria-label={t('retry')} disabled={busy}>
          <RefreshCw className="h-4 w-4" />
        </button>
      </div>

      {error && (
        <p className="flex items-center gap-1.5 rounded-xl bg-bad-soft px-3 py-2 text-sm font-semibold text-bad">
          <TriangleAlert className="h-4 w-4 shrink-0" /> {error}
        </p>
      )}

      {!work ? (
        <div className="grid h-40 place-items-center text-ink-3">{error ? null : <Loader2 className="h-6 w-6 animate-spin" />}</div>
      ) : (
        <>
          {locked && (
            <div className="flex items-center gap-2 rounded-xl border border-warn/40 bg-warn-soft px-4 py-3 text-sm font-semibold text-warn">
              <Lock className="h-4 w-4" /> {t('dayLocked')}
            </div>
          )}

          {/* Stock per cylinder */}
          <Card className="overflow-hidden">
            <div className="flex items-start gap-2.5 border-b border-line px-4 py-3">
              <Package className="mt-0.5 h-5 w-5 text-cng" />
              <div>
                <h2 className="font-display text-base font-bold">{t('stockTitle')}</h2>
                <p className="text-xs text-ink-3">{t('godownStockHint')}</p>
              </div>
            </div>
            <div className="divide-y divide-line">
              {rows.map(({ c, open, move, refilled, out, back, close }) => {
                const bad = close.full < 0 || close.empty < 0 || close.defective < 0;
                const field = (k: keyof LpgStockMove, label: string) => (
                  <label className="block">
                    <span className="label text-[11px]">{label}</span>
                    <input
                      className="input num px-2 py-2 text-center font-bold"
                      inputMode="numeric"
                      value={move[k] || ''}
                      placeholder="0"
                      disabled={locked}
                      aria-label={`${cylName(c.id)} ${label}`}
                      onChange={(e) => setMove(c.id, k, int(e.target.value))}
                    />
                  </label>
                );
                return (
                  <div key={c.id} className={cn('space-y-3 px-4 py-3', bad && 'bg-bad-soft/40')}>
                    <div className="flex items-baseline justify-between gap-2">
                      <span className="font-display font-bold">{cylName(c.id)}</span>
                      {bad && <span className="text-[11px] font-semibold text-bad">⚠ {t('negativeStock')}</span>}
                    </div>
                    <div className="grid grid-cols-[auto_1fr] items-center gap-x-3 gap-y-1 text-sm">
                      <span />
                      <span className="grid grid-cols-3 gap-1 text-center text-[10px] font-bold uppercase tracking-wider text-ink-3">
                        <span>{t('full')}</span>
                        <span>{t('empty')}</span>
                        <span>{t('defective')}</span>
                      </span>
                      <span className="text-xs text-ink-3">{t('openingStock')}</span>
                      {trio(open)}
                    </div>
                    <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
                      {field('received', t('receivedFull'))}
                      {field('emptySent', t('emptySent'))}
                      {field('defectiveFound', t('defectiveFound'))}
                      {field('defectiveSent', t('defectiveSent'))}
                    </div>
                    <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-ink-2">
                      <span>
                        {t('refilling')}: <b className="num">{refilled}</b>
                      </span>
                      <span>
                        {t('tvInShort')}: <b className="num">−{out}</b>
                      </span>
                      <span>
                        {t('tvOutShort')}: <b className="num text-ok">+{back}</b>
                      </span>
                    </div>
                    <div className="grid grid-cols-[auto_1fr] items-center gap-x-3 rounded-xl bg-sunk/70 px-3 py-2 text-sm">
                      <span className="text-xs font-bold">{t('closingStock')}</span>
                      {trio(close, true)}
                    </div>
                  </div>
                );
              })}
            </div>
          </Card>

          {/* TV in / new connection */}
          <EntryCard
            title={t('godownTvIn')}
            hint={t('godownTvInHint')}
            icon={<Truck className="mt-0.5 h-5 w-5 text-brand" />}
            cylinders={work.cylinders}
            cylName={cylName}
            office={others(work.day?.connections)}
            mine={conns}
            locked={locked}
            withKind
            onChange={(next) => {
              setConns(next as MyConn[]);
              setDirty(true);
            }}
          />

          {/* TV out / TV return */}
          <EntryCard
            title={t('godownTvOut')}
            hint={t('godownTvOutHint')}
            icon={<RotateCcw className="mt-0.5 h-5 w-5 text-ok" />}
            cylinders={work.cylinders}
            cylName={cylName}
            office={others(work.day?.refunds)}
            mine={refunds}
            locked={locked}
            onChange={(next) => {
              setRefunds(next as MyRefund[]);
              setDirty(true);
            }}
          />

          <RegisterPhotos token={token} name={name} onLogout={onLogout} date={date} />

          {work.trips && work.trips.length > 0 && <TripsToday trips={work.trips} cylName={cylName} lang={lang} />}

          {!locked && (
            <div className="sticky bottom-20 z-30">
              <button className={cn('btn-primary w-full py-3 text-base shadow-card', !dirty && 'opacity-80')} onClick={() => void save()} disabled={busy || !dirty}>
                {busy ? <Loader2 className="h-5 w-5 animate-spin" /> : dirty ? <Save className="h-5 w-5" /> : <CheckCircle2 className="h-5 w-5" />} {dirty ? t('save') : t('saved')}
              </button>
            </div>
          )}
        </>
      )}
    </div>
  );
}

/** The delivery boys' trips of the day, read-only, so the keeper can match vehicles going out and coming back. */
function TripsToday({ trips, cylName, lang }: { trips: NonNullable<GodownWork['trips']>; cylName: (id: string) => string; lang: string }) {
  const { t } = useStore();
  const time = (iso: string) => new Date(iso).toLocaleTimeString(lang === 'bn' ? 'bn-IN' : 'en-IN', { hour: '2-digit', minute: '2-digit' });
  return (
    <Card className="overflow-hidden">
      <div className="flex items-start gap-2.5 border-b border-line px-4 py-3">
        <Truck className="mt-0.5 h-5 w-5 text-cng" />
        <h2 className="font-display text-base font-bold">{t('tripsTitle')}</h2>
      </div>
      <div className="divide-y divide-line">
        {trips.map((x) => (
          <div key={x.id} className="px-4 py-2.5 text-sm">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span>
                <b className="num">{x.vehicleNo}</b> · {x.staffName}
              </span>
              <span className={cn('num text-xs', !x.closedAt && 'font-semibold text-warn')}>
                {time(x.startedAt)} → {x.closedAt ? time(x.closedAt) : t('tripOpen')}
              </span>
            </div>
            <div className="mt-1 flex flex-wrap gap-1.5">
              {Object.entries(x.cylinders).map(([id, c]) => (
                <span key={id} className="chip bg-sunk px-2 py-0.5 text-[11px] text-ink-2">
                  {cylName(id)}: {t('tripOut')} <b className="num">{c.outFull}</b>
                  {x.closedAt && (
                    <>
                      {' '}
                      · {t('tripInFull')} <b className="num">{c.inFull}</b> · {t('tripInEmpty')} <b className="num">{c.inEmpty}</b>
                    </>
                  )}
                </span>
              ))}
            </div>
          </div>
        ))}
      </div>
    </Card>
  );
}

type Entry = { id: string; kind?: 'new' | 'tvin'; cylinderId: string; qty: number; note: string; priced?: boolean };

function EntryCard({
  title,
  hint,
  icon,
  cylinders,
  cylName,
  office,
  mine,
  locked,
  withKind,
  onChange,
}: {
  title: string;
  hint: string;
  icon: React.ReactNode;
  cylinders: { id: string }[];
  cylName: (id: string) => string;
  office: GodownEntry[];
  mine: Entry[];
  locked: boolean;
  withKind?: boolean;
  onChange: (next: Entry[]) => void;
}) {
  const { t } = useStore();
  const [cyl, setCyl] = useState(cylinders[0]?.id ?? '');
  const [kind, setKind] = useState<'tvin' | 'new'>('tvin');
  const [qty, setQty] = useState('1');
  const [note, setNote] = useState('');
  const n = int(qty);
  const add = () => {
    if (n < 1 || !cyl) return;
    onChange([...mine, { id: uid(), ...(withKind ? { kind } : {}), cylinderId: cyl, qty: n, note: note.trim() }]);
    setQty('1');
    setNote('');
  };
  const kindLabel = (k?: 'new' | 'tvin') => (k === 'new' ? t('kindNew') : t('kindTvIn'));
  const total = [...office, ...mine].reduce((a, x) => a + x.qty, 0);

  return (
    <Card className="overflow-hidden">
      <div className="flex items-start justify-between gap-2.5 border-b border-line px-4 py-3">
        <div className="flex items-start gap-2.5">
          {icon}
          <div>
            <h2 className="font-display text-base font-bold">{title}</h2>
            <p className="text-xs text-ink-3">{hint}</p>
          </div>
        </div>
        <span className="num shrink-0 text-lg font-bold">{total}</span>
      </div>
      <div className="space-y-2 p-4">
        {office.map((x) => (
          <div key={x.id} className="flex items-center justify-between gap-2 rounded-lg border border-line bg-sunk/50 px-3 py-2 text-sm">
            <span className="min-w-0 truncate">
              {withKind && <b>{kindLabel(x.kind)} · </b>}
              {cylName(x.cylinderId)}
              <span className="text-xs text-ink-3"> · {x.byName || t('byOffice')}</span>
              {x.note && <span className="text-ink-3"> · {x.note}</span>}
            </span>
            <span className="num font-bold">× {x.qty}</span>
          </div>
        ))}
        {mine.map((x) => (
          <div key={x.id} className="flex items-center justify-between gap-2 rounded-lg border border-line px-3 py-2 text-sm">
            <span className="min-w-0 truncate">
              {withKind && <b>{kindLabel(x.kind)} · </b>}
              {cylName(x.cylinderId)}
              {x.note && <span className="text-ink-3"> · {x.note}</span>}
              {x.priced && <span className="chip ml-1 bg-ok-soft text-[10px] text-ok">{t('pricedByOffice')}</span>}
            </span>
            <span className="flex items-center gap-1">
              <span className="num font-bold">× {x.qty}</span>
              {!locked && !x.priced && (
                <button className="btn-quiet px-1.5 hover:text-bad" aria-label={t('delete')} onClick={() => onChange(mine.filter((y) => y.id !== x.id))}>
                  <Trash2 className="h-3.5 w-3.5" />
                </button>
              )}
            </span>
          </div>
        ))}
        {!locked && (
          <div className="space-y-2 rounded-xl border border-dashed border-line bg-sunk/40 p-3">
            {withKind && (
              <Segmented
                value={kind}
                onChange={setKind}
                options={[
                  { value: 'tvin', label: t('kindTvIn') },
                  { value: 'new', label: t('kindNew') },
                ]}
              />
            )}
            <div className="grid grid-cols-[1fr_72px] gap-2">
              <select className="input py-2" value={cyl} onChange={(e) => setCyl(e.target.value)} aria-label={`${title} ${t('cylinder')}`}>
                {cylinders.map((c) => (
                  <option key={c.id} value={c.id}>
                    {cylName(c.id)}
                  </option>
                ))}
              </select>
              <input className="input num py-2 text-center font-bold" inputMode="numeric" value={qty} onChange={(e) => setQty(e.target.value.replace(/\D/g, '').slice(0, 4))} aria-label={`${title} ${t('cylCount')}`} />
            </div>
            <div className="grid grid-cols-[1fr_auto] gap-2">
              <input className="input py-2" placeholder={t('godownNotePlaceholder')} value={note} onChange={(e) => setNote(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && add()} />
              <button className="btn-ghost px-3 py-2" onClick={add} disabled={n < 1}>
                <Plus className="h-4 w-4" /> {t('add')}
              </button>
            </div>
          </div>
        )}
      </div>
    </Card>
  );
}
