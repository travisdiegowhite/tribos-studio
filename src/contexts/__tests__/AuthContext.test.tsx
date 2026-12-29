import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor, act } from '@testing-library/react';
import * as Sentry from '@sentry/react';
import posthog from 'posthog-js';
import {
  AuthProvider,
  useAuth,
  hasPendingPasswordRecovery,
  clearPendingPasswordRecovery,
} from '../AuthContext';
import { supabase } from '../../lib/supabase';

vi.mock('posthog-js', () => ({
  default: {
    identify: vi.fn(),
    reset: vi.fn(),
  },
}));

vi.mock('@sentry/react', () => ({
  setUser: vi.fn(),
}));

function TestConsumer() {
  const { user, loading, isAuthenticated } = useAuth();
  if (loading) return <div>loading</div>;
  return (
    <div>
      <span data-testid="auth-state">{isAuthenticated ? 'authed' : 'anon'}</span>
      <span data-testid="user-id">{user?.id ?? 'none'}</span>
    </div>
  );
}

describe('AuthContext', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    clearPendingPasswordRecovery();
  });

  it('throws if useAuth is used outside AuthProvider', () => {
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {});
    expect(() => render(<TestConsumer />)).toThrow(/useAuth must be used within an AuthProvider/);
    spy.mockRestore();
  });

  it('hydrates initial session and sets PostHog + Sentry user context', async () => {
    vi.mocked(supabase.auth.getSession).mockResolvedValueOnce({
      data: { session: { user: { id: 'u-1', email: 'test@tribos.studio' } } },
      error: null,
    } as any);

    render(
      <AuthProvider>
        <TestConsumer />
      </AuthProvider>
    );

    await waitFor(() => expect(screen.getByTestId('auth-state')).toHaveTextContent('authed'));
    expect(screen.getByTestId('user-id')).toHaveTextContent('u-1');
    expect(posthog.identify).toHaveBeenCalledWith('u-1');
    expect(Sentry.setUser).toHaveBeenCalledWith({ id: 'u-1' });
  });

  it('clears Sentry user and resets PostHog on SIGNED_OUT', async () => {
    vi.mocked(supabase.auth.getSession).mockResolvedValueOnce({
      data: { session: { user: { id: 'u-1', email: 'test@tribos.studio' } } },
      error: null,
    } as any);
    let authCallback: ((event: string, session: any) => void) | null = null;
    vi.mocked(supabase.auth.onAuthStateChange).mockImplementationOnce((cb: any) => {
      authCallback = cb;
      return { data: { subscription: { unsubscribe: vi.fn() } } } as any;
    });

    render(
      <AuthProvider>
        <TestConsumer />
      </AuthProvider>
    );

    await waitFor(() => expect(screen.getByTestId('auth-state')).toHaveTextContent('authed'));

    act(() => {
      authCallback?.('SIGNED_OUT', null);
    });

    expect(screen.getByTestId('auth-state')).toHaveTextContent('anon');
    expect(Sentry.setUser).toHaveBeenCalledWith(null);
    expect(posthog.reset).toHaveBeenCalledTimes(1);
  });

  it('sets password recovery flag on PASSWORD_RECOVERY auth event', async () => {
    vi.mocked(supabase.auth.getSession).mockResolvedValueOnce({
      data: { session: null },
      error: null,
    } as any);
    let authCallback: ((event: string, session: any) => void) | null = null;
    vi.mocked(supabase.auth.onAuthStateChange).mockImplementationOnce((cb: any) => {
      authCallback = cb;
      return { data: { subscription: { unsubscribe: vi.fn() } } } as any;
    });

    render(
      <AuthProvider>
        <TestConsumer />
      </AuthProvider>
    );

    await waitFor(() => expect(screen.getByTestId('auth-state')).toHaveTextContent('anon'));
    expect(hasPendingPasswordRecovery()).toBe(false);

    act(() => {
      authCallback?.('PASSWORD_RECOVERY', { user: { id: 'u-recovery' } });
    });

    expect(hasPendingPasswordRecovery()).toBe(true);
    expect(screen.getByTestId('user-id')).toHaveTextContent('u-recovery');
  });
});
