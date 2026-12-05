/**
 * Race meetups telemetry — `race_*` events in PostHog. Fire-and-forget,
 * never throws (same shape as gearTelemetry).
 *
 * The invite funnel is the one to watch for marketing:
 *   race_invite_copied → race_invite_landed (logged out) → race_invite_signup
 * `source` on landed/signup comes from the link's ?src= (e.g. threads), so a
 * link posted on Threads can be told apart from one shared in a group chat.
 */

import posthog from 'posthog-js';

export type RaceEvent =
  | 'race_page_viewed'
  | 'race_going_set'
  | 'race_going_undone'
  | 'race_going_offer_accepted'
  | 'race_meetup_posted'
  | 'race_meetup_rsvp'
  | 'race_meetup_cancelled'
  | 'race_thread_started'
  | 'race_invite_copied'
  | 'race_invite_landed'
  | 'race_invite_signup';

export function trackRace(event: RaceEvent, properties: Record<string, unknown> = {}): void {
  try {
    posthog.capture(event, properties);
  } catch {
    // telemetry must never break a flow
  }
}

/** localStorage key for an invite a visitor landed on, so signup can be attributed to it. */
export const PENDING_INVITE_KEY = 'tribos_race_invite';

export interface PendingInvite {
  event_id: string;
  source: string | null;
  landed_at: string;
}

export function stashInvite(invite: PendingInvite): void {
  try {
    localStorage.setItem(PENDING_INVITE_KEY, JSON.stringify(invite));
  } catch {
    // storage unavailable: the signup just isn't attributed
  }
}

/** Read and clear a stashed invite. */
export function consumeInvite(): PendingInvite | null {
  try {
    const raw = localStorage.getItem(PENDING_INVITE_KEY);
    if (!raw) return null;
    localStorage.removeItem(PENDING_INVITE_KEY);
    const parsed = JSON.parse(raw) as PendingInvite;
    return parsed && typeof parsed.event_id === 'string' ? parsed : null;
  } catch {
    return null;
  }
}

/** The link "Invite riders" copies: the race page, tagged with where it was shared from. */
export function inviteUrl(origin: string, eventId: string, source = 'invite'): string {
  return `${origin}/events/${encodeURIComponent(eventId)}?src=${encodeURIComponent(source)}`;
}
