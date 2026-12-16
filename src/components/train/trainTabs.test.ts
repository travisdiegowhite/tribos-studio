import { describe, it, expect } from 'vitest';
import { resolveTrainTab, isLegacyCoachTrainTab, trainHref, TRAIN_TAB_LABELS } from './trainTabs';

const r = (q: string) => resolveTrainTab(new URLSearchParams(q));

describe('resolveTrainTab', () => {
  it('reads the five tabs', () => {
    for (const tab of ['calendar', 'season', 'progress', 'rides', 'events']) {
      expect(r(`tab=${tab}`)).toEqual({ tab, view: null, browse: false });
    }
  });

  it('defaults to the calendar', () => {
    expect(r('')).toEqual({ tab: 'calendar', view: null, browse: false });
    expect(r('tab=nonsense')).toEqual({ tab: 'calendar', view: null, browse: false });
  });

  it('flags legacy ?tab=coach / ?tab=check-ins links for redirect to /coach', () => {
    expect(isLegacyCoachTrainTab(new URLSearchParams('tab=coach'))).toBe(true);
    expect(isLegacyCoachTrainTab(new URLSearchParams('tab=check-ins'))).toBe(true);
    expect(isLegacyCoachTrainTab(new URLSearchParams('tab=calendar'))).toBe(false);
    expect(isLegacyCoachTrainTab(new URLSearchParams(''))).toBe(false);
  });

  it('redirects every old tab', () => {
    expect(r('tab=race')).toEqual({ tab: 'season', view: 'race', browse: false });
    expect(r('tab=trends').tab).toBe('progress');
    expect(r('tab=power').tab).toBe('progress');
    expect(r('tab=insights').tab).toBe('progress');
    expect(r('tab=history')).toEqual({ tab: 'rides', view: null, browse: false });
    expect(r('tab=repeats')).toEqual({ tab: 'rides', view: 'repeats', browse: false });
    expect(r('tab=browse')).toEqual({ tab: 'calendar', view: null, browse: true });
  });

  it('labels the rides tab Activities and accepts ?tab=activities', () => {
    expect(TRAIN_TAB_LABELS.rides).toBe('Activities');
    expect(r('tab=activities')).toEqual({ tab: 'rides', view: null, browse: false });
  });

  it('accepts views only on the tab that has them', () => {
    expect(r('tab=rides&view=repeats').view).toBe('repeats');
    expect(r('tab=season&view=race').view).toBe('race');
    expect(r('tab=events&view=race').view).toBeNull();
    expect(r('tab=calendar&browse=1').browse).toBe(true);
    expect(r('tab=progress&browse=1').browse).toBe(false);
  });
});

describe('trainHref', () => {
  it('keeps extra params such as ride and segment', () => {
    expect(trainHref('rides', { ride: 'abc' })).toBe('/train?tab=rides&ride=abc');
    expect(trainHref('rides', { view: 'repeats', segment: 's 1' })).toBe('/train?tab=rides&view=repeats&segment=s+1');
  });
});
