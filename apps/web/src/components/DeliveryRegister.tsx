import { useCallback, useEffect, useMemo, useState } from 'react';
import { AlertTriangle, Loader2, Pencil, RefreshCw, Trash2, Truck, TriangleAlert } from 'lucide-react';
import { useStore } from '../lib/store';
import { lpgSettings } from '../lib/lpg';
import { AttendanceError, attendanceApi, tripTotals, type DeliveryTrip, type TripCylinders } from '../lib/attendance';
import { cn } from '../lib/util';
import { Card, Field, Modal } from './ui';
import { usePhoto } from './PunchRegister';

function Signature({ id, onOpen }: { id: string | null; onOpen: () => void }) {
  const src = usePhoto(id ?? undefined);
  const { t } = useStore();
  if (!id) return <span className="text-[11px] font-semibold text-warn">{t('tripNotSigned')}</span>;
  return (
    <button onClick={onOpen} className="h-9 w-24 overflow-hidden rounded-md border border-line bg-white" aria-label={t('signature')}>
      {src ? <img src={src} alt={t('signature')} className="h-full w-full object-contain" /> : <Loader2 className="m-auto h-3.5 w-3.5 animate-spin text-ink-3" />}
    </button>
  );
}

function BigSignature({ id }: { id: string }) {
  const src = usePhoto(id);
  return src ? <img src={src} alt="" className="w-full rounded-xl border border-line bg-white" /> : <Loader2 className="mx-auto my-10 h-6 w-6 animate-spin text-ink-3" />;
}

/**
 * The delivery boys' trip register for one LPG day, on the LPG sheet:
 * vehicle, delivery boy, helper, driver, km, cylinders out / in and sale,
 * signature. Compares cylinders delivered with the refills entered in (A).
 */
export function DeliveryRegister({ date, refillQty }: { date: string; refillQty: Record<string, number> }) {
  const { data, t, cloud, role, toast } = useStore();
  const lang = data.settings.language;
  const st = lpgSettings(data);
  const [trips, setTrips] = useState<DeliveryTrip[] | null>(null);
  const [error, setError] = useState('');
  const [editing, setEditing] = useState<DeliveryTrip | null>(null);
  const [sig, setSig] = useState<DeliveryTrip | null>(null);
  const online = cloud.mode === 'cloud';

  const load = useCallback(async () => {
    if (!online) return;
    setError('');
    try {
      setTrips((await attendanceApi.tripList(date, date)).trips);
    } catch (e) {
      setError(e instanceof AttendanceError && e.status !== 0 ? e.message : t('cantReach'));
      setTrips([]);
    }
  }, [online, date, t]);

  useEffect(() => {
    setTrips(null);
    void load();
  }, [load]);

  const cylName = (id: string) => {
    const c = st.cylinders.find((x) => x.id === id);
    return c ? (lang === 'bn' && c.nameBn ? c.nameBn : c.name) : id;
  };
  const time = (iso: string) => new Date(iso).toLocaleTimeString(lang === 'bn' ? 'bn-IN' : 'en-IN', { hour: '2-digit', minute: '2-digit' });

  const byCyl = useMemo(() => {
    const m = new Map<string, TripCylinders>();
    for (const x of trips ?? [])
      for (const [id, c] of Object.entries(x.cylinders)) {
        const cur = m.get(id) ?? { outFull: 0, inFull: 0, inEmpty: 0 };
        m.set(id, { outFull: cur.outFull + c.outFull, inFull: cur.inFull + c.inFull, inEmpty: cur.inEmpty + c.inEmpty });
      }
    return [...m.entries()];
  }, [trips]);
  const day = tripTotals({ cylinders: Object.fromEntries(byCyl), kmStart: 0, kmEnd: null });
  const km = (trips ?? []).reduce((a, x) => a + (tripTotals(x).distance ?? 0), 0);
  const openCount = (trips ?? []).filter((x) => !x.closedAt).length;

  if (!online) return null;
  return (
    <Card className="overflow-hidden">
      <div className="flex items-start justify-between gap-3 border-b border-line px-4 py-3 sm:px-5">
        <div className="flex items-start gap-2.5">
          <Truck className="mt-1 h-5 w-5 text-cng" />
          <div>
            <h2 className="font-display text-base font-bold leading-7">{t('tripsRegisterTitle')}</h2>
            <p className="text-xs text-ink-3">{t('tripsRegisterHint')}</p>
          </div>
        </div>
        <button className="btn-quiet px-2" onClick={() => void load()} aria-label={t('retry')}>
          <RefreshCw className="h-4 w-4" />
        </button>
      </div>
      {error && (
        <p className="flex items-center gap-1.5 px-5 py-3 text-sm font-semibold text-bad">
          <TriangleAlert className="h-4 w-4" /> {error}
        </p>
      )}
      {trips === null ? (
        <div className="grid h-20 place-items-center text-ink-3">
          <Loader2 className="h-5 w-5 animate-spin" />
        </div>
      ) : trips.length === 0 ? (
        <p className="px-5 py-6 text-center text-sm text-ink-3">{t('tripsNoneDay')}</p>
      ) : (
        <>
          <div className="overflow-x-auto">
            <table className="w-full min-w-[920px] text-sm">
              <thead className="bg-sunk text-[11px] uppercase tracking-wider text-ink-3">
                <tr>
                  <th className="px-4 py-2 text-left sm:px-5">{t('tripDateTime')}</th>
                  <th className="px-2 py-2 text-left">{t('vehicleNo')}</th>
                  <th className="px-2 py-2 text-left">{t('tripCrew')}</th>
                  <th className="px-2 py-2 text-left">{t('cylinder')}</th>
                  <th className="px-2 py-2 text-center">
                    {t('tripOut')}
                    <span className="block normal-case">{t('full')}</span>
                  </th>
                  <th className="px-2 py-2 text-center">
                    {t('tripIn')}
                    <span className="block normal-case">
                      {t('full')} / {t('empty')}
                    </span>
                  </th>
                  <th className="px-2 py-2 text-center">{t('tripSold')}</th>
                  <th className="px-2 py-2 text-right">{t('kilometre')}</th>
                  <th className="px-4 py-2 sm:px-5">{t('signature')}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line">
                {trips.map((x) => {
                  const tt = tripTotals(x);
                  const rows = Object.entries(x.cylinders);
                  return (
                    <tr key={x.id} className={cn('align-top', !x.closedAt && 'bg-warn-soft/40')}>
                      <td className="num whitespace-nowrap px-4 py-2.5 sm:px-5">
                        {time(x.startedAt)} → {x.closedAt ? time(x.closedAt) : <span className="font-semibold text-warn">{t('tripOpen')}</span>}
                        {x.editedBy && <span className="block text-[10px] text-ink-3">✎ {x.editedBy}</span>}
                      </td>
                      <td className="num whitespace-nowrap px-2 py-2.5 font-semibold">{x.vehicleNo}</td>
                      <td className="px-2 py-2.5 text-xs leading-5">
                        <b className="text-sm">{x.staffName}</b>
                        <span className="block text-ink-3">
                          {t('helperShort')}: {x.helperName || '—'}
                        </span>
                        <span className="block text-ink-3">
                          {t('driverShort')}: {x.driverName || '—'}
                        </span>
                        {x.note && <span className="mt-0.5 block max-w-[200px] whitespace-normal font-semibold text-warn">“{x.note}”</span>}
                      </td>
                      <td className="whitespace-nowrap px-2 py-2.5 text-xs leading-6">
                        {rows.map(([id]) => (
                          <div key={id}>{cylName(id)}</div>
                        ))}
                        <div className="font-bold">{t('total')}</div>
                      </td>
                      <td className="num px-2 py-2.5 text-center text-xs leading-6">
                        {rows.map(([id, c]) => (
                          <div key={id}>{c.outFull}</div>
                        ))}
                        <div className="font-bold">{tt.outFull}</div>
                      </td>
                      <td className="num px-2 py-2.5 text-center text-xs leading-6">
                        {rows.map(([id, c]) => (
                          <div key={id}>
                            {c.inFull} / {c.inEmpty}
                          </div>
                        ))}
                        <div className="font-bold">
                          {tt.inFull} / {tt.inEmpty}
                        </div>
                      </td>
                      <td className="num px-2 py-2.5 text-center text-xs leading-6">
                        {rows.map(([id, c]) => (
                          <div key={id}>{x.closedAt ? c.outFull - c.inFull : '—'}</div>
                        ))}
                        <div className="font-bold text-ok">{x.closedAt ? tt.sold : '—'}</div>
                      </td>
                      <td className="num whitespace-nowrap px-2 py-2.5 text-right text-xs leading-5">
                        {x.kmStart} → {x.kmEnd ?? '…'}
                        {tt.distance !== null && <b className="block text-sm">{tt.distance} km</b>}
                      </td>
                      <td className="px-4 py-2.5 sm:px-5">
                        <div className="flex items-center gap-1">
                          <Signature id={x.signatureId} onOpen={() => setSig(x)} />
                          <button className="btn-quiet px-1.5" onClick={() => setEditing(x)} aria-label={t('edit')} title={t('edit')}>
                            <Pencil className="h-3.5 w-3.5" />
                          </button>
                          {role !== 'manager' && (
                            <button
                              className="btn-quiet px-1.5 hover:text-bad"
                              aria-label={t('delete')}
                              title={t('delete')}
                              onClick={async () => {
                                if (!confirm(t('tripDeleteConfirm'))) return;
                                try {
                                  await attendanceApi.tripDelete(x.id);
                                  setTrips((l) => (l ?? []).filter((y) => y.id !== x.id));
                                  toast(t('removed'));
                                } catch (e) {
                                  toast(e instanceof AttendanceError ? e.message : t('cantReach'), 'warn');
                                }
                              }}
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>

          {/* Day totals per cylinder, and a check against the refills entered in (A). */}
          <div className="space-y-2 border-t border-line bg-sunk/40 px-4 py-3 sm:px-5">
            <div className="flex flex-wrap gap-x-5 gap-y-1 text-sm">
              <span>
                {t('tripsCount')}: <b className="num">{trips.length}</b>
                {openCount > 0 && <span className="text-warn"> ({openCount} {t('tripOpen').toLowerCase()})</span>}
              </span>
              <span>
                {t('tripOut')}: <b className="num">{day.outFull}</b>
              </span>
              <span>
                {t('tripInFull')}: <b className="num">{day.inFull}</b>
              </span>
              <span>
                {t('tripInEmpty')}: <b className="num">{day.inEmpty}</b>
              </span>
              <span>
                {t('tripSoldTotal')}: <b className="num text-ok">{day.sold}</b>
              </span>
              <span>
                {t('kmDriven')}: <b className="num">{km} km</b>
              </span>
            </div>
            <div className="flex flex-wrap gap-2">
              {byCyl.map(([id, c]) => {
                const sold = c.outFull - c.inFull;
                const refills = refillQty[id] ?? 0;
                const over = sold > refills;
                return (
                  <span key={id} className={cn('chip px-2.5 py-1 text-[11px]', over ? 'bg-bad-soft text-bad' : 'bg-surface text-ink-2')}>
                    {over && <AlertTriangle className="h-3 w-3" />}
                    {cylName(id)}: {t('tripDelivered')} <b className="num">{sold}</b> · {t('refilling')} (A) <b className="num">{refills}</b>
                  </span>
                );
              })}
            </div>
            <p className="text-[11px] text-ink-3">{t('tripVsRefillHint')}</p>
          </div>
        </>
      )}

      {editing && (
        <TripEditModal
          trip={editing}
          cylName={cylName}
          cylinderIds={st.cylinders.filter((c) => c.active || editing.cylinders[c.id]).map((c) => c.id)}
          onClose={() => setEditing(null)}
          onSaved={(x) => {
            setTrips((l) => (l ?? []).map((y) => (y.id === x.id ? x : y)));
            setEditing(null);
            toast(t('saved'));
          }}
        />
      )}
      {sig && sig.signatureId && (
        <Modal open onClose={() => setSig(null)} title={`${t('signature')} · ${sig.staffName} · ${sig.vehicleNo}`}>
          <BigSignature id={sig.signatureId} />
        </Modal>
      )}
    </Card>
  );
}

function TripEditModal({ trip, cylName, cylinderIds, onClose, onSaved }: { trip: DeliveryTrip; cylName: (id: string) => string; cylinderIds: string[]; onClose: () => void; onSaved: (x: DeliveryTrip) => void }) {
  const { t } = useStore();
  const [x, setX] = useState(() => structuredClone(trip));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const num = (v: string) => Math.max(0, Math.floor(Number(v.replace(/\D/g, '')) || 0));
  const row = (id: string) => x.cylinders[id] ?? { outFull: 0, inFull: 0, inEmpty: 0 };
  const setRow = (id: string, k: keyof TripCylinders, n: number) => setX({ ...x, cylinders: { ...x.cylinders, [id]: { ...row(id), [k]: n } } });
  const tt = tripTotals(x);

  return (
    <Modal
      open
      onClose={onClose}
      title={`${t('edit')} · ${trip.staffName} · ${trip.vehicleNo}`}
      footer={
        <>
          <button className="btn-ghost" onClick={onClose}>
            {t('cancel')}
          </button>
          <button
            className="btn-primary"
            disabled={busy}
            onClick={async () => {
              setBusy(true);
              setError('');
              try {
                const r = await attendanceApi.tripEdit(trip.id, { date: x.date, vehicleNo: x.vehicleNo, driverName: x.driverName, helperName: x.helperName, kmStart: x.kmStart, kmEnd: x.kmEnd, cylinders: x.cylinders, note: x.note });
                onSaved(r.trip);
              } catch (e) {
                setError(e instanceof AttendanceError ? e.message : t('cantReach'));
              } finally {
                setBusy(false);
              }
            }}
          >
            {t('save')}
          </button>
        </>
      }
    >
      <div className="space-y-3">
        <div className="grid grid-cols-2 gap-3">
          <Field label={t('vehicleNo')}>
            <input className="input num uppercase" value={x.vehicleNo} onChange={(e) => setX({ ...x, vehicleNo: e.target.value })} />
          </Field>
          <Field label={t('date')}>
            <input type="date" className="input" value={x.date} onChange={(e) => e.target.value && setX({ ...x, date: e.target.value })} />
          </Field>
          <Field label={t('driverName')}>
            <input className="input" value={x.driverName} onChange={(e) => setX({ ...x, driverName: e.target.value })} />
          </Field>
          <Field label={t('helperName')}>
            <input className="input" value={x.helperName} onChange={(e) => setX({ ...x, helperName: e.target.value })} />
          </Field>
          <Field label={t('kmStart')}>
            <input className="input num" inputMode="numeric" value={x.kmStart} onChange={(e) => setX({ ...x, kmStart: num(e.target.value) })} />
          </Field>
          <Field label={t('kmEnd')}>
            <input className="input num" inputMode="numeric" value={x.kmEnd ?? ''} onChange={(e) => setX({ ...x, kmEnd: e.target.value === '' ? null : num(e.target.value) })} />
          </Field>
        </div>
        <div className="overflow-hidden rounded-xl border border-line">
          <div className="grid grid-cols-[1fr_64px_64px_64px_48px] gap-1.5 bg-sunk px-3 py-2 text-center text-[10px] font-bold uppercase tracking-wider text-ink-3">
            <span className="text-left">{t('cylinder')}</span>
            <span>{t('tripOut')}</span>
            <span>
              {t('tripIn')} {t('full')}
            </span>
            <span>
              {t('tripIn')} {t('empty')}
            </span>
            <span>{t('tripSold')}</span>
          </div>
          {cylinderIds.map((id) => {
            const r = row(id);
            return (
              <div key={id} className={cn('grid grid-cols-[1fr_64px_64px_64px_48px] items-center gap-1.5 border-t border-line px-3 py-1.5 text-sm', r.inFull > r.outFull && 'bg-bad-soft/50')}>
                <span className="font-semibold">{cylName(id)}</span>
                {(['outFull', 'inFull', 'inEmpty'] as const).map((k) => (
                  <input key={k} className="input num px-1 py-1.5 text-center" inputMode="numeric" value={r[k] || ''} placeholder="0" aria-label={`${cylName(id)} ${k}`} onChange={(e) => setRow(id, k, num(e.target.value))} />
                ))}
                <span className="num text-center font-bold">{r.outFull - r.inFull}</span>
              </div>
            );
          })}
        </div>
        <p className="num text-sm">
          {t('tripSoldTotal')}: <b>{tt.sold}</b> · {t('kmDriven')}: <b>{tt.distance ?? '—'}</b>
        </p>
        {error && <p className="text-sm font-semibold text-bad">{error}</p>}
      </div>
    </Modal>
  );
}
