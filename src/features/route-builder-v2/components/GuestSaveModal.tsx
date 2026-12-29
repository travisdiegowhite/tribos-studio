/**
 * GuestSaveModal — the conversion prompt for guests in the route builder.
 *
 * Opens when a guest hits a gated action: clicking Save (trigger 'save')
 * or exhausting the daily generation allowance (trigger 'gen_cap'). It
 * does NOT embed a signup form — it stashes a return-to-builder path and
 * sends the guest through the normal /auth flow. The in-progress route
 * survives in the localStorage-persisted builder store.
 */
import { useEffect } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { Modal, Text, Button, Stack, Group } from '@mantine/core';
import { RB2, RB2_FONT } from './brand';
import { trackRb2 } from '../telemetry/trackRb2';
import { stashReturnTo } from '../../../utils/returnTo';
import { markSignupFromRoute } from '../telemetry/signupFromRoute';

export interface GuestSaveModalProps {
  opened: boolean;
  onClose: () => void;
  trigger: 'save' | 'gen_cap' | 'send' | 'correct' | 'discover' | 'coach';
}

const COPY: Record<GuestSaveModalProps['trigger'], { title: string; body: string }> = {
  save: {
    title: 'Save this route',
    body: "Create a free account to save this route. It's safe right here — you'll come straight back after signing up.",
  },
  gen_cap: {
    title: "You've used today's free generations",
    body: 'Create a free account to keep generating routes. Anything you built stays right here.',
  },
  send: {
    title: 'Send this route to your Garmin or Wahoo',
    body: "Create a free account to send this route to your Garmin or Wahoo. It's safe right here — after signing up, connect your device in Settings and send it from this page.",
  },
  discover: {
    title: 'Collect and report routes',
    body: 'Create a free account to keep collections of routes, share them, or report a route. Your route stays right here.',
  },
  correct: {
    title: 'Correct this road',
    body: "Create a free account to tell us what this road is really like. Your routes use your correction right away, and once a few riders agree it helps everyone. Your route stays right here.",
  },
  coach: {
    title: 'Refine this route with the Coach',
    body: "Create a free account to ask the Coach to edit this route. Your route stays right here — you'll come straight back after signing up.",
  },
};

export function GuestSaveModal({ opened, onClose, trigger }: GuestSaveModalProps) {
  const navigate = useNavigate();
  const location = useLocation();

  useEffect(() => {
    if (opened) trackRb2('signup_modal_shown', { trigger });
  }, [opened, trigger]);

  // Come back to the builder (not /today) once the session exists; the
  // persisted store rehydrates the in-progress route. The primary button
  // opens the SIGN-UP form — this is the highest-intent moment in the
  // product, and landing it on "Welcome back" cost real conversions.
  const goToAuth = (mode: 'signup' | 'signin') => {
    stashReturnTo(location.pathname || '/ride/new');
    // Lets the builder send account_created_from_route once a NEW account
    // comes back (a sign-in to an existing account is filtered out there).
    markSignupFromRoute(trigger);
    navigate(mode === 'signup' ? '/auth?mode=signup' : '/auth');
  };

  const copy = COPY[trigger];

  return (
    <Modal
      opened={opened}
      onClose={onClose}
      title={copy.title}
      radius={0}
      data-testid="rb2-guest-save-modal"
    >
      <Stack>
        <Text style={{ fontFamily: RB2_FONT.body, fontSize: 14, color: RB2.textSecondary }}>
          {copy.body}
        </Text>
        <Group justify="flex-end" gap={6}>
          <Button
            variant="outline"
            onClick={onClose}
            data-testid="rb2-guest-modal-dismiss"
            styles={{
              root: {
                borderRadius: 0,
                borderColor: RB2.border,
                color: RB2.textSecondary,
                fontFamily: RB2_FONT.heading,
                letterSpacing: '0.08em',
                textTransform: 'uppercase',
                fontSize: 12,
                height: 32,
              },
            }}
          >
            Not now
          </Button>
          <Button
            onClick={() => goToAuth('signup')}
            data-testid="rb2-guest-modal-signup"
            styles={{
              root: {
                borderRadius: 0,
                backgroundColor: RB2.teal,
                fontFamily: RB2_FONT.heading,
                letterSpacing: '0.08em',
                textTransform: 'uppercase',
                fontSize: 12,
                height: 32,
              },
            }}
          >
            Create Free Account
          </Button>
        </Group>
        <Text
          size="xs"
          style={{ fontFamily: RB2_FONT.body, color: RB2.textTertiary, textAlign: 'right' }}
        >
          Already have an account?{' '}
          <Text
            component="span"
            onClick={() => goToAuth('signin')}
            style={{ color: RB2.teal, cursor: 'pointer', textDecoration: 'underline' }}
          >
            Log in
          </Text>
        </Text>
      </Stack>
    </Modal>
  );
}

export default GuestSaveModal;
