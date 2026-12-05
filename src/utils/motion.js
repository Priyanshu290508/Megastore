/**
 * MEGASTORE — Shared Motion Helpers (GSAP + Reduced Motion + Slash Wipe)
 */

import gsap from 'gsap';
import { ScrollTrigger } from 'gsap/ScrollTrigger';

gsap.registerPlugin(ScrollTrigger);

export function prefersReducedMotion() {
  return window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

export function hasFinePointer() {
  return window.matchMedia && window.matchMedia('(hover: hover) and (pointer: fine)').matches;
}

/**
 * Diagonal slash route transition wipe matching the brand mark's slash geometry.
 */
export function playSlashWipe() {
  const wipe = document.getElementById('msSlashWipe');
  if (!wipe || prefersReducedMotion()) {
    return Promise.resolve();
  }

  return new Promise((resolve) => {
    const tl = gsap.timeline({
      onComplete: () => {
        gsap.set(wipe, { opacity: 0, xPercent: -120 });
        resolve();
      },
    });

    tl.set(wipe, { opacity: 1, xPercent: -115 })
      .to(wipe, { xPercent: 0, duration: 0.24, ease: 'power3.inOut' })
      .to(wipe, { xPercent: 120, duration: 0.28, ease: 'power3.out' });
  });
}

/**
 * Adds subtle magnetic pull to `.ms-magnetic` buttons strictly on desktop fine pointers.
 */
export function attachMagneticButtons(root = document) {
  if (prefersReducedMotion() || !hasFinePointer()) return () => {};

  const buttons = Array.from(root.querySelectorAll('.ms-magnetic'));
  const cleanups = [];

  buttons.forEach((btn) => {
    if (btn.dataset.magneticBound === 'true') return;
    btn.dataset.magneticBound = 'true';

    const xTo = gsap.quickTo(btn, 'x', { duration: 0.35, ease: 'power3.out' });
    const yTo = gsap.quickTo(btn, 'y', { duration: 0.35, ease: 'power3.out' });

    const onMove = (e) => {
      if (btn.disabled) return;
      const rect = btn.getBoundingClientRect();
      xTo((e.clientX - (rect.left + rect.width / 2)) * 0.18);
      yTo((e.clientY - (rect.top + rect.height / 2)) * 0.18);
    };

    const onLeave = () => {
      xTo(0);
      yTo(0);
    };

    btn.addEventListener('mousemove', onMove, { passive: true });
    btn.addEventListener('mouseleave', onLeave, { passive: true });

    cleanups.push(() => {
      delete btn.dataset.magneticBound;
      btn.removeEventListener('mousemove', onMove);
      btn.removeEventListener('mouseleave', onLeave);
    });
  });

  return () => cleanups.forEach((fn) => fn());
}

export function cleanAllScrollTriggers() {
  ScrollTrigger.getAll().forEach((st) => st.kill());
}
