/**
 * DiscoverPreviewLayer — the public route under the pointer in Discover,
 * drawn from its (trimmed) thumbnail: ink casing, lime line, like the other
 * selection highlights.
 */
import { Layer, Source } from 'react-map-gl';
import { MAP_PALETTE } from '../../../utils/mapPalette';
import { decodePolyline } from '../../../views/today/shared/decodePolyline';

export function DiscoverPreviewLayer({ polyline }: { polyline: string | null }) {
  const coords = decodePolyline(polyline);
  if (coords.length < 2) return null;
  return (
    <Source id="rb2-discover-preview" type="geojson" data={{ type: 'Feature', properties: {}, geometry: { type: 'LineString', coordinates: coords } }}>
      <Layer id="rb2-discover-preview-casing" type="line" paint={{ 'line-color': MAP_PALETTE.ink, 'line-width': 8, 'line-opacity': 0.85 }} layout={{ 'line-cap': 'round', 'line-join': 'round' }} />
      <Layer id="rb2-discover-preview-line" type="line" paint={{ 'line-color': MAP_PALETTE.highlight, 'line-width': 4 }} layout={{ 'line-cap': 'round', 'line-join': 'round' }} />
    </Source>
  );
}

export default DiscoverPreviewLayer;
