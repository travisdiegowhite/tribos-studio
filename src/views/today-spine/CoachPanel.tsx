/**
 * CoachPanel — Zone 04 on Today (desktop + empty-history state).
 *
 * Read-only "Today's call" card with quick-jump links into the full /coach
 * conversation. The interactive chat thread lives exclusively on /coach (and
 * the global Cmd+K bar) so there are no duplicate chat surfaces.
 */

import { useEffect, useState } from 'react';
import { Anchor, Box, Group, Text } from '@mantine/core';
import { Link } from 'react-router-dom';
import { getTodayCoach } from '../today-glance/getToday';
import { EMPTY_ATHLETE_STATE } from '../today-glance/athleteState';
import { ctlDeltaPctFromDays } from './nodeView';
import { C, FONT } from './tokens';
import type { SpineData } from './types';

interface CoachPanelProps {
  data: SpineData;
}

/** Quick prompts that jump into /coach?q=...; the 60-minute one matches the athlete's primary sport. */
function quickChips(primarySport: SpineData['primarySport']): Array<{ label: string; query: string }> {
  const verb = primarySport === 'running' ? 'run' : 'ride';
  return [
    { label: '60 min today?', query: `I only have 60 min today. What should I ${verb}?` },
    { label: 'Push harder?', query: 'Should I push harder this week?' },
  ];
}

export function CoachPanel({ data }: CoachPanelProps) {
  const { coach } = data;
  const [take, setTake] = useState<string | null>(null);

  // Deferred persona-voiced TODAY'S CALL — the same /api/fitness-summary line
  // the glance shows. Non-blocking: the deterministic recBody renders first
  // and upgrades in place when (if) the AI line arrives.
  useEffect(() => {
    if (!data.hasHistory) return;
    let cancelled = false;
    const today = data.days[data.todayIndex];
    getTodayCoach({
      ...EMPTY_ATHLETE_STATE,
      tfi: today.tfi,
      afi: today.afi,
      fs: today.fs,
      ctlDeltaPct: ctlDeltaPctFromDays(data.days, data.todayIndex),
    }).then((line) => {
      if (!cancelled && line) setTake(line);
    });
    return () => {
      cancelled = true;
    };
  }, [data]);

  return (
    <Box
      style={{
        background: C.card,
        border: `1px solid ${C.border}`,
        display: 'flex',
        flexDirection: 'column',
      }}
    >
      <Group justify="space-between" align="center" style={{ padding: '13px 16px 11px', borderBottom: `1px solid ${C.border}` }}>
        <Text style={{ fontFamily: FONT.body, fontSize: 13, fontWeight: 600, color: C.text2 }}>From your coach</Text>
        <Anchor component={Link} to="/coach?view=check-ins" style={{ fontFamily: FONT.body, fontSize: 13, color: C.text2 }}>
          Check-ins
        </Anchor>
      </Group>

      {/* Today's call */}
      <Box style={{ padding: '16px', flex: 1, display: 'flex', flexDirection: 'column', justifyContent: 'center' }}>
        <Text style={{ fontFamily: FONT.body, fontSize: 13, fontWeight: 600, color: C.text3, marginBottom: 4 }}>
          Today’s call
        </Text>
        <Text style={{ fontFamily: FONT.heading, fontWeight: 900, textTransform: 'uppercase', fontSize: 24, lineHeight: 1.15, color: C.text }}>
          {coach.recTitle}
        </Text>
        <Text style={{ fontFamily: FONT.mono, fontStyle: 'italic', fontSize: 19, lineHeight: 1.42, color: C.text, marginTop: 10 }}>
          {take ?? coach.oneLineTake ?? coach.recBody}
        </Text>
      </Box>

      {/* Quick-jump links + primary CTA into /coach */}
      <Box style={{ padding: '12px 16px 14px', borderTop: `1px solid ${C.border}` }}>
        <Group gap={7} mb={10} style={{ flexWrap: 'wrap' }}>
          {quickChips(data.primarySport).map((chip) => (
            <Box
              key={chip.label}
              component={Link}
              to={`/coach?q=${encodeURIComponent(chip.query)}`}
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                border: `1px solid ${C.border}`,
                background: C.base,
                padding: '7px 12px',
                minHeight: 36,
                fontFamily: FONT.body,
                fontSize: 13,
                color: C.text2,
                textDecoration: 'none',
              }}
            >
              {chip.label}
            </Box>
          ))}
        </Group>
        <Box
          component={Link}
          to="/coach"
          style={{
            display: 'inline-flex',
            alignItems: 'center',
            justifyContent: 'center',
            width: '100%',
            border: `1.5px solid ${C.navy}`,
            background: C.navy,
            color: 'var(--color-bg)',
            padding: '9px 16px',
            fontFamily: FONT.body,
            fontSize: 14,
            fontWeight: 600,
            textDecoration: 'none',
          }}
        >
          Ask Coach →
        </Box>
      </Box>
    </Box>
  );
}
