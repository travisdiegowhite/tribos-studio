import { useState, useEffect } from 'react';
import { useNavigate, useLocation, useSearchParams } from 'react-router-dom';
import {
  Container,
  Paper,
  Title,
  Text,
  TextInput,
  PasswordInput,
  Button,
  Stack,
  Divider,
  Group,
  Box,
  Anchor,
  Alert,
  CopyButton,
  ActionIcon,
  Tooltip,
  Checkbox,
} from '@mantine/core';
import { Link } from 'react-router-dom';
import { useAuth } from '../contexts/AuthContext.jsx';
import { supabase } from '../lib/supabase';
import { peekReturnTo, clearReturnTo } from '../utils/returnTo';
import { tokens } from '../theme';
import { detectWebview, getWebviewInstructions } from '../utils/webviewDetection';
import { CURRENT_TOS_VERSION, CURRENT_PRIVACY_VERSION } from '../utils/legalVersions';
import TribosMark from '../components/ui/TribosMark';

function GoogleMark() {
  return (
    <svg width="16" height="16" viewBox="0 0 24 24" aria-hidden="true">
      <path fill="#4285F4" d="M23.49 12.27c0-.79-.07-1.54-.2-2.27H12v4.51h6.47c-.29 1.48-1.14 2.73-2.4 3.58v3h3.86c2.26-2.09 3.56-5.17 3.56-8.82z" />
      <path fill="#34A853" d="M12 24c3.24 0 5.95-1.08 7.93-2.91l-3.86-3c-1.08.72-2.45 1.16-4.07 1.16-3.13 0-5.78-2.11-6.73-4.96H1.29v3.09C3.26 21.3 7.31 24 12 24z" />
      <path fill="#FBBC05" d="M5.27 14.29A7.12 7.12 0 0 1 4.9 12c0-.79.14-1.56.37-2.29V6.62H1.29A11.97 11.97 0 0 0 0 12c0 1.94.46 3.77 1.29 5.38l3.98-3.09z" />
      <path fill="#EA4335" d="M12 4.75c1.77 0 3.35.61 4.6 1.8l3.42-3.42C17.95 1.19 15.24 0 12 0 7.31 0 3.26 2.7 1.29 6.62l3.98 3.09c.95-2.85 3.6-4.96 6.73-4.96z" />
    </svg>
  );
}

// Update beta_signups status when user activates their account
async function markBetaSignupActivated(email) {
  try {
    const { error } = await supabase
      .from('beta_signups')
      .update({
        status: 'activated',
        activated_at: new Date().toISOString(),
      })
      .eq('email', email.toLowerCase())
      .eq('status', 'pending'); // Only update if still pending

    if (error) {
      console.log('Beta signup update (may not exist):', error.message);
    }
  } catch (err) {
    // Silently fail - user may not have signed up via landing page
    console.log('Beta signup activation check:', err.message);
  }
}

function Auth() {
  const navigate = useNavigate();
  const location = useLocation();
  const [searchParams, setSearchParams] = useSearchParams();

  // Which form to open. `?mode=signup` is the linkable form (landing CTAs,
  // the guest route-builder modal, a Threads post); router state is kept
  // for one release so any cached bundle still passing it keeps working.
  const { email: prefilledEmail, fromBetaSignup } = location.state || {};
  const startInSignUp = searchParams.get('mode') === 'signup' || !!fromBetaSignup;

  const [isSignUp, setIsSignUp] = useState(startInSignUp);
  // Forgot-password is a third form on the same page: email only, sends the
  // reset link, lands on /auth/reset-password. `?mode=forgot` lets the reset
  // page link back here when a link has expired.
  const [isForgot, setIsForgot] = useState(searchParams.get('mode') === 'forgot');
  const [email, setEmail] = useState(prefilledEmail || '');
  const [password, setPassword] = useState('');
  const [name, setName] = useState('');
  const [loading, setLoading] = useState(false);
  // /auth/callback redirects here with ?error=callback_failed when a
  // confirmation or OAuth link could not be completed. Say so; a blank
  // login form after clicking an email link reads as "the link did nothing".
  const [error, setError] = useState(() =>
    searchParams.get('error') === 'callback_failed'
      ? "We couldn't complete sign-in from that link. Try signing in below, or request a new link."
      : ''
  );

  useEffect(() => {
    if (!searchParams.has('error')) return;
    const next = new URLSearchParams(searchParams);
    next.delete('error');
    setSearchParams(next, { replace: true });
    // Once, on mount: strip the param so a refresh does not re-show the message.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const [message, setMessage] = useState('');
  const [tosAccepted, setTosAccepted] = useState(false);
  const [webviewInfo, setWebviewInfo] = useState({ isWebview: false, appName: null });

  const { signIn, signUp, signInWithGoogle, resetPassword } = useAuth();

  // Check if we're in an in-app browser/webview
  useEffect(() => {
    const info = detectWebview();
    setWebviewInfo(info);
  }, []);

  const handleSubmit = async (e) => {
    e.preventDefault();
    setLoading(true);
    setError('');
    setMessage('');

    try {
      if (isForgot) {
        const { error } = await resetPassword(email);
        if (error && error.status === 429) {
          throw new Error('Too many requests — try again in a minute.');
        }
        // Deliberately the same message on success and on any other error:
        // never confirm whether an address has an account.
        if (error) console.error('Password reset request error:', error);
        setMessage('If an account exists for that email, a reset link is on its way.');
      } else if (isSignUp) {
        const { error } = await signUp(email, password, { full_name: name });
        if (error) throw error;

        // Store consent acceptance for later persistence to user_profiles.
        // The row is created on first authenticated load (AppShell →
        // ensureUserProfile), which then flushes this.
        try {
          localStorage.setItem('tribos_consent_pending', JSON.stringify({
            tos_accepted_at: new Date().toISOString(),
            privacy_accepted_at: new Date().toISOString(),
            tos_version: CURRENT_TOS_VERSION,
            privacy_version: CURRENT_PRIVACY_VERSION,
          }));
        } catch (storageErr) {
          console.error('Failed to store consent locally:', storageErr);
        }

        setMessage('Check your email for the confirmation link!');
      } else {
        // Peek (don't consume) before signing in: PublicRoute's redirect can
        // race this navigate once the session exists, and both must agree on
        // the target. Clear only after a successful sign-in.
        const returnTo = peekReturnTo();
        const { error } = await signIn(email, password);
        if (error) throw error;
        // Mark beta signup as activated on successful login
        await markBetaSignupActivated(email);
        clearReturnTo();
        // Guests arriving from the route builder go back to their
        // in-progress route; everyone else goes to '/', where RootRoute picks
        // their home (src/utils/signedInHome.ts).
        navigate(returnTo || '/');
      }
    } catch (err) {
      console.error('Auth error:', err);
      setError(err.message);
    } finally {
      setLoading(false);
    }
  };

  const handleGoogleSignIn = async () => {
    setError('');

    // Block Google OAuth in webviews - it will fail with 403 disallowed_useragent
    if (webviewInfo.isWebview) {
      setError(
        `Google sign-in doesn't work in ${webviewInfo.appName}'s browser. ` +
        `Please open this page in your regular browser (Safari, Chrome, etc.) to use Google sign-in, ` +
        `or use email/password instead.`
      );
      return;
    }

    const { error } = await signInWithGoogle();
    if (error) {
      setError(error.message);
    }
  };

  return (
    <Box
      style={{
        minHeight: '100dvh',
        backgroundColor: 'var(--color-bg)',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        padding: tokens.spacing.md,
      }}
    >
      <Container size="xs">
        <Box mb="xl" style={{ textAlign: 'center' }}>
          <Box mb="sm">
            <Link to="/" style={{ textDecoration: 'none', display: 'inline-flex' }} aria-label="tribos.studio home">
              <TribosMark size="md" />
            </Link>
          </Box>
          <Title order={2} style={{ color: 'var(--color-text-primary)' }}>
            {isForgot ? 'Reset your password' : isSignUp ? 'Create your account' : 'Welcome back'}
          </Title>
        </Box>

        <Paper p="xl" radius="lg" style={{ backgroundColor: 'var(--color-bg-secondary)' }}>
          <form onSubmit={handleSubmit}>
            <Stack gap="md">
              {webviewInfo.isWebview && (
                <Alert color="yellow" variant="light" title={`You're in ${webviewInfo.appName}'s browser`}>
                  <Text size="sm" mb="xs">
                    Google sign-in won't work here. To use Google, open this page in your regular browser.
                  </Text>
                  <Group gap="xs">
                    <CopyButton value={window.location.href}>
                      {({ copied, copy }) => (
                        <Button
                          size="xs"
                          variant="light"
                          color={copied ? 'moss' : 'yellow'}
                          onClick={copy}
                        >
                          {copied ? 'Copied!' : 'Copy link to open in browser'}
                        </Button>
                      )}
                    </CopyButton>
                  </Group>
                </Alert>
              )}

              {error && (
                <Alert color="red" variant="light">
                  {error}
                </Alert>
              )}

              {message && (
                <Alert color="teal" variant="light">
                  {message}
                </Alert>
              )}

              {isSignUp && (
                <TextInput
                  label="Full Name"
                  placeholder="Your name"
                  autoComplete="name"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  required
                />
              )}

              <TextInput
                label="Email"
                placeholder="you@example.com"
                type="email"
                autoComplete="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                required
              />

              {isForgot ? (
                <Text size="sm" style={{ color: 'var(--color-text-secondary)' }}>
                  Enter the email you signed up with and we&apos;ll send a link to choose a new
                  password.
                </Text>
              ) : (
                <PasswordInput
                  label="Password"
                  placeholder="Your password"
                  autoComplete={isSignUp ? 'new-password' : 'current-password'}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  required
                  minLength={6}
                />
              )}

              {isSignUp && (
                <Checkbox
                  label={
                    <Text size="sm" style={{ color: 'var(--color-text-secondary)' }}>
                      I agree to the{' '}
                      <Anchor component={Link} to="/terms" target="_blank" style={{ color: 'var(--color-teal)' }}>
                        Terms of Service
                      </Anchor>
                      {' '}and{' '}
                      <Anchor component={Link} to="/privacy" target="_blank" style={{ color: 'var(--color-teal)' }}>
                        Privacy Policy
                      </Anchor>
                    </Text>
                  }
                  checked={tosAccepted}
                  onChange={(e) => setTosAccepted(e.currentTarget.checked)}
                  color="teal"
                  size="sm"
                />
              )}

              <Button
                type="submit"
                color="teal"
                loading={loading}
                fullWidth
                mt="sm"
                disabled={isSignUp && !tosAccepted}
              >
                {isForgot ? 'Send reset link' : isSignUp ? 'Create Account' : 'Sign In'}
              </Button>

              {!isSignUp && !isForgot && (
                <Text ta="right" size="sm">
                  <Anchor
                    component="button"
                    type="button"
                    onClick={() => {
                      setIsForgot(true);
                      setError('');
                      setMessage('');
                    }}
                    style={{ color: 'var(--color-text-secondary)' }}
                  >
                    Forgot password?
                  </Anchor>
                </Text>
              )}
            </Stack>
          </form>

          {!isForgot && (
            <>
              <Divider my="lg" label="or continue with" labelPosition="center" />

              <Stack gap="sm">
                <Tooltip
                  label={webviewInfo.isWebview ? `Google sign-in doesn't work in ${webviewInfo.appName}'s browser` : null}
                  disabled={!webviewInfo.isWebview}
                >
                  <Button
                    variant="outline"
                    color="gray"
                    fullWidth
                    onClick={handleGoogleSignIn}
                    leftSection={<GoogleMark />}
                    style={webviewInfo.isWebview ? { opacity: 0.5 } : undefined}
                  >
                    Google {webviewInfo.isWebview && '(unavailable)'}
                  </Button>
                </Tooltip>
              </Stack>
            </>
          )}

          <Text ta="center" mt="lg" size="sm" style={{ color: 'var(--color-text-secondary)' }}>
            {isForgot ? (
              <Anchor
                component="button"
                type="button"
                onClick={() => {
                  setIsForgot(false);
                  setError('');
                  setMessage('');
                }}
                style={{ color: 'var(--color-teal)' }}
              >
                Back to sign in
              </Anchor>
            ) : (
              <>
                {isSignUp ? 'Already have an account? ' : "Don't have an account? "}
                <Anchor
                  component="button"
                  type="button"
                  onClick={() => {
                    setIsSignUp(!isSignUp);
                    setError('');
                    setMessage('');
                  }}
                  style={{ color: 'var(--color-teal)' }}
                >
                  {isSignUp ? 'Sign in' : 'Sign up'}
                </Anchor>
              </>
            )}
          </Text>
        </Paper>
      </Container>
    </Box>
  );
}

export default Auth;
