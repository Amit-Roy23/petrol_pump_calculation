import type { Business } from '../lib/types';

/** Tile colour (CSS variable) and the colour of the drawing on it, per business – same colours as the Petrol / LPG / Wine switch. */
const TONE: Record<Business, { tile: string; ink: string; hex: string }> = {
  petrol: { tile: 'rgb(var(--brand))', ink: 'rgb(var(--brand-ink))', hex: '#d64a12' },
  lpg: { tile: 'rgb(var(--cng))', ink: '#fff', hex: '#2563eb' },
  wine: { tile: 'rgb(var(--premium))', ink: '#fff', hex: '#7c3aed' },
};

/** The drawing on the 40×40 tile, as SVG markup with {T} = tile colour and {I} = ink colour. Shared by the logo and the browser-tab icon. */
const ART: Record<Business, string> = {
  // fuel pump with hose
  petrol:
    '<rect x="11" y="9" width="12" height="22" rx="2" fill="{I}"/>' +
    '<rect x="13.5" y="12" width="7" height="5" rx="1" fill="{T}"/>' +
    '<path d="M23 14h3.5l2.5 3.5v9a2 2 0 0 1-4 0v-5h-2" fill="none" stroke="{I}" stroke-width="2.2" stroke-linejoin="round"/>' +
    '<rect x="9" y="30" width="16" height="2.5" rx="1.25" fill="{I}"/>',
  // gas cylinder: valve, collar, body with a band, foot ring
  lpg:
    '<rect x="18.25" y="6.5" width="3.5" height="4" rx="1" fill="{I}"/>' +
    '<rect x="15" y="9.5" width="10" height="4" rx="1.6" fill="{I}"/>' +
    '<rect x="16.8" y="10.7" width="6.4" height="1.6" rx="0.8" fill="{T}"/>' +
    '<rect x="11.5" y="13" width="17" height="18.5" rx="6" fill="{I}"/>' +
    '<rect x="11.5" y="20.5" width="17" height="2" fill="{T}"/>' +
    '<rect x="13.5" y="31" width="13" height="2.8" rx="1.2" fill="{I}"/>',
  // wine glass, filled up to two thirds
  wine:
    '<path d="M12.5 8h15v6.5a7.5 7.5 0 0 1-15 0z" fill="{I}"/>' +
    '<rect x="14.3" y="9.8" width="11.4" height="3.4" rx="0.6" fill="{T}"/>' +
    '<rect x="19" y="21.5" width="2" height="8" fill="{I}"/>' +
    '<rect x="13.5" y="29.5" width="13" height="2.6" rx="1.3" fill="{I}"/>',
};

export function BrandMark({ className, business = 'petrol' }: { className?: string; business?: Business }) {
  const { tile, ink } = TONE[business];
  return (
    <svg viewBox="0 0 40 40" className={className} aria-hidden>
      <rect width="40" height="40" rx="11" fill={tile} />
      <g dangerouslySetInnerHTML={{ __html: ART[business].replaceAll('{T}', tile).replaceAll('{I}', ink) }} />
    </svg>
  );
}

/** Browser-tab icon for a business, as a data URL. */
export function brandIconUrl(business: Business) {
  const { hex } = TONE[business];
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 40 40"><rect width="40" height="40" rx="11" fill="${hex}"/>${ART[business].replaceAll('{T}', hex).replaceAll('{I}', '#fff')}</svg>`;
  return `data:image/svg+xml,${encodeURIComponent(svg)}`;
}
