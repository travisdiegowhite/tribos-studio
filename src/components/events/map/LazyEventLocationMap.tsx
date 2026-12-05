/**
 * The event map, loaded on demand: the list renders at once with an empty
 * frame of the right size, and the map module (outlines + d3-geo) arrives
 * in its own chunk.
 */

import { lazy, Suspense } from 'react';
import type { EventLocationMapProps } from './EventLocationMap';

const EventLocationMap = lazy(() => import('./EventLocationMap'));

export default function LazyEventLocationMap(props: EventLocationMapProps) {
  return (
    <Suspense
      fallback={
        <div
          aria-hidden
          style={{ width: props.width, height: props.height, background: 'var(--color-bg-secondary)', flexShrink: 0 }}
        />
      }
    >
      <EventLocationMap {...props} />
    </Suspense>
  );
}
