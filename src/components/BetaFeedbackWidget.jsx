import { useEffect, useState } from 'react';
import {
  Modal,
  Button,
  Textarea,
  Select,
  Stack,
  Text,
  Alert,
  Box,
  Group,
  ThemeIcon,
} from '@mantine/core';
import { useMediaQuery } from '@mantine/hooks';
import { useAuth } from '../contexts/AuthContext.jsx';
import { supabase } from '../lib/supabase';
import { ChatCircle, Check, PaperPlaneRight, WarningCircle, X } from '@phosphor-icons/react';

/**
 * BetaFeedbackWidget - Floating feedback button, fixed to the bottom-right
 * corner (the onboarding "Ready" screen and welcome emails point users here).
 * Mounted app-wide via LifecycleOverlays in AppShell.
 */
function BetaFeedbackWidget() {
  const [opened, setOpened] = useState(false);
  const [feedbackType, setFeedbackType] = useState('general');
  const [message, setMessage] = useState('');
  const [loading, setLoading] = useState(false);
  const [success, setSuccess] = useState(false);
  const [error, setError] = useState(null);
  const [inputFocused, setInputFocused] = useState(false);
  const { user } = useAuth();
  const isMobile = useMediaQuery('(max-width: 768px)');

  // On mobile the floating button sits right where inline chat inputs (the coach
  // check-in thread, for one) put their send control, and the on-screen keyboard
  // shrinks the viewport around it. Step out of the way while a field is focused.
  useEffect(() => {
    if (!isMobile) {
      setInputFocused(false);
      return undefined;
    }

    const isTextEntry = (el) => {
      if (!el) return false;
      const tag = el.tagName;
      return tag === 'TEXTAREA' || tag === 'INPUT' || el.isContentEditable === true;
    };

    const handleFocusIn = (e) => setInputFocused(isTextEntry(e.target));
    const handleFocusOut = () => setInputFocused(false);

    setInputFocused(isTextEntry(document.activeElement));
    document.addEventListener('focusin', handleFocusIn);
    document.addEventListener('focusout', handleFocusOut);
    return () => {
      document.removeEventListener('focusin', handleFocusIn);
      document.removeEventListener('focusout', handleFocusOut);
    };
  }, [isMobile]);

  const feedbackTypes = [
    { value: 'bug', label: 'Bug Report' },
    { value: 'feature', label: 'Feature Request' },
    { value: 'improvement', label: 'Improvement Idea' },
    { value: 'question', label: 'Question' },
    { value: 'general', label: 'General Feedback' },
  ];

  const handleSubmit = async () => {
    if (!message.trim()) {
      setError('Please enter your feedback');
      return;
    }

    if (!user) {
      setError('You must be logged in to submit feedback');
      return;
    }

    setLoading(true);
    setError(null);

    try {
      // Get current page context
      const pageUrl = window.location.href;
      const userAgent = navigator.userAgent;

      // Insert feedback into database
      const { error: dbError } = await supabase
        .from('beta_feedback')
        .insert({
          user_id: user.id,
          feedback_type: feedbackType,
          message: message.trim(),
          page_url: pageUrl,
          user_agent: userAgent,
          status: 'new',
        });

      if (dbError) throw dbError;

      // Send email notification to admin (sender identity comes from the token)
      try {
        const apiBase = import.meta.env.VITE_API_URL || '';
        const { data: { session } } = await supabase.auth.getSession();
        await fetch(`${apiBase}/api/submit-beta-feedback`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            ...(session?.access_token ? { Authorization: `Bearer ${session.access_token}` } : {}),
          },
          body: JSON.stringify({
            feedbackType,
            message: message.trim(),
            pageUrl,
          }),
        });
      } catch (emailError) {
        console.error('Email notification failed:', emailError);
        // Don't fail the whole submission if email fails
      }

      // Show success
      setSuccess(true);
      setMessage('');

      // Auto-close after 2 seconds
      setTimeout(() => {
        setOpened(false);
        setSuccess(false);
        setFeedbackType('general');
      }, 2000);

    } catch (err) {
      console.error('Feedback submission error:', err);
      setError('Failed to submit feedback. Please try again or email travis@tribos.studio');
    } finally {
      setLoading(false);
    }
  };

  const handleClose = () => {
    setOpened(false);
    setSuccess(false);
    setError(null);
    setMessage('');
  };

  // Only show for authenticated users
  if (!user) return null;

  const hideButton = isMobile && inputFocused;

  return (
    <>
      {/* Floating feedback button — bottom right; sits above the mobile bottom nav.
          Hidden on mobile while a text field is focused so it can't cover a chat input. */}
      <Button
        size="xs"
        leftSection={<ChatCircle size={16} weight="bold" />}
        onClick={() => setOpened(true)}
        aria-label="Send beta feedback"
        aria-hidden={hideButton}
        tabIndex={hideButton ? -1 : 0}
        style={{
          position: 'fixed',
          right: 16,
          bottom: isMobile ? 'calc(76px + env(safe-area-inset-bottom, 0px))' : 20,
          zIndex: 90,
          opacity: hideButton ? 0 : 1,
          pointerEvents: hideButton ? 'none' : 'auto',
          transform: hideButton ? 'translateY(8px)' : 'none',
          transition: 'opacity 120ms ease, transform 120ms ease',
          backgroundColor: 'var(--color-teal, #2A8C82)',
          color: 'var(--tribos-on-ink)',
          border: 'none',
          borderRadius: 0,
          fontFamily: "'Courier Prime', monospace",
          fontSize: 11,
          fontWeight: 500,
          letterSpacing: '1.5px',
          textTransform: 'uppercase',
          boxShadow: '0 2px 8px rgba(0, 0, 0, 0.25)',
        }}
      >
        Feedback
      </Button>

      {/* Feedback Modal */}
      <Modal
        opened={opened}
        onClose={handleClose}
        title={
          <Group gap="xs">
            <ThemeIcon color="blue" variant="light">
              <ChatCircle size={18} />
            </ThemeIcon>
            <Text fw={600}>Send Feedback</Text>
          </Group>
        }
        size="lg"
      >
        {success ? (
          <Alert icon={<Check size={20} />} color="green" title="Feedback Sent!">
            <Text>
              Thank you! Your feedback helps make tribos.studio better for everyone.
              Travis will review this personally.
            </Text>
          </Alert>
        ) : (
          <Stack gap="md">
            <Text size="sm" c="dimmed">
              As a beta user, your feedback is incredibly valuable. Share bugs, ideas,
              questions, or just say hi! Travis reads every single message.
            </Text>

            <Select
              label="Feedback Type"
              value={feedbackType}
              onChange={setFeedbackType}
              data={feedbackTypes}
              required
            />

            <Textarea
              label="Your Message"
              placeholder="Tell me what's on your mind..."
              value={message}
              onChange={(e) => setMessage(e.target.value)}
              minRows={5}
              maxRows={10}
              required
              autoFocus
            />

            <Box
              p="sm"
              style={{
                backgroundColor: 'rgba(123, 169, 160, 0.1)',
                borderRadius: '8px',
                border: '1px solid rgba(123, 169, 160, 0.2)',
              }}
            >
              <Text size="xs" c="dimmed">
                <strong>Tip:</strong> Include details like what you expected vs. what happened,
                steps to reproduce (for bugs), or why a feature would help your training.
              </Text>
            </Box>

            {error && (
              <Alert icon={<WarningCircle size={20} />} color="red">
                {error}
              </Alert>
            )}

            <Group justify="space-between" mt="md">
              <Button
                variant="subtle"
                onClick={handleClose}
                leftSection={<X size={18} />}
              >
                Cancel
              </Button>
              <Button
                onClick={handleSubmit}
                loading={loading}
                leftSection={<PaperPlaneRight size={18} />}
                gradient={{ from: 'blue', to: 'cyan' }}
                variant="gradient"
              >
                Send to Travis
              </Button>
            </Group>

            <Text size="xs" c="dimmed" ta="center" mt="xs">
              Or email directly:{' '}
              <a href="mailto:travis@tribos.studio" style={{ color: 'var(--color-teal)' }}>
                travis@tribos.studio
              </a>
            </Text>
          </Stack>
        )}
      </Modal>
    </>
  );
}

export default BetaFeedbackWidget;
