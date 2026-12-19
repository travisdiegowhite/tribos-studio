import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { MantineProvider } from '@mantine/core';
import { DayAvailabilityModal } from './DayAvailabilityModal';
import type { DayAvailability, DateOverride } from '../../types/training';

const ALL_AVAILABLE: DayAvailability[] = [0, 1, 2, 3, 4, 5, 6].map((dayOfWeek) => ({
  dayOfWeek,
  dayName: (['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'] as const)[dayOfWeek],
  status: 'available',
  maxDurationMinutes: null,
  notes: null,
}));

function renderModal(props: Partial<React.ComponentProps<typeof DayAvailabilityModal>> = {}) {
  const onSubmit = vi.fn();
  const onClose = vi.fn();
  render(
    <MantineProvider>
      <DayAvailabilityModal
        opened
        dateKey="2026-12-17"
        todayKey="2026-12-16"
        currentAvailability={{
          date: '2026-12-17',
          status: 'available',
          isOverride: false,
          weeklyStatus: 'available',
          maxDurationMinutes: null,
          notes: null,
        }}
        weeklyAvailability={ALL_AVAILABLE}
        dateOverrides={new Map<string, DateOverride>()}
        entries={[
          {
            id: 'thu-thr',
            date: '2026-12-17',
            title: 'Threshold 3x12',
            workout_type: 'threshold',
            sport: 'cycling',
            target_duration_min: 75,
            target_load: 85,
            status: 'planned',
          },
        ]}
        onClose={onClose}
        onSubmit={onSubmit}
        {...props}
      />
    </MantineProvider>,
  );
  return { onSubmit, onClose };
}

describe('DayAvailabilityModal', () => {
  it('immediately previews moving a Thursday workout when blocking Thursday', () => {
    const { onSubmit } = renderModal();
    expect(screen.getByTestId('rebalance-preview')).toHaveTextContent(/Move Threshold 3x12/i);

    fireEvent.click(screen.getByRole('button', { name: /Block Day & Adjust/i }));
    expect(onSubmit).toHaveBeenCalledTimes(1);
    const payload = onSubmit.mock.calls[0][0];
    expect(payload.mode).toBe('block');
    expect(payload.status).toBe('blocked');
    expect(payload.applyRebalance).toBe(true);
    expect(payload.plan.actions[0]).toMatchObject({
      kind: 'move',
      entryId: 'thu-thr',
      fromDate: '2026-12-17',
    });
  });

  it('switches to skip + recommends Coach when "Feeling ill" is selected', () => {
    renderModal();
    fireEvent.click(screen.getByText('Feeling ill'));
    expect(screen.getByTestId('rebalance-preview')).toHaveTextContent(/Skip Threshold 3x12/i);
    expect(screen.getByTestId('rebalance-preview')).toHaveTextContent(/recovery or illness/i);
  });

  it('defaults to Free up mode when opening a weekly-blocked day', () => {
    const weeklyWithFriBlocked = ALL_AVAILABLE.map((d) =>
      d.dayOfWeek === 5 ? { ...d, status: 'blocked' as const } : d,
    );
    const { onSubmit } = renderModal({
      dateKey: '2026-12-18',
      weeklyAvailability: weeklyWithFriBlocked,
      currentAvailability: {
        date: '2026-12-18',
        status: 'blocked',
        isOverride: false,
        weeklyStatus: 'blocked',
        maxDurationMinutes: null,
        notes: null,
      },
      entries: [],
    });

    fireEvent.click(screen.getByRole('button', { name: /Free Up Day/i }));
    expect(onSubmit).toHaveBeenCalledTimes(1);
    expect(onSubmit.mock.calls[0][0]).toMatchObject({
      dates: ['2026-12-18'],
      mode: 'free',
      status: 'available',
    });
  });

  it('keeps what the athlete typed when the calendar re-renders', () => {
    // TrainingCalendar builds currentAvailability afresh on every render. The
    // form used to reset on each one, wiping the reason and note mid-entry.
    const baseProps = {
      opened: true,
      dateKey: '2026-12-17',
      todayKey: '2026-12-16',
      weeklyAvailability: ALL_AVAILABLE,
      dateOverrides: new Map<string, DateOverride>(),
      entries: [],
      onClose: vi.fn(),
      onSubmit: vi.fn(),
    };
    const availability = () => ({
      date: '2026-12-17',
      status: 'available' as const,
      isOverride: false,
      weeklyStatus: 'available' as const,
      maxDurationMinutes: null,
      notes: null,
    });
    const { rerender } = render(
      <MantineProvider>
        <DayAvailabilityModal {...baseProps} currentAvailability={availability()} />
      </MantineProvider>,
    );
    const note = screen.getByPlaceholderText(/late work meeting/i);
    fireEvent.change(note, { target: { value: 'dentist at 4' } });

    rerender(
      <MantineProvider>
        <DayAvailabilityModal {...baseProps} currentAvailability={availability()} />
      </MantineProvider>,
    );
    expect(screen.getByPlaceholderText(/late work meeting/i)).toHaveValue('dentist at 4');
  });
});
