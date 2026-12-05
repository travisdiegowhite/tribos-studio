/**
 * Post a meetup. Date and time are native inputs, so the value is the plain
 * 'YYYY-MM-DD' / 'HH:MM' the rider typed: no Date object, no time zone.
 *
 * Attaching a route: a route other riders can't open is never attached
 * silently. If the host picks a private (or friends-only) route, they're asked
 * to make it unlisted; only a yes changes it.
 */

import { useEffect, useState } from 'react';
import { Button, Group, Modal, NumberInput, Select, Stack, Text, TextInput, Textarea } from '@mantine/core';
import { setRouteVisibility } from '../../../utils/routesService';
import { MEETUP_KINDS, isDateKey, type MeetupSuggestion } from '../../../lib/events/meetupFormat';
import {
  fetchOwnRoutes,
  routeOpenToRiders,
  type MeetupInput,
  type OwnRoute,
} from '../../../lib/events/raceMeetups';

interface Props {
  opened: boolean;
  userId: string;
  eventDate: string;
  prefill?: MeetupSuggestion | null;
  onClose: () => void;
  onSubmit: (input: MeetupInput) => Promise<string | null>;
}

const EMPTY = {
  kind: 'shakeout',
  title: '',
  details: '',
  meet_date: '',
  meet_time: '',
  place_name: '',
  route_id: null as string | null,
  capacity: '' as number | '',
};

export default function MeetupFormModal({ opened, userId, eventDate, prefill, onClose, onSubmit }: Props) {
  const [form, setForm] = useState(EMPTY);
  const [routes, setRoutes] = useState<OwnRoute[] | null>(null);
  const [askUnlisted, setAskUnlisted] = useState<OwnRoute | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!opened) return;
    setForm(
      prefill
        ? { ...EMPTY, kind: prefill.kind, title: prefill.title, meet_date: prefill.meet_date, meet_time: prefill.meet_time }
        : { ...EMPTY, meet_date: eventDate },
    );
    setError(null);
    setAskUnlisted(null);
    void fetchOwnRoutes(userId).then(setRoutes);
  }, [opened, prefill, eventDate, userId]);

  const set = (patch: Partial<typeof EMPTY>) => setForm((f) => ({ ...f, ...patch }));
  const chosenRoute = routes?.find((r) => r.id === form.route_id) ?? null;

  const submit = async (routeId: string | null) => {
    const title = form.title.trim();
    if (title.length < 3 || title.length > 80) return setError('Give it a title of 3 to 80 characters.');
    if (!isDateKey(form.meet_date)) return setError('Pick a date.');
    if (form.capacity !== '' && (form.capacity < 2 || form.capacity > 100)) {
      return setError('Spots can be 2 to 100, or leave it empty for no limit.');
    }
    setSaving(true);
    setError(null);
    const err = await onSubmit({
      kind: form.kind,
      title,
      details: form.details.trim() || null,
      meet_date: form.meet_date,
      meet_time: form.meet_time || null,
      place_name: form.place_name.trim() || null,
      route_id: routeId,
      capacity: form.capacity === '' ? null : form.capacity,
    });
    setSaving(false);
    if (err) setError(err);
  };

  const handleSubmit = () => {
    if (chosenRoute && !routeOpenToRiders(chosenRoute)) {
      setAskUnlisted(chosenRoute);
      return;
    }
    void submit(form.route_id);
  };

  const makeUnlistedAndSubmit = async () => {
    if (!askUnlisted) return;
    setSaving(true);
    try {
      await setRouteVisibility(askUnlisted.id, 'unlisted');
      setRoutes((rs) => rs?.map((r) => (r.id === askUnlisted.id ? { ...r, visibility: 'unlisted' } : r)) ?? rs);
      const id = askUnlisted.id;
      setAskUnlisted(null);
      setSaving(false);
      await submit(id);
    } catch (e) {
      setSaving(false);
      setAskUnlisted(null);
      setError(e instanceof Error ? e.message : 'Couldn’t change the route’s visibility.');
    }
  };

  return (
    <Modal opened={opened} onClose={onClose} title="Post a meetup" radius={0} size="lg">
      {askUnlisted ? (
        <Stack gap="md" data-testid="unlisted-prompt">
          <Text fw={700}>Attendees need to see this route. Make it unlisted?</Text>
          <Text size="sm" c="var(--color-text-secondary)">
            Unlisted means anyone with the link can open “{askUnlisted.name || 'this route'}”. It won’t appear in
            Discover, and you can make it private again from the route.
          </Text>
          <Group justify="flex-end" gap="sm">
            <Button
              radius={0}
              variant="subtle"
              onClick={() => {
                set({ route_id: null });
                setAskUnlisted(null);
              }}
            >
              No, don’t attach it
            </Button>
            <Button radius={0} loading={saving} onClick={() => void makeUnlistedAndSubmit()}>
              Make it unlisted and post
            </Button>
          </Group>
        </Stack>
      ) : (
        <Stack gap="sm">
          <Select
            radius={0}
            label="Kind"
            data={MEETUP_KINDS}
            value={form.kind}
            onChange={(v) => v && set({ kind: v })}
            allowDeselect={false}
          />
          <TextInput
            radius={0}
            label="Title"
            placeholder="Easy spin on the course, coffee after"
            value={form.title}
            maxLength={80}
            onChange={(e) => set({ title: e.currentTarget.value })}
            required
          />
          <Group grow align="flex-start">
            <TextInput
              radius={0}
              type="date"
              label="Date"
              value={form.meet_date}
              onChange={(e) => set({ meet_date: e.currentTarget.value })}
              required
            />
            <TextInput
              radius={0}
              type="time"
              label="Time (optional)"
              value={form.meet_time}
              onChange={(e) => set({ meet_time: e.currentTarget.value })}
            />
          </Group>
          <Text size="xs" c="var(--color-text-muted)" mt={-6}>
            Local time at the race. Everyone sees it exactly as you enter it.
          </Text>
          <TextInput
            radius={0}
            label="Where (optional)"
            placeholder="Coffee shop on Main St, or the start arch"
            value={form.place_name}
            maxLength={120}
            onChange={(e) => set({ place_name: e.currentTarget.value })}
          />
          <Textarea
            radius={0}
            label="Details (optional)"
            placeholder="Pace, distance, what to bring, how to find you"
            autosize
            minRows={2}
            maxLength={1000}
            value={form.details}
            onChange={(e) => set({ details: e.currentTarget.value })}
          />
          <Group grow align="flex-start">
            <NumberInput
              radius={0}
              label="Spots (optional)"
              placeholder="No limit"
              min={2}
              max={100}
              value={form.capacity}
              onChange={(v) => set({ capacity: v === '' ? '' : Number(v) })}
              allowDecimal={false}
            />
            <Select
              radius={0}
              label="Attach a route (optional)"
              placeholder={routes === null ? 'Loading your routes…' : routes.length ? 'Pick one of your routes' : 'No saved routes'}
              data={(routes ?? []).map((r) => ({
                value: r.id,
                label: `${r.name || 'Untitled route'}${routeOpenToRiders(r) ? '' : ' (private)'}`,
              }))}
              value={form.route_id}
              onChange={(v) => set({ route_id: v })}
              searchable
              clearable
              disabled={!routes?.length}
            />
          </Group>
          {error && (
            <Text size="sm" c="var(--color-signal-text)" role="alert">
              {error}
            </Text>
          )}
          <Group justify="flex-end" gap="sm" mt="xs">
            <Button radius={0} variant="subtle" onClick={onClose}>
              Cancel
            </Button>
            <Button radius={0} loading={saving} onClick={handleSubmit} data-testid="meetup-submit">
              Post meetup
            </Button>
          </Group>
        </Stack>
      )}
    </Modal>
  );
}
