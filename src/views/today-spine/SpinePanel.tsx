/**
 * SpinePanel — Zone 02. The full-width SVG training-arc chart (past CTL line +
 * area, daily TSS bars, dashed future projection, planned peak, goal-event flag)
 * with the fitness node (Zone 01) absolutely positioned on top as the scrub
 * marker. Pointer-down anywhere on the chart scrubs the selected day; the node
 * body swallows the event so clicking it flips instead.
 */

import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Box, Group, Text } from '@mantine/core';
import { useNavigate } from 'react-router-dom';
import {
  BASELINE_Y,
  buildChart,
  selectionGeometry,
  svgXToIndex,
  xScale,
  SPINE_VIEW,
  type DayGeom,
} from './spineGeometry';
import { FitnessNode } from './FitnessNode';
import type { NodeVM } from './nodeView';
import { titleCase } from './caseText';
import { C, CHART, FONT, GRIDLINE_XS } from './tokens';
import type { SpineData } from './types';

interface SpinePanelProps {
  data: SpineData;
  selectedIndex: number;
  onSelect: (index: number) => void;
  vm: NodeVM;
  showNode?: boolean;
  /** Scrub/keyboard selection. On mobile the node hides but taps still select. */
  interactive?: boolean;
  flipped: boolean;
  onToggleFlip: () => void;
  onSnapToday: (e: React.MouseEvent) => void;
}

/** Short, article-stripped event name for the coral flag (e.g. "The Rad" → "RAD"). */
function eventShortLabel(name: string): string {
  return name.replace(/^(the|a|an)\s+/i, '').trim().slice(0, 6).toUpperCase() || 'GOAL';
}

function LegendKey({ swatch, label }: { swatch: React.ReactNode; label: string }) {
  return (
    <span style={{ display: 'flex', alignItems: 'center', gap: 5 }}>
      {swatch}
      {label}
    </span>
  );
}

/** How far a touch must slide sideways before it scrubs instead of scrolling. */
const TOUCH_SLOP_PX = 8;

export function SpinePanel({
  data,
  selectedIndex,
  onSelect,
  vm,
  showNode = true,
  interactive = true,
  flipped,
  onToggleFlip,
  onSnapToday,
}: SpinePanelProps) {
  const spineRef = useRef<HTMLDivElement>(null);
  const navigate = useNavigate();
  const goToGoals = useCallback(() => navigate('/training'), [navigate]);
  const { days, todayIndex, event } = data;
  const futureDays = days.length - todayIndex - 1;
  const futureWeeks = Math.max(1, Math.round(futureDays / 7));
  const hasPlan = days.some((d) => d.isFuture && d.planned);

  // The chart renders at a FIXED pixel height with the viewBox width matched
  // 1:1 to the measured container width — the x anchors scale to the real
  // width while height stays SPINE_VIEW.h, so nothing (text, dots, strokes)
  // distorts and labels draw at their real size. On a phone this matters
  // most: the old width-proportional scaling shrank the 1144-unit drawing to
  // a 343px strip, which put its labels at ~2.4px.
  const [measuredW, setMeasuredW] = useState<number | null>(null);
  useLayoutEffect(() => {
    const el = spineRef.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver((entries) => setMeasuredW(entries[0].contentRect.width));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  const vbW = measuredW || SPINE_VIEW.w;
  const k = xScale(vbW);
  // Axis captions: 9px matches the desktop instrument; a phone-width chart
  // has the vertical room (SPINE_VIEW.h is fixed) to print them readably.
  const axisFs = vbW < 600 ? 11 : 9;

  const chart = useMemo(() => {
    const geom: DayGeom[] = days.map((d) => ({
      index: d.index,
      tfi: d.tfi,
      afi: d.afi,
      rss: d.rss,
      isFuture: d.isFuture,
      planned: d.planned,
    }));
    return buildChart(
      geom,
      todayIndex,
      event ? { date: event.date } : null,
      days.map((d) => d.date),
      vbW,
    );
  }, [days, todayIndex, event, vbW]);

  const selDay = days[selectedIndex] ?? days[todayIndex];
  const sel = selectionGeometry(selectedIndex, selDay, todayIndex, chart.scale, futureDays, vbW);
  const lastIndex = days.length - 1;

  const scrub = useCallback(
    (clientX: number) => {
      const el = spineRef.current;
      if (!el) return;
      const r = el.getBoundingClientRect();
      const svgX = ((clientX - r.left) / r.width) * vbW;
      onSelect(svgXToIndex(svgX, todayIndex, futureDays, vbW));
    },
    [onSelect, todayIndex, futureDays, vbW],
  );

  // The window listeners of the scrub in progress, so a new press, a cancel
  // or an unmount can always take them off.
  const endScrubRef = useRef<(() => void) | null>(null);
  useEffect(() => () => endScrubRef.current?.(), []);

  // With touchAction 'pan-y' the page can scroll from the chart, so on touch
  // a press only scrubs once it slides sideways (or lifts as a tap). A
  // vertical swipe belongs to the browser, which fires pointercancel. Before,
  // the press scrubbed at once and only pointerup removed the listeners, so a
  // scroll that started on the chart changed the day and left them attached.
  const onScrubDown = useCallback(
    (e: React.PointerEvent) => {
      if (!interactive) return;
      endScrubRef.current?.();
      const pointerId = e.pointerId;
      const startX = e.clientX;
      const startY = e.clientY;
      let scrubbing = e.pointerType !== 'touch';
      if (scrubbing) scrub(startX);

      const mv = (ev: PointerEvent) => {
        if (ev.pointerId !== pointerId) return;
        if (!scrubbing) {
          const dx = Math.abs(ev.clientX - startX);
          const dy = Math.abs(ev.clientY - startY);
          if (dx < TOUCH_SLOP_PX || dx <= dy) return;
          scrubbing = true;
        }
        scrub(ev.clientX);
      };
      const end = () => {
        window.removeEventListener('pointermove', mv);
        window.removeEventListener('pointerup', up);
        window.removeEventListener('pointercancel', cancel);
        if (endScrubRef.current === end) endScrubRef.current = null;
      };
      const up = (ev: PointerEvent) => {
        if (ev.pointerId !== pointerId) return;
        // A touch tap that never slid still picks the day under the finger.
        if (
          !scrubbing &&
          Math.abs(ev.clientX - startX) < TOUCH_SLOP_PX &&
          Math.abs(ev.clientY - startY) < TOUCH_SLOP_PX
        ) {
          scrub(startX);
        }
        end();
      };
      const cancel = (ev: PointerEvent) => {
        if (ev.pointerId === pointerId) end();
      };
      window.addEventListener('pointermove', mv);
      window.addEventListener('pointerup', up);
      window.addEventListener('pointercancel', cancel);
      endScrubRef.current = end;
    },
    [scrub, interactive],
  );

  const onScrubKey = useCallback(
    (e: React.KeyboardEvent) => {
      if (!interactive) return;
      let next: number | null = null;
      if (e.key === 'ArrowLeft') next = Math.max(0, selectedIndex - 1);
      else if (e.key === 'ArrowRight') next = Math.min(lastIndex, selectedIndex + 1);
      else if (e.key === 'Home') next = 0;
      else if (e.key === 'End') next = lastIndex;
      else if (e.key === 't' || e.key === 'T') next = todayIndex;
      if (next !== null) {
        e.preventDefault();
        onSelect(next);
      }
    },
    [interactive, selectedIndex, lastIndex, todayIndex, onSelect],
  );

  return (
    <Box
      style={{
        background: C.card,
        border: `1.5px solid ${C.border}`,
      }}
    >
      {/* Panel header — a plain label over the legend, per the blend board */}
      <Group
        justify="space-between"
        align="baseline"
        style={{ padding: '12px 0 8px', margin: '0 18px', borderBottom: `1px solid ${C.border}` }}
      >
        <Text style={{ fontFamily: FONT.body, fontSize: 13, fontWeight: 600, color: C.text2 }}>
          Last six weeks, next ones planned
        </Text>
        <Group
          gap={16}
          align="center"
          style={{ fontFamily: FONT.body, fontSize: 13, color: C.text2 }}
          visibleFrom="sm"
        >
          <LegendKey swatch={<span style={{ width: 16, height: 2, background: CHART.pastLine }} />} label="Fitness" />
          <LegendKey swatch={<span style={{ width: 16, height: 0, borderTop: `2px dashed ${C.text3}` }} />} label="Projected" />
          <LegendKey swatch={<span style={{ width: 10, height: 10, background: CHART.tssBar }} />} label="Daily stress" />
        </Group>
      </Group>

      <Box style={{ padding: '6px 18px 16px' }}>
        <style>{`.spine-scrub:focus-visible{outline:2px solid ${C.teal};outline-offset:2px}`}</style>
        <div
          ref={spineRef}
          className="spine-scrub"
          onPointerDown={onScrubDown}
          onKeyDown={onScrubKey}
          tabIndex={interactive ? 0 : -1}
          role="slider"
          aria-label="Training day"
          aria-valuemin={0}
          aria-valuemax={lastIndex}
          aria-valuenow={selectedIndex}
          aria-valuetext={titleCase(selDay.dateLabel)}
          style={{ position: 'relative', cursor: interactive ? 'ew-resize' : 'default', touchAction: 'pan-y' }}
        >
          <svg
            viewBox={`0 0 ${vbW} ${SPINE_VIEW.h}`}
            width="100%"
            style={{ display: 'block', height: measuredW ? SPINE_VIEW.h : undefined }}
            preserveAspectRatio="none"
          >
            <defs>
              <linearGradient id="spine-ctlfill" x1="0" y1="0" x2="0" y2="1">
                <stop offset="0" stopColor="var(--chart-fitness)" stopOpacity=".07" />
                <stop offset="1" stopColor="var(--chart-fitness)" stopOpacity="0" />
              </linearGradient>
            </defs>

            {/* gridlines + baseline */}
            <g stroke={CHART.gridline} strokeWidth="1">
              {GRIDLINE_XS.map((x) => (
                <line key={x} x1={x * k} y1="19" x2={x * k} y2={BASELINE_Y} />
              ))}
            </g>
            <line x1={24 * k} y1={BASELINE_Y} x2={vbW - 24 * k} y2={BASELINE_Y} stroke={CHART.baseline} strokeWidth="1.5" />

            {/* selected week band */}
            <rect x={sel.bandX} y="19" width="14" height={BASELINE_Y - 19} fill="var(--color-ink-subtle)" />

            {/* TSS bars */}
            {chart.bars.map((b, i) => (
              <rect
                key={i}
                x={b.x}
                y={b.y}
                width="8"
                height={b.h}
                fill={b.fill}
                stroke={b.stroke}
                strokeDasharray={b.dash}
              />
            ))}

            {/* CTL past area + line */}
            <path d={chart.pastArea} fill="url(#spine-ctlfill)" />
            <path d={chart.pastLine} fill="none" stroke={CHART.pastLine} strokeWidth="2.75" />

            {/* CTL future projection */}
            <path d={chart.futureLine} fill="none" stroke={CHART.futureLine} strokeWidth="2.5" strokeDasharray="5 4" />

            {/* past ride dots */}
            {chart.pastDots.map((p, i) => (
              <circle key={`pd${i}`} cx={p.x} cy={p.y} r="3" fill={CHART.pastLine} />
            ))}
            {/* planned future dots */}
            {chart.plannedDots.map((p, i) => (
              <circle key={`pl${i}`} cx={p.x} cy={p.y} r="4" fill={C.base} stroke={C.gold} strokeWidth="2" />
            ))}

            {/* peak marker */}
            {chart.peak && (
              <>
                <line x1={chart.peak.x} y1="27" x2={chart.peak.x} y2={BASELINE_Y} stroke={C.gold} strokeWidth="1.2" strokeDasharray="3 3" />
                <circle cx={chart.peak.x} cy={chart.peak.y} r="4.5" fill={C.gold} />
                <text x={chart.peak.labelX} y="37" style={{ fontFamily: FONT.mono, fontWeight: 500, fontSize: 9, fill: C.gold }}>
                  Peak
                </text>
              </>
            )}

            {/* event flag */}
            {chart.event && event && (
              <>
                <line x1={chart.event.x} y1="27" x2={chart.event.x} y2={BASELINE_Y} stroke={C.coral} strokeWidth="1.2" />
                <path d={`M${chart.event.x - 34},27 h34 v13 h-34 z`} fill={C.coral} />
                <text
                  x={chart.event.x - 31}
                  y="37"
                  style={{ fontFamily: FONT.mono, fontWeight: 500, fontSize: 8, fill: 'var(--color-bg)' }}
                >
                  {eventShortLabel(event.name)}
                </text>
                {/* When the event is past the projection window, say how far. */}
                {chart.event.beyond && (
                  <text
                    x={chart.event.x - 3}
                    y="51"
                    textAnchor="end"
                    style={{ fontFamily: FONT.mono, fontWeight: 500, fontSize: 8, fill: C.coral }}
                  >
                    {chart.event.daysOut}d →
                  </text>
                )}
              </>
            )}

            {/* No goal set — ghost flag where the event would land. */}
            {!event && (
              <g
                onPointerDown={(e) => e.stopPropagation()}
                onClick={goToGoals}
                style={{ cursor: 'pointer' }}
                role="link"
                aria-label="Set a goal event"
              >
                <rect x={Math.min(1004 * k, vbW - 80)} y="27" width="76" height="14" fill="none" stroke={C.coral} strokeWidth="1" strokeDasharray="3 2" opacity=".65" />
                <text
                  x={Math.min(1004 * k, vbW - 80) + 38}
                  y="37"
                  textAnchor="middle"
                  style={{ fontFamily: FONT.mono, fontWeight: 500, fontSize: 8, fill: C.coral, opacity: 0.85 }}
                >
                  Set a goal →
                </text>
              </g>
            )}

            {/* selected highlight bar */}
            {sel.barShow && <rect x={sel.barX} y={sel.barY} width="8" height={sel.barH} fill={C.teal} opacity=".55" />}

            {/* selected marker line */}
            <line x1={sel.selX} y1="37" x2={sel.selX} y2={BASELINE_Y} stroke={C.teal} strokeWidth="1.6" strokeDasharray="4 3" />

            {/* date flag */}
            <rect x={sel.labelX} y="13" width="88" height="17" fill={C.teal} />
            <text x={sel.labelTX} y="25" textAnchor="middle" style={{ fontFamily: FONT.mono, fontWeight: 500, fontSize: 9, fill: 'var(--color-bg)' }}>
              {titleCase(selDay.dateLabel)}
            </text>

            {/* selected point dot */}
            <circle cx={sel.selX} cy={sel.selY} r="5.5" fill={C.teal} stroke="var(--color-card)" strokeWidth="2" />

            {/* axis labels */}
            <text x={40 * k} y="277" style={{ fontFamily: FONT.mono, fontWeight: 500, fontSize: axisFs, fill: CHART.axisMuted }}>
              6 weeks ago
            </text>
            <text x={380 * k} y="277" style={{ fontFamily: FONT.mono, fontWeight: 500, fontSize: axisFs, fill: CHART.axisMuted }}>
              Past
            </text>
            {/* Right-aligned to the projection's end so it never runs off a narrow chart. */}
            <text x={1090 * k} y="277" textAnchor="end" style={{ fontFamily: FONT.mono, fontWeight: 500, fontSize: axisFs, fill: CHART.axisFuture }}>
              {vbW < 600 ? `Next ${futureWeeks} wks` : `Next ${futureWeeks} weeks, planned`}
            </text>
          </svg>

          {showNode && (
            <FitnessNode
              vm={vm}
              flipped={flipped}
              nodeLeftPct={sel.nodeLeftPct}
              onHeaderPointerDown={onScrubDown}
              onSnapToday={onSnapToday}
              onToggleFlip={onToggleFlip}
              fitnessBySport={data.fitnessBySport ?? null}
            />
          )}
        </div>

        <Text style={{ fontFamily: FONT.body, fontSize: 10.5, color: CHART.axisMuted, marginTop: 12, textAlign: 'center' }}>
          {`The dashed line is where you're headed — ${
            hasPlan ? 'on your current plan' : 'if you keep training like the last week'
          }. ${showNode ? 'Drag the node to explore any day.' : 'Tap a day to inspect it.'}`}
        </Text>
      </Box>
    </Box>
  );
}
