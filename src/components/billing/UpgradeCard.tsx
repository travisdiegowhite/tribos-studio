import { useState } from 'react';
import { Anchor, Box, Button, Group, Stack, Text } from '@mantine/core';
import { Link } from 'react-router-dom';
import { ArrowRight, Check, Sparkle } from '@phosphor-icons/react';
import { useEntitlement } from '../../hooks/useEntitlement';

interface UpgradeCardProps {
  featureName?: string;
  headline?: string;
  description?: string;
  returnPath?: string;
  compact?: boolean;
}

const INCLUDED_ITEMS = [
  'Unlimited AI Coach chat with full ride & fitness context',
  'Adaptive structured training plans & season planner',
  'Post-ride AI check-ins, workout swaps & fueling plans',
  'Training-aware route coaching & priority daily quotas',
];

export default function UpgradeCard({
  featureName = 'Tribos Coached',
  headline = 'Unlock AI Coaching & Structured Plans',
  description = 'Route building, device sync, ride history, and basic garage tracking stay free forever. Upgrade to Coached for personalized AI coaching and adaptive training plans.',
  returnPath = '/coach',
  compact = false,
}: UpgradeCardProps) {
  const { entitlement, checkoutLoading, startCheckout, error } = useEntitlement();
  const [interval, setInterval] = useState<'month' | 'year'>('year');

  const monthlyPrice = entitlement.isGrandfatheredBeta ? '$4' : '$5';

  const handleSubscribe = async () => {
    try {
      await startCheckout(interval, returnPath);
    } catch {
      // Error surfaced via hook state.
    }
  };

  return (
    <Box
      style={{
        border: '1.5px solid var(--color-ink)',
        background: 'var(--color-bg)',
        padding: compact ? 20 : 28,
        maxWidth: 640,
        width: '100%',
      }}
    >
      <Stack gap={compact ? 14 : 18}>
        <Group justify="space-between" align="center" wrap="wrap" gap={8}>
          <Group gap={8}>
            <Sparkle size={16} weight="bold" color="var(--color-signal-text)" />
            <Text
              style={{
                fontFamily: 'var(--font-mono)',
                fontSize: 11,
                fontWeight: 700,
                letterSpacing: '0.08em',
                textTransform: 'uppercase',
                color: 'var(--color-signal-text)',
              }}
            >
              {featureName}
            </Text>
          </Group>

          {entitlement.isGrandfatheredBeta && (
            <Box
              style={{
                border: '1px solid var(--color-ink)',
                background: 'var(--color-highlight-subtle)',
                padding: '2px 8px',
              }}
            >
              <Text
                style={{
                  fontFamily: 'var(--font-mono)',
                  fontSize: 10,
                  fontWeight: 700,
                  letterSpacing: '0.06em',
                  textTransform: 'uppercase',
                  color: 'var(--color-ink)',
                }}
              >
                Beta Founder Rate: $4/mo
              </Text>
            </Box>
          )}
        </Group>

        <Box>
          <Text
            style={{
              fontFamily: 'var(--font-display)',
              fontSize: compact ? 24 : 30,
              lineHeight: 1.05,
              letterSpacing: '0.01em',
              textTransform: 'uppercase',
              color: 'var(--color-ink)',
            }}
          >
            {headline}
          </Text>
          <Text
            mt={8}
            style={{
              fontFamily: 'var(--font-body)',
              fontSize: 14,
              lineHeight: 1.5,
              color: 'var(--color-text-secondary)',
            }}
          >
            {description}
          </Text>
        </Box>

        <Group gap={0}>
          <Button
            variant={interval === 'month' ? 'filled' : 'outline'}
            color="dark"
            radius={0}
            size="xs"
            onClick={() => setInterval('month')}
            style={{
              fontFamily: 'var(--font-mono)',
              textTransform: 'uppercase',
              letterSpacing: '0.05em',
              borderColor: 'var(--color-ink)',
            }}
          >
            Monthly · {monthlyPrice}/mo
          </Button>
          <Button
            variant={interval === 'year' ? 'filled' : 'outline'}
            color="dark"
            radius={0}
            size="xs"
            onClick={() => setInterval('year')}
            style={{
              fontFamily: 'var(--font-mono)',
              textTransform: 'uppercase',
              letterSpacing: '0.05em',
              borderColor: 'var(--color-ink)',
              marginLeft: -1,
            }}
          >
            Annual · $49/yr (Save 18%)
          </Button>
        </Group>

        <Stack gap={6}>
          {INCLUDED_ITEMS.map((item) => (
            <Group key={item} gap={8} wrap="nowrap" align="flex-start">
              <Check
                size={15}
                weight="bold"
                color="var(--color-accent)"
                style={{ marginTop: 3, flexShrink: 0 }}
              />
              <Text
                style={{
                  fontFamily: 'var(--font-body)',
                  fontSize: 13.5,
                  color: 'var(--color-text-primary)',
                }}
              >
                {item}
              </Text>
            </Group>
          ))}
        </Stack>

        {error && (
          <Text
            style={{
              fontFamily: 'var(--font-mono)',
              fontSize: 12,
              color: 'var(--color-signal-text)',
            }}
          >
            {error}
          </Text>
        )}

        <Group justify="space-between" align="center" wrap="wrap" gap={12} pt={4}>
          <Button
            radius={0}
            size="sm"
            loading={checkoutLoading}
            disabled={!entitlement.pricingConfigured}
            onClick={handleSubscribe}
            rightSection={<ArrowRight size={15} weight="bold" />}
            style={{
              background: 'var(--color-ink)',
              color: 'var(--tribos-on-ink)',
              fontFamily: 'var(--font-mono)',
              textTransform: 'uppercase',
              letterSpacing: '0.06em',
            }}
          >
            {entitlement.pricingConfigured
              ? interval === 'year'
                ? 'Start Coached — $49/yr'
                : `Start Coached — ${monthlyPrice}/mo`
              : 'Coached Checkout Opening Soon'}
          </Button>

          <Anchor
            component={Link}
            to="/pricing"
            style={{
              fontFamily: 'var(--font-mono)',
              fontSize: 12,
              textTransform: 'uppercase',
              letterSpacing: '0.05em',
              color: 'var(--color-accent)',
            }}
          >
            Compare Free vs Coached →
          </Anchor>
        </Group>
      </Stack>
    </Box>
  );
}
