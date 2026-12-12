import { useCallback, useEffect, useMemo, useState } from 'react';
import { ImageOff, Loader2, RefreshCw, Sparkles, TriangleAlert } from 'lucide-react';
import { useStore } from '../lib/store';
import { AttendanceError, attendanceApi, type DutyRecord, type DutyTask } from '../lib/attendance';
import { cn, shiftDate, todayISO } from '../lib/util';
import { Card, Field, Modal, Segmented } from './ui';
import { usePhoto } from './PunchRegister';

type Preset = 'today' | '7' | 'month' | 'custom';
const startOf = (d: string) => new Date(`${d}T00:00:00`).toISOString();

function PhotoThumb({ id, label, onOpen }: { id: string | null; label: string; onOpen: (id: string, label: string) => void }) {
  const src = usePhoto(id ?? undefined);
  if (!id) {
    return (
      <span className="grid h-14 w-14 shrink-0 place-items-center rounded-lg border border-dashed border-line text-ink-3" title={label}>
        <ImageOff className="h-4 w-4" />
      </span>
    );
  }
  return (
    <button onClick={() => onOpen(id, label)} className="relative h-14 w-14 shrink-0 overflow-hidden rounded-lg border border-line bg-sunk" aria-label={label} title={label}>
      {src ? <img src={src} alt="" className="h-full w-full object-cover" /> : <Loader2 className="m-auto h-4 w-4 animate-spin text-ink-3" />}
      <span className="absolute inset-x-0 bottom-0 bg-black/55 text-[9px] font-bold text-white">{label}</span>
    </button>
  );
}

function BigPhoto({ id }: { id: string }) {
  const src = usePhoto(id);
  return src ? <img src={src} alt="" className="w-full rounded-xl" /> : <Loader2 className="mx-auto my-10 h-6 w-6 animate-spin text-ink-3" />;
}

/**
 * Owner / manager: every job with its before and after photo – the petrol
 * pump's cleaning, or (business "lpg") the delivery boys' and godown keeper's activities.
 */
export function DutyRegister({ business = 'petrol' }: { business?: 'petrol' | 'lpg' }) {
  const { data, t, cloud } = useStore();
  const lang = data.settings.language;
  const today = todayISO();
  const [preset, setPreset] = useState<Preset>('today');
  const [from, setFrom] = useState(today);
  const [to, setTo] = useState(today);
  const [rows, setRows] = useState<DutyRecord[] | null>(null);
  const [tasks, setTasks] = useState<DutyTask[]>([]);
  const [task, setTask] = useState('');
  const [error, setError] = useState('');
  const [open, setOpen] = useState<{ id: string; label: string } | null>(null);
  const online = cloud.mode === 'cloud';

  const load = useCallback(async () => {
    if (!online) return;
    setError('');
    setRows(null);
    try {
      const r = await attendanceApi.dutyList(startOf(from), startOf(shiftDate(to, 1)), business);
      setRows(r.duties);
      setTasks(r.tasks);
    } catch (e) {
      setError(e instanceof AttendanceError && e.status !== 0 ? e.message : t('cantReach'));
      setRows([]);
    }
  }, [online, from, to, t, business]);

  useEffect(() => {
    void load();
  }, [load]);

  const applyPreset = (p: Preset) => {
    setPreset(p);
    if (p === 'today') (setFrom(today), setTo(today));
    else if (p === '7') (setFrom(shiftDate(today, -6)), setTo(today));
    else if (p === 'month') (setFrom(today.slice(0, 8) + '01'), setTo(today));
  };

  const list = useMemo(() => (rows ?? []).filter((r) => !task || r.taskId === task), [rows, task]);
  const name = (r: { taskName: string; taskNameBn: string }) => (lang === 'bn' && r.taskNameBn ? r.taskNameBn : r.taskName);
  const time = (iso: string) => new Date(iso).toLocaleTimeString(lang === 'bn' ? 'bn-IN' : 'en-IN', { hour: '2-digit', minute: '2-digit' });
  const day = (iso: string) => new Date(iso).toLocaleDateString(lang === 'bn' ? 'bn-IN' : 'en-IN', { weekday: 'short', day: '2-digit', month: 'short' });
  const chips = tasks.filter((x) => x.id !== 'other');
  const doneTasks = new Set((rows ?? []).filter((r) => r.finishedAt && new Date(r.startedAt).toDateString() === new Date().toDateString()).map((r) => r.taskId));

  if (!online) return null;
  return (
    <Card className="overflow-hidden">
      <div className="space-y-3 border-b border-line px-4 py-3 sm:px-5">
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-start gap-2.5">
            <Sparkles className="mt-1 h-5 w-5 text-brand" />
            <div>
              <h2 className="font-display text-base font-bold leading-7">{business === 'lpg' ? t('activityRegisterTitle') : t('dutyRegisterTitle')}</h2>
              <p className="text-xs text-ink-3">{business === 'lpg' ? t('activityRegisterHint') : t('dutyRegisterHint')}</p>
            </div>
          </div>
          <button className="btn-quiet px-2" onClick={() => void load()} aria-label={t('retry')}>
            <RefreshCw className="h-4 w-4" />
          </button>
        </div>
        {preset === 'today' && chips.length > 0 && (
          <div className="flex flex-wrap gap-1.5">
            {chips.map((x) => (
              <span key={x.id} className={cn('chip px-2.5 py-1 text-[11px]', doneTasks.has(x.id) ? 'bg-ok-soft text-ok' : 'bg-sunk text-ink-3')}>
                {doneTasks.has(x.id) ? '✓' : '○'} {lang === 'bn' && x.nameBn ? x.nameBn : x.name}
              </span>
            ))}
          </div>
        )}
        <div className="flex flex-wrap items-end gap-2">
          <Segmented
            value={preset}
            onChange={applyPreset}
            options={[
              { value: 'today', label: t('today') },
              { value: '7', label: '7d' },
              { value: 'month', label: lang === 'bn' ? 'এই মাস' : 'This month' },
            ]}
          />
          <Field label={t('from')}>
            <input type="date" className="input py-1.5" value={from} onChange={(e) => e.target.value && (setFrom(e.target.value), setPreset('custom'))} />
          </Field>
          <Field label={t('to')}>
            <input type="date" className="input py-1.5" value={to} onChange={(e) => e.target.value && (setTo(e.target.value), setPreset('custom'))} />
          </Field>
          <Field label={t('dutyJob')}>
            <select className="input py-1.5" value={task} onChange={(e) => setTask(e.target.value)}>
              <option value="">—</option>
              {tasks.map((x) => (
                <option key={x.id} value={x.id}>
                  {lang === 'bn' && x.nameBn ? x.nameBn : x.name}
                </option>
              ))}
            </select>
          </Field>
        </div>
      </div>
      {error && (
        <p className="flex items-center gap-1.5 px-5 py-3 text-sm font-semibold text-bad">
          <TriangleAlert className="h-4 w-4" /> {error}
        </p>
      )}
      {rows === null ? (
        <div className="grid h-24 place-items-center text-ink-3">
          <Loader2 className="h-5 w-5 animate-spin" />
        </div>
      ) : list.length === 0 ? (
        <p className="px-5 py-6 text-center text-sm text-ink-3">{t('dutyNone')}</p>
      ) : (
        <div className="divide-y divide-line">
          {list.map((r) => (
            <div key={r.id} className="flex items-center gap-3 px-4 py-3 sm:px-5">
              <PhotoThumb id={r.beforePhotoId} label={t('beforeShort')} onOpen={(id) => setOpen({ id, label: `${name(r)} · ${t('photoBefore')}` })} />
              <PhotoThumb id={r.afterPhotoId} label={t('afterShort')} onOpen={(id) => setOpen({ id, label: `${name(r)} · ${t('photoAfter')}` })} />
              <div className="min-w-0 flex-1">
                <div className="truncate font-semibold">{name(r)}</div>
                <div className="text-xs text-ink-3">
                  {r.staffName} · {day(r.startedAt)}
                </div>
              </div>
              <div className="num shrink-0 text-right text-xs">
                <div>{time(r.startedAt)}</div>
                {r.finishedAt ? <div className="font-semibold text-ok">→ {time(r.finishedAt)}</div> : <div className="font-semibold text-warn">{t('dutyNotFinished')}</div>}
              </div>
            </div>
          ))}
        </div>
      )}
      {open && (
        <Modal open onClose={() => setOpen(null)} title={open.label}>
          <BigPhoto id={open.id} />
        </Modal>
      )}
    </Card>
  );
}
