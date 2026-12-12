import { useCallback, useEffect, useState } from 'react';
import { BookOpen, CheckCircle2, Fuel, Loader2, Trash2, TriangleAlert } from 'lucide-react';
import { useStore } from '../lib/store';
import { AttendanceError, attendanceApi, type StaffDoc } from '../lib/attendance';
import { photoToJpeg, stampTime } from '../lib/photo';
import { cn, rupee, todayISO } from '../lib/util';
import { Card, MoneyInput } from './ui';
import { CameraButton } from '../pages/StaffDuties';

/** The staff member's own photo records (oil slips / register pages), loaded once per screen. */
function useMyDocs(token: string, onLogout: () => void) {
  const { t } = useStore();
  const [docs, setDocs] = useState<StaffDoc[] | null>(null);
  const [error, setError] = useState('');
  const load = useCallback(async () => {
    try {
      setDocs((await attendanceApi.docs(token)).docs);
    } catch (e) {
      if (e instanceof AttendanceError && e.status === 401) return onLogout();
      setError(e instanceof AttendanceError && e.status !== 0 ? e.message : t('cantReach'));
      setDocs((d) => d ?? []);
    }
  }, [token, onLogout, t]);
  useEffect(() => {
    void load();
  }, [load]);
  const fail = (e: unknown) => {
    if (e instanceof AttendanceError && e.status === 401) return onLogout();
    setError(e instanceof AttendanceError ? (e.status === 0 ? t('cantReach') : e.message) : e instanceof Error && e.message === 'Photo too large' ? t('photoTooLarge') : t('photoFailed'));
  };
  return { docs, setDocs, error, setError, fail };
}

function Thumb({ src }: { src?: string }) {
  return src ? <img src={src} alt="" className="h-12 w-12 shrink-0 rounded-lg object-cover" /> : <span className="grid h-12 w-12 shrink-0 place-items-center rounded-lg bg-ok-soft text-ok"><CheckCircle2 className="h-5 w-5" /></span>;
}

/**
 * LPG delivery boy: oil (fuel) bought for the vehicle – amount and a photo of
 * the slip. The date is filled in by itself; the office adds it to the cost.
 */
export function OilSlips({ token, name, onLogout, vehicleNo }: { token: string; name: string; onLogout: () => void; vehicleNo: string }) {
  const { t, data } = useStore();
  const lang = data.settings.language;
  const { docs, setDocs, error, setError, fail } = useMyDocs(token, onLogout);
  const [amount, setAmount] = useState(0);
  const [vehicle, setVehicle] = useState(vehicleNo);
  const [busy, setBusy] = useState('');
  const [thumbs, setThumbs] = useState<Record<string, string>>({});
  useEffect(() => setVehicle((v) => v || vehicleNo), [vehicleNo]);
  const today = todayISO();
  const mine = (docs ?? []).filter((d) => d.kind === 'oil' && d.date === today);
  const total = mine.reduce((a, d) => a + (d.amountPaise ?? 0), 0);
  const time = (iso: string) => new Date(iso).toLocaleTimeString(lang === 'bn' ? 'bn-IN' : 'en-IN', { hour: '2-digit', minute: '2-digit' });

  const add = async (file: File) => {
    setBusy('add');
    setError('');
    try {
      const photo = await photoToJpeg(file, [name, `${t('oilSlip')}: ${rupee(amount)} · ${vehicle.toUpperCase()}`, stampTime()]);
      const r = await attendanceApi.docAdd(token, { kind: 'oil', date: today, photo, amountPaise: amount, vehicleNo: vehicle });
      setThumbs((m) => ({ ...m, [r.doc.id]: photo }));
      setDocs((d) => [r.doc, ...(d ?? [])]);
      setAmount(0);
    } catch (e) {
      fail(e);
    } finally {
      setBusy('');
    }
  };

  return (
    <Card className="space-y-3 p-4">
      <div className="flex items-start gap-2.5">
        <Fuel className="mt-0.5 h-5 w-5 text-brand" />
        <div>
          <h2 className="font-display text-lg font-bold">{t('oilPurchaseTitle')}</h2>
          <p className="text-xs text-ink-3">{t('oilPurchaseHint')}</p>
        </div>
      </div>
      <div className="grid grid-cols-2 gap-3">
        <label className="block">
          <span className="label">{t('oilAmount')}</span>
          <MoneyInput value={amount} onCommit={setAmount} ariaLabel={t('oilAmount')} />
        </label>
        <label className="block">
          <span className="label">{t('vehicleNo')}</span>
          <input className="input num uppercase" value={vehicle} onChange={(e) => setVehicle(e.target.value)} />
        </label>
      </div>
      <CameraButton label={t('oilSlipPhotoSave')} busy={busy === 'add'} disabled={amount <= 0 || !!busy} onFile={(f) => void add(f)} />
      {amount <= 0 && <p className="text-xs text-ink-3">{t('oilNeedsAmount')}</p>}
      {error && (
        <p className="flex items-center gap-1.5 text-sm font-semibold text-bad">
          <TriangleAlert className="h-4 w-4 shrink-0" /> {error}
        </p>
      )}
      {docs === null ? (
        <Loader2 className="mx-auto h-5 w-5 animate-spin text-ink-3" />
      ) : (
        mine.length > 0 && (
          <div className="divide-y divide-line rounded-xl border border-line">
            {mine.map((d) => (
              <div key={d.id} className="flex items-center gap-3 px-3 py-2">
                <Thumb src={thumbs[d.id]} />
                <div className="min-w-0 flex-1 text-sm">
                  <div className="num font-bold">{rupee(d.amountPaise ?? 0)}</div>
                  <div className="text-xs text-ink-3">
                    {d.vehicleNo || '—'} · {time(d.at)}
                    {d.costAddedAt && <span className="font-semibold text-ok"> · {t('oilInCost')}</span>}
                  </div>
                </div>
                {!d.costAddedAt && (
                  <button
                    className="btn-quiet px-2 hover:text-bad"
                    aria-label={t('delete')}
                    disabled={!!busy}
                    onClick={async () => {
                      if (!confirm(t('docDeleteConfirm'))) return;
                      try {
                        await attendanceApi.docDelete(token, d.id);
                        setDocs((l) => (l ?? []).filter((x) => x.id !== d.id));
                      } catch (e) {
                        fail(e);
                      }
                    }}
                  >
                    <Trash2 className="h-4 w-4" />
                  </button>
                )}
              </div>
            ))}
            <div className="flex justify-between px-3 py-2 text-sm font-bold">
              <span>{t('oilToday')}</span>
              <span className="num">{rupee(total)}</span>
            </div>
          </div>
        )
      )}
    </Card>
  );
}

/**
 * LPG godown keeper: a photo of the day's SQC register and IN / OUT register
 * pages (more than one page allowed). The date is the stock screen's day.
 */
export function RegisterPhotos({ token, name, onLogout, date }: { token: string; name: string; onLogout: () => void; date: string }) {
  const { t, data } = useStore();
  const lang = data.settings.language;
  const { docs, setDocs, error, setError, fail } = useMyDocs(token, onLogout);
  const [busy, setBusy] = useState('');
  const [thumbs, setThumbs] = useState<Record<string, string>>({});
  const time = (iso: string) => new Date(iso).toLocaleTimeString(lang === 'bn' ? 'bn-IN' : 'en-IN', { hour: '2-digit', minute: '2-digit' });
  const kinds: { kind: 'sqc' | 'inout'; label: string }[] = [
    { kind: 'sqc', label: t('sqcRegister') },
    { kind: 'inout', label: t('inOutRegister') },
  ];

  const add = async (kind: 'sqc' | 'inout', label: string, file: File) => {
    setBusy(kind);
    setError('');
    try {
      const photo = await photoToJpeg(file, [name, `${label} · ${date}`, stampTime()]);
      const r = await attendanceApi.docAdd(token, { kind, date, photo });
      setThumbs((m) => ({ ...m, [r.doc.id]: photo }));
      setDocs((d) => [r.doc, ...(d ?? [])]);
    } catch (e) {
      fail(e);
    } finally {
      setBusy('');
    }
  };

  return (
    <Card className="space-y-3 p-4">
      <div className="flex items-start gap-2.5">
        <BookOpen className="mt-0.5 h-5 w-5 text-brand" />
        <div>
          <h2 className="font-display text-lg font-bold">{t('registerPhotosTitle')}</h2>
          <p className="text-xs text-ink-3">{t('registerPhotosHint')}</p>
        </div>
      </div>
      {kinds.map(({ kind, label }) => {
        const mine = (docs ?? []).filter((d) => d.kind === kind && d.date === date);
        return (
          <div key={kind} className={cn('rounded-xl border p-3', mine.length ? 'border-ok/40 bg-ok-soft/30' : 'border-line')}>
            <div className="flex items-center justify-between gap-2">
              <div>
                <div className="font-semibold">{label}</div>
                <div className="text-xs text-ink-3">{mine.length ? `${mine.length} ${t('photosTaken')}` : t('noPhotoYet')}</div>
              </div>
              <CameraButton label={mine.length ? t('addPage') : t('takePhoto')} tone={mine.length ? 'ghost' : 'primary'} busy={busy === kind} disabled={!!busy || docs === null} onFile={(f) => void add(kind, label, f)} />
            </div>
            {mine.length > 0 && (
              <div className="mt-2 flex flex-wrap gap-2">
                {mine.map((d) => (
                  <div key={d.id} className="flex items-center gap-1.5 rounded-lg bg-surface p-1 pr-1.5 text-xs">
                    <Thumb src={thumbs[d.id]} />
                    <span className="num text-ink-3">{time(d.at)}</span>
                    <button
                      className="btn-quiet px-1 hover:text-bad"
                      aria-label={t('delete')}
                      onClick={async () => {
                        if (!confirm(t('docDeleteConfirm'))) return;
                        try {
                          await attendanceApi.docDelete(token, d.id);
                          setDocs((l) => (l ?? []).filter((x) => x.id !== d.id));
                        } catch (e) {
                          fail(e);
                        }
                      }}
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>
        );
      })}
      {error && (
        <p className="flex items-center gap-1.5 text-sm font-semibold text-bad">
          <TriangleAlert className="h-4 w-4 shrink-0" /> {error}
        </p>
      )}
    </Card>
  );
}
