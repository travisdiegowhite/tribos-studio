/**
 * Thin client for POST /api/coach, shared by the Coach page.
 *
 * The request shape mirrors what CoachCommandBar and the Today CoachPanel
 * already send, so every surface talks to the same endpoint the same way.
 * The server builds its own training snapshot; `trainingContext` is optional
 * extra on-screen context.
 */

import { supabase } from '../../lib/supabase';
import type { CoachVisualSpec } from './visuals/types';

export interface HistoryTurn {
  role: 'user' | 'assistant';
  content: string;
  timestamp?: string;
}

export interface UserLocalDate {
  dayOfWeek: number;
  date: number;
  month: number;
  year: number;
  dateString: string;
  timezone: string;
}

/** A part of a visual the athlete selected to talk about (Phase 3). */
export interface CoachFocus {
  kind: 'ride_segment' | 'fitness_day';
  activity_id?: string;
  range_km?: [number, number];
  date?: string;
  /** Human label shown on the chip, e.g. "Sat ride · 31.2–36.8 km". */
  label: string;
}

export interface CoachRequest {
  message: string;
  conversationHistory: HistoryTurn[];
  trainingContext?: string | null;
  userId: string;
  maxTokens?: number;
  quickMode?: boolean;
  /** Optional check-in context when asking a follow-up from the Check-ins view. */
  checkInId?: string | null;
  focus?: Omit<CoachFocus, 'label'> | null;
  /** Only the /coach page renders visuals; it alone offers the coach show_visual. */
  canShowVisuals?: boolean;
  /** Opt in to SSE streaming from /api/coach. */
  stream?: boolean;
}

export interface WorkoutRecommendation {
  id?: string;
  workout_id: string;
  name?: string;
  scheduled_date?: string;
  scheduledDate?: string;
  added?: boolean;
  [key: string]: unknown;
}

export interface CoachResponse {
  success: boolean;
  message: string;
  workoutRecommendations: WorkoutRecommendation[] | null;
  trainingPlanPreview: (Record<string, unknown> & { error?: string; name?: string }) | null;
  autoActivatedPlan: { planId?: string; planName?: string; workoutCount?: number } | null;
  scheduleAdjusted: boolean;
  scheduleAdjustments: unknown[] | null;
  suggestedActions: unknown[] | null;
  visuals?: CoachVisualSpec[] | null;
}

export interface CoachStreamCallbacks {
  onDelta?: (text: string) => void;
  onReset?: () => void;
  onStatus?: (label: string) => void;
}

export function buildUserLocalDate(now: Date = new Date()): UserLocalDate {
  return {
    dayOfWeek: now.getDay(),
    date: now.getDate(),
    month: now.getMonth(),
    year: now.getFullYear(),
    dateString: now.toLocaleDateString('en-US', {
      weekday: 'long',
      year: 'numeric',
      month: 'long',
      day: 'numeric',
    }),
    timezone: Intl.DateTimeFormat().resolvedOptions().timeZone,
  };
}

export async function postCoach(body: CoachRequest): Promise<CoachResponse> {
  const {
    data: { session },
  } = await supabase.auth.getSession();

  const res = await fetch('/api/coach', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      ...(session?.access_token ? { Authorization: `Bearer ${session.access_token}` } : {}),
    },
    credentials: 'include',
    body: JSON.stringify({ ...body, userLocalDate: buildUserLocalDate() }),
  });

  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error(err.error || `Coach request failed (HTTP ${res.status})`);
  }
  return res.json();
}

/**
 * Stream a /api/coach reply over Server-Sent Events when supported by the
 * server, falling back seamlessly to JSON if the server returns application/json.
 */
export async function postCoachStream(
  body: CoachRequest,
  callbacks: CoachStreamCallbacks = {},
): Promise<CoachResponse> {
  const {
    data: { session },
  } = await supabase.auth.getSession();

  const res = await fetch('/api/coach', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Accept: 'text/event-stream, application/json',
      ...(session?.access_token ? { Authorization: `Bearer ${session.access_token}` } : {}),
    },
    credentials: 'include',
    body: JSON.stringify({ ...body, stream: true, userLocalDate: buildUserLocalDate() }),
  });

  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error(err.error || `Coach request failed (HTTP ${res.status})`);
  }

  const contentType = res.headers.get('content-type') || '';
  if (!contentType.includes('text/event-stream') || !res.body) {
    return res.json();
  }

  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  let finalResponse: CoachResponse | null = null;
  let streamError: string | null = null;

  const processBlock = (block: string) => {
    let eventName = 'message';
    const dataLines: string[] = [];
    for (const rawLine of block.split(/\r?\n/)) {
      if (rawLine.startsWith('event:')) {
        eventName = rawLine.slice(6).trim();
      } else if (rawLine.startsWith('data:')) {
        dataLines.push(rawLine.slice(5).trimStart());
      }
    }
    if (dataLines.length === 0) return;
    const rawData = dataLines.join('\n');
    let parsed: Record<string, unknown>;
    try {
      parsed = JSON.parse(rawData);
    } catch {
      return;
    }

    if (eventName === 'delta' && typeof parsed.text === 'string') {
      callbacks.onDelta?.(parsed.text);
    } else if (eventName === 'reset') {
      callbacks.onReset?.();
    } else if (eventName === 'status' && typeof parsed.label === 'string') {
      callbacks.onStatus?.(parsed.label);
    } else if (eventName === 'done') {
      finalResponse = parsed as unknown as CoachResponse;
    } else if (eventName === 'error') {
      streamError = typeof parsed.error === 'string' ? parsed.error : 'Coaching request failed';
    }
  };

  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      const parts = buffer.split(/\r?\n\r?\n/);
      buffer = parts.pop() ?? '';
      for (const part of parts) {
        if (part.trim()) processBlock(part);
      }
    }
    if (buffer.trim()) processBlock(buffer);
  } finally {
    reader.releaseLock();
  }

  if (streamError) {
    throw new Error(streamError);
  }
  if (!finalResponse) {
    throw new Error('Coach stream ended unexpectedly. Please try again.');
  }
  return finalResponse;
}
