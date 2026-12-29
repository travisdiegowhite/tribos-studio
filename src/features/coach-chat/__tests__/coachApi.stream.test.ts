import { describe, it, expect, vi, beforeEach } from 'vitest';

vi.mock('../../../lib/supabase', () => ({
  supabase: {
    auth: {
      getSession: vi.fn().mockResolvedValue({
        data: { session: { access_token: 'tok-123' } },
      }),
    },
  },
}));

import { postCoachStream } from '../coachApi';

function makeSseResponse(chunks: string[]) {
  const encoder = new TextEncoder();
  let index = 0;
  return new Response(
    new ReadableStream({
      pull(controller) {
        if (index < chunks.length) {
          controller.enqueue(encoder.encode(chunks[index++]));
        } else {
          controller.close();
        }
      },
    }),
    {
      status: 200,
      headers: { 'Content-Type': 'text/event-stream; charset=utf-8' },
    }
  );
}

describe('postCoachStream', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  it('parses SSE delta, status, reset, and done events across chunk boundaries', async () => {
    const fetchMock = vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      makeSseResponse([
        'event: delta\ndata: {"text":"Checking "}\n\n',
        'event: status\ndata: {"label":"Checking your training data…"}\n\n',
        'event: reset\ndata: {}\n\n',
        'event: delta\ndata: {"text":"Ride easy "}\n\n',
        'event: del',
        'ta\ndata: {"text":"today."}\n\nevent: done\ndata: {"success":true,"message":"Ride easy today."}\n\n',
      ])
    );

    const deltas: string[] = [];
    const statuses: string[] = [];
    let resets = 0;

    const result = await postCoachStream(
      { message: 'what should I ride?', conversationHistory: [], userId: 'u1', canShowVisuals: true },
      {
        onDelta: (t) => deltas.push(t),
        onStatus: (l) => statuses.push(l),
        onReset: () => { resets += 1; },
      }
    );

    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(deltas).toEqual(['Checking ', 'Ride easy ', 'today.']);
    expect(statuses).toEqual(['Checking your training data…']);
    expect(resets).toBe(1);
    expect(result.message).toBe('Ride easy today.');
  });

  it('falls back cleanly when the server responds with JSON', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      new Response(JSON.stringify({ success: true, message: 'JSON fallback reply' }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      })
    );

    const result = await postCoachStream({ message: 'hi', conversationHistory: [], userId: 'u1' });
    expect(result.message).toBe('JSON fallback reply');
  });

  it('throws on SSE error event', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      makeSseResponse(['event: error\ndata: {"error":"Rate limited"}\n\n'])
    );

    await expect(postCoachStream({ message: 'hi', conversationHistory: [], userId: 'u1' })).rejects.toThrow('Rate limited');
  });
});
