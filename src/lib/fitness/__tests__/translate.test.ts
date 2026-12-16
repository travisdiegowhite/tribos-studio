import { describe, it, expect } from 'vitest';
import { translateCTL, translateATL, translateTSB, translateTSS, colorToVar } from '../translate';
import { ctlTooltip, atlTooltip, tsbTooltip } from '../tooltips';

describe('translateCTL', () => {
  it('returns "Just getting started" for CTL 0–25', () => {
    expect(translateCTL(0)).toEqual({ label: 'Just getting started', color: 'muted' });
    expect(translateCTL(25)).toEqual({ label: 'Just getting started', color: 'muted' });
  });

  it('returns "Building your base" for CTL 26–45', () => {
    expect(translateCTL(26)).toEqual({ label: 'Building your base', color: 'orange' });
    expect(translateCTL(45)).toEqual({ label: 'Building your base', color: 'orange' });
  });

  it('returns "Solid fitness" for CTL 46–65', () => {
    expect(translateCTL(46)).toEqual({ label: 'Solid fitness', color: 'teal' });
    expect(translateCTL(65)).toEqual({ label: 'Solid fitness', color: 'teal' });
  });

  it('returns "Strong & consistent" for CTL 66–85', () => {
    expect(translateCTL(66)).toEqual({ label: 'Strong & consistent', color: 'teal' });
    expect(translateCTL(85)).toEqual({ label: 'Strong & consistent', color: 'teal' });
  });

  it('returns "High performance" for CTL 86+', () => {
    expect(translateCTL(86)).toEqual({ label: 'High performance', color: 'gold' });
    expect(translateCTL(120)).toEqual({ label: 'High performance', color: 'gold' });
  });
});

describe('translateATL', () => {
  it('returns "Legs are fresh" when ratio < 0.85', () => {
    // ATL=40, CTL=60 → ratio=0.667
    expect(translateATL(40, 60)).toEqual({ label: 'Legs are fresh', color: 'teal' });
  });

  it('returns "Good training load" when ratio 0.85–1.05', () => {
    // ATL=51, CTL=60 → ratio=0.85
    expect(translateATL(51, 60)).toEqual({ label: 'Good training load', color: 'teal' });
    // ATL=63, CTL=60 → ratio=1.05
    expect(translateATL(63, 60)).toEqual({ label: 'Good training load', color: 'teal' });
  });

  it('returns "Feeling the work" when ratio 1.06–1.20', () => {
    // ATL=64, CTL=60 → ratio=1.0667
    expect(translateATL(64, 60)).toEqual({ label: 'Feeling the work', color: 'orange' });
    // ATL=72, CTL=60 → ratio=1.20
    expect(translateATL(72, 60)).toEqual({ label: 'Feeling the work', color: 'orange' });
  });

  it('returns "Deep fatigue" when ratio > 1.20', () => {
    // ATL=73, CTL=60 → ratio=1.2167
    expect(translateATL(73, 60)).toEqual({ label: 'Deep fatigue — watch it', color: 'coral' });
  });

  it('handles CTL=0 without division by zero', () => {
    // When CTL is 0, ratio defaults to 1 → "Good training load"
    expect(translateATL(30, 0)).toEqual({ label: 'Good training load', color: 'teal' });
  });

  it('handles both ATL and CTL at 0', () => {
    expect(translateATL(0, 0)).toEqual({ label: 'Good training load', color: 'teal' });
  });
});

// Spec §5 form bands — single authority in src/utils/formBands.js.
describe('translateTSB', () => {
  it('returns "Overloaded — dug in deep" for TSB < -30', () => {
    expect(translateTSB(-31)).toEqual({ label: 'Overloaded — dug in deep', color: 'coral' });
    expect(translateTSB(-50)).toEqual({ label: 'Overloaded — dug in deep', color: 'coral' });
  });

  it('returns "Optimal training load" for TSB -30 to -6', () => {
    expect(translateTSB(-30)).toEqual({ label: 'Optimal training load', color: 'teal' });
    expect(translateTSB(-20)).toEqual({ label: 'Optimal training load', color: 'teal' });
    expect(translateTSB(-6)).toEqual({ label: 'Optimal training load', color: 'teal' });
  });

  it('returns "Coasting" for TSB -5 to +9', () => {
    expect(translateTSB(-5)).toEqual({ label: 'Coasting', color: 'muted' });
    expect(translateTSB(0)).toEqual({ label: 'Coasting', color: 'muted' });
    expect(translateTSB(9)).toEqual({ label: 'Coasting', color: 'muted' });
  });

  it('returns "Fresh — race ready" for TSB +10 to +20', () => {
    expect(translateTSB(10)).toEqual({ label: 'Fresh — race ready', color: 'gold' });
    expect(translateTSB(20)).toEqual({ label: 'Fresh — race ready', color: 'gold' });
  });

  it('returns "Too fresh — fitness fading" for TSB > +20', () => {
    expect(translateTSB(21)).toEqual({ label: 'Too fresh — fitness fading', color: 'orange' });
    expect(translateTSB(35)).toEqual({ label: 'Too fresh — fitness fading', color: 'orange' });
  });
});

describe('translateTSS', () => {
  it('returns sport-neutral "Easy session" by default and sport-specific labels when sport is provided for TSS 0–50', () => {
    expect(translateTSS(0)).toEqual({ label: 'Easy session', color: 'teal' });
    expect(translateTSS(50)).toEqual({ label: 'Easy session', color: 'teal' });
    expect(translateTSS(30, 'other')).toEqual({ label: 'Easy session', color: 'teal' });
    expect(translateTSS(30, 'cycling')).toEqual({ label: 'Easy spin', color: 'teal' });
    expect(translateTSS(30, 'running')).toEqual({ label: 'Easy jog', color: 'teal' });
  });

  it('returns sport-neutral "Productive session" by default and sport-specific labels for TSS 51–100', () => {
    expect(translateTSS(51)).toEqual({ label: 'Productive session', color: 'teal' });
    expect(translateTSS(100)).toEqual({ label: 'Productive session', color: 'teal' });
    expect(translateTSS(80, 'cycling')).toEqual({ label: 'Productive ride', color: 'teal' });
    expect(translateTSS(80, 'running')).toEqual({ label: 'Productive run', color: 'teal' });
  });

  it('returns "Solid effort" for TSS 101–150', () => {
    expect(translateTSS(101)).toEqual({ label: 'Solid effort', color: 'orange' });
    expect(translateTSS(150)).toEqual({ label: 'Solid effort', color: 'orange' });
  });

  it('returns "Big day" for TSS 151–200', () => {
    expect(translateTSS(151)).toEqual({ label: 'Big day', color: 'orange' });
    expect(translateTSS(200)).toEqual({ label: 'Big day', color: 'orange' });
  });

  it('returns "Epic" for TSS > 200', () => {
    expect(translateTSS(201)).toEqual({ label: 'Epic — rest incoming', color: 'coral' });
    expect(translateTSS(350)).toEqual({ label: 'Epic — rest incoming', color: 'coral' });
  });
});

describe('colorToVar', () => {
  it('maps all colors to CSS variables', () => {
    expect(colorToVar('teal')).toBe('var(--color-teal)');
    expect(colorToVar('orange')).toBe('var(--color-orange)');
    expect(colorToVar('gold')).toBe('var(--color-gold)');
    expect(colorToVar('coral')).toBe('var(--color-coral)');
    expect(colorToVar('muted')).toBe('var(--color-text-muted)');
  });
});

describe('tooltip functions', () => {
  it('ctlTooltip returns different copy per range', () => {
    expect(ctlTooltip(10)).toContain('early-stage');
    expect(ctlTooltip(30)).toContain('building phase');
    expect(ctlTooltip(50)).toContain('base of fitness');
    expect(ctlTooltip(70)).toContain('consistent work');
    expect(ctlTooltip(90)).toContain('Elite');
  });

  it('atlTooltip returns different copy per ratio range', () => {
    expect(atlTooltip(40, 60)).toContain('recovered');
    expect(atlTooltip(55, 60)).toContain('productive zone');
    expect(atlTooltip(66, 60)).toContain('above your fitness');
    expect(atlTooltip(80, 60)).toContain('outpacing');
  });

  it('tsbTooltip returns different copy per range', () => {
    expect(tsbTooltip(-25)).toContain('fatigue hole');
    expect(tsbTooltip(-15)).toContain('working hard');
    expect(tsbTooltip(-5)).toContain('ideal for training');
    expect(tsbTooltip(10)).toContain('clearing');
    expect(tsbTooltip(20)).toContain('fully rested');
  });
});
