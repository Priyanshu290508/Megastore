/**
 * MEGASTORE — Authentication View (/login)
 * Supports Email/Password Sign In, Forgot/Reset Password, and Password Recovery.
 * Displays plain-language configuration, timeout, network, and Auth errors cleanly.
 */

import { MallState } from '../core/state.js';
import { navigate } from '../core/router.js';
import { toggleTheme } from '../core/theme.js';
import { escapeHTML } from '../utils/formatters.js';
import { ToastProvider } from '../utils/toast.js';
import { withButtonFeedback } from '../utils/buttonFeedback.js';
import { attachMagneticButtons } from '../utils/motion.js';
import { renderButton } from '../components/button.js';
import { resetPassword, signIn, updatePassword } from '../services/auth.js';
import { getSupabaseConfigError, isSupabaseConfigured } from '../services/supabaseClient.js';

function getSafeNextPath(query = {}) {
  const raw = String(query?.next || '').trim();
  if (!raw || !raw.startsWith('/') || raw.startsWith('//') || raw.startsWith('/login')) {
    return '/dashboard';
  }
  return raw;
}

export function renderLoginView(rootEl, query = {}) {
  if (!rootEl) return;

  const isRecovery =
    query?.mode === 'recovery' ||
    String(window.location.hash || '').includes('type=recovery');
  let mode = isRecovery ? 'recovery' : (query?.mode === 'reset' ? 'reset' : 'signin');
  let showPassword = false;

  const configError = getSupabaseConfigError();
  const initialBannerError = configError || MallState.error || '';
  const nextTarget = getSafeNextPath(query);

  function render() {
    const titleMap = {
      signin: 'Sign In to Megastore',
      reset: 'Reset Your Password',
      recovery: 'Set a New Password',
    };
    const subtitleMap = {
      signin: 'Sign in with your Supabase workspace account to access mall operations.',
      reset: 'Enter your work email and we will send a password recovery link.',
      recovery: 'Choose a new password (at least 8 characters) for your Megastore account.',
    };

    rootEl.innerHTML = `
      <div style="min-height:100dvh;display:flex;flex-direction:column;justify-content:center;align-items:center;padding:24px;background:var(--bg);">
        <div class="ms-card p1-stack" style="width:min(460px,100%);padding:32px;">
          <div style="display:flex;align-items:center;justify-content:space-between;gap:12px;">
            <a href="/" data-route class="ms-logo-wrap ms-logo-wrap--auto" style="height:44px;" title="Megastore Home">
              <img src="/brand/logo.png" alt="Megastore" class="ms-logo-img ms-logo-img--light">
              <img src="/brand/logo-dark.png" alt="Megastore" class="ms-logo-img ms-logo-img--dark">
            </a>
            ${renderButton({
              id: 'loginThemeToggleBtn',
              label: MallState.theme === 'dark' ? 'Light' : 'Dark',
              variant: 'outline',
              size: 'sm',
              arrow: false,
            })}
          </div>

          <div>
            <span class="type-kicker">Supabase Authentication</span>
            <h1 style="font-size:1.75rem;text-transform:uppercase;margin-top:6px;">${titleMap[mode]}</h1>
            <p style="font-size:0.875rem;color:var(--muted);margin-top:6px;">${subtitleMap[mode]}</p>
          </div>

          <div
            id="loginAlertBox"
            class="ms-error-banner"
            role="alert"
            style="${initialBannerError ? '' : 'display:none;'}"
          >
            <div style="display:flex;flex-direction:column;gap:4px;">
              <strong style="font-size:0.75rem;text-transform:uppercase;letter-spacing:0.06em;">Notice</strong>
              <span id="loginAlertText" style="font-size:0.85rem;font-weight:500;">${escapeHTML(initialBannerError)}</span>
            </div>
          </div>

          <div
            id="loginSuccessBox"
            class="ms-card"
            role="status"
            style="display:none;padding:12px 14px;border-color:var(--status-healthy);background:color-mix(in srgb, var(--status-healthy) 10%, transparent);"
          >
            <span id="loginSuccessText" style="font-size:0.85rem;font-weight:600;"></span>
          </div>

          ${mode === 'signin' ? `
            <form id="loginForm" class="p1-stack" novalidate>
              <div>
                <label for="loginEmail" style="display:block;font-size:0.8rem;font-weight:700;margin-bottom:6px;">Work Email</label>
                <input id="loginEmail" type="email" class="ms-input" placeholder="operator@megastore.app" autocomplete="email" required>
              </div>
              <div>
                <div style="display:flex;align-items:center;justify-content:space-between;margin-bottom:6px;">
                  <label for="loginPassword" style="font-size:0.8rem;font-weight:700;">Password</label>
                  <button type="button" id="togglePasswordBtn" class="ms-btn ms-btn--ghost ms-btn--sm" style="padding:2px 8px;font-size:0.74rem;">
                    ${showPassword ? 'Hide' : 'Show'}
                  </button>
                </div>
                <input id="loginPassword" type="${showPassword ? 'text' : 'password'}" class="ms-input" placeholder="Enter your password" autocomplete="current-password" required>
              </div>
              ${renderButton({
                id: 'loginSubmitBtn',
                type: 'submit',
                label: 'Sign In',
                variant: 'orange',
                magnetic: true,
                disabled: !isSupabaseConfigured(),
              })}
              <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap;padding-top:4px;">
                <button type="button" id="goResetModeBtn" class="ms-btn ms-btn--ghost ms-btn--sm" style="padding-inline:0;">
                  Forgot password?
                </button>
                ${renderButton({ id: 'loginBackHomeBtn', label: 'Back to Home', variant: 'outline', size: 'sm', arrow: false })}
              </div>
            </form>
          ` : mode === 'reset' ? `
            <form id="resetPasswordForm" class="p1-stack" novalidate>
              <div>
                <label for="resetEmail" style="display:block;font-size:0.8rem;font-weight:700;margin-bottom:6px;">Registered Work Email</label>
                <input id="resetEmail" type="email" class="ms-input" placeholder="operator@megastore.app" autocomplete="email" required>
              </div>
              ${renderButton({
                id: 'resetSubmitBtn',
                type: 'submit',
                label: 'Send Reset Link',
                variant: 'orange',
                magnetic: true,
                disabled: !isSupabaseConfigured(),
              })}
              <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;">
                <button type="button" id="backToSignInBtn" class="ms-btn ms-btn--outline ms-btn--sm">Back to Sign In</button>
              </div>
            </form>
          ` : `
            <form id="updatePasswordForm" class="p1-stack" novalidate>
              <div>
                <label for="newPasswordInput" style="display:block;font-size:0.8rem;font-weight:700;margin-bottom:6px;">New Password</label>
                <input id="newPasswordInput" type="password" class="ms-input" placeholder="Minimum 8 characters" autocomplete="new-password" minlength="8" required>
              </div>
              <div>
                <label for="confirmPasswordInput" style="display:block;font-size:0.8rem;font-weight:700;margin-bottom:6px;">Confirm New Password</label>
                <input id="confirmPasswordInput" type="password" class="ms-input" placeholder="Re-enter new password" autocomplete="new-password" minlength="8" required>
              </div>
              ${renderButton({
                id: 'updatePwSubmitBtn',
                type: 'submit',
                label: 'Update Password & Continue',
                variant: 'orange',
                magnetic: true,
                disabled: !isSupabaseConfigured(),
              })}
              <button type="button" id="backToSignInBtn" class="ms-btn ms-btn--outline ms-btn--sm">Back to Sign In</button>
            </form>
          `}
        </div>
      </div>
    `;

    attachMagneticButtons(rootEl);

    const showAlert = (msg) => {
      const box = rootEl.querySelector('#loginAlertBox');
      const txt = rootEl.querySelector('#loginAlertText');
      const okBox = rootEl.querySelector('#loginSuccessBox');
      if (okBox) okBox.style.display = 'none';
      if (txt) txt.textContent = msg;
      if (box) box.style.display = msg ? 'flex' : 'none';
    };

    const showSuccess = (msg) => {
      const box = rootEl.querySelector('#loginSuccessBox');
      const txt = rootEl.querySelector('#loginSuccessText');
      const errBox = rootEl.querySelector('#loginAlertBox');
      if (errBox) errBox.style.display = 'none';
      if (txt) txt.textContent = msg;
      if (box) box.style.display = msg ? 'block' : 'none';
    };

    rootEl.querySelector('#loginThemeToggleBtn')?.addEventListener('click', () => {
      toggleTheme();
      render();
    });

    rootEl.querySelector('#loginBackHomeBtn')?.addEventListener('click', () => navigate('/'));

    rootEl.querySelector('#togglePasswordBtn')?.addEventListener('click', () => {
      showPassword = !showPassword;
      const pwInput = rootEl.querySelector('#loginPassword');
      const toggleBtn = rootEl.querySelector('#togglePasswordBtn');
      if (pwInput) pwInput.type = showPassword ? 'text' : 'password';
      if (toggleBtn) toggleBtn.textContent = showPassword ? 'Hide' : 'Show';
    });

    rootEl.querySelector('#goResetModeBtn')?.addEventListener('click', () => {
      mode = 'reset';
      render();
    });

    rootEl.querySelector('#backToSignInBtn')?.addEventListener('click', () => {
      mode = 'signin';
      render();
    });

    rootEl.querySelector('#loginForm')?.addEventListener('submit', (e) => {
      e.preventDefault();
      const email = rootEl.querySelector('#loginEmail')?.value || '';
      const password = rootEl.querySelector('#loginPassword')?.value || '';
      const btn = rootEl.querySelector('#loginSubmitBtn');

      showAlert('');
      withButtonFeedback(btn, async () => {
        try {
          const ctx = await signIn(email, password);
          ToastProvider.success(`Signed in as ${ctx?.profile?.display_name || email} (${ctx?.role || 'Staff'})`);
          await navigate(nextTarget, { replace: true, wipe: true });
        } catch (err) {
          const msg = err?.message || 'Unable to sign in.';
          showAlert(msg);
          throw err;
        }
      }, { loadingText: 'Signing in...', successText: 'Signed in', errorText: 'Try again' });
    });

    rootEl.querySelector('#resetPasswordForm')?.addEventListener('submit', (e) => {
      e.preventDefault();
      const email = rootEl.querySelector('#resetEmail')?.value || '';
      const btn = rootEl.querySelector('#resetSubmitBtn');

      showAlert('');
      withButtonFeedback(btn, async () => {
        try {
          await resetPassword(email);
          showSuccess('Password reset email sent. Check your inbox for the recovery link.');
          ToastProvider.success('Reset link sent');
        } catch (err) {
          showAlert(err?.message || 'Unable to send reset email.');
          throw err;
        }
      }, { loadingText: 'Sending...', successText: 'Sent' });
    });

    rootEl.querySelector('#updatePasswordForm')?.addEventListener('submit', (e) => {
      e.preventDefault();
      const pw1 = rootEl.querySelector('#newPasswordInput')?.value || '';
      const pw2 = rootEl.querySelector('#confirmPasswordInput')?.value || '';
      const btn = rootEl.querySelector('#updatePwSubmitBtn');

      if (pw1 !== pw2) {
        showAlert('Passwords do not match. Please enter the same password twice.');
        return;
      }

      showAlert('');
      withButtonFeedback(btn, async () => {
        try {
          await updatePassword(pw1);
          ToastProvider.success('Password updated successfully');
          await navigate('/dashboard', { replace: true, wipe: true });
        } catch (err) {
          showAlert(err?.message || 'Unable to update password.');
          throw err;
        }
      }, { loadingText: 'Updating...', successText: 'Updated' });
    });
  }

  render();
}
