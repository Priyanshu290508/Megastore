/**
 * MEGASTORE — Authentication View (/login & /signup)
 * Supports Email/Password Sign In, Sign Up (Staff default, email confirmation required),
 * Forgot/Reset Password (non-enumerating), and Password Recovery.
 */

import { MallState } from '../core/state.js';
import { navigate } from '../core/router.js';
import { renderBreadcrumbs } from '../core/breadcrumbs.js';
import { toggleTheme } from '../core/theme.js';
import { escapeHTML } from '../utils/formatters.js';
import { ToastProvider } from '../utils/toast.js';
import { withButtonFeedback } from '../utils/buttonFeedback.js';
import { attachMagneticButtons } from '../utils/motion.js';
import { renderButton } from '../components/button.js';
import {
  isValidEmail,
  resetPassword,
  signIn,
  signUp,
  updatePassword,
  validatePasswordStrength,
} from '../services/auth.js';
import {
  getSupabaseConfigError,
  getSupabaseDevDiagnostic,
  isSupabaseConfigured,
} from '../services/supabaseClient.js';

function getSafeNextPath(query = {}) {
  const raw = String(query?.next || '').trim();
  if (!raw || !raw.startsWith('/') || raw.startsWith('//') || raw.startsWith('/login') || raw.startsWith('/signup')) {
    return '/dashboard';
  }
  return raw;
}

export function renderLoginView(rootEl, query = {}, { initialMode = '' } = {}) {
  if (!rootEl) return;

  const isRecovery =
    query?.mode === 'recovery' ||
    String(window.location.hash || '').includes('type=recovery');

  let mode = isRecovery
    ? 'recovery'
    : (initialMode || (query?.mode === 'signup' ? 'signup' : (query?.mode === 'reset' ? 'reset' : 'signin')));

  let showPassword = false;
  let showSignupPw = false;
  let showSignupConfirmPw = false;

  const hashParams =
    typeof window !== 'undefined'
      ? new URLSearchParams(String(window.location.hash || '').replace(/^#/, ''))
      : null;
  const hashAuthErr = hashParams?.get('error_description') || query?.error_description || '';

  const configError = getSupabaseConfigError();
  const devEnvDiag = getSupabaseDevDiagnostic();
  const initialBannerError = configError || MallState.error || hashAuthErr || '';
  const initialConfirmedSuccess =
    query?.confirmed === '1'
      ? 'Email confirmed! You can now sign in with your work email and password.'
      : '';
  const nextTarget = getSafeNextPath(query);

  function render() {
    const kickerMap = {
      signin: 'Supabase Authentication',
      signup: 'New Account Registration',
      reset: 'Account Recovery',
      recovery: 'Password Recovery',
    };
    const titleMap = {
      signin: 'Sign In to Megastore',
      signup: 'Create Megastore Account',
      reset: 'Reset Your Password',
      recovery: 'Set a New Password',
    };
    const subtitleMap = {
      signin: 'Sign in with your Supabase workspace account to access mall operations.',
      signup: 'Register with your work email. Every new account begins as Staff until verified and promoted by an Admin.',
      reset: 'Enter your work email to receive a password recovery link.',
      recovery: 'Choose a new password (at least 8 characters with a letter and number).',
    };

    rootEl.innerHTML = `
      <div style="min-height:100dvh;display:flex;flex-direction:column;justify-content:center;align-items:center;padding:24px;background:var(--bg);">
        <div style="width:min(480px,100%);">
          ${mode === 'signup' ? '<div id="signupBreadcrumbMount" style="margin-bottom:12px;"></div>' : ''}
          <div class="ms-card p1-stack" style="width:100%;padding:32px;">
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
              <span class="type-kicker">${kickerMap[mode]}</span>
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
                ${devEnvDiag ? `<span id="loginDevEnvHint" style="font-size:0.76rem;color:var(--muted);">${escapeHTML(devEnvDiag)}</span>` : ''}
              </div>
            </div>

            <div
              id="loginSuccessBox"
              class="ms-card"
              role="status"
              style="${initialConfirmedSuccess ? '' : 'display:none;'}padding:12px 14px;border-color:var(--status-healthy);background:color-mix(in srgb, var(--status-healthy) 10%, transparent);"
            >
              <span id="loginSuccessText" style="font-size:0.85rem;font-weight:600;">${escapeHTML(initialConfirmedSuccess)}</span>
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
                <div style="border-top:1px solid var(--border);padding-top:14px;display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap;">
                  <span style="font-size:0.82rem;color:var(--muted);">Need a workspace login?</span>
                  <a href="/signup" id="goCreateAccountLink" data-route class="ms-btn ms-btn--ghost ms-btn--sm" style="padding-inline:4px;color:var(--brand-accent-text);font-weight:800;">
                    Create account
                  </a>
                </div>
              </form>
            ` : mode === 'signup' ? `
              <form id="signupForm" class="p1-stack" novalidate>
                <div>
                  <label for="signupFullName" style="display:block;font-size:0.8rem;font-weight:700;margin-bottom:6px;">Full Name *</label>
                  <input id="signupFullName" type="text" class="ms-input" placeholder="e.g. Priya Verma" autocomplete="name" required>
                  <div class="ms-field-error" id="signupNameErr"></div>
                </div>
                <div>
                  <label for="signupEmail" style="display:block;font-size:0.8rem;font-weight:700;margin-bottom:6px;">Work Email *</label>
                  <input id="signupEmail" type="email" class="ms-input" placeholder="name@megastore.app" autocomplete="email" required>
                  <div class="ms-field-error" id="signupEmailErr"></div>
                </div>
                <div>
                  <div style="display:flex;align-items:center;justify-content:space-between;margin-bottom:6px;">
                    <label for="signupPassword" style="font-size:0.8rem;font-weight:700;">Password *</label>
                    <button type="button" id="toggleSignupPwBtn" class="ms-btn ms-btn--ghost ms-btn--sm" style="padding:2px 8px;font-size:0.74rem;">
                      ${showSignupPw ? 'Hide' : 'Show'}
                    </button>
                  </div>
                  <input id="signupPassword" type="${showSignupPw ? 'text' : 'password'}" class="ms-input" placeholder="Min 8 chars, include letter &amp; number" autocomplete="new-password" minlength="8" required>
                  <div class="ms-field-error" id="signupPasswordErr"></div>
                </div>
                <div>
                  <div style="display:flex;align-items:center;justify-content:space-between;margin-bottom:6px;">
                    <label for="signupConfirmPassword" style="font-size:0.8rem;font-weight:700;">Confirm Password *</label>
                    <button type="button" id="toggleSignupConfirmBtn" class="ms-btn ms-btn--ghost ms-btn--sm" style="padding:2px 8px;font-size:0.74rem;">
                      ${showSignupConfirmPw ? 'Hide' : 'Show'}
                    </button>
                  </div>
                  <input id="signupConfirmPassword" type="${showSignupConfirmPw ? 'text' : 'password'}" class="ms-input" placeholder="Re-enter your password" autocomplete="new-password" minlength="8" required>
                  <div class="ms-field-error" id="signupConfirmErr"></div>
                </div>
                ${renderButton({
                  id: 'signupSubmitBtn',
                  type: 'submit',
                  label: 'Create Account',
                  variant: 'orange',
                  magnetic: true,
                  disabled: !isSupabaseConfigured(),
                })}
                <div style="border-top:1px solid var(--border);padding-top:14px;display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap;">
                  <a href="/login" id="backToSignInLink" data-route class="ms-btn ms-btn--outline ms-btn--sm">
                    Back to sign in
                  </a>
                  ${renderButton({ id: 'loginBackHomeBtn', label: 'Back to Home', variant: 'ghost', size: 'sm', arrow: false })}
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
                  <button type="button" id="backToSignInBtn" class="ms-btn ms-btn--outline ms-btn--sm">Back to sign in</button>
                </div>
              </form>
            ` : `
              <form id="updatePasswordForm" class="p1-stack" novalidate>
                <div>
                  <label for="newPasswordInput" style="display:block;font-size:0.8rem;font-weight:700;margin-bottom:6px;">New Password</label>
                  <input id="newPasswordInput" type="password" class="ms-input" placeholder="Minimum 8 characters (letter + number)" autocomplete="new-password" minlength="8" required>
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
                <button type="button" id="backToSignInBtn" class="ms-btn ms-btn--outline ms-btn--sm">Back to sign in</button>
              </form>
            `}
          </div>
        </div>
      </div>
    `;

    if (mode === 'signup') {
      renderBreadcrumbs(rootEl.querySelector('#signupBreadcrumbMount'), {
        ...MallState,
        route: { ...(MallState.route || {}), view: 'signup' },
      });
    }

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

    rootEl.querySelector('#toggleSignupPwBtn')?.addEventListener('click', () => {
      showSignupPw = !showSignupPw;
      const pwInput = rootEl.querySelector('#signupPassword');
      const toggleBtn = rootEl.querySelector('#toggleSignupPwBtn');
      if (pwInput) pwInput.type = showSignupPw ? 'text' : 'password';
      if (toggleBtn) toggleBtn.textContent = showSignupPw ? 'Hide' : 'Show';
    });

    rootEl.querySelector('#toggleSignupConfirmBtn')?.addEventListener('click', () => {
      showSignupConfirmPw = !showSignupConfirmPw;
      const pwInput = rootEl.querySelector('#signupConfirmPassword');
      const toggleBtn = rootEl.querySelector('#toggleSignupConfirmBtn');
      if (pwInput) pwInput.type = showSignupConfirmPw ? 'text' : 'password';
      if (toggleBtn) toggleBtn.textContent = showSignupConfirmPw ? 'Hide' : 'Show';
    });

    rootEl.querySelector('#goResetModeBtn')?.addEventListener('click', () => {
      mode = 'reset';
      render();
    });

    rootEl.querySelector('#backToSignInBtn')?.addEventListener('click', () => {
      if (MallState.route?.view === 'signup') {
        navigate('/login');
        return;
      }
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

    rootEl.querySelector('#signupForm')?.addEventListener('submit', (e) => {
      e.preventDefault();
      const fullName = rootEl.querySelector('#signupFullName')?.value.trim() || '';
      const email = rootEl.querySelector('#signupEmail')?.value.trim() || '';
      const password = rootEl.querySelector('#signupPassword')?.value || '';
      const confirmPassword = rootEl.querySelector('#signupConfirmPassword')?.value || '';
      const btn = rootEl.querySelector('#signupSubmitBtn');

      const nameErr = rootEl.querySelector('#signupNameErr');
      const emailErr = rootEl.querySelector('#signupEmailErr');
      const pwErrEl = rootEl.querySelector('#signupPasswordErr');
      const confErrEl = rootEl.querySelector('#signupConfirmErr');

      let valid = true;
      if (nameErr) nameErr.textContent = '';
      if (emailErr) emailErr.textContent = '';
      if (pwErrEl) pwErrEl.textContent = '';
      if (confErrEl) confErrEl.textContent = '';
      showAlert('');

      if (fullName.length < 2) {
        if (nameErr) nameErr.textContent = 'Enter your full name (at least 2 characters).';
        valid = false;
      }
      if (!isValidEmail(email)) {
        if (emailErr) emailErr.textContent = 'Enter a valid work email address.';
        valid = false;
      }
      const pwMsg = validatePasswordStrength(password);
      if (pwMsg) {
        if (pwErrEl) pwErrEl.textContent = pwMsg;
        valid = false;
      }
      if (!confirmPassword || password !== confirmPassword) {
        if (confErrEl) confErrEl.textContent = 'Passwords do not match.';
        valid = false;
      }
      if (!valid) {
        showAlert('Please correct the highlighted fields above.');
        return;
      }

      withButtonFeedback(btn, async () => {
        try {
          const res = await signUp({ fullName, email, password, confirmPassword });
          rootEl.querySelector('#signupForm')?.reset();
          showSuccess(res?.message || 'Check your email to confirm your account.');
          ToastProvider.success('Account created — check your email to confirm');
        } catch (err) {
          showAlert(err?.message || 'Unable to create your account.');
          throw err;
        }
      }, { loadingText: 'Creating...', successText: 'Check Email', errorText: 'Try again' });
    });

    rootEl.querySelector('#resetPasswordForm')?.addEventListener('submit', (e) => {
      e.preventDefault();
      const email = rootEl.querySelector('#resetEmail')?.value || '';
      const btn = rootEl.querySelector('#resetSubmitBtn');

      showAlert('');
      withButtonFeedback(btn, async () => {
        try {
          const res = await resetPassword(email);
          showSuccess(res?.message || 'If this email exists, we sent a link.');
          ToastProvider.info('If this email exists, we sent a link.');
        } catch (err) {
          showAlert(err?.message || 'Unable to process reset request.');
          throw err;
        }
      }, { loadingText: 'Sending...', successText: 'Sent' });
    });

    rootEl.querySelector('#updatePasswordForm')?.addEventListener('submit', (e) => {
      e.preventDefault();
      const pw1 = rootEl.querySelector('#newPasswordInput')?.value || '';
      const pw2 = rootEl.querySelector('#confirmPasswordInput')?.value || '';
      const btn = rootEl.querySelector('#updatePwSubmitBtn');

      const pwErr = validatePasswordStrength(pw1);
      if (pwErr) {
        showAlert(pwErr);
        return;
      }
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
