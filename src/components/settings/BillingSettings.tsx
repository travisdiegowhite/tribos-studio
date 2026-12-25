import { useEffect } from 'react';
import { Anchor, Box, Button, Card, Group, Loader, Stack, Text, Title } from '@mantine/core';
import { Link, useSearchParams } from 'react-router-dom';
import { ArrowSquareOut, CheckCircle, CreditCard, Sparkle, Warning } from '@phosphor-icons/react';
import { useEntitlement } from '../../hooks/useEntitlement';
import UpgradeCard from '../billing/UpgradeCard';

function formatDate(iso: string | null): string | null {
  if (!iso) return null;
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return null;
  return d.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
}

export default function BillingSettings() {
  const [searchParams] = useSearchParams();
  const billingParam = searchParams.get('billing');
  const {
    entitlement,
    loading,
    isCoached,
    portalLoading,
    openPortal,
    refresh,
    error,
  } = useEntitlement();

  // Refresh entitlement after returning from Stripe Checkout.
  useEffect(() => {
    if (billingParam === 'success') {
      void refresh();
    }
  }, [billingParam, refresh]);

  if (loading) {
    return (
      <Card>
        <Group justify="center" py="lg">
          <Loader size="sm" color="dark" />
        </Group>
      </Card>
    );
  }

  const renewalDate = formatDate(entitlement.currentPeriodEnd);
  const trialEndDate = formatDate(entitlement.trialEndsAt);

  return (
    <Stack gap="md">
      {billingParam === 'success' && (
        <Box
          style={{
            border: '1.5px solid var(--color-ink)',
            background: 'var(--color-highlight-subtle)',
            padding: '12px 16px',
          }}
        >
          <Group gap={8}>
            <CheckCircle size={18} weight="bold" color="var(--color-ink)" />
            <Text size="sm" fw={600}>
              Welcome to Tribos Coached! Your membership is updating now.
            </Text>
          </Group>
        </Box>
      )}

      {entitlement.status === 'past_due' && (
        <Box
          style={{
            border: '1.5px solid var(--color-signal-border)',
            background: 'var(--color-signal-subtle)',
            padding: '12px 16px',
          }}
        >
          <Group justify="space-between" align="center" wrap="wrap" gap={8}>
            <Group gap={8}>
              <Warning size={18} weight="bold" color="var(--color-signal-text)" />
              <Text size="sm" fw={600} style={{ color: 'var(--color-signal-text)' }}>
                Payment past due — update your card in the billing portal to keep Coached active.
              </Text>
            </Group>
            {entitlement.hasStripeCustomer && (
              <Button
                size="xs"
                radius={0}
                color="dark"
                loading={portalLoading}
                onClick={() => openPortal('/settings?tab=billing')}
              >
                Update payment
              </Button>
            )}
          </Group>
        </Box>
      )}

      <Card>
        <Stack gap="md">
          <Group justify="space-between" align="flex-start" wrap="wrap" gap={12}>
            <Box>
              <Group gap={8} mb={4}>
                <CreditCard size={18} />
                <Title order={3} style={{ color: 'var(--color-text-primary)' }}>
                  Membership &amp; Billing
                </Title>
              </Group>
              <Text size="sm" c="dimmed">
                Route Builder, ride sync, ride history, and basic Garage are free forever.
              </Text>
            </Box>

            <Anchor
              component={Link}
              to="/pricing"
              style={{
                fontFamily: 'var(--font-mono)',
                fontSize: 12,
                textTransform: 'uppercase',
                letterSpacing: '0.06em',
                color: 'var(--color-accent)',
              }}
            >
              View Pricing →
            </Anchor>
          </Group>

          <Box
            style={{
              border: '1px solid var(--color-border)',
              background: 'var(--color-bg-secondary)',
              padding: 16,
            }}
          >
            <Group justify="space-between" align="center" wrap="wrap" gap={12}>
              <Stack gap={4}>
                <Group gap={8}>
                  <Text
                    style={{
                      fontFamily: 'var(--font-mono)',
                      fontSize: 11,
                      textTransform: 'uppercase',
                      letterSpacing: '0.08em',
                      color: 'var(--color-text-muted)',
                    }}
                  >
                    Current Plan
                  </Text>
                  {entitlement.isGrandfatheredBeta && (
                    <Box
                      style={{
                        border: '1px solid var(--color-ink)',
                        background: 'var(--color-highlight-subtle)',
                        padding: '1px 6px',
                      }}
                    >
                      <Text
                        style={{
                          fontFamily: 'var(--font-mono)',
                          fontSize: 10,
                          fontWeight: 700,
                          textTransform: 'uppercase',
                        }}
                      >
                        Beta Founder ($4/mo)
                      </Text>
                    </Box>
                  )}
                </Group>

                <Group gap={8} align="center">
                  {isCoached && <Sparkle size={18} weight="bold" color="var(--color-signal-text)" />}
                  <Text
                    style={{
                      fontFamily: 'var(--font-display)',
                      fontSize: 24,
                      textTransform: 'uppercase',
                      lineHeight: 1.1,
                    }}
                  >
                    {isCoached ? 'Tribos Coached' : 'Solo (Free)'}
                  </Text>
                </Group>

                <Text size="xs" c="dimmed" style={{ fontFamily: 'var(--font-mono)' }}>
                  {isCoached && entitlement.billingInterval && renewalDate
                    ? entitlement.cancelAtPeriodEnd
                      ? `Cancels on ${renewalDate}`
                      : `Renews ${renewalDate} (${entitlement.billingInterval === 'year' ? '$49/year' : entitlement.isGrandfatheredBeta ? '$4/month' : '$5/month'})`
                    : entitlement.trialActive && trialEndDate
                      ? `Beta transition access active through ${trialEndDate}`
                      : !entitlement.enforcementEnabled
                        ? 'Open beta — all Coached features currently unlocked.'
                        : 'Free forever tier · Upgrade anytime for AI Coach & structured plans.'}
                </Text>
              </Stack>

              {entitlement.hasStripeCustomer && (
                <Button
                  radius={0}
                  variant="outline"
                  color="dark"
                  size="sm"
                  loading={portalLoading}
                  rightSection={<ArrowSquareOut size={15} />}
                  onClick={() => openPortal('/settings?tab=billing')}
                  style={{
                    borderColor: 'var(--color-ink)',
                    fontFamily: 'var(--font-mono)',
                    textTransform: 'uppercase',
                    letterSpacing: '0.05em',
                  }}
                >
                  Manage Subscription
                </Button>
              )}
            </Group>
          </Box>

          {error && (
            <Text size="xs" style={{ fontFamily: 'var(--font-mono)', color: 'var(--color-signal-text)' }}>
              {error}
            </Text>
          )}
        </Stack>
      </Card>

      {!isCoached && (
        <UpgradeCard
          headline="Upgrade to Tribos Coached"
          returnPath="/settings?tab=billing"
          compact
        />
      )}
    </Stack>
  );
}
