import { useCallback, useEffect, useState } from 'react';
import { BookOpen, Fuel, Loader2, Plus, RefreshCw, Trash2, TriangleAlert, Undo2 } from 'lucide-react';
import { useStore } from '../lib/store';
import { AttendanceError, attendanceApi, type StaffDoc } from '../lib/attendance';
import type { LineItem } from '../lib/types';
import { cn, rupee } from '../lib/util';
import { Card, Modal } from './ui';
import { usePhoto } from './PunchRegister';

/** Cost line made from an oil slip – the id ties the two together. */
export const oilCostId = (docId: string) => `oil-${docId}`;

function Photo({ id, onOpen }: { id: string; onOpen: () => void }) {
  const src = usePhoto(id);
  return (
    <button onClick={onOpen} className="h-14 w-14 shrink-0 overflow-hidden rounded-lg border border-line bg-sunk">
      {src ? <img src={src} alt="" className="h-full w-full object-cover" /> : <Loader2 className="m-auto h-4 w-4 animate-spin text-ink-3" />}
    </button>
  );
}

function BigPhoto({ id }: { id: string }) {
  const src = usePhoto(id);
  return src ? <img src={src} alt="" className="w-full rounded-xl" /> : <Loader2 className="mx-auto my-10 h-6 w-6 animate-spin text-ink-3" />;
}

/**
 * LPG sheet, office side: the delivery boys' oil slips (amount + slip photo,
 * one tap to put into cost (D)) and the godown keeper's SQC and IN / OUT
 * register pages for the day.
 */
export function LpgStaffDocs({ date, costs, locked, onCosts }: { date: string; costs: LineItem[]; locked: boolean; onCosts: (next: LineItem[]) => void }) {
  const { data, t, cloud, role, toast } = useStore();
  const lang = data.settings.language;
  const [docs, setDocs] = useState<StaffDoc[] | null>(null);
  const [error, setError] = useState('');
  const [open, setOpen] = useState<{ id: string; title: string } | null>(null);
  const online = cloud.mode === 'cloud';

  const load = useCallback(async () => {
    if (!online) return;
    setError('');
    try {
      setDocs((await attendanceApi.docList(date, date)).docs);
    } catch (e) {
      setError(e instanceof AttendanceError && e.status !== 0 ? e.message : t('cantReach'));
      setDocs([]);
    }
  }, [online, date, t]);

  useEffect(() => {
    setDocs(null);
    void load();
  }, [load]);

  if (!online) return null;
  const time = (iso: string) => new Date(iso).toLocaleTimeString(lang === 'bn' ? 'bn-IN' : 'en-IN', { hour: '2-digit', minute: '2-digit' });
  const oil = (docs ?? []).filter((d) => d.kind === 'oil');
  const inCost = (d: StaffDoc) => costs.some((c) => c.id === oilCostId(d.id));
  const oilTotal = oil.reduce((a, d) => a + (d.amountPaise ?? 0), 0);
  const notInCost = oil.filter((d) => !inCost(d));

  const toCost = async (d: StaffDoc, add: boolean) => {
    try {
      const r = await attendanceApi.docCost(d.id, add);
      setDocs((l) => (l ?? []).map((x) => (x.id === d.id ? r.doc : x)));
      onCosts(add ? [...costs, { id: oilCostId(d.id), label: `${t('oilSlip')} – ${d.vehicleNo || d.staffName} (${d.staffName})`, amountPaise: d.amountPaise ?? 0 }] : costs.filter((c) => c.id !== oilCostId(d.id)));
    } catch (e) {
      toast(e instanceof AttendanceError ? e.message : t('cantReach'), 'warn');
    }
  };

  const remove = async (d: StaffDoc) => {
    if (!confirm(t('docDeleteConfirm'))) return;
    try {
      await attendanceApi.docRemove(d.id);
      setDocs((l) => (l ?? []).filter((x) => x.id !== d.id));
      if (inCost(d)) onCosts(costs.filter((c) => c.id !== oilCostId(d.id)));
    } catch (e) {
      toast(e instanceof AttendanceError ? e.message : t('cantReach'), 'warn');
    }
  };

  const del = (d: StaffDoc) =>
    role !== 'manager' && (
      <button className="btn-quiet px-1.5 hover:text-bad" aria-label={t('delete')} onClick={() => void remove(d)}>
        <Trash2 className="h-3.5 w-3.5" />
      </button>
    );

  return (
    <Card className="overflow-hidden">
      <div className="flex items-start justify-between gap-3 border-b border-line px-4 py-3 sm:px-5">
        <div className="flex items-start gap-2.5">
          <BookOpen className="mt-1 h-5 w-5 text-brand" />
          <div>
            <h2 className="font-display text-base font-bold leading-7">{t('lpgDocsTitle')}</h2>
            <p className="text-xs text-ink-3">{t('lpgDocsHint')}</p>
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
      {docs === null ? (
        <div className="grid h-20 place-items-center text-ink-3">
          <Loader2 className="h-5 w-5 animate-spin" />
        </div>
      ) : (
        <div className="grid gap-px bg-line lg:grid-cols-2">
          {/* Oil slips */}
          <div className="bg-surface p-4 sm:p-5">
            <div className="mb-2 flex items-center justify-between gap-2">
              <span className="flex items-center gap-1.5 font-semibold">
                <Fuel className="h-4 w-4 text-brand" /> {t('oilPurchaseTitle')}
              </span>
              <span className="num text-sm font-bold">{rupee(oilTotal)}</span>
            </div>
            {oil.length === 0 ? (
              <p className="py-3 text-sm text-ink-3">{t('oilNone')}</p>
            ) : (
              <div className="divide-y divide-line">
                {oil.map((d) => (
                  <div key={d.id} className="flex items-center gap-3 py-2">
                    <Photo id={d.photoId} onOpen={() => setOpen({ id: d.photoId, title: `${t('oilSlip')} · ${d.staffName} · ${rupee(d.amountPaise ?? 0)}` })} />
                    <div className="min-w-0 flex-1 text-sm">
                      <div className="num font-bold">{rupee(d.amountPaise ?? 0)}</div>
                      <div className="truncate text-xs text-ink-3">
                        {d.staffName} · {d.vehicleNo || '—'} · {time(d.at)}
                      </div>
                    </div>
                    {inCost(d) ? (
                      <button className="chip bg-ok-soft px-2 py-1 text-[11px] text-ok" disabled={locked} onClick={() => void toCost(d, false)} title={t('oilTakeOut')}>
                        ✓ {t('oilInCost')} <Undo2 className="h-3 w-3" />
                      </button>
                    ) : (
                      <button className="btn-ghost px-2 py-1 text-xs" disabled={locked} onClick={() => void toCost(d, true)}>
                        <Plus className="h-3.5 w-3.5" /> {t('oilAddCost')}
                      </button>
                    )}
                    {del(d)}
                  </div>
                ))}
              </div>
            )}
            {notInCost.length > 0 && <p className="mt-2 text-[11px] font-semibold text-warn">{t('oilNotInCost').replace('{n}', String(notInCost.length))}</p>}
          </div>

          {/* Register pages */}
          <div className="space-y-3 bg-surface p-4 sm:p-5">
            {(['sqc', 'inout'] as const).map((kind) => {
              const pages = (docs ?? []).filter((d) => d.kind === kind);
              const label = kind === 'sqc' ? t('sqcRegister') : t('inOutRegister');
              return (
                <div key={kind}>
                  <div className="mb-1.5 flex items-center justify-between text-sm font-semibold">
                    <span>{label}</span>
                    <span className={cn('chip px-2 py-0.5 text-[11px]', pages.length ? 'bg-ok-soft text-ok' : 'bg-warn-soft text-warn')}>{pages.length ? `${pages.length} ${t('photosTaken')}` : t('noPhotoYet')}</span>
                  </div>
                  <div className="flex flex-wrap gap-2">
                    {pages.map((d) => (
                      <div key={d.id} className="flex items-center gap-1 text-xs text-ink-3">
                        <Photo id={d.photoId} onOpen={() => setOpen({ id: d.photoId, title: `${label} · ${d.staffName} · ${time(d.at)}` })} />
                        {del(d)}
                      </div>
                    ))}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}
      {open && (
        <Modal open onClose={() => setOpen(null)} title={open.title}>
          <BigPhoto id={open.id} />
        </Modal>
      )}
    </Card>
  );
}
