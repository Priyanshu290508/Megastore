/**
 * MEGASTORE — Public Editorial Transitions & "VIEW" Cursor Follower
 * - Slanted panel grows from clicked (x, y) point, covers screen with solid #111111 +
 *   transparent logo, swaps route at y = 0, then slides off and removes overlay cleanly.
 * - Solid cream boxed "VIEW" cursor centered directly on pointer strictly while hovering
 *   clickable images; hides immediately on scroll and route changes.
 */

import gsap from 'gsap';
import { prefersReducedMotion, hasFinePointer } from './motion.js';

let activeTransitionTl = null;
let activeCursorHideFn = null;

export function hideViewCursor() {
  if (typeof activeCursorHideFn === 'function') {
    activeCursorHideFn();
  }
  const el = document.getElementById('lpViewCursor');
  if (el) el.classList.remove('is-visible');
}

export function cleanupClickTransition() {
  if (activeTransitionTl) {
    activeTransitionTl.kill();
    activeTransitionTl = null;
  }
  document.querySelectorAll('#msClickCurtain').forEach((el) => el.remove());
}

export async function playSlantedClickTransition(clickOrigin, swapViewFn) {
  hideViewCursor();
  cleanupClickTransition();

  if (prefersReducedMotion()) {
    swapViewFn();
    window.scrollTo({ top: 0, behavior: 'auto' });
    return;
  }

  const curtain = document.createElement('div');
  curtain.id = 'msClickCurtain';
  curtain.className = 'lp-click-curtain';
  curtain.setAttribute('aria-hidden', 'true');
  curtain.innerHTML = `
    <img
      src="/brand/logo-dark-transparent.png"
      alt=""
      class="lp-click-curtain__logo"
    >
  `;
  document.body.appendChild(curtain);

  const logo = curtain.querySelector('.lp-click-curtain__logo');
  const vw = Math.max(1, window.innerWidth);
  const vh = Math.max(1, window.innerHeight);
  const cx = typeof clickOrigin?.x === 'number' ? Math.max(5, Math.min(95, (clickOrigin.x / vw) * 100)) : 50;
  const cy = typeof clickOrigin?.y === 'number' ? Math.max(5, Math.min(95, (clickOrigin.y / vh) * 100)) : 50;

  const startPoly = `polygon(${Math.max(0, cx - 4)}% ${Math.max(0, cy - 3)}%, ${Math.min(100, cx + 6)}% ${Math.max(0, cy - 3)}%, ${Math.min(100, cx + 4)}% ${Math.min(100, cy + 3)}%, ${Math.max(0, cx - 6)}% ${Math.min(100, cy + 3)}%)`;
  const midPoly = `polygon(${Math.max(0, cx - 22)}% ${Math.max(0, cy - 16)}%, ${Math.min(100, cx + 28)}% ${Math.max(0, cy - 16)}%, ${Math.min(100, cx + 22)}% ${Math.min(100, cy + 16)}%, ${Math.max(0, cx - 28)}% ${Math.min(100, cy + 16)}%)`;
  const fullPoly = 'polygon(0% 0%, 100% 0%, 100% 100%, 0% 100%)';

  await new Promise((resolve) => {
    let settled = false;
    const finish = () => {
      if (settled) return;
      settled = true;
      curtain.remove();
      if (activeTransitionTl === tl) activeTransitionTl = null;
      resolve();
    };

    const tl = gsap.timeline({
      onComplete: finish,
      onInterrupt: finish,
    });
    activeTransitionTl = tl;

    tl.set(curtain, {
      display: 'flex',
      opacity: 1,
      yPercent: 0,
      clipPath: startPoly,
    })
      .set(logo, { opacity: 0, scale: 0.9 })
      .to(curtain, { clipPath: midPoly, duration: 0.14, ease: 'power2.in' })
      .to(curtain, { clipPath: fullPoly, duration: 0.24, ease: 'power3.inOut' })
      .to(logo, { opacity: 1, scale: 1, duration: 0.18, ease: 'power2.out' }, '-=0.12')
      .add(() => {
        swapViewFn();
        window.scrollTo({ top: 0, behavior: 'auto' });
      })
      .to({}, { duration: 0.14 })
      .to(curtain, { yPercent: -102, duration: 0.36, ease: 'power3.inOut' });
  });
}

export function initViewCursor() {
  document.querySelectorAll('#lpViewCursor').forEach((el) => el.remove());

  if (prefersReducedMotion() || !hasFinePointer()) return () => {};

  const cursorEl = document.createElement('div');
  cursorEl.id = 'lpViewCursor';
  cursorEl.className = 'lp-view-cursor';
  cursorEl.setAttribute('aria-hidden', 'true');
  cursorEl.textContent = 'VIEW';
  document.body.appendChild(cursorEl);

  gsap.set(cursorEl, { xPercent: -50, yPercent: -50, scale: 0.88 });

  const xTo = gsap.quickTo(cursorEl, 'x', { duration: 0.14, ease: 'power3.out' });
  const yTo = gsap.quickTo(cursorEl, 'y', { duration: 0.14, ease: 'power3.out' });
  let isActive = false;

  const show = () => {
    if (!isActive) {
      isActive = true;
      cursorEl.classList.add('is-visible');
      gsap.to(cursorEl, { scale: 1, duration: 0.16, ease: 'power2.out' });
    }
  };

  const hide = () => {
    if (isActive) {
      isActive = false;
      cursorEl.classList.remove('is-visible');
      gsap.set(cursorEl, { scale: 0.88 });
    }
  };
  activeCursorHideFn = hide;

  const onMove = (e) => {
    if (window.innerWidth < 768) {
      hide();
      return;
    }
    xTo(e.clientX);
    yTo(e.clientY);

    const target = e.target?.closest?.('[data-cursor="view"]');
    if (target) show();
    else hide();
  };

  const onScrollHide = () => hide();

  const onTouch = () => {
    hide();
    document.removeEventListener('mousemove', onMove);
  };

  document.addEventListener('mousemove', onMove, { passive: true });
  document.addEventListener('mouseleave', hide);
  window.addEventListener('scroll', onScrollHide, { passive: true });
  window.addEventListener('wheel', onScrollHide, { passive: true });
  document.addEventListener('touchstart', onTouch, { passive: true, once: true });

  return () => {
    hide();
    if (activeCursorHideFn === hide) activeCursorHideFn = null;
    document.removeEventListener('mousemove', onMove);
    document.removeEventListener('mouseleave', hide);
    window.removeEventListener('scroll', onScrollHide);
    window.removeEventListener('wheel', onScrollHide);
    document.removeEventListener('touchstart', onTouch);
    cursorEl.remove();
  };
}
