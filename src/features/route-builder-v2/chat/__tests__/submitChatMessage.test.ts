import { describe, it, expect, vi } from 'vitest';
import { isAffirmativeReply, submitChatMessage } from '../submitChatMessage';

function makeArgs(overrides: Partial<Parameters<typeof submitChatMessage>[0]> = {}) {
  const append = vi.fn();
  const setProcessing = vi.fn();
  const markRefused = vi.fn();
  const expand = vi.fn();
  const persistTurn = vi.fn().mockResolvedValue(undefined);
  const applyAIEditImpl = vi.fn();

  return {
    args: {
      input: 'make it flatter',
      hasRoute: true,
      routeId: 'route-1',
      conversationHistory: [],
      append,
      setProcessing,
      markRefused,
      formPanelControl: { expand },
      persistTurn,
      applyAIEditImpl,
      ...overrides,
    },
    append,
    setProcessing,
    markRefused,
    expand,
    persistTurn,
    applyAIEditImpl,
  };
}

describe('submitChatMessage — empty input', () => {
  it('does nothing when input is empty', async () => {
    const { args, append } = makeArgs({ input: '' });
    await submitChatMessage(args);
    expect(append).not.toHaveBeenCalled();
  });

  it('does nothing when input is whitespace', async () => {
    const { args, append } = makeArgs({ input: '   ' });
    await submitChatMessage(args);
    expect(append).not.toHaveBeenCalled();
  });
});

describe('submitChatMessage — cold start', () => {
  it('expands form panel and appends ack', async () => {
    const { args, append, expand, applyAIEditImpl } = makeArgs({
      input: 'build me a 2 hour ride',
    });

    await submitChatMessage(args);

    expect(append).toHaveBeenCalledTimes(2);
    expect(append).toHaveBeenNthCalledWith(1, {
      role: 'user',
      text: 'build me a 2 hour ride',
    });
    expect(append).toHaveBeenNthCalledWith(2, {
      role: 'assistant',
      text: expect.stringMatching(/form/i),
    });
    expect(expand).toHaveBeenCalledTimes(1);
    expect(applyAIEditImpl).not.toHaveBeenCalled();
  });
});

describe('submitChatMessage — no current route', () => {
  it('refuses chat edits when hasRoute is false', async () => {
    const { args, append, markRefused, applyAIEditImpl } = makeArgs({
      input: 'make it flatter',
      hasRoute: false,
    });

    await submitChatMessage(args);

    expect(applyAIEditImpl).not.toHaveBeenCalled();
    expect(markRefused).toHaveBeenCalled();
    const lastCall = append.mock.calls[append.mock.calls.length - 1][0];
    expect(lastCall.text).toMatch(/no route to edit yet/i);
  });
});

describe('submitChatMessage — edit success', () => {
  it('toggles processing, applies edit, appends new-stats ack when route changed', async () => {
    const { args, append, setProcessing, persistTurn, applyAIEditImpl } = makeArgs({
      input: 'make it flatter',
      conversationHistory: [{ role: 'user', content: 'earlier' }],
    });
    applyAIEditImpl.mockResolvedValue({
      ok: true,
      assistantText: 'Found a flatter route',
      distance_km: 24,
      elevation_gain_m: 60,
      routeChanged: true,
    });

    await submitChatMessage(args);

    expect(setProcessing).toHaveBeenNthCalledWith(1, true);
    expect(setProcessing).toHaveBeenLastCalledWith(false);
    expect(applyAIEditImpl).toHaveBeenCalledWith(
      'make it flatter',
      [{ role: 'user', content: 'earlier' }],
      'route-1',
      true,
      false,
      expect.objectContaining({ onPhase: expect.any(Function) }),
    );

    const lastCall = append.mock.calls[append.mock.calls.length - 1][0];
    expect(lastCall.role).toBe('assistant');
    expect(lastCall.text).toContain('Found a flatter route');
    expect(lastCall.text).toContain('24.0 km');
    expect(lastCall.text).toContain('60 m');
    expect(persistTurn).toHaveBeenCalledWith('make it flatter', lastCall.text);
  });

  it('passes planAware: false through to the edit dispatch ("just riding" mode)', async () => {
    const { args, applyAIEditImpl } = makeArgs({
      input: 'make it flatter',
      planAware: false,
    });
    applyAIEditImpl.mockResolvedValue({
      ok: true,
      assistantText: 'Flattened it.',
      distance_km: 24,
      elevation_gain_m: 40,
      routeChanged: true,
    });

    await submitChatMessage(args);

    expect(applyAIEditImpl).toHaveBeenCalledWith(
      'make it flatter',
      [],
      'route-1',
      false,
      false,
      expect.anything(),
    );
  });

  it('passes isImperial through to the edit dispatch', async () => {
    const { args, applyAIEditImpl } = makeArgs({
      input: 'make it flatter',
      isImperial: true,
    });
    applyAIEditImpl.mockResolvedValue({
      ok: true,
      assistantText: 'Flattened it.',
      distance_km: 24,
      elevation_gain_m: 40,
      routeChanged: true,
    });

    await submitChatMessage(args);

    expect(applyAIEditImpl).toHaveBeenCalledWith(
      'make it flatter',
      [],
      'route-1',
      true,
      true,
      expect.anything(),
    );
  });

  it('omits the stats suffix when the route did not change', async () => {
    const { args, append, persistTurn, applyAIEditImpl } = makeArgs({
      input: 'how long is this?',
    });
    applyAIEditImpl.mockResolvedValue({
      ok: true,
      assistantText: 'It runs about 24km — what would you like to change?',
      distance_km: 24,
      elevation_gain_m: 60,
      routeChanged: false,
    });

    await submitChatMessage(args);

    const lastCall = append.mock.calls[append.mock.calls.length - 1][0];
    expect(lastCall.text).toBe('It runs about 24km — what would you like to change?');
    expect(lastCall.text).not.toMatch(/climbing\./);
    expect(persistTurn).toHaveBeenCalledWith('how long is this?', lastCall.text);
  });
});

describe('submitChatMessage — edit failure', () => {
  it('appends a friendly failure message and marks refused', async () => {
    const { args, append, markRefused, setProcessing, persistTurn, applyAIEditImpl } =
      makeArgs({ input: 'go to the moon' });
    applyAIEditImpl.mockResolvedValue({
      ok: false,
      reason: "I didn't catch that",
    });

    await submitChatMessage(args);

    expect(setProcessing).toHaveBeenLastCalledWith(false);
    expect(markRefused).toHaveBeenCalled();
    expect(persistTurn).not.toHaveBeenCalled();
    const lastCall = append.mock.calls[append.mock.calls.length - 1][0];
    expect(lastCall.role).toBe('assistant');
    expect(lastCall.kind).toBe('refusal');
    expect(lastCall.text).toMatch(/couldn't/i);
    expect(lastCall.text).toMatch(/didn't catch that/i);
  });

  it('renders infra failures plainly with a retry payload and no refusal hints', async () => {
    const { args, append, markRefused, applyAIEditImpl } = makeArgs({
      input: 'make it hillier',
    });
    applyAIEditImpl.mockResolvedValue({
      ok: false,
      reason: 'The coach is busy right now — give it a few seconds and try again.',
      failureKind: 'infra',
    });

    await submitChatMessage(args);

    expect(markRefused).not.toHaveBeenCalled();
    const lastCall = append.mock.calls[append.mock.calls.length - 1][0];
    expect(lastCall.kind).toBe('error');
    expect(lastCall.retryText).toBe('make it hillier');
    // Plain sentence — no "Couldn't make that change" wrapper.
    expect(lastCall.text).toBe('The coach is busy right now — give it a few seconds and try again.');
  });

  it('renders auth failures as a clean sign-in prompt with an action chip, not an error bubble', async () => {
    const { args, append, markRefused, applyAIEditImpl } = makeArgs({
      input: 'make it flatter',
    });
    applyAIEditImpl.mockResolvedValue({
      ok: false,
      reason: 'Create a free account to refine routes with the Coach.',
      failureKind: 'auth',
    });

    await submitChatMessage(args);

    expect(markRefused).not.toHaveBeenCalled();
    const lastCall = append.mock.calls[append.mock.calls.length - 1][0];
    expect(lastCall.kind).toBeUndefined();
    expect(lastCall.retryText).toBeUndefined();
    expect(lastCall.text).toMatch(/free account/i);
    expect(lastCall.actions).toEqual([{ id: 'sign-in', label: 'Create free account' }]);
  });

  it('a thrown dispatch also yields a retryable error bubble', async () => {
    const { args, append, applyAIEditImpl } = makeArgs({ input: 'make it hillier' });
    applyAIEditImpl.mockRejectedValue(new Error('boom'));

    await submitChatMessage(args);

    const lastCall = append.mock.calls[append.mock.calls.length - 1][0];
    expect(lastCall.kind).toBe('error');
    expect(lastCall.retryText).toBe('make it hillier');
  });
});

describe('submitChatMessage — phases and edit outcome', () => {
  it('emits thinking then null around an edit turn', async () => {
    const onPhase = vi.fn();
    const { args, applyAIEditImpl } = makeArgs({ input: 'make it flatter', onPhase });
    applyAIEditImpl.mockResolvedValue({
      ok: true,
      assistantText: 'Done',
      distance_km: 24,
      elevation_gain_m: 60,
      routeChanged: false,
    });

    await submitChatMessage(args);

    expect(onPhase.mock.calls[0][0]).toBe('thinking');
    expect(onPhase.mock.calls[onPhase.mock.calls.length - 1][0]).toBeNull();
  });

  it('emits generating then null around a generation turn, even on throw', async () => {
    const onPhase = vi.fn();
    const onGenerateFromPrompt = vi.fn().mockRejectedValue(new Error('boom'));
    const { args } = makeArgs({
      input: 'build me a 2 hour ride',
      onPhase,
      onGenerateFromPrompt,
    });

    await submitChatMessage(args);

    expect(onPhase.mock.calls[0][0]).toBe('generating');
    expect(onPhase.mock.calls[onPhase.mock.calls.length - 1][0]).toBeNull();
  });

  it('fires onEditOutcome with the checkpoint when a chat edit changed the route', async () => {
    const onEditOutcome = vi.fn();
    const checkpoint = {
      geometry: { type: 'LineString' as const, coordinates: [[0, 0], [1, 1]] },
      stats: { distance_km: 30, elevation_gain_m: 300, duration_s: 0 },
    };
    const { args, applyAIEditImpl } = makeArgs({ input: 'make it flatter', onEditOutcome });
    applyAIEditImpl.mockResolvedValue({
      ok: true,
      assistantText: 'Flatter now.',
      distance_km: 29,
      elevation_gain_m: 150,
      routeChanged: true,
      previousCheckpoint: checkpoint,
      partialApplied: false,
    });

    await submitChatMessage(args);

    expect(onEditOutcome).toHaveBeenCalledWith({
      previous: checkpoint,
      next: { distance_km: 29, elevation_gain_m: 150 },
      partial: false,
    });
  });

  it('does not fire onEditOutcome for restores or conversational turns', async () => {
    const onEditOutcome = vi.fn();
    const { args, applyAIEditImpl } = makeArgs({ input: 'go back', onEditOutcome });
    applyAIEditImpl.mockResolvedValue({
      ok: true,
      assistantText: 'Restored.',
      distance_km: 30,
      elevation_gain_m: 300,
      routeChanged: true,
      previousCheckpoint: null,
      wasRestore: true,
    });

    await submitChatMessage(args);

    expect(onEditOutcome).not.toHaveBeenCalled();
  });
});

describe('submitChatMessage — generate fresh route', () => {
  it('build phrasing calls the generator and reports the new route', async () => {
    const onGenerateFromPrompt = vi.fn().mockResolvedValue({
      ok: true,
      distance_km: 40,
      elevation_gain_m: 520,
      name: 'Hilly 40km loop',
    });
    const { args, append, persistTurn, applyAIEditImpl } = makeArgs({
      input: 'build me a hilly 40km loop from downtown',
      onGenerateFromPrompt,
    });

    await submitChatMessage(args);

    expect(onGenerateFromPrompt).toHaveBeenCalledWith('build me a hilly 40km loop from downtown');
    expect(applyAIEditImpl).not.toHaveBeenCalled();
    const lastCall = append.mock.calls[append.mock.calls.length - 1][0];
    expect(lastCall.role).toBe('assistant');
    expect(lastCall.text).toContain('40.0 km');
    expect(lastCall.text).toContain('520 m');
    expect(persistTurn).toHaveBeenCalledWith(
      'build me a hilly 40km loop from downtown',
      lastCall.text,
    );
  });

  it('appends a familiarity note when the generated route reports one', async () => {
    const onGenerateFromPrompt = vi.fn().mockResolvedValue({
      ok: true,
      distance_km: 30,
      elevation_gain_m: 200,
      familiarity_percent: 64,
    });
    const { args, append } = makeArgs({
      input: 'build me a familiar loop',
      onGenerateFromPrompt,
    });

    await submitChatMessage(args);

    const lastCall = append.mock.calls[append.mock.calls.length - 1][0];
    expect(lastCall.text).toMatch(/64% on roads you've ridden/);
  });

  it('generates from any prompt when there is no route (non-build phrasing)', async () => {
    const onGenerateFromPrompt = vi.fn().mockResolvedValue({
      ok: true,
      distance_km: 18,
      elevation_gain_m: 90,
    });
    const { args, applyAIEditImpl } = makeArgs({
      input: 'something flat and easy',
      hasRoute: false,
      onGenerateFromPrompt,
    });

    await submitChatMessage(args);

    expect(onGenerateFromPrompt).toHaveBeenCalledTimes(1);
    expect(applyAIEditImpl).not.toHaveBeenCalled();
  });

  it('asks for a start and opens the form when start is unresolved', async () => {
    const onGenerateFromPrompt = vi.fn().mockResolvedValue({ ok: false, reason: 'no_start' });
    const { args, append, expand, markRefused } = makeArgs({
      input: 'build me a ride',
      onGenerateFromPrompt,
    });

    await submitChatMessage(args);

    expect(expand).toHaveBeenCalledTimes(1);
    expect(markRefused).toHaveBeenCalled();
    const lastCall = append.mock.calls[append.mock.calls.length - 1][0];
    expect(lastCall.text).toMatch(/starting point/i);
  });

  it('falls back to the form on a generic generation failure', async () => {
    const onGenerateFromPrompt = vi.fn().mockResolvedValue({ ok: false, reason: 'routing_failed' });
    const { args, append, expand } = makeArgs({
      input: 'create a loop',
      onGenerateFromPrompt,
    });

    await submitChatMessage(args);

    expect(expand).toHaveBeenCalledTimes(1);
    const lastCall = append.mock.calls[append.mock.calls.length - 1][0];
    expect(lastCall.text).toMatch(/form/i);
  });

  it('renders imperial units in the reply when isImperial is set', async () => {
    const onGenerateFromPrompt = vi.fn().mockResolvedValue({
      ok: true,
      distance_km: 64.4,
      elevation_gain_m: 610,
    });
    const { args, append } = makeArgs({
      input: 'build me a 40 mile loop',
      isImperial: true,
      onGenerateFromPrompt,
    });

    await submitChatMessage(args);

    const lastCall = append.mock.calls[append.mock.calls.length - 1][0];
    expect(lastCall.text).toContain('40.0 mi');
    expect(lastCall.text).toContain('2001 ft');
  });

  it('appends a route-options message with cards when alternatives exist', async () => {
    const options = [
      {
        index: 0,
        name: 'Northeast Loop',
        distance_km: 72.1,
        elevation_gain_m: 520,
        direction_label: 'Northeast',
        familiarity_percent: null,
        surface_label: 'gravel-biased',
      },
      {
        index: 1,
        name: 'Northeast Loop (ccw)',
        distance_km: 75.4,
        elevation_gain_m: 480,
        direction_label: 'Northeast',
        familiarity_percent: 22,
        surface_label: 'gravel-biased',
      },
      {
        index: 2,
        name: 'East Loop',
        distance_km: 69.8,
        elevation_gain_m: 610,
        direction_label: 'East',
        familiarity_percent: null,
        surface_label: 'gravel-biased',
      },
    ];
    const onGenerateFromPrompt = vi.fn().mockResolvedValue({
      ok: true,
      distance_km: 72.1,
      elevation_gain_m: 520,
      name: 'Northeast Loop',
      gravel_actual_pct: 48,
      options,
    });
    const { args, append, persistTurn } = makeArgs({
      input: 'build me a loop heading east and north',
      isImperial: true,
      onGenerateFromPrompt,
    });

    await submitChatMessage(args);

    const lastCall = append.mock.calls[append.mock.calls.length - 1][0];
    expect(lastCall.role).toBe('assistant');
    expect(lastCall.kind).toBe('route-options');
    expect(lastCall.options).toHaveLength(3);
    expect(lastCall.selectedOptionIndex).toBe(0);
    // Planning-voiced reply names the applied route and reports gravel.
    expect(lastCall.text).toMatch(/Planned 3 routes heading northeast/i);
    expect(lastCall.text).toContain("'Northeast Loop'");
    expect(lastCall.text).toContain('44.8 mi');
    expect(lastCall.text).toContain('~48% gravel');
    // Persistence carries a readable per-option summary (cards are session-only).
    const persisted = persistTurn.mock.calls[0][1];
    expect(persisted).toContain('1) Northeast Loop');
    expect(persisted).toContain('3) East Loop');
  });

  it('keeps the plain single-route reply when only one option exists', async () => {
    const onGenerateFromPrompt = vi.fn().mockResolvedValue({
      ok: true,
      distance_km: 30,
      elevation_gain_m: 150,
      options: [
        {
          index: 0,
          name: 'Solo loop',
          distance_km: 30,
          elevation_gain_m: 150,
          direction_label: '',
          familiarity_percent: null,
        },
      ],
    });
    const { args, append } = makeArgs({
      input: 'build me a loop via River Trail',
      onGenerateFromPrompt,
    });

    await submitChatMessage(args);

    const lastCall = append.mock.calls[append.mock.calls.length - 1][0];
    expect(lastCall.kind).toBeUndefined();
    expect(lastCall.text).toMatch(/built you a/i);
  });

  it('still edits an existing route for non-build phrasing', async () => {
    const onGenerateFromPrompt = vi.fn();
    const { args, applyAIEditImpl } = makeArgs({
      input: 'make it flatter',
      hasRoute: true,
      onGenerateFromPrompt,
    });
    applyAIEditImpl.mockResolvedValue({ ok: true, assistantText: 'ok', routeChanged: false });

    await submitChatMessage(args);

    expect(onGenerateFromPrompt).not.toHaveBeenCalled();
    expect(applyAIEditImpl).toHaveBeenCalledTimes(1);
  });
});

describe('submitChatMessage — error path', () => {
  it('catches thrown errors and resets processing', async () => {
    const { args, append, setProcessing, applyAIEditImpl } = makeArgs({
      input: 'shorter',
    });
    applyAIEditImpl.mockRejectedValue(new Error('boom'));

    await submitChatMessage(args);

    expect(setProcessing).toHaveBeenLastCalledWith(false);
    const lastCall = append.mock.calls[append.mock.calls.length - 1][0];
    expect(lastCall.role).toBe('assistant');
    expect(lastCall.text).toMatch(/hit an error/i);
  });
});

describe('submitChatMessage — missed gravel ask', () => {
  it('owns the shortfall and says where the gravel is instead of offering to tweak', async () => {
    const onGenerateFromPrompt = vi.fn().mockResolvedValue({
      ok: true,
      distance_km: 66.3,
      elevation_gain_m: 520,
      name: 'Gravel via CR 5',
      gravel_actual_pct: 22,
      gravel_target_pct: 50,
      gravel_shortfall: true,
      gravel_sparse: { radius_km: 13, direction_label: 'Northeast' },
    });
    const { args, append } = makeArgs({ input: 'lets do a 40 mile gravel loop', hasRoute: false, onGenerateFromPrompt });
    await submitChatMessage(args);
    const lastCall = append.mock.calls[append.mock.calls.length - 1][0];
    expect(lastCall.text).toContain('~22% gravel');
    expect(lastCall.text).toContain("That's short of the ~50% you asked for.");
    expect(lastCall.text).toContain('Gravel is thin within 13.0 km of your start; the most is northeast.');
    expect(lastCall.text).toContain('Try "more gravel"');
    expect(lastCall.text).not.toContain('Want me to tweak it?');
  });

  it('does not invent a target for a plain gravel ask', async () => {
    const onGenerateFromPrompt = vi.fn().mockResolvedValue({
      ok: true,
      distance_km: 60,
      elevation_gain_m: 400,
      gravel_actual_pct: 6,
      gravel_target_pct: null,
      gravel_shortfall: true,
      gravel_sparse: { radius_km: 13, direction_label: null },
    });
    const { args, append } = makeArgs({ input: 'lets do a 40 mile gravel loop', hasRoute: false, onGenerateFromPrompt });
    await submitChatMessage(args);
    const lastCall = append.mock.calls[append.mock.calls.length - 1][0];
    expect(lastCall.text).toContain("~6% gravel. That's not much gravel. Gravel is thin within 13.0 km of your start.");
    expect(lastCall.text).not.toContain('asked for');
  });

  it('keeps the normal reply when the gravel ask was met', async () => {
    const onGenerateFromPrompt = vi.fn().mockResolvedValue({
      ok: true,
      distance_km: 66.3,
      elevation_gain_m: 520,
      gravel_actual_pct: 47,
      gravel_target_pct: 50,
      gravel_shortfall: false,
      gravel_sparse: null,
    });
    const { args, append } = makeArgs({ input: 'lets do a 40 mile gravel loop', hasRoute: false, onGenerateFromPrompt });
    await submitChatMessage(args);
    const lastCall = append.mock.calls[append.mock.calls.length - 1][0];
    expect(lastCall.text).toContain('Want me to tweak it?');
    expect(lastCall.text).not.toContain('short of');
  });
});

describe('submitChatMessage — hard limits', () => {
  async function run(result: unknown) {
    const onGenerateFromPrompt = vi.fn().mockResolvedValue(result);
    const { args, append } = makeArgs({ input: 'build me a 60 km loop', hasRoute: false, onGenerateFromPrompt });
    await submitChatMessage(args);
    return append.mock.calls[append.mock.calls.length - 1][0].text as string;
  }

  it('says plainly when no route met the limits', async () => {
    const text = await run({ ok: false, reason: 'limits_none_met', summary: 'Closest: 71 km (asked 60 km).' });
    expect(text).toMatch(/^None of the routes met your limits\. Closest: 71 km \(asked 60 km\)\./);
    expect(text).toMatch(/show the closest anyway/);
  });

  it('tells a guest at the daily cap to create an account', async () => {
    expect(await run({ ok: false, reason: 'guest_cap' })).toMatch(/free account/);
  });

  it('notes that the route met the limits', async () => {
    expect(await run({ ok: true, distance_km: 60, elevation_gain_m: 500, limits_checked: true })).toMatch(/It met your limits\./);
  });
});

describe('submitChatMessage — a route that missed a limit is shown, then asked about', () => {
  const shown = {
    ok: true,
    distance_km: 67.6,
    elevation_gain_m: 400,
    limits_missed: {
      misses: ['42 mi (asked 50 mi)', 'Uses roads well above Comfort 1'],
      comfort_level: 1,
      comfort_fix: true,
    },
  };

  it('reports the route on the map and offers to fit it to the comfort level', async () => {
    const onGenerateFromPrompt = vi.fn().mockResolvedValue(shown);
    const { args, append, persistTurn } = makeArgs({
      input: 'I need a long 4 hour ride on rural quiet roads',
      hasRoute: false,
      isImperial: true,
      onGenerateFromPrompt,
    });
    await submitChatMessage(args);
    const last = append.mock.calls[append.mock.calls.length - 1][0];
    expect(last.text).toMatch(/^Built you a 42\.0 mi route/);
    expect(last.text).toContain("doesn't meet everything you asked for: 42 mi (asked 50 mi); uses roads well above Comfort 1.");
    expect(last.text).toMatch(/Want me to fit it to Comfort 1\?$/);
    expect(last.text).not.toMatch(/None of the routes/);
    expect(last.actions).toEqual([
      { id: 'comfort-fit', label: 'Fit to Comfort 1' },
      { id: 'keep', label: 'Keep this route' },
    ]);
    expect(persistTurn).toHaveBeenCalledWith('I need a long 4 hour ride on rural quiet roads', last.text);
  });

  it('offers no chips when comfort was met or no comfort loop fits', async () => {
    const onGenerateFromPrompt = vi.fn().mockResolvedValue({
      ...shown,
      limits_missed: { misses: ['42 mi (asked 50 mi)'], comfort_level: null, comfort_fix: false },
    });
    const { args, append } = makeArgs({ input: 'build me a 50 mile loop', hasRoute: false, onGenerateFromPrompt });
    await submitChatMessage(args);
    const last = append.mock.calls[append.mock.calls.length - 1][0];
    expect(last.actions).toBeUndefined();
    expect(last.text).toMatch(/Want me to tweak it\?$/);
  });
});

describe('submitChatMessage — routes are rides unless the rider picked Run', () => {
  it('a ride ask on Run switches to cycling and builds the ride instead of asking', async () => {
    const onGenerateFromPrompt = vi.fn().mockResolvedValue({ ok: true, distance_km: 80, elevation_gain_m: 300 });
    const { args, append, applyAIEditImpl } = makeArgs({
      input: 'I need a long 4 hour ride on rural quiet roads',
      hasRoute: true,
      sport: 'running',
      onGenerateFromPrompt,
    });
    await submitChatMessage(args);
    expect(onGenerateFromPrompt).toHaveBeenCalledWith('I need a long 4 hour ride on rural quiet roads', { sport: 'cycling' });
    expect(applyAIEditImpl).not.toHaveBeenCalled();
    expect(append.mock.calls[append.mock.calls.length - 1][0].text).toMatch(/^Switched to a ride\. Built you a/);
  });

  it('a run edit on Run still goes to the coach', async () => {
    const onGenerateFromPrompt = vi.fn();
    const { args, applyAIEditImpl } = makeArgs({ input: 'make it flatter', sport: 'running', onGenerateFromPrompt });
    applyAIEditImpl.mockResolvedValue({ ok: true, assistantText: 'ok', routeChanged: false });
    await submitChatMessage(args);
    expect(onGenerateFromPrompt).not.toHaveBeenCalled();
    expect(applyAIEditImpl).toHaveBeenCalledTimes(1);
  });

  it('a ride ask on a ride with a route is still an edit', async () => {
    const onGenerateFromPrompt = vi.fn();
    const { args, applyAIEditImpl } = makeArgs({ input: 'a quieter ride please', sport: 'cycling', onGenerateFromPrompt });
    applyAIEditImpl.mockResolvedValue({ ok: true, assistantText: 'ok', routeChanged: false });
    await submitChatMessage(args);
    expect(onGenerateFromPrompt).not.toHaveBeenCalled();
  });
});

describe('isAffirmativeReply', () => {
  it('takes a bare yes as answering the offer', () => {
    for (const t of ['yes', 'Yes please', 'sure, go ahead', 'ok!', 'okay', 'do it', 'yep thanks', "let's do it"]) {
      expect(isAffirmativeReply(t)).toBe(true);
    }
  });

  it('treats a yes with a new ask as a new ask', () => {
    for (const t of ['yes but make it 70 miles', 'no', 'make it longer', 'sure, and add gravel']) {
      expect(isAffirmativeReply(t)).toBe(false);
    }
  });
});
