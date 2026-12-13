/**
 * TribosMark — Compact Brevet Stamp navbar & masthead wordmark.
 *
 * Implements the approved Concept C Brevet Stamp in pure theme-aware CSS + SVG:
 * sharp 0px-corner ink frame, print registration ticks, Tribos Display condensed
 * wordmark, fluoro lime corner overprint bar, and hot magenta checkpoint crosshair.
 */

export interface TribosMarkProps {
  /** 'sm' for compact app shell / mobile, 'md' for desktop navbar & landing masthead */
  size?: 'sm' | 'md';
  /** Show the monospaced 'ROUTE · TRAIN · RIDE' subline inside the stamp (best on landing/wide) */
  showSubtitle?: boolean;
  className?: string;
}

export default function TribosMark({
  size = 'md',
  showSubtitle = false,
  className = '',
}: TribosMarkProps) {
  const isSmall = size === 'sm';

  return (
    <span
      className={`tribos-brevet-mark${isSmall ? ' tribos-brevet-mark--sm' : ''}${showSubtitle ? ' tribos-brevet-mark--sub' : ''}${className ? ` ${className}` : ''}`}
      aria-label="tribos"
    >
      {/* Top-right fluoro lime diagonal overprint tape */}
      <span className="tribos-brevet-mark__tape" aria-hidden="true" />

      {/* Crisp print registration ticks */}
      <span className="tribos-brevet-mark__tick tribos-brevet-mark__tick--t" aria-hidden="true" />
      <span className="tribos-brevet-mark__tick tribos-brevet-mark__tick--b" aria-hidden="true" />

      <span className="tribos-brevet-mark__row">
        <span className="tribos-brevet-mark__word">tribos</span>
        <svg
          className="tribos-brevet-mark__crosshair"
          viewBox="0 0 16 16"
          width={isSmall ? 11 : 13}
          height={isSmall ? 11 : 13}
          aria-hidden="true"
        >
          <circle cx="8" cy="8" r="4.2" fill="none" stroke="currentColor" strokeWidth="1.4" />
          <circle cx="8" cy="8" r="1.2" fill="currentColor" />
          <line x1="8" y1="1.2" x2="8" y2="3.8" stroke="currentColor" strokeWidth="1.4" />
          <line x1="8" y1="12.2" x2="8" y2="14.8" stroke="currentColor" strokeWidth="1.4" />
          <line x1="1.2" y1="8" x2="3.8" y2="8" stroke="currentColor" strokeWidth="1.4" />
          <line x1="12.2" y1="8" x2="14.8" y2="8" stroke="currentColor" strokeWidth="1.4" />
        </svg>
      </span>

      {showSubtitle && (
        <span className="tribos-brevet-mark__sub" aria-hidden="true">
          ROUTE · TRAIN · RIDE
        </span>
      )}
    </span>
  );
}
