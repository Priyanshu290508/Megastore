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
import { getProfile, fetchMyAssignedMalls } from './profile.js';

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
    isPlatformAdmin: false,
    assignedMalls: [],
    assignedMallsLoaded: false,
    selectedMall: 'ALL',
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
    is_platform_admin: false,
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

    // If profile read fails due to expired/invalid JWT causing PostgREST to run as anon (42501 / 401),
    // verify session with Supabase Auth and clear stale local tokens cleanly instead of demoting role to Staff.
    try {
      const client = requireSupabase();
      const { data: verified, error: verifyErr } = await withTimeout(
        client.auth.getUser(),
        SESSION_CHECK_TIMEOUT_MS,
        'Session verification'
      );
      if (verifyErr || !verified?.user) {
        await client.auth.signOut({ scope: 'local' }).catch(() => {});
        updateState({
          ...clearSessionCollections(),
          authReady: true,
          error: 'Your session has expired. Please sign in again.',
        });
        return null;
      }
    } catch {
      // Network/timeout fallback: preserve existing handling below
    }
  }

  let assignedMalls = [];
  let mallAccessError = null;
  try {
    const mallRes = await fetchMyAssignedMalls(user.id);
    assignedMalls = mallRes?.malls || [];
  } catch (mallErr) {
    mallAccessError = formatSupabaseError(mallErr, 'loading your assigned malls');
  }

  const effectiveProfile = profile || buildFallbackProfile(user);
  const role = normalizeRole(effectiveProfile.role);
  const isPlatformAdmin = Boolean(effectiveProfile.is_platform_admin && role === 'Admin');

  const combinedError = profileError || mallAccessError || null;
  const patch = {
    user,
    profile: effectiveProfile,
    role,
    isPlatformAdmin,
    assignedMalls,
    assignedMallsLoaded: true,
    authReady: true,
    profileError: profileError || null,
    error: combinedError,
  };

  const prefCurrency = effectiveProfile?.preferences?.currency;
  if (prefCurrency === 'USD' || prefCurrency === 'INR') {
    patch.currency = prefCurrency;
  }

  if (typeof effectiveProfile?.preferences?.exportIncludeTotals === 'boolean') {
    patch.exportIncludeTotals = effectiveProfile.preferences.exportIncludeTotals;
  }

  const prefTheme = String(effectiveProfile?.preferences?.theme || '').toLowerCase();
  if (prefTheme === 'light' || prefTheme === 'dark') {
    applyTheme(prefTheme, true);
  }

  updateState(patch);
  return { user, profile: effectiveProfile, role, assignedMalls, isPlatformAdmin };
}

export async function refreshMyAccess() {
  if (!MallState.user) return null;
  return syncUserContext(MallState.user);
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

    let session = data?.session || null;
    if (session) {
      const expiresAtMs = Number(session.expires_at || 0) * 1000;
      const needsRefresh = !session.access_token || (expiresAtMs > 0 && expiresAtMs <= Date.now() + 15000);
      if (needsRefresh) {
        const refreshed = await withTimeout(
          client.auth.refreshSession(),
          SESSION_CHECK_TIMEOUT_MS,
          'Session refresh'
        );
        if (refreshed.error || !refreshed.data?.session?.access_token) {
          await client.auth.signOut({ scope: 'local' }).catch(() => {});
          return { session: null, user: null, error: null };
        }
        session = refreshed.data.session;
      }
    }

    return {
      session,
      user: session?.access_token ? session.user || null : null,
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

    if (event === 'SIGNED_OUT' || (event === 'INITIAL_SESSION' && !session?.access_token)) {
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

export function isValidEmail(email) {
  return /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(String(email || '').trim());
}

export function validatePasswordStrength(password) {
  const pw = String(password || '');
  if (pw.length < 8) {
    return 'Password must be at least 8 characters long.';
  }
  if (!/[A-Za-z]/.test(pw) || !/[0-9]/.test(pw)) {
    return 'Password must include at least one letter and one number.';
  }
  return '';
}

export async function signUp({ fullName, email, password, confirmPassword } = {}) {
  const client = requireSupabase();
  const cleanName = String(fullName || '').trim();
  const cleanEmail = String(email || '').trim().toLowerCase();
  const cleanPassword = String(password || '');
  const cleanConfirm = String(confirmPassword ?? cleanPassword);

  if (cleanName.length < 2) {
    throw new Error('Please enter your full name (at least 2 characters).');
  }
  if (!isValidEmail(cleanEmail)) {
    throw new Error('Please enter a valid work email address.');
  }
  const pwErr = validatePasswordStrength(cleanPassword);
  if (pwErr) {
    throw new Error(pwErr);
  }
  if (cleanPassword !== cleanConfirm) {
    throw new Error('Passwords do not match. Please re-enter the same password.');
  }

  const emailRedirectTo =
    typeof window !== 'undefined' ? `${window.location.origin}/login?confirmed=1` : undefined;

  // Never include any role claim in client-supplied metadata; server trigger forces role = 'Staff'.
  const { data, error } = await withTimeout(
    client.auth.signUp({
      email: cleanEmail,
      password: cleanPassword,
      options: {
        data: { full_name: cleanName },
        emailRedirectTo,
      },
    }),
    SUPABASE_TIMEOUT_MS,
    'Create account'
  );

  // Never keep an unconfirmed session signed in locally right after signup.
  if (data?.session) {
    await client.auth.signOut({ scope: 'local' }).catch(() => {});
    updateState({ ...clearSessionCollections(), authReady: true, error: null });
  }

  if (error) {
    const raw = String(error.message || '').toLowerCase();
    // Prevent user-enumeration when email is already registered while surfacing rate-limits / signup-disabled cleanly
    if (raw.includes('user already registered')) {
      return {
        requiresConfirmation: true,
        message: 'Check your email to confirm your account.',
      };
    }
    throw new Error(formatSupabaseError(error, 'sign up'));
  }

  return {
    requiresConfirmation: true,
    user: data?.user || null,
    message: 'Check your email to confirm your account.',
  };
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
  const cleanEmail = String(email || '').trim().toLowerCase();
  if (!isValidEmail(cleanEmail)) {
    throw new Error('Please enter a valid work email address to receive a reset link.');
  }

  const redirectTo =
    typeof window !== 'undefined' ? `${window.location.origin}/login?mode=recovery` : undefined;

  const { error } = await withTimeout(
    client.auth.resetPasswordForEmail(cleanEmail, { redirectTo }),
    SUPABASE_TIMEOUT_MS,
    'Password reset request'
  );

  if (error) {
    const formatted = formatSupabaseError(error, 'password reset request');
    const lower = String(error.message || '').toLowerCase();
    // Never leak whether an email address exists, except for rate-limits / network / timeouts / config
    if (
      error.status === 429 ||
      error.isTimeout ||
      lower.includes('rate limit') ||
      lower.includes('too many') ||
      lower.includes('only request this after') ||
      lower.includes('failed to fetch') ||
      lower.includes('network')
    ) {
      throw new Error(formatted);
    }
  }
  return {
    message: 'If this email exists, we sent a link.',
  };
}

export async function updatePassword(newPassword) {
  const client = requireSupabase();
  const pw = String(newPassword || '');
  const pwErr = validatePasswordStrength(pw);
  if (pwErr) {
    throw new Error(pwErr);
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
