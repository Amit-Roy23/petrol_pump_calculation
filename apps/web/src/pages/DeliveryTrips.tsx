import { useCallback, useEffect, useMemo, useState } from 'react';
import { CheckCircle2, Clock, Loader2, Pencil, PenLine, RefreshCw, Truck, TriangleAlert } from 'lucide-react';
import { useStore } from '../lib/store';
import { AttendanceError, attendanceApi, tripTotals, type DeliveryTrip, type TripCylinders, type TripsWork } from '../lib/attendance';
import { cn, todayISO } from '../lib/util';
import { OilSlips } from '../components/StaffDocs';
import { Card } from '../components/ui';
import { SignaturePad } from '../components/SignaturePad';

const int = (v: string) => Math.max(0, Math.min(10000, Math.floor(Number(v.replace(/\D/g, '')) || 0)));
const kmVal = (v: string) => (v.trim() === '' ? null : Math.max(0, Math.min(9_999_999, Math.round(Number(v.replace(/[^\d.]/g, '')) || 0))));

function NumBox({ value, onChange, label, disabled, strong }: { value: number; onChange: (n: number) => void; label: string; disabled?: boolean; strong?: boolean }) {
  return (
    <input
      className={cn('input num w-full px-1 py-2 text-center', strong && 'font-bold')}
      inputMode="numeric"
      value={value || ''}
      placeholder="0"
      disabled={disabled}
      aria-label={label}
      onChange={(e) => onChange(int(e.target.value))}
    />
  );
}

/**
 * LPG delivery boy: the delivery register from the notebook. Start a trip
 * when the vehicle is loaded (vehicle, driver, helper, km start, full
 * cylinders out); close it on return (full and empty cylinders in, km end,
 * signature). Sale = out full − in full.
 */
export function DeliveryTrips({ token, name, onLogout }: { token: string; name: string; onLogout: () => void }) {
  const { t, data, toast } = useStore();
  const lang = data.settings.language;
  const [work, setWork] = useState<TripsWork | null>(null);
  const [error, setError] = useState('');
  const [editing, setEditing] = useState(false);

  const load = useCallback(async () => {
    setError('');
    try {
      setWork(await attendanceApi.trips(token));
    } catch (e) {
      if (e instanceof AttendanceError && e.status === 401) return onLogout();
      setError(e instanceof AttendanceError && e.status !== 0 ? e.message : t('cantReach'));
    }
  }, [token, onLogout, t]);

  useEffect(() => {
    void load();
  }, [load]);

  const fail = (e: unknown) => {
    if (e instanceof AttendanceError && e.status === 401) return onLogout();
    setError(e instanceof AttendanceError && e.status !== 0 ? e.message : t('cantReach'));
  };

  const cylName = (id: string) => {
    const c = work?.cylinders.find((x) => x.id === id);
    return c ? (lang === 'bn' && c.nameBn ? c.nameBn : c.name) : id;
  };
  const time = (iso: string) => new Date(iso).toLocaleTimeString(lang === 'bn' ? 'bn-IN' : 'en-IN', { hour: '2-digit', minute: '2-digit' });
  const dateTime = (iso: string) => new Date(iso).toLocaleString(lang === 'bn' ? 'bn-IN' : 'en-IN', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' });

  const open = work?.trips.find((x) => !x.closedAt) ?? null;
  const today = todayISO();
  const done = (work?.trips ?? []).filter((x) => x.closedAt && x.date === today);
  const dayTotal = done.reduce((a, x) => a + tripTotals(x).sold, 0);

  const replace = (trip: DeliveryTrip) => setWork((w) => (w ? { ...w, trips: [trip, ...w.trips.filter((x) => x.id !== trip.id)] } : w));

  if (!work) {
    return (
      <div className="grid h-40 place-items-center text-ink-3">
        {error ? (
          <p className="flex items-center gap-1.5 text-sm font-semibold text-bad">
            <TriangleAlert className="h-4 w-4" /> {error}
          </p>
        ) : (
          <Loader2 className="h-6 w-6 animate-spin" />
        )}
      </div>
    );
  }

  return (
    <div className="space-y-4">
      {error && (
        <p className="flex items-center gap-1.5 rounded-xl bg-bad-soft px-3 py-2 text-sm font-semibold text-bad">
          <TriangleAlert className="h-4 w-4 shrink-0" /> {error}
        </p>
      )}

      {open && !editing ? (
        <CloseTrip
          trip={open}
          name={name}
          cylName={cylName}
          dateTime={dateTime}
          onEdit={() => setEditing(true)}
          onClose={async (body) => {
            setError('');
            try {
              const r = await attendanceApi.tripClose(token, open.id, body);
              replace(r.trip);
              toast(t('tripClosed'));
            } catch (e) {
              fail(e);
            }
          }}
        />
      ) : (
        <StartTrip
          key={open?.id ?? 'new'}
          work={work}
          name={name}
          editTrip={editing ? open : null}
          cylName={cylName}
          onCancel={editing ? () => setEditing(false) : undefined}
          onSubmit={async (body) => {
            setError('');
            try {
              const r = editing && open ? await attendanceApi.tripUpdate(token, open.id, body) : await attendanceApi.tripStart(token, { ...body, date: today });
              replace(r.trip);
              setEditing(false);
              toast(editing ? t('saved') : t('tripStarted'));
            } catch (e) {
              fail(e);
            }
          }}
        />
      )}

      <Card className="overflow-hidden">
        <div className="flex items-center justify-between border-b border-line px-4 py-3">
          <span className="font-display font-bold">
            {t('tripsToday')} · <span className="num">{dayTotal}</span> {t('tripSoldShort')}
          </span>
          <button className="btn-quiet px-2" onClick={() => void load()} aria-label={t('retry')}>
            <RefreshCw className="h-4 w-4" />
          </button>
        </div>
        {done.length === 0 ? (
          <p className="px-4 py-5 text-center text-sm text-ink-3">{t('tripsNone')}</p>
        ) : (
          <div className="divide-y divide-line">
            {done.map((x) => {
              const tt = tripTotals(x);
              return (
                <div key={x.id} className="space-y-1 px-4 py-3 text-sm">
                  <div className="flex items-center justify-between gap-2">
                    <span className="flex items-center gap-1.5 font-semibold">
                      <CheckCircle2 className="h-4 w-4 text-ok" /> {x.vehicleNo}
                    </span>
                    <span className="num text-xs text-ink-3">
                      {time(x.startedAt)} → {time(x.closedAt!)}
                    </span>
                  </div>
                  <div className="num flex flex-wrap gap-x-3 text-xs text-ink-2">
                    <span>
                      {t('tripOut')} {tt.outFull}
                    </span>
                    <span>
                      {t('tripInFull')} {tt.inFull}
                    </span>
                    <span>
                      {t('tripInEmpty')} {tt.inEmpty}
                    </span>
                    <b className="text-ink">
                      {t('tripSold')} {tt.sold}
                    </b>
                    {tt.distance !== null && <span>{tt.distance} km</span>}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </Card>

      <OilSlips token={token} name={name} onLogout={onLogout} vehicleNo={open?.vehicleNo ?? work.trips[0]?.vehicleNo ?? ''} />
    </div>
  );
}

/* ---------------- start (or correct the loading of) a trip ---------------- */

function StartTrip({
  work,
  name,
  editTrip,
  cylName,
  onSubmit,
  onCancel,
}: {
  work: TripsWork;
  name: string;
  editTrip: DeliveryTrip | null;
  cylName: (id: string) => string;
  onSubmit: (body: { vehicleNo: string; driverName: string; helperName: string; kmStart: number; cylinders: Record<string, Partial<TripCylinders>> }) => Promise<void>;
  onCancel?: () => void;
}) {
  const { t } = useStore();
  const last = work.trips[0];
  const [vehicleNo, setVehicleNo] = useState(editTrip?.vehicleNo ?? last?.vehicleNo ?? '');
  const [driverName, setDriverName] = useState(editTrip?.driverName ?? last?.driverName ?? '');
  const [helperName, setHelperName] = useState(editTrip?.helperName ?? last?.helperName ?? '');
  // Last reading of a vehicle: this boy's own newest trip on it (kept fresh after closing), else the server's list.
  const lastKmOf = (v: string): number | undefined => {
    const mine = work.trips.find((x) => x.vehicleNo === v);
    return mine ? (mine.kmEnd ?? mine.kmStart) : work.suggest.lastKm[v];
  };
  const [kmStart, setKmStart] = useState(() => {
    if (editTrip) return String(editTrip.kmStart);
    const k = last?.vehicleNo ? lastKmOf(last.vehicleNo) : undefined;
    return k !== undefined ? String(k) : '';
  });
  const [out, setOut] = useState<Record<string, number>>(() => Object.fromEntries(Object.entries(editTrip?.cylinders ?? {}).map(([k, v]) => [k, v.outFull])));
  const [busy, setBusy] = useState(false);
  const total = Object.values(out).reduce((a, b) => a + b, 0);
  const vKey = vehicleNo.toUpperCase().replace(/[^A-Z0-9]/g, '');
  const km = kmVal(kmStart);
  const ok = !!vKey && !!driverName.trim() && km !== null && total > 0;

  const pickVehicle = (v: string) => {
    setVehicleNo(v);
    const k = v.toUpperCase().replace(/[^A-Z0-9]/g, '');
    const lk = lastKmOf(k);
    if (!editTrip && lk !== undefined) setKmStart(String(lk));
  };

  return (
    <Card className="space-y-4 p-4">
      <div className="flex items-start gap-2.5">
        <Truck className="mt-0.5 h-5 w-5 text-cng" />
        <div>
          <h2 className="font-display text-lg font-bold">{editTrip ? t('tripEditLoading') : t('tripStartTitle')}</h2>
          <p className="text-xs text-ink-3">{t('tripStartHint')}</p>
        </div>
      </div>

      <div className="grid grid-cols-2 gap-x-3 gap-y-1 rounded-xl bg-sunk/70 px-3 py-2 text-sm">
        <span className="text-ink-3">{t('tripDeliveryBoy')}</span>
        <span className="text-right font-semibold">{name}</span>
        <span className="text-ink-3">{t('tripDateTime')}</span>
        <span className="flex items-center justify-end gap-1 text-right font-semibold">
          <Clock className="h-3.5 w-3.5" /> {editTrip ? new Date(editTrip.startedAt).toLocaleString() : t('tripTimeAuto')}
        </span>
      </div>

      <div className="grid grid-cols-2 gap-3">
        <label className="col-span-2 block">
          <span className="label">{t('vehicleNo')}</span>
          <input className="input num uppercase" list="trip-vehicles" placeholder="WB 12 AB 3456" value={vehicleNo} onChange={(e) => pickVehicle(e.target.value)} />
          <datalist id="trip-vehicles">
            {work.suggest.vehicles.map((v) => (
              <option key={v} value={v} />
            ))}
          </datalist>
        </label>
        <label className="block">
          <span className="label">{t('driverName')}</span>
          <input className="input" list="trip-drivers" value={driverName} onChange={(e) => setDriverName(e.target.value)} />
          <datalist id="trip-drivers">
            {work.suggest.drivers.map((v) => (
              <option key={v} value={v} />
            ))}
          </datalist>
        </label>
        <label className="block">
          <span className="label">{t('helperName')}</span>
          <input className="input" list="trip-helpers" value={helperName} onChange={(e) => setHelperName(e.target.value)} />
          <datalist id="trip-helpers">
            {work.suggest.helpers.map((v) => (
              <option key={v} value={v} />
            ))}
          </datalist>
        </label>
        <label className="col-span-2 block">
          <span className="label">{t('kmStart')}</span>
          <input className="input num" inputMode="numeric" value={kmStart} onChange={(e) => setKmStart(e.target.value.replace(/[^\d]/g, '').slice(0, 7))} />
        </label>
      </div>

      <div>
        <span className="label">{t('tripLoadedFull')}</span>
        <div className="divide-y divide-line rounded-xl border border-line">
          {work.cylinders.map((c) => (
            <div key={c.id} className="grid grid-cols-[1fr_88px] items-center gap-3 px-3 py-2">
              <span className="text-sm font-semibold">{cylName(c.id)}</span>
              <NumBox strong value={out[c.id] ?? 0} label={`${cylName(c.id)} ${t('tripOut')}`} onChange={(n) => setOut((o) => ({ ...o, [c.id]: n }))} />
            </div>
          ))}
          <div className="grid grid-cols-[1fr_88px] items-center gap-3 bg-sunk/60 px-3 py-2 text-sm font-bold">
            <span>{t('total')}</span>
            <span className="num text-center">{total}</span>
          </div>
        </div>
      </div>

      <div className="flex gap-2">
        {onCancel && (
          <button className="btn-ghost flex-1 py-3" onClick={onCancel} disabled={busy}>
            {t('cancel')}
          </button>
        )}
        <button
          className="btn-primary flex-[2] py-3 text-base"
          disabled={!ok || busy}
          onClick={async () => {
            setBusy(true);
            await onSubmit({ vehicleNo, driverName: driverName.trim(), helperName: helperName.trim(), kmStart: km ?? 0, cylinders: Object.fromEntries(Object.entries(out).filter(([, n]) => n > 0).map(([k, n]) => [k, { outFull: n }])) });
            setBusy(false);
          }}
        >
          {busy ? <Loader2 className="h-5 w-5 animate-spin" /> : <Truck className="h-5 w-5" />} {editTrip ? t('save') : t('tripStartBtn')}
        </button>
      </div>
      {!ok && <p className="text-xs text-ink-3">{t('tripStartNeeds')}</p>}
    </Card>
  );
}

/* ---------------- close a trip on return ---------------- */

function CloseTrip({
  trip,
  name,
  cylName,
  dateTime,
  onEdit,
  onClose,
}: {
  trip: DeliveryTrip;
  name: string;
  cylName: (id: string) => string;
  dateTime: (iso: string) => string;
  onEdit: () => void;
  onClose: (body: { cylinders: Record<string, Partial<TripCylinders>>; kmEnd: number; signature: string; note?: string }) => Promise<void>;
}) {
  const { t } = useStore();
  const ids = Object.keys(trip.cylinders);
  const [back, setBack] = useState<Record<string, { inFull: number; inEmpty: number }>>(() => Object.fromEntries(ids.map((id) => [id, { inFull: 0, inEmpty: 0 }])));
  const [kmEnd, setKmEnd] = useState('');
  const [signature, setSignature] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const merged = useMemo(() => Object.fromEntries(ids.map((id) => [id, { outFull: trip.cylinders[id].outFull, ...back[id] }])), [ids, trip.cylinders, back]);
  const km = kmVal(kmEnd);
  const totals = tripTotals({ cylinders: merged, kmStart: trip.kmStart, kmEnd: km });
  const tooManyFull = ids.filter((id) => merged[id].inFull > merged[id].outFull);
  const kmBad = km !== null && km < trip.kmStart;
  // Sale = equivalent empty return: every cylinder sold should bring back one empty of the same type.
  const mismatch = ids.filter((id) => merged[id].inEmpty !== merged[id].outFull - merged[id].inFull);
  const [reason, setReason] = useState('');
  const needReason = mismatch.length > 0 && !tooManyFull.length;
  const ok = km !== null && !kmBad && !tooManyFull.length && !!signature && (!needReason || reason.trim().length >= 3);

  const set = (id: string, k: 'inFull' | 'inEmpty', n: number) => setBack((b) => ({ ...b, [id]: { ...b[id], [k]: n } }));

  return (
    <Card className="space-y-4 border-cng/50 p-4">
      <div className="flex items-start justify-between gap-2">
        <div className="flex items-start gap-2.5">
          <Truck className="mt-0.5 h-5 w-5 text-cng" />
          <div>
            <h2 className="font-display text-lg font-bold">{t('tripOnRoad')}</h2>
            <p className="text-xs text-ink-3">{t('tripCloseHint')}</p>
          </div>
        </div>
        <button className="btn-quiet shrink-0 px-2 text-xs" onClick={onEdit}>
          <Pencil className="h-3.5 w-3.5" /> {t('tripEditLoadingShort')}
        </button>
      </div>

      <div className="grid grid-cols-2 gap-x-3 gap-y-1 rounded-xl bg-sunk/70 px-3 py-2 text-sm">
        <span className="text-ink-3">{t('tripDateTime')}</span>
        <span className="text-right font-semibold">{dateTime(trip.startedAt)}</span>
        <span className="text-ink-3">{t('vehicleNo')}</span>
        <span className="num text-right font-semibold">{trip.vehicleNo}</span>
        <span className="text-ink-3">{t('tripDeliveryBoy')}</span>
        <span className="text-right font-semibold">{name}</span>
        <span className="text-ink-3">{t('helperName')}</span>
        <span className="text-right font-semibold">{trip.helperName || '—'}</span>
        <span className="text-ink-3">{t('driverName')}</span>
        <span className="text-right font-semibold">{trip.driverName}</span>
        <span className="text-ink-3">{t('kmStart')}</span>
        <span className="num text-right font-semibold">{trip.kmStart}</span>
      </div>

      {/* The notebook table: type of cylinder · OUT full · IN full, empty · sale */}
      <div className="overflow-hidden rounded-xl border border-line">
        <div className="grid grid-cols-[1fr_52px_68px_68px_52px] items-end gap-1.5 bg-sunk px-2 py-2 text-center text-[10px] font-bold uppercase tracking-wider text-ink-3">
          <span className="text-left">{t('cylinder')}</span>
          <span>
            {t('tripOut')}
            <span className="block normal-case">{t('full')}</span>
          </span>
          <span>
            {t('tripIn')}
            <span className="block normal-case">{t('full')}</span>
          </span>
          <span>
            {t('tripIn')}
            <span className="block normal-case">{t('empty')}</span>
          </span>
          <span>{t('tripSold')}</span>
        </div>
        <div className="divide-y divide-line">
          {ids.map((id) => {
            const r = merged[id];
            const bad = r.inFull > r.outFull;
            return (
              <div key={id} className={cn('grid grid-cols-[1fr_52px_68px_68px_52px] items-center gap-1.5 px-2 py-2 text-sm', bad && 'bg-bad-soft/50')}>
                <span className="font-semibold leading-tight">{cylName(id)}</span>
                <span className="num text-center font-bold">{r.outFull}</span>
                <NumBox value={r.inFull} label={`${cylName(id)} ${t('tripInFull')}`} onChange={(n) => set(id, 'inFull', n)} />
                <NumBox value={r.inEmpty} label={`${cylName(id)} ${t('tripInEmpty')}`} onChange={(n) => set(id, 'inEmpty', n)} />
                <span className={cn('num text-center font-bold', bad ? 'text-bad' : 'text-ok')}>{r.outFull - r.inFull}</span>
              </div>
            );
          })}
          <div className="grid grid-cols-[1fr_52px_68px_68px_52px] items-center gap-1.5 bg-sunk/60 px-2 py-2 text-sm font-bold">
            <span>{t('total')}</span>
            <span className="num text-center">{totals.outFull}</span>
            <span className="num text-center">{totals.inFull}</span>
            <span className="num text-center">{totals.inEmpty}</span>
            <span className="num text-center text-ok">{totals.sold}</span>
          </div>
        </div>
      </div>
      {tooManyFull.length > 0 && (
        <p className="flex items-center gap-1.5 text-xs font-semibold text-bad">
          <TriangleAlert className="h-3.5 w-3.5" /> {t('tripTooManyFull')}
        </p>
      )}
      {/* Total sale → equivalent empty return */}
      {!tooManyFull.length && (
        <div className={cn('rounded-xl border px-3 py-2.5 text-sm', mismatch.length ? 'border-warn/50 bg-warn-soft/40' : 'border-ok/40 bg-ok-soft/40')}>
          <div className="flex items-center justify-between gap-2 font-semibold">
            <span>
              {t('tripSoldTotal')}: <b className="num">{totals.sold}</b>
            </span>
            <span>
              {t('emptyShouldReturn')}: <b className="num">{totals.sold}</b> · {t('emptyCame')}: <b className="num">{totals.inEmpty}</b>
            </span>
          </div>
          {mismatch.length === 0 ? (
            <p className="mt-1 flex items-center gap-1 text-xs font-semibold text-ok">
              <CheckCircle2 className="h-3.5 w-3.5" /> {t('emptyMatches')}
            </p>
          ) : (
            <>
              <ul className="mt-1 space-y-0.5 text-xs font-semibold text-warn">
                {mismatch.map((id) => {
                  const r = merged[id];
                  const diff = r.inEmpty - (r.outFull - r.inFull);
                  return (
                    <li key={id}>
                      {cylName(id)}: {diff < 0 ? t('tripEmptyShort').replace('{n}', String(-diff)) : t('tripEmptyExtra').replace('{n}', String(diff))}
                    </li>
                  );
                })}
              </ul>
              <label className="mt-2 block">
                <span className="label">{t('emptyReason')}</span>
                <input className={cn('input', reason.trim().length < 3 && 'border-warn')} value={reason} maxLength={200} placeholder={t('emptyReasonPlaceholder')} onChange={(e) => setReason(e.target.value)} />
              </label>
            </>
          )}
        </div>
      )}

      <div className="grid grid-cols-2 gap-3">
        <label className="block">
          <span className="label">{t('kmEnd')}</span>
          <input className={cn('input num', kmBad && 'border-bad')} inputMode="numeric" value={kmEnd} onChange={(e) => setKmEnd(e.target.value.replace(/[^\d]/g, '').slice(0, 7))} />
        </label>
        <div className="block">
          <span className="label">{t('kmDriven')}</span>
          <div className={cn('num rounded-xl bg-sunk px-3 py-2.5 text-right font-bold', kmBad && 'text-bad')}>{totals.distance === null ? '—' : `${totals.distance} km`}</div>
        </div>
      </div>
      {kmBad && <p className="text-xs font-semibold text-bad">{t('kmEndLess')}</p>}

      <SignaturePad label={`${t('signature')} – ${name}`} onChange={setSignature} />

      <button
        className="btn-primary w-full py-3 text-base"
        disabled={!ok || busy}
        onClick={async () => {
          setBusy(true);
          await onClose({ cylinders: back, kmEnd: km ?? 0, signature: signature!, ...(needReason ? { note: reason.trim() } : {}) });
          setBusy(false);
        }}
      >
        {busy ? <Loader2 className="h-5 w-5 animate-spin" /> : <PenLine className="h-5 w-5" />} {t('tripCloseBtn')}
      </button>
      {!ok && <p className="text-xs text-ink-3">{t('tripCloseNeeds')}</p>}
    </Card>
  );
}
