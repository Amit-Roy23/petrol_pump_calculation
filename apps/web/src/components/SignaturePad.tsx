import { useEffect, useRef, useState } from 'react';
import { Eraser } from 'lucide-react';
import { useStore } from '../lib/store';

/**
 * Finger / mouse signature box. Calls onChange with a small JPEG data URL
 * (white background) after each stroke, or null when cleared / empty.
 */
export function SignaturePad({ onChange, label }: { onChange: (jpeg: string | null) => void; label: string }) {
  const { t } = useStore();
  const ref = useRef<HTMLCanvasElement>(null);
  const drawing = useRef(false);
  const last = useRef<{ x: number; y: number } | null>(null);
  const [empty, setEmpty] = useState(true);

  const W = 600;
  const H = 220;

  const reset = () => {
    const c = ref.current;
    if (!c) return;
    const ctx = c.getContext('2d')!;
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, W, H);
    ctx.strokeStyle = '#d4d4d4';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(24, H - 40);
    ctx.lineTo(W - 24, H - 40);
    ctx.stroke();
    setEmpty(true);
    onChange(null);
  };

  useEffect(() => {
    reset();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const pos = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const r = e.currentTarget.getBoundingClientRect();
    return { x: ((e.clientX - r.left) / r.width) * W, y: ((e.clientY - r.top) / r.height) * H };
  };
  const down = (e: React.PointerEvent<HTMLCanvasElement>) => {
    e.currentTarget.setPointerCapture(e.pointerId);
    drawing.current = true;
    last.current = pos(e);
  };
  const move = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (!drawing.current || !last.current) return;
    const p = pos(e);
    const ctx = ref.current!.getContext('2d')!;
    ctx.strokeStyle = '#111827';
    ctx.lineWidth = 3;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.beginPath();
    ctx.moveTo(last.current.x, last.current.y);
    ctx.lineTo(p.x, p.y);
    ctx.stroke();
    last.current = p;
    if (empty) setEmpty(false);
  };
  const up = () => {
    if (!drawing.current) return;
    drawing.current = false;
    last.current = null;
    if (ref.current) onChange(ref.current.toDataURL('image/jpeg', 0.7));
  };

  return (
    <div>
      <div className="mb-1 flex items-center justify-between">
        <span className="label mb-0">{label}</span>
        <button type="button" className="btn-quiet px-2 py-1 text-xs" onClick={reset} disabled={empty}>
          <Eraser className="h-3.5 w-3.5" /> {t('clearSignature')}
        </button>
      </div>
      <canvas
        ref={ref}
        width={W}
        height={H}
        aria-label={label}
        className="block w-full touch-none rounded-xl border border-line bg-white"
        style={{ aspectRatio: `${W} / ${H}` }}
        onPointerDown={down}
        onPointerMove={move}
        onPointerUp={up}
        onPointerCancel={up}
        onPointerLeave={up}
      />
      {empty && <p className="mt-1 text-xs text-ink-3">{t('signHere')}</p>}
    </div>
  );
}
