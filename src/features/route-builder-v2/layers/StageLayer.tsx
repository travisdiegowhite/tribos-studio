/**
 * StageLayer — a multi-day split on the RB2 map (Phase 3 item 5): a numbered
 * marker where each day ends, the place to stay there, and the selected
 * day's line highlighted (lime over an ink casing, like the road inspector).
 */
import { Layer, Marker, Source } from 'react-map-gl';
import type { Coordinate } from '../../../types/geo';
import { MAP_PALETTE } from '../../../utils/mapPalette';
import type { PlannedDay } from '../../../hooks/route-builder/useStagePlan';

export interface StageLayerProps {
  days: PlannedDay[];
  /** Where each day ends on the route line (days.length − 1 points). */
  breakCoords: Coordinate[];
  /** The selected day's line. */
  selectedLine?: Coordinate[] | null;
}

export function StageLayer({ days, breakCoords, selectedLine = null }: StageLayerProps) {
  if (days.length < 2) return null;
  return (
    <>
      {selectedLine && selectedLine.length >= 2 && (
        <Source
          id="rb2-stage-day"
          type="geojson"
          data={{ type: 'Feature', properties: {}, geometry: { type: 'LineString', coordinates: selectedLine.map((c) => [c[0], c[1]]) } }}
        >
          <Layer id="rb2-stage-day-casing" type="line" paint={{ 'line-color': MAP_PALETTE.ink, 'line-width': 10, 'line-opacity': 0.9 }} layout={{ 'line-cap': 'round', 'line-join': 'round' }} />
          <Layer id="rb2-stage-day-line" type="line" paint={{ 'line-color': MAP_PALETTE.highlight, 'line-width': 6 }} layout={{ 'line-cap': 'round', 'line-join': 'round' }} />
        </Source>
      )}
      {breakCoords.map((c, i) => (
        <Marker key={`stage-end-${i}`} longitude={c[0]} latitude={c[1]} anchor="center">
          <div
            data-testid="rb2-stage-end-marker"
            title={`End of day ${i + 1}`}
            style={{
              width: 22,
              height: 22,
              borderRadius: '50%',
              background: MAP_PALETTE.ink,
              color: MAP_PALETTE.casing,
              border: `2px solid ${MAP_PALETTE.casing}`,
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              fontFamily: "'Courier Prime', monospace",
              fontSize: 11,
              fontWeight: 700,
            }}
          >
            {i + 1}
          </div>
        </Marker>
      ))}
      {days.map((d) =>
        d.place ? (
          <Marker key={`stage-place-${d.index}`} longitude={d.place.lon} latitude={d.place.lat} anchor="bottom">
            <div
              data-testid="rb2-stage-place-marker"
              title={d.place.name}
              style={{
                padding: '1px 5px',
                background: MAP_PALETTE.casing,
                border: `1px solid ${MAP_PALETTE.ink}`,
                fontFamily: "'Archivo', sans-serif",
                fontSize: 11,
                color: MAP_PALETTE.ink,
                maxWidth: 140,
                whiteSpace: 'nowrap',
                overflow: 'hidden',
                textOverflow: 'ellipsis',
              }}
            >
              {d.place.name}
            </div>
          </Marker>
        ) : null,
      )}
    </>
  );
}

export default StageLayer;
