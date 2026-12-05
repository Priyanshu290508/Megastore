/**
 * MEGASTORE — 404 Not Found View
 */

import { navigate } from '../core/router.js';
import { renderButton } from '../components/button.js';

export function renderNotFoundView(rootEl) {
  rootEl.innerHTML = `
    <div style="min-height:100dvh;display:flex;align-items:center;justify-content:center;padding:24px;">
      <div class="ms-card p1-stack" style="max-width:480px;text-align:center;padding:40px 28px;align-items:center;">
        <span class="ms-status ms-status--critical">404 · Not Found</span>
        <h1 class="type-section" style="font-size:clamp(2.5rem,7vw,4.5rem);">OFF THE MAP.</h1>
        <p style="font-size:0.9375rem;color:var(--muted);">
          The requested Megastore route does not exist or moved.
        </p>
        <div class="p1-row" style="justify-content:center;margin-top:8px;">
          ${renderButton({ id: 'nfDashBtn', label: 'Go to Dashboard', variant: 'orange', size: 'sm' })}
          ${renderButton({ id: 'nfHomeBtn', label: 'Back to Home', variant: 'outline', size: 'sm', arrow: false })}
        </div>
      </div>
    </div>
  `;

  rootEl.querySelector('#nfDashBtn')?.addEventListener('click', () => navigate('/dashboard'));
  rootEl.querySelector('#nfHomeBtn')?.addEventListener('click', () => navigate('/'));
}
