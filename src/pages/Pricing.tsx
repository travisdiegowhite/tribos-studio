import { useState } from 'react';
import { Anchor, Box, Button, Container, Group, SimpleGrid, Stack, Text } from '@mantine/core';
import { Link, useNavigate } from 'react-router-dom';
import { ArrowRight, Check, Sparkle } from '@phosphor-icons/react';
import { useAuth } from '../contexts/AuthContext.jsx';
import { useEntitlement } from '../hooks/useEntitlement';

const FREE_FEATURES = [
  'Route Builder with gravel, road & MTB profiles',
  'Comfort routing & community road reports',
  'GPX, TCX & FIT exports + send to Garmin & Wahoo',
  'Unlimited ride sync (Garmin, Strava, Wahoo, COROS)',
  'Full ride history, fitness tracking (RSS, TFI, AFI, FS)',
  'Manual training calendar & basic Garage tracking',
];

const COACHED_FEATURES = [
  'Everything in Free, forever',
  'Unlimited AI Coach chat grounded in your actual rides',
  'Adaptive structured training plans & season planner',
  'Post-ride AI check-ins, workout swaps & fueling plans',
  'Training-aware route coaching inside Route Builder',
  'Priority daily AI quota (150 calls/day)',
];

const FAQS = [
  {
    q: 'Does Route Builder stay free?',
    a: 'Yes. Route building, comfort overlays, GPX/TCX/FIT export, device push, ride sync, and basic gear tracking are free forever.',
  },
  {
    q: 'What if I joined during beta?',
    a: 'Beta riders receive a grandfathered $4/month rate on the Coached tier automatically when upgrading from their beta account.',
  },
  {
    q: 'Can I cancel or switch intervals anytime?',
    a: 'Yes. Manage billing, switch between monthly ($5/mo) and annual ($49/yr), or cancel with one click from Settings → Billing.',
  },
  {
    q: 'What happens to my data if I downgrade?',
    a: 'Nothing is deleted. Your rides, routes, calendar history, and garage stay intact and accessible on the Free tier.',
  },
];

export default function Pricing() {
  const { isAuthenticated } = useAuth() as { isAuthenticated: boolean };
  const navigate = useNavigate();
  const { entitlement, checkoutLoading, portalLoading, startCheckout, openPortal, error } = useEntitlement();
  const [interval, setInterval] = useState<'month' | 'year'>('year');

  const monthlyPrice = entitlement.isGrandfatheredBeta ? '$4' : '$5';

  const handleCoachedAction = async () => {
    if (!isAuthenticated) {
      navigate('/auth?mode=signup');
      return;
    }
    if (entitlement.isCoached && entitlement.hasStripeCustomer) {
      try {
        await openPortal('/pricing');
      } catch {
        // Error surfaced in hook state
      }
      return;
    }
    try {
      await startCheckout(interval, '/pricing');
    } catch {
      // Error surfaced in hook state
    }
  };

  return (
    <Box
      style={{
        minHeight: '100vh',
        background: 'var(--color-bg)',
        color: 'var(--color-text-primary)',
      }}
    >
      {/* Top bar */}
      <Box
        component="header"
        style={{
          borderBottom: '1px solid var(--color-ink)',
          background: 'var(--color-bg)',
        }}
      >
        <Container size="lg" py={14}>
          <Group justify="space-between" align="center">
            <Anchor
              component={Link}
              to={isAuthenticated ? '/today' : '/'}
              underline="never"
              style={{
                fontFamily: 'var(--font-display)',
                fontSize: 22,
                letterSpacing: '0.04em',
                textTransform: 'uppercase',
                color: 'var(--color-ink)',
              }}
            >
              TRIBOS
            </Anchor>

            <Group gap={16}>
              <Anchor
                component={Link}
                to="/ride/new"
                style={{
                  fontFamily: 'var(--font-mono)',
                  fontSize: 12,
                  textTransform: 'uppercase',
                  letterSpacing: '0.06em',
                  color: 'var(--color-text-primary)',
                }}
              >
                Route Builder
              </Anchor>
              {isAuthenticated ? (
                <Button
                  component={Link}
                  to="/today"
                  radius={0}
                  size="xs"
                  style={{
                    background: 'var(--color-ink)',
                    color: 'var(--tribos-on-ink)',
                    fontFamily: 'var(--font-mono)',
                    textTransform: 'uppercase',
                  }}
                >
                  Open App
                </Button>
              ) : (
                <Button
                  component={Link}
                  to="/auth"
                  radius={0}
                  size="xs"
                  style={{
                    background: 'var(--color-ink)',
                    color: 'var(--tribos-on-ink)',
                    fontFamily: 'var(--font-mono)',
                    textTransform: 'uppercase',
                  }}
                >
                  Sign In
                </Button>
              )}
            </Group>
          </Group>
        </Container>
      </Box>

      {/* Hero */}
      <Container size="lg" py={{ base: 40, sm: 64 }}>
        <Stack gap={16} mb={40} style={{ maxWidth: 680 }}>
          <Text
            style={{
              fontFamily: 'var(--font-mono)',
              fontSize: 12,
              fontWeight: 700,
              letterSpacing: '0.1em',
              textTransform: 'uppercase',
              color: 'var(--color-accent)',
            }}
          >
            Pricing · Simple &amp; Transparent
          </Text>
          <Text
            component="h1"
            style={{
              fontFamily: 'var(--font-display)',
              fontSize: 'clamp(36px, 6vw, 56px)',
              lineHeight: 0.96,
              letterSpacing: '0.01em',
              textTransform: 'uppercase',
              margin: 0,
              color: 'var(--color-ink)',
            }}
          >
            Free Routes Forever. Coaching for Five Bucks.
          </Text>
          <Text
            style={{
              fontFamily: 'var(--font-body)',
              fontSize: 16,
              lineHeight: 1.55,
              color: 'var(--color-text-secondary)',
            }}
          >
            No paywalled GPX exports, no locked ride history, no $20/month bundles. Build routes and
            track your rides free — add an AI coach and adaptive training plans when you want them.
          </Text>

          <Group gap={0} pt={6}>
            <Button
              variant={interval === 'month' ? 'filled' : 'outline'}
              color="dark"
              radius={0}
              size="sm"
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
              size="sm"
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
        </Stack>

        {/* Tier cards */}
        <SimpleGrid cols={{ base: 1, md: 2 }} spacing={24} mb={56}>
          {/* Free Tier */}
          <Box
            style={{
              border: '1.5px solid var(--color-border)',
              background: 'var(--color-bg-secondary)',
              padding: 32,
              display: 'flex',
              flexDirection: 'column',
              justifyContent: 'space-between',
            }}
          >
            <Stack gap={20}>
              <Box>
                <Text
                  style={{
                    fontFamily: 'var(--font-mono)',
                    fontSize: 12,
                    fontWeight: 700,
                    textTransform: 'uppercase',
                    letterSpacing: '0.08em',
                    color: 'var(--color-text-muted)',
                  }}
                >
                  Solo · Free Forever
                </Text>
                <Group align="baseline" gap={6} mt={8}>
                  <Text
                    style={{
                      fontFamily: 'var(--font-display)',
                      fontSize: 48,
                      lineHeight: 1,
                      color: 'var(--color-ink)',
                    }}
                  >
                    $0
                  </Text>
                  <Text
                    style={{
                      fontFamily: 'var(--font-mono)',
                      fontSize: 13,
                      color: 'var(--color-text-muted)',
                    }}
                  >
                    / forever
                  </Text>
                </Group>
                <Text
                  mt={10}
                  style={{
                    fontFamily: 'var(--font-body)',
                    fontSize: 14,
                    color: 'var(--color-text-secondary)',
                  }}
                >
                  Complete route builder, device sync, ride analytics, and manual calendar.
                </Text>
              </Box>

              <Stack gap={10}>
                {FREE_FEATURES.map((item) => (
                  <Group key={item} gap={10} wrap="nowrap" align="flex-start">
                    <Check
                      size={16}
                      weight="bold"
                      color="var(--color-ink)"
                      style={{ marginTop: 3, flexShrink: 0 }}
                    />
                    <Text style={{ fontFamily: 'var(--font-body)', fontSize: 14 }}>{item}</Text>
                  </Group>
                ))}
              </Stack>
            </Stack>

            <Box mt={28}>
              <Button
                component={Link}
                to={isAuthenticated ? '/ride/new' : '/auth?mode=signup'}
                fullWidth
                radius={0}
                size="md"
                variant="outline"
                color="dark"
                style={{
                  borderColor: 'var(--color-ink)',
                  borderWidth: 1.5,
                  fontFamily: 'var(--font-mono)',
                  textTransform: 'uppercase',
                  letterSpacing: '0.06em',
                }}
              >
                {isAuthenticated ? 'Open Route Builder' : 'Start Free'}
              </Button>
            </Box>
          </Box>

          {/* Coached Tier */}
          <Box
            style={{
              border: '2px solid var(--color-ink)',
              background: 'var(--color-bg)',
              padding: 32,
              display: 'flex',
              flexDirection: 'column',
              justifyContent: 'space-between',
            }}
          >
            <Stack gap={20}>
              <Box>
                <Group justify="space-between" align="center">
                  <Group gap={6}>
                    <Sparkle size={16} weight="bold" color="var(--color-signal-text)" />
                    <Text
                      style={{
                        fontFamily: 'var(--font-mono)',
                        fontSize: 12,
                        fontWeight: 700,
                        textTransform: 'uppercase',
                        letterSpacing: '0.08em',
                        color: 'var(--color-signal-text)',
                      }}
                    >
                      Coached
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
                          textTransform: 'uppercase',
                          letterSpacing: '0.06em',
                        }}
                      >
                        Beta Founder Rate
                      </Text>
                    </Box>
                  )}
                </Group>

                <Group align="baseline" gap={6} mt={8}>
                  <Text
                    style={{
                      fontFamily: 'var(--font-display)',
                      fontSize: 48,
                      lineHeight: 1,
                      color: 'var(--color-ink)',
                    }}
                  >
                    {interval === 'year' ? '$49' : monthlyPrice}
                  </Text>
                  <Text
                    style={{
                      fontFamily: 'var(--font-mono)',
                      fontSize: 13,
                      color: 'var(--color-text-muted)',
                    }}
                  >
                    {interval === 'year' ? '/ year (~$4.08/mo)' : '/ month'}
                  </Text>
                </Group>
                <Text
                  mt={10}
                  style={{
                    fontFamily: 'var(--font-body)',
                    fontSize: 14,
                    color: 'var(--color-text-secondary)',
                  }}
                >
                  An AI coach that knows your rides, your calendar, your goals, and your local roads.
                </Text>
              </Box>

              <Stack gap={10}>
                {COACHED_FEATURES.map((item) => (
                  <Group key={item} gap={10} wrap="nowrap" align="flex-start">
                    <Check
                      size={16}
                      weight="bold"
                      color="var(--color-accent)"
                      style={{ marginTop: 3, flexShrink: 0 }}
                    />
                    <Text style={{ fontFamily: 'var(--font-body)', fontSize: 14 }}>{item}</Text>
                  </Group>
                ))}
              </Stack>
            </Stack>

            <Stack gap={10} mt={28}>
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

              <Button
                fullWidth
                radius={0}
                size="md"
                loading={checkoutLoading || portalLoading}
                disabled={isAuthenticated && !entitlement.isCoached && !entitlement.pricingConfigured}
                onClick={handleCoachedAction}
                rightSection={<ArrowRight size={16} weight="bold" />}
                style={{
                  background: 'var(--color-ink)',
                  color: 'var(--tribos-on-ink)',
                  fontFamily: 'var(--font-mono)',
                  textTransform: 'uppercase',
                  letterSpacing: '0.06em',
                }}
              >
                {!isAuthenticated
                  ? 'Create Account & Start Coached'
                  : entitlement.isCoached && entitlement.hasStripeCustomer
                    ? 'Manage Subscription'
                    : entitlement.isCoached
                      ? 'Coached Active'
                      : !entitlement.pricingConfigured
                        ? 'Checkout Opening Soon'
                        : interval === 'year'
                          ? 'Upgrade — $49/year'
                          : `Upgrade — ${monthlyPrice}/month`}
              </Button>

              {!entitlement.enforcementEnabled && (
                <Text
                  ta="center"
                  style={{
                    fontFamily: 'var(--font-mono)',
                    fontSize: 11,
                    color: 'var(--color-text-muted)',
                  }}
                >
                  Open beta access active — all features currently unlocked while billing rolls out.
                </Text>
              )}
            </Stack>
          </Box>
        </SimpleGrid>

        {/* FAQ */}
        <Box pt={32} style={{ borderTop: '1px solid var(--color-border)' }}>
          <Text
            mb={20}
            style={{
              fontFamily: 'var(--font-display)',
              fontSize: 24,
              textTransform: 'uppercase',
              letterSpacing: '0.02em',
            }}
          >
            Questions
          </Text>
          <SimpleGrid cols={{ base: 1, sm: 2 }} spacing={24}>
            {FAQS.map((faq) => (
              <Box key={faq.q}>
                <Text
                  fw={700}
                  mb={6}
                  style={{ fontFamily: 'var(--font-body)', fontSize: 15, color: 'var(--color-ink)' }}
                >
                  {faq.q}
                </Text>
                <Text
                  style={{
                    fontFamily: 'var(--font-body)',
                    fontSize: 14,
                    lineHeight: 1.55,
                    color: 'var(--color-text-secondary)',
                  }}
                >
                  {faq.a}
                </Text>
              </Box>
            ))}
          </SimpleGrid>
        </Box>
      </Container>
    </Box>
  );
}
