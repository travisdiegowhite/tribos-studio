import { createContext, useContext, useEffect, useState, type ReactNode } from 'react';
import type { AuthError, AuthResponse, OAuthResponse, User } from '@supabase/supabase-js';
import * as Sentry from '@sentry/react';
import posthog from 'posthog-js';
import { supabase } from '../lib/supabase';

interface AuthContextValue {
  user: User | null;
  loading: boolean;
  signUp: (
    email: string,
    password: string,
    metadata?: Record<string, unknown>,
  ) => Promise<AuthResponse>;
  signIn: (email: string, password: string) => Promise<AuthResponse>;
  signInWithGoogle: () => Promise<OAuthResponse>;
  signOut: () => Promise<{ error: AuthError | null }>;
  resetPassword: (
    email: string,
  ) => Promise<{ data: object | null; error: AuthError | null }>;
  isNewUser: () => boolean;
  isAuthenticated: boolean;
}

const AuthContext = createContext<AuthContextValue | null>(null);

/** sessionStorage key set when Supabase reports a password-recovery session. */
export const PASSWORD_RECOVERY_KEY = 'tribos_pw_recovery';

export function hasPendingPasswordRecovery(): boolean {
  try {
    return sessionStorage.getItem(PASSWORD_RECOVERY_KEY) === '1';
  } catch {
    return false;
  }
}

export function clearPendingPasswordRecovery(): void {
  try {
    sessionStorage.removeItem(PASSWORD_RECOVERY_KEY);
  } catch {
    // ignore
  }
}

export const useAuth = (): AuthContextValue => {
  const context = useContext(AuthContext);
  if (!context) {
    throw new Error('useAuth must be used within an AuthProvider');
  }
  return context;
};

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [loading, setLoading] = useState<boolean>(true);

  useEffect(() => {
    // Tie PostHog's anonymous distinct_id and Sentry user context to the
    // account — merges guest route-builder activity into the identified user
    // on signup/sign-in and clears both on sign-out.
    // Fire-and-forget: telemetry must never break auth.
    const identifyUser = (sessionUser: User | null, event?: string) => {
      try {
        if (sessionUser) {
          posthog.identify(sessionUser.id);
          Sentry.setUser({ id: sessionUser.id });
        } else {
          Sentry.setUser(null);
          if (event === 'SIGNED_OUT') {
            posthog.reset();
          }
        }
      } catch {
        // never throw from telemetry
      }
    };

    // Get initial session - simple like the OLD implementation
    supabase.auth.getSession().then(({ data: { session } }) => {
      setUser(session?.user ?? null);
      identifyUser(session?.user ?? null);
      setLoading(false);
    });

    // Listen for auth changes
    const { data: { subscription } } = supabase.auth.onAuthStateChange(
      (event, session) => {
        // A password-reset link lands on /auth/reset-password with the
        // recovery session in the URL hash. The client consumes it at boot
        // and emits this event, usually BEFORE the lazy-loaded reset page
        // mounts — so remember it here, where the subscription already
        // exists, and let the page (and AuthCallback) read the flag.
        if (event === 'PASSWORD_RECOVERY') {
          try {
            sessionStorage.setItem(PASSWORD_RECOVERY_KEY, '1');
          } catch {
            // storage unavailable; the reset page still works from the session
          }
        }
        setUser(session?.user ?? null);
        identifyUser(session?.user ?? null, event);
      }
    );

    return () => subscription.unsubscribe();
  }, []);

  const signUp: AuthContextValue['signUp'] = async (email, password, metadata = {}) => {
    return await supabase.auth.signUp({
      email,
      password,
      options: {
        data: metadata,
        emailRedirectTo: `${window.location.origin}/auth/callback`,
      },
    });
  };

  const signIn: AuthContextValue['signIn'] = async (email, password) => {
    // Never log the result: it carries the session's access and refresh tokens.
    return await supabase.auth.signInWithPassword({
      email,
      password,
    });
  };

  const signInWithGoogle: AuthContextValue['signInWithGoogle'] = async () => {
    return await supabase.auth.signInWithOAuth({
      provider: 'google',
      options: {
        redirectTo: `${window.location.origin}/auth/callback`,
      },
    });
  };

  const signOut: AuthContextValue['signOut'] = async () => {
    const { error } = await supabase.auth.signOut();
    try {
      Sentry.setUser(null);
      posthog.reset();
    } catch {
      // never throw from telemetry
    }
    return { error };
  };

  const resetPassword: AuthContextValue['resetPassword'] = async (email) => {
    const { data, error } = await supabase.auth.resetPasswordForEmail(email, {
      redirectTo: `${window.location.origin}/auth/reset-password`,
    });
    return { data, error };
  };

  // Helper function to check if user account is new (created within 48 hours)
  const isNewUser = () => {
    if (!user || !user.created_at) return false;

    const accountCreatedAt = new Date(user.created_at);
    const now = new Date();
    const hoursSinceCreation = (now.getTime() - accountCreatedAt.getTime()) / (1000 * 60 * 60);

    return hoursSinceCreation <= 48;
  };

  const value: AuthContextValue = {
    user,
    loading,
    signUp,
    signIn,
    signInWithGoogle,
    signOut,
    resetPassword,
    isNewUser,
    isAuthenticated: !!user,
  };

  return (
    <AuthContext.Provider value={value}>
      {children}
    </AuthContext.Provider>
  );
}

export default AuthContext;
