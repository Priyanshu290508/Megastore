/**
 * MEGASTORE — Supabase Authentication, Profile Binding & Session Listener
 * Enforces real Supabase Auth only (zero demo credentials or mock fallbacks).
 */

import { MallState, updateState } from '../core/state.js';
import { normalizeRole } from '../core/permissions.js';
import { navigate } from '../core/router.js';
import { applyTheme } from '../core/theme.js';
import {
  formatSupabaseError,
  getSupabaseConfigError,
  isSupabaseConfigured,
  requireSupabase,
  SUPABASE_TIMEOUT_MS,
  withTimeout,
} from './supabaseClient.js';
import { getProfile } from './profile.js';

const SESSION_CHECK_TIMEOUT_MS = 8000;
const authSubscribers = new Set();
let authListenerBound = false;
let initPromise = null;

function clearSessionCollections() {
  return {
    user: null,
    profile: null,
    profileError: null,
    role: 'Staff',
    products: [],
    purchaseOrders: [],
    tenants: [],
    staff: [],
    salesDaily: [],
    kpiSnapshots: [],
    auditLogs: [],
    lastSyncedAt: null,
  };
}

function buildFallbackProfile(user) {
  const fullName =
    user?.user_metadata?.full_name ||
    String(user?.email || 'User').split('@')[0];
  return {
    id: user.id,
    email: user.email || '',
    full_name: fullName,
    display_name: fullName,
    role: 'Staff',
    preferences: {},
  };
}

async function syncUserContext(user) {
  if (!user) {
    updateState({ ...clearSessionCollections(), authReady: true });
    return null;
  }

  let profile = null;
  let profileError = null;
  try {
    profile = await getProfile(user.id);
  } catch (err) {
    profileError = formatSupabaseError(err, 'loading your user profile');
  }

  const effectiveProfile = profile || buildFallbackProfile(user);
  const role = normalizeRole(effectiveProfile.role);

  const patch = {
    user,
    profile: effectiveProfile,
    role,
    authReady: true,
    profileError: profileError || null,
    error: profileError || null,
  };

  const prefCurrency = effectiveProfile?.preferences?.currency;
  if (prefCurrency === 'USD' || prefCurrency === 'INR') {
    patch.currency = prefCurrency;
  }

  const prefTheme = String(effectiveProfile?.preferences?.theme || '').toLowerCase();
  if (prefTheme === 'light' || prefTheme === 'dark') {
    applyTheme(prefTheme, true);
  }

  updateState(patch);
  return { user, profile: effectiveProfile, role };
}

/**
 * Checks the current session with an explicit timeout so the UI never waits indefinitely.
 */
export async function getSession() {
  if (!isSupabaseConfigured()) {
    return {
      session: null,
      user: null,
      error: getSupabaseConfigError(),
    };
  }

  try {
    const client = requireSupabase();
    const { data, error } = await withTimeout(
      client.auth.getSession(),
      SESSION_CHECK_TIMEOUT_MS,
      'Session check'
    );
    if (error) {
      return { session: null, user: null, error: formatSupabaseError(error, 'session check') };
    }
    return {
      session: data?.session || null,
      user: data?.session?.user || null,
      error: null,
    };
  } catch (err) {
    return {
      session: null,
      user: null,
      error: formatSupabaseError(err, 'session check'),
    };
  }
}

export function onAuthStateChange(callback) {
  if (typeof callback === 'function') {
    authSubscribers.add(callback);
  }
  return () => authSubscribers.delete(callback);
}

function bindAuthListener() {
  if (authListenerBound || !isSupabaseConfigured()) return;
  authListenerBound = true;

  const client = requireSupabase();
  client.auth.onAuthStateChange(async (event, session) => {
    const nextUser = session?.user || null;

    if (event === 'SIGNED_OUT') {
      updateState({ ...clearSessionCollections(), authReady: true, error: null });
    } else if (event === 'PASSWORD_RECOVERY') {
      await syncUserContext(nextUser);
      navigate('/login?mode=recovery', { replace: true });
    } else if (
      event === 'SIGNED_IN' ||
      event === 'TOKEN_REFRESHED' ||
      event === 'USER_UPDATED'
    ) {
      await syncUserContext(nextUser);
    }

    authSubscribers.forEach((cb) => {
      try {
        cb(event, session);
      } catch (err) {
        console.error('Auth subscriber error:', err);
      }
    });
  });
}

/**
 * Resolves initial session on app load and binds Supabase Auth state changes.
 */
export async function initAuthSession() {
  if (initPromise) return initPromise;

  initPromise = (async () => {
    if (!isSupabaseConfigured()) {
      updateState({
        ...clearSessionCollections(),
        authReady: true,
        error: getSupabaseConfigError(),
      });
      return { user: null, profile: null, error: getSupabaseConfigError() };
    }

    bindAuthListener();
    const { user, error } = await getSession();

    if (error) {
      updateState({
        ...clearSessionCollections(),
        authReady: true,
        error,
      });
      return { user: null, profile: null, error };
    }

    if (!user) {
      updateState({
        ...clearSessionCollections(),
        authReady: true,
        error: null,
      });
      return { user: null, profile: null, error: null };
    }

    return syncUserContext(user);
  })();

  return initPromise;
}

export async function signIn(email, password) {
  const client = requireSupabase();
  const cleanEmail = String(email || '').trim();
  const cleanPassword = String(password || '');

  if (!cleanEmail || !cleanPassword) {
    throw new Error('Please enter both your email address and password.');
  }

  const { data, error } = await withTimeout(
    client.auth.signInWithPassword({ email: cleanEmail, password: cleanPassword }),
    SUPABASE_TIMEOUT_MS,
    'Sign in'
  );

  if (error) {
    throw new Error(formatSupabaseError(error, 'sign in'));
  }

  const ctx = await syncUserContext(data?.user || null);
  return ctx;
}

export async function signOut() {
  if (isSupabaseConfigured()) {
    try {
      const client = requireSupabase();
      await withTimeout(client.auth.signOut(), SESSION_CHECK_TIMEOUT_MS, 'Sign out');
    } catch (err) {
      console.warn('Supabase signOut notice:', err?.message || err);
    }
  }

  updateState({ ...clearSessionCollections(), authReady: true, error: null });
  await navigate('/login', { replace: true });
}

export async function resetPassword(email) {
  const client = requireSupabase();
  const cleanEmail = String(email || '').trim();
  if (!cleanEmail) {
    throw new Error('Please enter your work email address to receive a password reset link.');
  }

  const redirectTo =
    typeof window !== 'undefined' ? `${window.location.origin}/login?mode=recovery` : undefined;

  const { error } = await withTimeout(
    client.auth.resetPasswordForEmail(cleanEmail, { redirectTo }),
    SUPABASE_TIMEOUT_MS,
    'Password reset request'
  );

  if (error) {
    throw new Error(formatSupabaseError(error, 'password reset request'));
  }
  return true;
}

export async function updatePassword(newPassword) {
  const client = requireSupabase();
  const pw = String(newPassword || '');
  if (pw.length < 8) {
    throw new Error('New password must be at least 8 characters long.');
  }

  const { data, error } = await withTimeout(
    client.auth.updateUser({ password: pw }),
    SUPABASE_TIMEOUT_MS,
    'Password update'
  );

  if (error) {
    throw new Error(formatSupabaseError(error, 'password update'));
  }

  if (data?.user) {
    await syncUserContext(data.user);
  }
  return true;
}
