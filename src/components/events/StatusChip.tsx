/**
 * The date-status chip that goes next to every catalog date: list, race page,
 * meetup cards and the invite gate. Dashed for an estimate, so a projected
 * date never looks official (docs/event-catalog.md).
 */

import type { CSSProperties } from 'react';
import { statusText, type CatalogEvent } from '../../lib/events/eventCatalog';

const mono: CSSProperties = { fontFamily: 'var(--font-mono)' };

export const STATUS_STYLE: Record<CatalogEvent['date_status'], CSSProperties> = {
  confirmed: { color: 'var(--color-ink)', border: '1px solid var(--color-ink)' },
  partial: { color: 'var(--color-easy)', border: '1px solid var(--color-easy)' },
  est: { color: 'var(--color-easy)', border: '1px dashed var(--color-easy)' },
  risk: { color: 'var(--color-signal-text)', border: '1px solid var(--color-signal-text)' },
};

export default function StatusChip({
  event,
}: {
  event: Pick<CatalogEvent, 'date_status' | 'previous_date'>;
}) {
  return (
    <span
      data-testid="status-chip"
      style={{
        ...mono,
        ...STATUS_STYLE[event.date_status],
        display: 'inline-block',
        fontSize: 11,
        lineHeight: 1.2,
        padding: '1px 5px',
        whiteSpace: 'nowrap',
      }}
    >
      {statusText(event as CatalogEvent)}
    </span>
  );
}
