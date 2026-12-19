/**
 * Route Builder 2.0 brand tokens (P1.3).
 *
 * Single source of truth for the Tribos palette used across rb2
 * components. Co-located here so a single change updates every
 * surface, and so grep can confirm no retired blue (#3A5A8C) leaks
 * into the new code.
 */

export const RB2 = {
  // Surfaces
  bgBase: '#F3F3F6',
  bgSecondary: '#EAEAF0',
  border: '#D6D6E0',
  cardBg: '#FFFFFF',
  navDark: '#0A0A14',

  // Text
  textPrimary: '#0A0A14',
  textSecondary: '#3C3C4A',
  textTertiary: '#6A6A7A',
  // Muted grey for disabled icon buttons — visibly present (so controls don't
  // look "missing") but clearly inactive. Sits between border and textTertiary.
  textDisabled: '#B8B8C4',
  textInverse: '#FFFFFF',

  // Accents — the site palette. The old key names stay so call sites don't
  // change: "teal" is the primary action (ink), "orange" the effort magenta,
  // "gold" the lime-family highlight, "coral" magenta text for warnings.
  teal: '#0A0A14',
  tealHover: '#2A2A36',
  orange: '#FF3DB8',
  gold: '#6E9600',
  coral: '#C4007A',

  // Misc
  focusRing: 'rgba(43, 43, 255, 0.4)',
  shadowCard: '0 1px 2px rgba(20, 20, 16, 0.06), 0 2px 8px rgba(20, 20, 16, 0.05)',
  shadowOverlay: '0 4px 12px rgba(20, 20, 16, 0.12), 0 8px 24px rgba(20, 20, 16, 0.08)',
} as const;

/**
 * Colour roles for the builder's chrome (2026-12, "Measured"). Each fill
 * has one job, so a section reads at a glance:
 *
 * - `rule`: 2px ink lines between the rail, the map, the chat and the
 *   elevation dock, and 1px ink edges on everything over the map (no
 *   shadows — the design system's surfaces are flat).
 * - `accent` (ultramarine): where you are — the open rail item.
 * - `signal` (magenta): the next action — Save, Send, NEW ROUTE.
 * - `highlight` (lime): the coach — the chat header and its replies.
 *
 * Fills read the site's CSS variables, and text on a fill comes from the
 * matching `--tribos-on-*` variable. Ink is the exception: the builder's
 * chrome is light in either colour scheme, so its ink doesn't flip, and the
 * text on it can't either (`--tribos-on-ink` turns near-black in dark mode).
 */
export const RB2_ROLE = {
  ink: '#0A0A14',
  rule: '2px solid #0A0A14',
  edge: '1px solid #0A0A14',
  accent: 'var(--color-accent, #2B2BFF)',
  onAccent: 'var(--tribos-on-accent, #FFFFFF)',
  signal: 'var(--color-signal, #FF3DB8)',
  onSignal: 'var(--tribos-on-signal, #0A0A14)',
  highlight: 'var(--color-highlight, #B6F500)',
  onHighlight: 'var(--tribos-on-highlight, #0A0A14)',
  onInk: RB2.textInverse,
} as const;

export const RB2_FONT = {
  heading: "'Archivo', sans-serif",
  body: "'Archivo', sans-serif",
  mono: "'Courier Prime', monospace",
} as const;
