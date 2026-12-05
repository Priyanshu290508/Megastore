/**
 * MEGASTORE — Phase 1 Design Tokens, Breadcrumbs & Shared Components Workbench
 * Note: `/` will become the full editorial Landing Page in Phase 2,
 * and module views will be built in Phases 3-6.
 */

import { MallState, updateState } from '../core/state.js';
import { ROUTES, navigate } from '../core/router.js';
import { toggleTheme } from '../core/theme.js';
import { getRoleSummary, ROLES } from '../core/permissions.js';
import { escapeHTML } from '../utils/formatters.js';
import { ToastProvider } from '../utils/toast.js';
import { withButtonFeedback } from '../utils/buttonFeedback.js';
import { attachMagneticButtons } from '../utils/motion.js';
import { renderButton, renderStatusPill } from '../components/button.js';
import { openModal, openSettingsModal } from '../components/modal.js';
import { openDrawer } from '../components/drawer.js';
import { openCommandPalette } from '../components/commandPalette.js';
import { renderEmptyState, renderErrorState, renderLoadingSkeleton } from '../components/emptyErrorState.js';

const PALETTE_SWATCHES = [
  { token: '--cream', hex: '#F3EEE3', label: 'Warm Cream', text: '#111111', note: 'Light bg & dark-mode text' },
  { token: '--ink', hex: '#111111', label: 'Deep Ink', text: '#F3EEE3', note: 'Primary ink & dark surfaces' },
  { token: '--ink-surface', hex: '#191919', label: 'Charcoal Surface', text: '#F3EEE3', note: 'Extracted from logo-dark.png' },
  { token: '--orange', hex: '#D9541E', label: 'Brand Orange', text: '#111111', note: 'Buttons, highlights, active accents' },
  { token: '--orange-text', hex: '#A8401A', label: 'Orange Link Text', text: '#FAF7F0', note: 'Accessible small text on cream' },
];

export function renderPhase1LandingPreview(rootEl) {
  const isDark = MallState.theme === 'dark';

  rootEl.innerHTML = `
    <div style="min-height:100dvh;display:flex;flex-direction:column;">
      <header style="border-bottom:1px solid var(--border);background:var(--bg);position:sticky;top:0;z-index:20;">
        <div class="ms-container" style="display:flex;align-items:center;justify-content:space-between;gap:16px;padding-block:14px;flex-wrap:wrap;">
          <a href="/" data-route style="display:inline-flex;align-items:center;gap:12px;">
            <span class="ms-logo-wrap ms-logo-wrap--auto" style="height:44px;">
              <img src="/brand/logo.png" alt="Megastore logo" class="ms-logo-img ms-logo-img--light">
              <img src="/brand/logo-dark.png" alt="Megastore logo" class="ms-logo-img ms-logo-img--dark">
            </span>
            <div>
              <strong style="font-family:var(--font-display);font-weight:900;letter-spacing:0.04em;text-transform:uppercase;display:block;line-height:1;">Megastore</strong>
              <span style="font-size:0.72rem;color:var(--muted);">Phase 1 · Design System &amp; Shell</span>
            </div>
          </a>

          <div class="p1-row">
            <button type="button" id="p1CmdkBtn" class="ms-search-trigger" style="min-width:170px;">
              <span>Palette</span>
              <span class="ms-kbd">Ctrl K</span>
            </button>
            ${renderButton({ id: 'p1ThemeBtn', label: isDark ? 'Light Theme' : 'Dark Theme', variant: 'outline', size: 'sm', arrow: false })}
            ${renderButton({ id: 'p1LoginBtn', label: 'Sign In', variant: 'outline', size: 'sm', arrow: false })}
            ${renderButton({ id: 'p1OpenAppBtn', label: 'Inspect App Shell', variant: 'orange', size: 'sm', magnetic: true })}
          </div>
        </div>
      </header>

      <main class="ms-container" style="padding-block:48px 88px;flex:1;">
        <section class="p1-hero-banner">
          <div style="position:relative;z-index:2;max-width:960px;">
            <span class="ms-status ms-status--info" style="margin-bottom:16px;">Phase 1 Ready · Foundation &amp; Shared UI</span>
            <h1 class="type-hero" style="font-size:clamp(2.75rem, 8.5vw, 7.5rem);margin-bottom:18px;">
              DESIGN SYSTEM &amp; CORE SHELL.
            </h1>
            <p style="max-width:60ch;font-size:clamp(1rem,1.2vw,1.15rem);color:#DCD4C6;margin-bottom:28px;">
              Montserrat 800/900 headlines, Inter body typography, extracted brand tokens from your supplied logos, History API routing, dynamic accessible breadcrumbs, and shared UI overlays.
            </p>
            <div class="p1-row">
              ${renderButton({ id: 'p1HeroShellBtn', label: 'Open Operations Shell', variant: 'orange', size: 'lg', magnetic: true })}
              ${renderButton({ id: 'p1HeroModalBtn', label: 'Test Modal & Drawer', variant: 'outline', size: 'lg', extraClass: 'ms-btn-on-dark' })}
            </div>
          </div>
        </section>

        <div class="ms-slash-divider" aria-hidden="true" style="margin-block:32px;"></div>

        <!-- 1. Brand Swatches & Logo Pairing -->
        <section style="margin-bottom:48px;">
          <div style="display:flex;align-items:baseline;justify-content:space-between;gap:12px;margin-bottom:20px;flex-wrap:wrap;">
            <div>
              <span class="type-kicker">01 / Extracted Brand Palette</span>
              <h2 style="font-size:clamp(1.6rem,3vw,2.5rem);text-transform:uppercase;margin-top:6px;">Logo Marks &amp; Colour Tokens</h2>
            </div>
            <a href="/inventory" data-route class="ms-slash-link" style="color:var(--brand-accent-text);">Inspect Router &amp; Breadcrumbs &rarr;</a>
          </div>

          <div class="ms-grid-12" style="margin-bottom:24px;">
            <div class="ms-card p1-col-6" style="background:#F3EEE3;color:#111111;border-color:rgba(17,17,17,0.18);display:flex;align-items:center;justify-content:space-between;gap:16px;">
              <div>
                <span class="type-kicker" style="color:#A8401A;">Light Surface Asset</span>
                <h3 style="margin-top:6px;">brand/logo.png</h3>
                <p style="font-size:0.85rem;color:#575148;margin-top:4px;">Used unmodified on cream &amp; light surfaces.</p>
              </div>
              <img src="/brand/logo.png" alt="Megastore light logo" style="height:84px;width:auto;object-fit:contain;border-radius:8px;">
            </div>

            <div class="ms-card p1-col-6" style="background:#191919;color:#F3EEE3;border-color:rgba(243,238,227,0.2);display:flex;align-items:center;justify-content:space-between;gap:16px;">
              <div>
                <span class="type-kicker" style="color:#EE6C36;">Dark Surface Asset</span>
                <h3 style="margin-top:6px;">brand/logo-dark.png</h3>
                <p style="font-size:0.85rem;color:#B8B0A2;margin-top:4px;">Used unmodified on ink &amp; dark surfaces.</p>
              </div>
              <img src="/brand/logo-dark.png" alt="Megastore dark logo" style="height:84px;width:auto;object-fit:contain;border-radius:8px;">
            </div>
          </div>

          <div class="p1-swatch-grid">
            ${PALETTE_SWATCHES.map((s) => `
              <div class="p1-swatch">
                <div class="p1-swatch__chip" style="background:${s.hex};color:${s.text};">${s.hex}</div>
                <div class="p1-swatch__meta">
                  <strong style="display:block;">${escapeHTML(s.label)}</strong>
                  <code style="font-size:0.72rem;color:var(--brand-accent-text);">${escapeHTML(s.token)}</code>
                  <p style="font-size:0.76rem;color:var(--muted);margin-top:4px;">${escapeHTML(s.note)}</p>
                </div>
              </div>
            `).join('')}
          </div>
        </section>

        <!-- 2. Pill Buttons & Status Labels -->
        <section class="ms-grid-12" style="margin-bottom:48px;">
          <div class="ms-card p1-stack p1-col-7">
            <span class="type-kicker">02 / Interactive Controls</span>
            <h2 style="font-size:1.5rem;text-transform:uppercase;">Editorial Pill Buttons</h2>
            <p style="font-size:0.875rem;color:var(--muted);">
              Upward fill wipe, diagonal arrow shift, desktop magnetic pull, focus ring, disabled state, and loading feedback.
            </p>
            <div class="p1-row">
              ${renderButton({ id: 'p1BtnSolid', label: 'Solid Primary', variant: 'solid', magnetic: true })}
              ${renderButton({ id: 'p1BtnOrange', label: 'Orange Ink', variant: 'orange', magnetic: true })}
              ${renderButton({ id: 'p1BtnOutline', label: 'Outline Pill', variant: 'outline' })}
              ${renderButton({ id: 'p1BtnDisabled', label: 'Disabled', variant: 'solid', disabled: true })}
              ${renderButton({ id: 'p1BtnFeedback', label: 'Test Async Save', variant: 'orange', size: 'sm' })}
            </div>
          </div>

          <div class="ms-card p1-stack p1-col-5">
            <span class="type-kicker">03 / Distinct Status Labels</span>
            <h2 style="font-size:1.5rem;text-transform:uppercase;">Status Palette</h2>
            <p style="font-size:0.875rem;color:var(--muted);">
              Distinct from brand orange (#D9541E) and always paired with a clear text label.
            </p>
            <div class="p1-row">
              ${renderStatusPill('In Stock · Healthy', 'healthy')}
              ${renderStatusPill('Low Buffer', 'low')}
              ${renderStatusPill('Critical Stock-Out', 'critical')}
              ${renderStatusPill('PO Shipped', 'info')}
              ${renderStatusPill('Archived', 'neutral')}
            </div>
          </div>
        </section>

        <!-- 3. Overlays & State Patterns -->
        <section class="ms-card p1-stack">
          <span class="type-kicker">04 / Shared Overlays &amp; Feedback</span>
          <h2 style="font-size:1.5rem;text-transform:uppercase;">Modals, Drawers, Toasts &amp; States</h2>
          <div class="p1-row">
            ${renderButton({ id: 'p1OpenSettingsBtn', label: 'Settings Modal', variant: 'outline', size: 'sm' })}
            ${renderButton({ id: 'p1OpenDrawerBtn', label: 'Slide-Over Drawer', variant: 'outline', size: 'sm' })}
            ${renderButton({ id: 'p1ToastSuccessBtn', label: 'Success Toast', variant: 'ghost', size: 'sm', arrow: false })}
            ${renderButton({ id: 'p1ToastWarnBtn', label: 'Warning Toast', variant: 'ghost', size: 'sm', arrow: false })}
            ${renderButton({ id: 'p1ToastErrBtn', label: 'Error Toast', variant: 'ghost', size: 'sm', arrow: false })}
          </div>
          <div class="ms-grid-12" style="margin-top:8px;">
            <div class="p1-col-4">${renderLoadingSkeleton(3)}</div>
            <div class="p1-col-4">${renderEmptyState({ title: 'Empty State', message: 'Shown cleanly when a query returns zero rows.' })}</div>
            <div class="p1-col-4">${renderErrorState({ title: 'Error State', message: 'Shown with retry control when a request fails.', retryId: 'p1DemoRetryBtn' })}</div>
          </div>
        </section>
      </main>
    </div>
  `;

  // Style dark hero outline button legibly
  const heroModalBtn = rootEl.querySelector('#p1HeroModalBtn');
  if (heroModalBtn) {
    heroModalBtn.style.color = '#F3EEE3';
    heroModalBtn.style.borderColor = 'rgba(243,238,227,0.45)';
  }

  attachMagneticButtons(rootEl);

  rootEl.querySelector('#p1ThemeBtn')?.addEventListener('click', () => {
    const t = toggleTheme();
    ToastProvider.info(`Switched to ${t} theme`);
  });
  rootEl.querySelector('#p1CmdkBtn')?.addEventListener('click', openCommandPalette);
  rootEl.querySelector('#p1LoginBtn')?.addEventListener('click', () => navigate('/login'));
  rootEl.querySelector('#p1OpenAppBtn')?.addEventListener('click', () => navigate('/dashboard'));
  rootEl.querySelector('#p1HeroShellBtn')?.addEventListener('click', () => navigate('/dashboard'));

  rootEl.querySelector('#p1HeroModalBtn')?.addEventListener('click', () => {
    openModal({
      title: 'Megastore Modal System',
      bodyHtml: `<p style="font-size:0.9375rem;color:var(--muted);">Focus-trapped modal dialog supporting Escape, backdrop click, and focus restoration. Click below to preview a slide-over drawer.</p>`,
      footerHtml: renderButton({ id: 'modalToDrawerBtn', label: 'Open Drawer Instead', variant: 'orange', size: 'sm' }),
      onMount: (m) => {
        m.querySelector('#modalToDrawerBtn')?.addEventListener('click', () => {
          openDrawer({
            id: 'preview-drawer',
            title: 'SKU-402 Inspector',
            kicker: 'Slide-Over Drawer',
            bodyHtml: `<p style="font-size:0.9375rem;color:var(--muted);">Inside protected routes, opening any drawer also appends its title to the breadcrumb trail.</p>`,
          });
        });
      },
    });
  });

  rootEl.querySelector('#p1BtnFeedback')?.addEventListener('click', (e) => {
    withButtonFeedback(e, async () => {
      await new Promise((r) => setTimeout(r, 650));
      ToastProvider.success('Async feedback cycle completed');
    }, { loadingText: 'Saving...', successText: 'Saved' });
  });

  rootEl.querySelector('#p1OpenSettingsBtn')?.addEventListener('click', openSettingsModal);
  rootEl.querySelector('#p1OpenDrawerBtn')?.addEventListener('click', () => {
    openDrawer({
      id: 'phase1-drawer',
      title: 'Inspector Preview',
      kicker: 'Shared Component',
      bodyHtml: `<p style="color:var(--muted);">Calm 380ms slide-over drawer. Press Escape or click outside to dismiss.</p>`,
    });
  });

  rootEl.querySelector('#p1ToastSuccessBtn')?.addEventListener('click', () => ToastProvider.success('Sample success toast notification'));
  rootEl.querySelector('#p1ToastWarnBtn')?.addEventListener('click', () => ToastProvider.warning('Sample warning toast notification'));
  rootEl.querySelector('#p1ToastErrBtn')?.addEventListener('click', () => ToastProvider.error('Sample error toast notification'));
  rootEl.querySelector('#p1DemoRetryBtn')?.addEventListener('click', () => ToastProvider.info('Retry callback triggered'));
}

export function renderPhase1AppView(workspaceEl, viewName) {
  const routeDef = ROUTES[viewName] || ROUTES.dashboard;
  const profileTabs = ['personal', 'work', 'contact', 'security', 'preferences', 'activity'];
  const rolePerms = getRoleSummary(MallState.role);

  workspaceEl.innerHTML = `
    <div class="ms-view-enter p1-stack">
      <div class="ms-card" style="display:flex;align-items:center;justify-content:space-between;gap:16px;flex-wrap:wrap;">
        <div>
          <span class="type-kicker">Phase 1 Shell &amp; Router Inspector</span>
          <h2 style="font-size:1.35rem;text-transform:uppercase;margin-top:4px;">${escapeHTML(routeDef.pageTitle)} Shell Ready</h2>
          <p style="font-size:0.875rem;color:var(--muted);margin-top:4px;">
            Route <code>${escapeHTML(routeDef.path)}</code> is wired to the sidebar, two-row header, dynamic breadcrumbs, and RBAC guards. Feature data connects in Phases 3–6.
          </p>
        </div>
        <div class="p1-row">
          ${renderButton({ id: 'shellDrawerTestBtn', label: 'Open Context Drawer', variant: 'orange', size: 'sm' })}
          ${renderButton({ id: 'shellBackLandingBtn', label: 'Back to Overview', variant: 'outline', size: 'sm', arrow: false })}
        </div>
      </div>

      ${viewName === 'profile' ? `
        <div class="ms-card p1-stack">
          <span class="type-kicker">Profile Tab Breadcrumb Test</span>
          <div class="p1-row">
            ${profileTabs.map((tab) => renderButton({
              label: tab,
              variant: MallState.activeProfileTab === tab ? 'solid' : 'outline',
              size: 'sm',
              arrow: false,
              attrs: `data-profile-tab="${tab}"`,
            })).join('')}
          </div>
        </div>
      ` : ''}

      <div class="ms-grid-12">
        <div class="ms-card p1-stack p1-col-6">
          <span class="type-kicker">Role-Based Access Preview (PROJECT.md Sec. 3)</span>
          <div class="p1-row">
            ${Object.values(ROLES).map((r) => renderButton({
              label: r,
              variant: MallState.role === r ? 'orange' : 'outline',
              size: 'sm',
              arrow: false,
              attrs: `data-preview-role="${escapeHTML(r)}"`,
            })).join('')}
          </div>
          <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(175px,1fr));gap:8px;">
            ${rolePerms.slice(0, 8).map((item) => `
              <div style="display:flex;align-items:center;justify-content:space-between;padding:8px 10px;border:1px solid var(--border);border-radius:8px;font-size:0.78rem;">
                <code>${escapeHTML(item.permission)}</code>
                ${renderStatusPill(item.allowed ? 'Allow' : 'Deny', item.allowed ? 'healthy' : 'critical')}
              </div>
            `).join('')}
          </div>
        </div>

        <div class="p1-stack p1-col-6">
          ${renderEmptyState({
            title: `${routeDef.pageTitle} awaits live Supabase data`,
            message: 'No synthetic stats or mock fixtures are rendered. Supabase schema, RLS, and live CRUD modules arrive in Phases 3–6.',
          })}
        </div>
      </div>
    </div>
  `;

  workspaceEl.querySelector('#shellDrawerTestBtn')?.addEventListener('click', () => {
    openDrawer({
      id: `${viewName}-inspector`,
      title: `${routeDef.pageTitle} Details`,
      kicker: 'Breadcrumb Drawer Sync',
      bodyHtml: `<p style="color:var(--muted);">Look at the breadcrumb bar in the header: it updated dynamically with this drawer title. Clicking the parent breadcrumb or closing this drawer restores the trail.</p>`,
    });
  });

  workspaceEl.querySelector('#shellBackLandingBtn')?.addEventListener('click', () => navigate('/'));

  workspaceEl.querySelectorAll('[data-profile-tab]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const tab = btn.getAttribute('data-profile-tab');
      navigate(`/profile?tab=${encodeURIComponent(tab)}`);
    });
  });

  workspaceEl.querySelectorAll('[data-preview-role]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const nextRole = btn.getAttribute('data-preview-role');
      updateState({ role: nextRole });
      ToastProvider.info(`Previewing permissions for role: ${nextRole}`);
    });
  });
}

export function renderPhase1LoginPreview(rootEl) {
  rootEl.innerHTML = `
    <div style="min-height:100dvh;display:flex;flex-direction:column;justify-content:center;align-items:center;padding:24px;background:var(--bg);">
      <div class="ms-card p1-stack" style="width:min(440px,100%);padding:32px;">
        <div style="display:flex;align-items:center;justify-content:space-between;">
          <span class="ms-logo-wrap ms-logo-wrap--auto" style="height:46px;">
            <img src="/brand/logo.png" alt="Megastore" class="ms-logo-img ms-logo-img--light">
            <img src="/brand/logo-dark.png" alt="Megastore" class="ms-logo-img ms-logo-img--dark">
          </span>
          ${renderButton({ id: 'loginThemeToggleBtn', label: MallState.theme === 'dark' ? 'Light' : 'Dark', variant: 'outline', size: 'sm', arrow: false })}
        </div>

        <div>
          <span class="type-kicker">Authentication Shell</span>
          <h1 style="font-size:1.75rem;text-transform:uppercase;margin-top:6px;">Sign In to Megastore</h1>
          <p style="font-size:0.875rem;color:var(--muted);margin-top:6px;">
            Supabase Auth &amp; password reset wire up in Phase 3. Use the buttons below to inspect Phase 1 routes.
          </p>
        </div>

        <form id="p1LoginForm" class="p1-stack" novalidate>
          <div>
            <label for="loginEmail" style="display:block;font-size:0.8rem;font-weight:700;margin-bottom:6px;">Work Email</label>
            <input id="loginEmail" type="email" class="ms-input" placeholder="operator@megastore.app" required>
          </div>
          <div>
            <label for="loginPassword" style="display:block;font-size:0.8rem;font-weight:700;margin-bottom:6px;">Password</label>
            <input id="loginPassword" type="password" class="ms-input" placeholder="••••••••" required>
          </div>
          ${renderButton({ id: 'loginEnterShellBtn', type: 'submit', label: 'Preview App Shell', variant: 'orange', magnetic: true })}
          ${renderButton({ id: 'loginBackHomeBtn', label: 'Back to Home', variant: 'outline', size: 'sm', arrow: false })}
        </form>
      </div>
    </div>
  `;

  attachMagneticButtons(rootEl);

  rootEl.querySelector('#loginThemeToggleBtn')?.addEventListener('click', toggleTheme);
  rootEl.querySelector('#loginBackHomeBtn')?.addEventListener('click', () => navigate('/'));
  rootEl.querySelector('#p1LoginForm')?.addEventListener('submit', (e) => {
    e.preventDefault();
    ToastProvider.info('Supabase Auth connects in Phase 3 — opening Phase 1 App Shell');
    navigate('/dashboard', { wipe: true });
  });
}
