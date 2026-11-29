/**
 * RouteThumb — a route's (trimmed) thumbnail polyline drawn as a small SVG,
 * so a list of public routes needs no map tiles or Static Images calls.
 */
import { decodePolyline } from '../../../../views/today/shared/decodePolyline';
import { RB2 } from '../brand';

export interface RouteThumbProps {
  polyline: string | null | undefined;
  size?: number;
}

export function RouteThumb({ polyline, size = 52 }: RouteThumbProps) {
  const pts = decodePolyline(polyline);
  const box = { width: size, height: size, flexShrink: 0, background: RB2.bgBase, border: `1px solid ${RB2.border}` };
  if (pts.length < 2) return <div style={box} aria-hidden />;
  const lngs = pts.map((p) => p[0]);
  const lats = pts.map((p) => p[1]);
  const minLng = Math.min(...lngs);
  const maxLng = Math.max(...lngs);
  const minLat = Math.min(...lats);
  const maxLat = Math.max(...lats);
  // Equirectangular with the latitude's scale, so loops aren't squashed.
  const kx = Math.cos((((minLat + maxLat) / 2) * Math.PI) / 180);
  const w = Math.max((maxLng - minLng) * kx, 1e-6);
  const h = Math.max(maxLat - minLat, 1e-6);
  const scale = (size - 8) / Math.max(w, h);
  const ox = (size - w * scale) / 2;
  const oy = (size - h * scale) / 2;
  const d = pts
    .map(([lng, lat], i) => `${i ? 'L' : 'M'}${(ox + (lng - minLng) * kx * scale).toFixed(1)},${(oy + (maxLat - lat) * scale).toFixed(1)}`)
    .join(' ');
  return (
    <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} style={box} aria-hidden data-testid="rb2-route-thumb">
      <path d={d} fill="none" stroke="#FF3DB8" strokeWidth={2} strokeLinejoin="round" strokeLinecap="round" />
    </svg>
  );
}

export default RouteThumb;
