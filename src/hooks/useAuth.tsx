import React, { createContext, useCallback, useContext, useEffect, useState } from 'react';
import { isSupabaseConfigured } from '../config/env';
import {
  isLocalTestSignedOut,
  setLocalTestSignedOut,
  signOutUser,
  verifyAuthorisedAccess,
} from '../services/authService';
import { getSupabaseClient } from '../services/supabaseClient';
import { isLocalSandboxActive } from '../testing/localSandbox';
import { EventRegistration, EventRoleAssignment, EventRoleType, Profile } from '../types/domain';

interface AuthContextValue {
  loading: boolean;
  authenticated: boolean;
  authorised: boolean;
  authError: string | null;
  profile: Profile | null;
  eventRoles: EventRoleAssignment[];
  registrations: EventRegistration[];
  revalidate: () => Promise<void>;
  signOut: () => Promise<void>;
  hasRoleForEvent: (eventId: string, role: EventRoleType) => boolean;
  isRegisteredForEvent: (eventId: string) => boolean;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [loading, setLoading] = useState(true);
  const [authenticated, setAuthenticated] = useState(false);
  const [authorised, setAuthorised] = useState(false);
  const [authError, setAuthError] = useState<string | null>(null);
  const [profile, setProfile] = useState<Profile | null>(null);
  const [eventRoles, setEventRoles] = useState<EventRoleAssignment[]>([]);
  const [registrations, setRegistrations] = useState<EventRegistration[]>([]);

  const revalidate = useCallback(async () => {
    if (isLocalSandboxActive()) {
      if (isLocalTestSignedOut()) {
        setAuthenticated(false);
        setAuthorised(false);
        setProfile(null);
        setEventRoles([]);
        setRegistrations([]);
        setAuthError(null);
        setLoading(false);
        return;
      }
      setAuthenticated(true);
      try {
        const res = await verifyAuthorisedAccess();
        setProfile(res.profile);
        setEventRoles(res.eventRoles);
        setRegistrations(res.registrations);
        setAuthorised(res.authorised);
        setAuthError(null);
      } catch (err) {
        setAuthorised(false);
        setProfile(null);
        setEventRoles([]);
        setRegistrations([]);
        setAuthError(err instanceof Error ? err.message : 'Access denied');
      } finally {
        setLoading(false);
      }
      return;
    }

    if (!isSupabaseConfigured()) {
      setLoading(false);
      setAuthenticated(false);
      setAuthorised(false);
      setAuthError('Supabase environment variables are not configured.');
      return;
    }

    const supabase = getSupabaseClient();
    const {
      data: { session },
    } = await supabase.auth.getSession();

    if (!session) {
      setAuthenticated(false);
      setAuthorised(false);
      setProfile(null);
      setEventRoles([]);
      setRegistrations([]);
      setAuthError(null);
      setLoading(false);
      return;
    }

    setAuthenticated(true);
    try {
      const res = await verifyAuthorisedAccess();
      setProfile(res.profile);
      setEventRoles(res.eventRoles);
      setRegistrations(res.registrations);
      setAuthorised(res.authorised);
      setAuthError(null);
    } catch (err) {
      setAuthorised(false);
      setProfile(null);
      setEventRoles([]);
      setRegistrations([]);
      setAuthError(err instanceof Error ? err.message : 'Access denied');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    revalidate();
    if (isLocalSandboxActive() || !isSupabaseConfigured()) return;
    const supabase = getSupabaseClient();
    const {
      data: { subscription },
    } = supabase.auth.onAuthStateChange((_event, session) => {
      if (!session) {
        setAuthenticated(false);
        setAuthorised(false);
        setProfile(null);
        setEventRoles([]);
        setRegistrations([]);
        setLoading(false);
      } else {
        setLoading(true);
        revalidate();
      }
    });

    // Periodic permission revalidation so role revocations take effect mid-session
    const interval = window.setInterval(() => {
      if (document.visibilityState === 'visible') {
        revalidate();
      }
    }, 120_000);

    return () => {
      subscription.unsubscribe();
      window.clearInterval(interval);
    };
  }, [revalidate]);

  const signOut = useCallback(async () => {
    if (isLocalSandboxActive()) {
      setLocalTestSignedOut(true);
    } else if (isSupabaseConfigured()) {
      await signOutUser();
    }
    setAuthenticated(false);
    setAuthorised(false);
    setProfile(null);
    setEventRoles([]);
    setRegistrations([]);
  }, []);

  const hasRoleForEvent = useCallback(
    (eventId: string, role: EventRoleType) =>
      eventRoles.some((r) => r.event_id === eventId && r.role === role && r.is_active),
    [eventRoles],
  );

  const isRegisteredForEvent = useCallback(
    (eventId: string) =>
      registrations.some((r) => r.event_id === eventId && r.status === 'active'),
    [registrations],
  );

  return (
    <AuthContext.Provider
      value={{
        loading,
        authenticated,
        authorised,
        authError,
        profile,
        eventRoles,
        registrations,
        revalidate,
        signOut,
        hasRoleForEvent,
        isRegisteredForEvent,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used inside AuthProvider');
  return ctx;
}

