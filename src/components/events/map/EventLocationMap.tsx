/**
 * Where an event is: a static SVG of its region, its state filled in the
 * event-type color, and a dot at the town (event_catalog.lat/lng) when the
 * catalog has one. Rows without coordinates still get the state.
 *
 * Static on purpose: the list can show 120 rows, and that many Mapbox maps
 * would sink a phone. Outlines are precomputed (statePaths.generated.ts); the
 * only runtime projection is the dot, with the same geoAlbersUsa settings
 * the outlines were built with. Load it through LazyEventLocationMap so the
 * list never waits on it.
 */

import { geoAlbersUsa } from 'd3-geo';
import { STATE_SHAPES } from './statePaths.generated';
import {
  fitViewBox,
  frameStates,
  intersects,
  mapLabel,
  unionBox,
  type Box,
  type TypeStyle,
} from '../../../lib/events/eventVisuals';

// The settings us-atlas used for states-albers-10m.
const projection = geoAlbersUsa().scale(1300).translate([487.5, 305]);

interface Frame {
  view: Box;
  /** States drawn as light context (inside the frame, outside the region). */
  context: string[];
  /** The region's states, drawn with an ink outline. */
  region: string[];
}

// One frame per region × aspect × state-when-offshore. 7 regions, two sizes.
const frames = new Map<string, Frame>();

function frameFor(state: string, region: string, aspect: number): Frame | null {
  const states = frameStates(state, region).filter((s) => STATE_SHAPES[s]);
  const key = `${states.join(',')}|${aspect.toFixed(3)}`;
  const cached = frames.get(key);
  if (cached) return cached;
  const box = unionBox(states.map((s) => STATE_SHAPES[s].bbox));
  if (!box) return null;
  const view = fitViewBox(box, aspect);
  const inRegion = new Set(states);
  const context = Object.keys(STATE_SHAPES).filter((s) => !inRegion.has(s) && intersects(view, STATE_SHAPES[s].bbox));
  const frame = { view, context, region: states };
  frames.set(key, frame);
  return frame;
}

export interface EventLocationMapProps {
  event: { city: string | null; state: string; region: string; lat?: number | null; lng?: number | null };
  tone: TypeStyle;
  width: number;
  height: number;
}

export default function EventLocationMap({ event, tone, width, height }: EventLocationMapProps) {
  const frame = frameFor(event.state, event.region, width / height);
  const label = mapLabel(event);
  if (!frame) {
    return <div role="img" aria-label={label} style={{ width, height }} />;
  }
  const [vx, vy, vw, vh] = frame.view;
  // viewBox units per screen pixel, so strokes and the dot are sized in px.
  const u = vw / width;
  const point =
    event.lat != null && event.lng != null ? projection([Number(event.lng), Number(event.lat)]) : null;
  const own = STATE_SHAPES[event.state];

  return (
    <svg
      role="img"
      aria-label={label}
      width={width}
      height={height}
      viewBox={`${vx} ${vy} ${vw} ${vh}`}
      style={{ display: 'block', background: 'var(--color-bg)', flexShrink: 0 }}
      data-testid="event-map"
    >
      <title>{label}</title>
      <g fill="none" strokeLinejoin="round">
        {frame.context.map((s) => (
          <path key={s} d={STATE_SHAPES[s].d} stroke="var(--color-border)" strokeWidth={0.75 * u} />
        ))}
        {frame.region.map((s) =>
          s === event.state ? null : (
            <path key={s} d={STATE_SHAPES[s].d} stroke="var(--color-ink-border-strong)" strokeWidth={0.75 * u} />
          ),
        )}
      </g>
      {own && (
        <path
          d={own.d}
          fill={tone.fill}
          fillOpacity={tone.outline ? 1 : 0.85}
          stroke={tone.outline ?? 'var(--color-ink)'}
          strokeWidth={(tone.outline ? 1 : 0.75) * u}
          strokeLinejoin="round"
        />
      )}
      {point && (
        <g data-testid="event-map-dot">
          {/* Paper halo so the dot reads on any fill at thumbnail size. */}
          <circle cx={point[0]} cy={point[1]} r={Math.max(4.5, width / 24) * u} fill="var(--color-bg)" />
          <circle
            cx={point[0]}
            cy={point[1]}
            r={Math.max(2.5, width / 40) * u}
            fill="var(--color-ink)"
            stroke="var(--color-bg)"
            strokeWidth={0.5 * u}
          />
        </g>
      )}
    </svg>
  );
}
