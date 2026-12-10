/** The server refuses photos larger than this (base64 characters). */
export const MAX_PHOTO_CHARS = 390_000;

function loadImage(file: File): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      URL.revokeObjectURL(url);
      resolve(img);
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error('Could not read the photo'));
    };
    img.src = url;
  });
}

/**
 * A camera photo → small JPEG data URL with a stamp (who, what, when) burned in,
 * shrunk until it fits what the server accepts.
 */
export async function photoToJpeg(file: File, stamp: string[]): Promise<string> {
  const img = await loadImage(file);
  for (const [max, q] of [
    [720, 0.6],
    [640, 0.5],
    [520, 0.45],
    [420, 0.4],
  ] as const) {
    const scale = Math.min(1, max / Math.max(img.naturalWidth, img.naturalHeight));
    const w = Math.max(1, Math.round(img.naturalWidth * scale));
    const h = Math.max(1, Math.round(img.naturalHeight * scale));
    const c = document.createElement('canvas');
    c.width = w;
    c.height = h;
    const ctx = c.getContext('2d')!;
    ctx.drawImage(img, 0, 0, w, h);
    const lines = stamp.filter(Boolean);
    const lh = Math.max(16, Math.round(w / 30));
    ctx.fillStyle = 'rgba(0,0,0,0.55)';
    ctx.fillRect(0, h - lh * lines.length - 12, w, lh * lines.length + 12);
    ctx.fillStyle = '#fff';
    ctx.font = `bold ${Math.round(lh * 0.75)}px system-ui, sans-serif`;
    lines.forEach((s, i) => ctx.fillText(s, 10, h - lh * (lines.length - i) + Math.round(lh * 0.45)));
    const out = c.toDataURL('image/jpeg', q);
    if (out.length <= MAX_PHOTO_CHARS) return out;
  }
  throw new Error('Photo too large');
}

export const stampTime = () => new Date().toLocaleString('en-IN', { day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' });
