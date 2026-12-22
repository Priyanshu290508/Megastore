/**
 * MEGASTORE — Hardened Supabase Client, Request Timeouts & Plain-Language Errors
 * Uses only VITE_SUPABASE_URL and VITE_SUPABASE_ANON_KEY from Vite's import.meta.env.
 */

import { createClient } from '@supabase/supabase-js';

export const SUPABASE_TIMEOUT_MS = 10000;

function cleanEnvValue(value) {
  const trimmed = String(value || '').trim();
  if (
    (trimmed.startsWith('"') && trimmed.endsWith('"')) ||
    (trimmed.startsWith("'") && trimmed.endsWith("'"))
  ) {
    return trimmed.slice(1, -1).trim();
  }
  return trimmed;
}

export function normalizeSupabaseUrl(rawUrl) {
  return cleanEnvValue(rawUrl).replace(/\/+$/, '');
}

const IS_DEV_MODE = Boolean(
  typeof import.meta !== 'undefined' && import.meta.env && import.meta.env.DEV
);

const RAW_VITE_SUPABASE_URL =
  typeof import.meta !== 'undefined' && import.meta.env
    ? import.meta.env.VITE_SUPABASE_URL
    : '';

const RAW_VITE_SUPABASE_ANON_KEY =
  typeof import.meta !== 'undefined' && import.meta.env
    ? import.meta.env.VITE_SUPABASE_ANON_KEY
    : '';

export const SUPABASE_URL = normalizeSupabaseUrl(RAW_VITE_SUPABASE_URL);
const SUPABASE_ANON_KEY = cleanEnvValue(RAW_VITE_SUPABASE_ANON_KEY);

function isForbiddenSecretKey(keyValue) {
  const val = String(keyValue || '').trim();
  if (!val) return false;
  if (/^sb_secret_/i.test(val)) return true;
  if (val.split('.').length === 3) {
    try {
      const b64 = val.split('.')[1].replace(/-/g, '+').replace(/_/g, '/');
      if (typeof atob === 'function') {
        const claims = JSON.parse(atob(b64));
        if (claims?.role === 'service_role') return true;
      }
    } catch {
      // Non-JWT keys (e.g. sb_publishable_...) are allowed
    }
  }
  return false;
}

export function getMissingSupabaseEnvNames() {
  const missing = [];
  if (!SUPABASE_URL) missing.push('VITE_SUPABASE_URL');
  if (!SUPABASE_ANON_KEY) missing.push('VITE_SUPABASE_ANON_KEY');
  return missing;
}

export function getSupabaseDevDiagnostic() {
  if (!IS_DEV_MODE) return '';
  const missing = getMissingSupabaseEnvNames();
  if (missing.length > 0) {
    return `[DEV] Missing env variable(s): ${missing.join(', ')}. Ensure root .env (UTF-8, no quotes/spaces) defines them and restart Vite.`;
  }
  if (!/^https:\/\/[a-z0-9-]+\.supabase\.(co|in|net)$/i.test(SUPABASE_URL) && !/^https?:\/\//i.test(SUPABASE_URL)) {
    return '[DEV] Invalid VITE_SUPABASE_URL format (expected https://<project-ref>.supabase.co).';
  }
  if (isForbiddenSecretKey(SUPABASE_ANON_KEY)) {
    return '[DEV] Forbidden secret/service_role key detected in VITE_SUPABASE_ANON_KEY. Replace with the publishable (anon) key immediately.';
  }
  return '';
}

function validateConfig() {
  if (!SUPABASE_URL && !SUPABASE_ANON_KEY) {
    return 'Missing VITE_SUPABASE_URL and VITE_SUPABASE_ANON_KEY in .env. Add them and restart Vite.';
  }
  if (!SUPABASE_URL) {
    return 'Missing VITE_SUPABASE_URL in .env. Add your Supabase Project URL and restart Vite.';
  }
  if (!/^https:\/\/[a-z0-9-]+\.supabase\.(co|in|net)$/i.test(SUPABASE_URL) && !/^https?:\/\//i.test(SUPABASE_URL)) {
    return 'VITE_SUPABASE_URL in .env is not a valid https:// URL.';
  }
  if (!SUPABASE_ANON_KEY) {
    return 'Missing VITE_SUPABASE_ANON_KEY in .env. Add your publishable (anon) key and restart Vite.';
  }
  if (isForbiddenSecretKey(SUPABASE_ANON_KEY)) {
    return 'Forbidden service_role/secret key in VITE_SUPABASE_ANON_KEY. Use only the publishable (anon) key.';
  }
  return '';
}

const CONFIG_ERROR = validateConfig();
if (IS_DEV_MODE && CONFIG_ERROR && typeof console !== 'undefined') {
  console.warn(getSupabaseDevDiagnostic() || `[DEV] ${CONFIG_ERROR}`);
}

/**
 * Wraps fetch with an AbortController timeout so requests fail cleanly instead of hanging.
 */
export function createTimedFetch(timeoutMs = SUPABASE_TIMEOUT_MS, baseFetch = globalThis.fetch) {
  return async (input, init = {}) => {
    if (typeof baseFetch !== 'function') {
      throw new Error('Browser fetch API is unavailable in this environment.');
    }

    const controller = new AbortController();
    let timedOut = false;
    const upstreamSignal = init?.signal;

    const onUpstreamAbort = () => controller.abort(upstreamSignal?.reason);
    if (upstreamSignal) {
      if (upstreamSignal.aborted) {
        controller.abort(upstreamSignal.reason);
      } else {
        upstreamSignal.addEventListener('abort', onUpstreamAbort, { once: true });
      }
    }

    const timerId = setTimeout(() => {
      timedOut = true;
      controller.abort(new Error(`Request timed out after ${Math.round(timeoutMs / 1000)} seconds`));
    }, timeoutMs);

    try {
      return await baseFetch(input, { ...init, signal: controller.signal });
    } catch (err) {
      if (timedOut || controller.signal.aborted && timedOut) {
        const timeoutErr = new Error(
          `Supabase did not respond within ${Math.round(timeoutMs / 1000)} seconds. Check your internet connection or verify that the project is active.`
        );
        timeoutErr.name = 'TimeoutError';
        timeoutErr.isTimeout = true;
        throw timeoutErr;
      }
      throw err;
    } finally {
      clearTimeout(timerId);
      if (upstreamSignal) {
        upstreamSignal.removeEventListener('abort', onUpstreamAbort);
      }
    }
  };
}

export const supabase = CONFIG_ERROR
  ? null
  : createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
      auth: {
        persistSession: true,
        autoRefreshToken: true,
        detectSessionInUrl: true,
      },
      global: {
        fetch: createTimedFetch(SUPABASE_TIMEOUT_MS),
      },
    });

export function isSupabaseConfigured() {
  return Boolean(supabase && !CONFIG_ERROR);
}

export function getSupabaseConfigError() {
  return CONFIG_ERROR;
}

export function requireSupabase() {
  if (!supabase) {
    const err = new Error(CONFIG_ERROR || 'Supabase client is not configured.');
    err.code = 'CONFIG_MISSING';
    throw err;
  }
  return supabase;
}

/**
 * Ephemeral non-persisting client used strictly when an Admin triggers an invitation
 * email so the active Admin session in localStorage is never overwritten.
 */
export function createEphemeralAuthClient() {
  if (CONFIG_ERROR || !SUPABASE_URL || !SUPABASE_ANON_KEY) return null;
  return createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
    auth: {
      persistSession: false,
      autoRefreshToken: false,
      detectSessionInUrl: false,
      storageKey: 'megastore-ephemeral-invite',
    },
    global: {
      fetch: createTimedFetch(SUPABASE_TIMEOUT_MS),
    },
  });
}

/**
 * Races any promise against a hard timeout, always clearing the timer in finally.
 */
export async function withTimeout(promise, timeoutMs = SUPABASE_TIMEOUT_MS, label = 'Supabase request') {
  let timerId = null;
  try {
    return await Promise.race([
      promise,
      new Promise((_, reject) => {
        timerId = setTimeout(() => {
          const err = new Error(
            `${label} timed out after ${Math.round(timeoutMs / 1000)} seconds. Check your connection or Supabase project status.`
          );
          err.name = 'TimeoutError';
          err.isTimeout = true;
          reject(err);
        }, timeoutMs);
      }),
    ]);
  } finally {
    if (timerId !== null) clearTimeout(timerId);
  }
}

/**
 * Translates low-level Supabase/PostgREST/Auth errors into plain language.
 */
export function formatSupabaseError(error, context = 'Supabase request') {
  if (!error) return '';
  if (CONFIG_ERROR && error.code === 'CONFIG_MISSING') return CONFIG_ERROR;

  const raw = String(error.message || error.error_description || error.details || error || '').trim();
  const code = String(error.code || error.error_code || '').toUpperCase();
  const status = Number(error.status || 0);
  const lower = raw.toLowerCase();

  if (error.isTimeout || error.name === 'TimeoutError' || lower.includes('timed out')) {
    return `${context} timed out. Check your internet connection or verify that your Supabase project is running.`;
  }

  if (
    status === 429 ||
    code.includes('RATE_LIMIT') ||
    lower.includes('rate limit') ||
    lower.includes('too many requests') ||
    lower.includes('only request this after')
  ) {
    return 'Too many requests sent recently. Please wait a minute before trying again.';
  }

  if (lower.includes('signups not allowed') || lower.includes('signup is disabled') || code === 'SIGNUP_DISABLED') {
    return 'Self-service signups are currently disabled by your administrator. Ask an Admin to invite you.';
  }

  if (
    lower.includes('failed to fetch') ||
    lower.includes('networkerror') ||
    lower.includes('load failed') ||
    lower.includes('network request failed')
  ) {
    return `Could not reach Supabase for ${context}. Check your internet connection and VITE_SUPABASE_URL in .env.`;
  }

  if (lower.includes('invalid login credentials')) {
    return 'Incorrect email or password. Please check your credentials and try again.';
  }
  if (lower.includes('email not confirmed')) {
    return 'Please confirm your email address using the link sent to your inbox before signing in.';
  }
  if (lower.includes('user already registered')) {
    return 'Check your email to confirm your account.';
  }
  if (lower.includes('password should be at least')) {
    return 'Password must be at least 8 characters long and include both a letter and a number.';
  }
  if (lower.includes('auth session missing') || lower.includes('refresh token not found')) {
    return 'Your session has expired. Please sign in again.';
  }

  if (
    code === '42501' ||
    lower.includes('permission denied') ||
    lower.includes('row-level security') ||
    lower.includes('insufficient_privilege')
  ) {
    return `Access blocked for ${context} (42501). Your account role may not allow this action, or table grants/RLS policies from supabase/02_extensions_rls_rpcs.sql need to be applied.`;
  }

  if (
    code === 'PGRST205' ||
    code === '42P01' ||
    lower.includes('schema cache') ||
    lower.includes('does not exist')
  ) {
    return `Database table or function missing for ${context}. Run supabase/01_core_tables_v2.sql and supabase/02_extensions_rls_rpcs.sql in your Supabase SQL Editor.`;
  }

  return raw || `Unexpected error during ${context}.`;
}
