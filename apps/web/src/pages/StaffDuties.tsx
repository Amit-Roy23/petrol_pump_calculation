import { useCallback, useEffect, useRef, useState } from 'react';
import { Camera, CheckCircle2, ImageIcon, Loader2, RefreshCw, Sparkles, TriangleAlert } from 'lucide-react';
import { useStore } from '../lib/store';
import { AttendanceError, attendanceApi, type DutyRecord, type DutyTask } from '../lib/attendance';
import { photoToJpeg, stampTime } from '../lib/photo';
import { cn } from '../lib/util';
import { Card } from '../components/ui';

/** Hidden camera input: opens the back camera on a phone, a file picker elsewhere. */
export function CameraButton({ label, busy, disabled, onFile, tone = 'primary' }: { label: string; busy?: boolean; disabled?: boolean; onFile: (f: File) => void; tone?: 'primary' | 'ghost' }) {
  const ref = useRef<HTMLInputElement>(null);
  return (
    <>
      <input
        ref={ref}
        type="file"
        accept="image/*"
        capture="environment"
        className="hidden"
        onChange={(e) => {
          const f = e.target.files?.[0];
          e.target.value = '';
          if (f) onFile(f);
        }}
      />
      <button type="button" className={cn(tone === 'primary' ? 'btn-primary' : 'btn-ghost', 'py-2.5')} disabled={disabled || busy} onClick={() => ref.current?.click()}>
        {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Camera className="h-4 w-4" />} {label}
      </button>
    </>
  );
}

/**
 * Petrol staff's cleaning jobs: pick the job from the list, take a "before"
 * photo to start it and an "after" photo when it's done. The owner and
 * manager see both photos in the register.
 */
export function StaffDuties({ token, name, onLogout, title, hint }: { token: string; name: string; onLogout: () => void; title?: string; hint?: string }) {
  const { t, data } = useStore();
  const lang = data.settings.language;
  const [tasks, setTasks] = useState<DutyTask[]>([]);
  const [duties, setDuties] = useState<DutyRecord[] | null>(null);
  const [taskId, setTaskId] = useState('');
  // "Other": the job is written by hand.
  const [other, setOther] = useState('');
  const isOther = taskId === 'other';
  const canStart = !!taskId && (!isOther || other.trim().length >= 2);
  const [busy, setBusy] = useState<string>(''); // 'start' or a duty id
  const [error, setError] = useState('');
  // Photos taken on this phone, to show beside the job (the server keeps the real copies).
  const [thumbs, setThumbs] = useState<Record<string, string>>({});

  const taskName = (x: { name?: string; nameBn?: string; taskName?: string; taskNameBn?: string }) => {
    const en = x.taskName ?? x.name ?? '';
    const bn = x.taskNameBn ?? x.nameBn ?? '';
    return lang === 'bn' && bn ? bn : en;
  };
  const time = (iso: string) => new Date(iso).toLocaleTimeString(lang === 'bn' ? 'bn-IN' : 'en-IN', { hour: '2-digit', minute: '2-digit' });

  const load = useCallback(async () => {
    setError('');
    try {
      const r = await attendanceApi.duties(token);
      setTasks(r.tasks);
      setDuties(r.duties);
    } catch (e) {
      if (e instanceof AttendanceError && e.status === 401) return onLogout();
      setError(e instanceof AttendanceError && e.status !== 0 ? e.message : t('cantReach'));
      setDuties((d) => d ?? []);
    }
  }, [token, onLogout, t]);

  useEffect(() => {
    void load();
  }, [load]);

  const fail = (e: unknown) => {
    if (e instanceof AttendanceError && e.status === 401) return onLogout();
    setError(e instanceof AttendanceError ? (e.status === 0 ? t('cantReach') : e.message) : e instanceof Error && e.message === 'Photo too large' ? t('photoTooLarge') : t('photoFailed'));
  };

  const start = async (file: File) => {
    const task = tasks.find((x) => x.id === taskId);
    if (!task) return;
    setBusy('start');
    setError('');
    try {
      const label = isOther ? other.trim() : task.name;
      const photo = await photoToJpeg(file, [name, `${t('photoBefore')}: ${label}`, stampTime()]);
      const r = await attendanceApi.dutyStart(token, task.id, photo, isOther ? other.trim() : undefined);
      setThumbs((m) => ({ ...m, [`${r.duty.id}:before`]: photo }));
      setDuties((d) => [r.duty, ...(d ?? [])]);
      setTaskId('');
      setOther('');
    } catch (e) {
      fail(e);
    } finally {
      setBusy('');
    }
  };

  const finish = async (duty: DutyRecord, file: File) => {
    setBusy(duty.id);
    setError('');
    try {
      const photo = await photoToJpeg(file, [name, `${t('photoAfter')}: ${duty.taskName}`, stampTime()]);
      const r = await attendanceApi.dutyFinish(token, duty.id, photo);
      setThumbs((m) => ({ ...m, [`${duty.id}:after`]: photo }));
      setDuties((d) => (d ?? []).map((x) => (x.id === duty.id ? r.duty : x)));
    } catch (e) {
      fail(e);
      if (e instanceof AttendanceError && e.status === 409) void load();
    } finally {
      setBusy('');
    }
  };

  const today = new Date().toDateString();
  const open = (duties ?? []).filter((d) => !d.finishedAt);
  const doneToday = (duties ?? []).filter((d) => d.finishedAt && new Date(d.startedAt).toDateString() === today);
  const doneIds = new Set(doneToday.map((d) => d.taskId));

  const Thumb = ({ id, kind }: { id: string; kind: 'before' | 'after' }) => {
    const src = thumbs[`${id}:${kind}`];
    return src ? (
      <img src={src} alt={kind === 'before' ? t('photoBefore') : t('photoAfter')} className="h-14 w-14 shrink-0 rounded-lg object-cover" />
    ) : (
      <span className="grid h-14 w-14 shrink-0 place-items-center rounded-lg bg-ok-soft text-ok" title={kind === 'before' ? t('photoBefore') : t('photoAfter')}>
        <ImageIcon className="h-5 w-5" />
      </span>
    );
  };

  return (
    <div className="space-y-4">
      <Card className="space-y-3 p-4">
        <div className="flex items-center gap-2">
          <Sparkles className="h-5 w-5 text-brand" />
          <h2 className="font-display text-lg font-bold">{title ?? t('dutiesTitle')}</h2>
        </div>
        <p className="text-sm text-ink-2">{hint ?? t('dutiesHint')}</p>
        <label className="block">
          <span className="label">{t('dutyPick')}</span>
          <select className="input py-2.5 text-base" value={taskId} onChange={(e) => setTaskId(e.target.value)} aria-label={t('dutyPick')}>
            <option value="">— {t('dutyPick')} —</option>
            {tasks.map((x, i) => (
              <option key={x.id} value={x.id}>
                {i + 1}. {taskName(x)}
                {x.id !== 'other' && doneIds.has(x.id) ? ' ✓' : ''}
              </option>
            ))}
          </select>
        </label>
        {isOther && (
          <label className="block">
            <span className="label">{t('dutyOtherWhat')}</span>
            <input className="input py-2.5 text-base" value={other} maxLength={100} placeholder={t('dutyOtherPlaceholder')} onChange={(e) => setOther(e.target.value)} autoFocus />
          </label>
        )}
        <div className="grid grid-cols-2 gap-2">
          <CameraButton label={t('photoBefore')} busy={busy === 'start'} disabled={!canStart || !!busy} onFile={(f) => void start(f)} />
          <button type="button" className="btn-ghost py-2.5" disabled title={t('dutyAfterLater')}>
            <Camera className="h-4 w-4" /> {t('photoAfter')}
          </button>
        </div>
        <p className="text-xs text-ink-3">{t('dutyFlowHint')}</p>
        {error && (
          <p className="flex items-center gap-1.5 text-sm font-semibold text-bad">
            <TriangleAlert className="h-4 w-4 shrink-0" /> {error}
          </p>
        )}
      </Card>

      {duties === null ? (
        <div className="grid h-24 place-items-center text-ink-3">
          <Loader2 className="h-6 w-6 animate-spin" />
        </div>
      ) : (
        <>
          {open.length > 0 && (
            <Card className="overflow-hidden">
              <div className="border-b border-line px-4 py-3 font-display font-bold">{t('dutiesOpen')}</div>
              <div className="divide-y divide-line">
                {open.map((d) => (
                  <div key={d.id} className="flex items-center gap-3 px-4 py-3">
                    <Thumb id={d.id} kind="before" />
                    <div className="min-w-0 flex-1">
                      <div className="font-semibold">{taskName(d)}</div>
                      <div className="text-xs text-ink-3">
                        {t('dutyStarted')} {time(d.startedAt)}
                      </div>
                    </div>
                    <CameraButton label={t('photoAfter')} busy={busy === d.id} disabled={!!busy} onFile={(f) => void finish(d, f)} />
                  </div>
                ))}
              </div>
            </Card>
          )}

          <Card className="overflow-hidden">
            <div className="flex items-center justify-between border-b border-line px-4 py-3">
              <span className="font-display font-bold">{t('dutiesDoneToday')}</span>
              <button className="btn-quiet px-2" onClick={() => void load()} aria-label={t('retry')}>
                <RefreshCw className="h-4 w-4" />
              </button>
            </div>
            {doneToday.length === 0 ? (
              <p className="px-4 py-5 text-center text-sm text-ink-3">{t('dutiesNoneYet')}</p>
            ) : (
              <div className="divide-y divide-line">
                {doneToday.map((d) => (
                  <div key={d.id} className="flex items-center gap-3 px-4 py-3">
                    <Thumb id={d.id} kind="before" />
                    <Thumb id={d.id} kind="after" />
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-1 font-semibold">
                        <CheckCircle2 className="h-4 w-4 shrink-0 text-ok" /> <span className="truncate">{taskName(d)}</span>
                      </div>
                      <div className="num text-xs text-ink-3">
                        {time(d.startedAt)} → {time(d.finishedAt!)}
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </Card>
        </>
      )}
    </div>
  );
}
