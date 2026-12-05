/**
 * MEGASTORE — Shared Public Landing & Module Detail Header, Footer, Text-Roll & Lenis Helper
 */

import gsap from 'gsap';
import { ScrollTrigger } from 'gsap/ScrollTrigger';
import Lenis from 'lenis';
import { navigate } from '../core/router.js';
import { escapeHTML } from '../utils/formatters.js';
import { prefersReducedMotion } from '../utils/motion.js';
import { initViewCursor } from '../utils/transition.js';

gsap.registerPlugin(ScrollTrigger);

export const ROLE_PROFILES = [
  {
    id: 'admin',
    name: 'ADMIN',
    title: 'Platform Administrator',
    summary:
      'Oversees all mall properties, product catalogs, purchase order approvals, team schedules, bulk spreadsheet uploads and system-wide settings.',
    access: 'All Properties · Settings · Team Control',
    contact: 'admin-ops@megastore.example',
    img: '/media/team-meeting.webp',
    alt: 'Platform administrators reviewing operations metrics',
  },
  {
    id: 'manager',
    name: 'MALL MANAGER',
    title: 'Mall Operations Manager',
    summary:
      'Monitors assigned mall inventory levels, approves and tracks supplier deliveries, onboards tenant stores and schedules floor staff.',
    access: 'Property Operations · Order Approvals · Tenants',
    contact: 'mall-managers@megastore.example',
    img: '/media/mall-arch.webp',
    alt: 'Multi-level shopping mall floor overseen by mall manager',
  },
  {
    id: 'staff',
    name: 'STAFF',
    title: 'Floor & Inventory Staff',
    summary:
      'Checks low-stock alerts, raises restock requests and draft purchase orders, views tenant store directories and downloads operational reports.',
    access: 'Stock Alerts · Restock Requests · Read Access',
    contact: 'floor-staff@megastore.example',
    img: '/media/cashier-team.webp',
    alt: 'Retail staff assisting at store counter',
  },
];

export function renderRollText(label) {
  const safe = escapeHTML(label);
  return `
    <span class="lp-roll">
      <span class="lp-roll__inner">
        <span class="lp-roll__line">${safe}</span>
        <span class="lp-roll__line" aria-hidden="true">${safe}</span>
      </span>
    </span>
  `;
}

export function renderPublicButton({
  href = '/login',
  label = 'Action',
  variant = 'cream', // cream | ink | outline-dark
  route = true,
  scrollTarget = '',
  id = '',
  extraClass = '',
  attrs = '',
} = {}) {
  const idAttr = id ? `id="${escapeHTML(id)}"` : '';
  const dataAttr = scrollTarget
    ? `data-lp-scroll="${escapeHTML(scrollTarget)}"`
    : route
      ? 'data-route'
      : '';

  return `
    <a href="${escapeHTML(href)}" ${dataAttr} ${idAttr} class="lp-btn lp-btn--${variant} ${extraClass}" ${attrs}>
      <span class="lp-btn__fill" aria-hidden="true"></span>
      <span class="lp-btn__label">${renderRollText(label)}</span>
      <span class="lp-btn__arrow" aria-hidden="true">&rarr;</span>
    </a>
  `;
}

export function formatLiveClock() {
  return new Date().toLocaleTimeString([], {
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false,
  });
}

export function renderPublicNavbar({ isDetailPage = false } = {}) {
  const linkBase = isDetailPage ? '/' : '';

  return `
    <header class="lp-nav" id="lpNav">
      <div class="lp-container lp-nav__inner">
        <a href="/" data-route class="lp-nav__brand" aria-label="Megastore Home">
          <img src="/brand/logo-dark-transparent.png" alt="Megastore">
        </a>

        <ul class="lp-nav__links" aria-label="Public Navigation">
          <li><a href="${linkBase}#platform" class="lp-nav__link" ${isDetailPage ? 'data-route' : 'data-lp-scroll="#platform"'}>${renderRollText('PLATFORM')}</a></li>
          <li><a href="${linkBase}#modules" class="lp-nav__link" ${isDetailPage ? 'data-route' : 'data-lp-scroll="#modules"'}>${renderRollText('MODULES')}</a></li>
          <li><a href="${linkBase}#about" class="lp-nav__link" ${isDetailPage ? 'data-route' : 'data-lp-scroll="#about"'}>${renderRollText('ABOUT')}</a></li>
          <li><a href="#roles" class="lp-nav__link" data-lp-scroll="#roles">${renderRollText('ROLES')}</a></li>
          <li><a href="#contact" class="lp-nav__link" data-lp-scroll="#contact">${renderRollText('CONTACT')}</a></li>
        </ul>

        <div class="lp-nav__right">
          <div class="lp-clock-box" id="lpLiveClock" aria-label="Local time">${escapeHTML(formatLiveClock())}</div>
          ${renderPublicButton({ href: '/login', label: 'SIGN IN', variant: 'cream', extraClass: 'lp-nav__signin' })}
          <button type="button" class="lp-nav__menu-btn" id="lpMobileMenuOpenBtn" aria-expanded="false" aria-controls="lpMobileDrawer">
            MENU
          </button>
        </div>
      </div>
    </header>

    <div class="lp-mobile-drawer" id="lpMobileDrawer" aria-hidden="true">
      <div style="display:flex;align-items:center;justify-content:space-between;">
        <img src="/brand/logo-dark-transparent.png" alt="Megastore" style="height:46px;width:auto;">
        <button type="button" class="lp-nav__menu-btn" id="lpMobileMenuCloseBtn" style="display:inline-flex;align-items:center;">CLOSE</button>
      </div>
      <ul class="lp-mobile-drawer__list">
        <li><a href="${linkBase}#platform" class="lp-mobile-drawer__link" ${isDetailPage ? 'data-route' : 'data-lp-scroll="#platform"'}>PLATFORM</a></li>
        <li><a href="${linkBase}#modules" class="lp-mobile-drawer__link" ${isDetailPage ? 'data-route' : 'data-lp-scroll="#modules"'}>MODULES</a></li>
        <li><a href="${linkBase}#about" class="lp-mobile-drawer__link" ${isDetailPage ? 'data-route' : 'data-lp-scroll="#about"'}>ABOUT</a></li>
        <li><a href="#roles" class="lp-mobile-drawer__link" data-lp-scroll="#roles">ROLES</a></li>
        <li><a href="#contact" class="lp-mobile-drawer__link" data-lp-scroll="#contact">CONTACT</a></li>
      </ul>
      <div>
        ${renderPublicButton({ href: '/login', label: 'SIGN IN TO CONSOLE', variant: 'cream' })}
      </div>
    </div>
  `;
}

export function renderPublicFooter({ isDetailPage = false } = {}) {
  const linkBase = isDetailPage ? '/' : '';

  return `
    <footer class="lp-footer" id="contact">
      <div class="lp-container">
        <div class="lp-footer__giant">
          <div class="lp-footer__say-hello" id="lpSayHello" aria-hidden="true">SAY HELLO</div>
        </div>
      </div>

      <div class="lp-footer__band-line">
        <div class="lp-container">
          <div class="lp-footer__grid" id="roles">
            <!-- Column 1: Signup & Contact Placeholders -->
            <div class="lp-footer__cell">
              <p class="lp-footer__eyebrow">REQUEST ACCESS UPDATES</p>
              <form class="lp-signup-form" id="lpSignupForm" novalidate>
                <label for="lpSignupEmail" class="sr-only">Work email address</label>
                <input
                  type="email"
                  id="lpSignupEmail"
                  class="lp-signup-input"
                  placeholder="Enter work email address"
                  autocomplete="email"
                  required
                >
                <button type="submit" class="lp-signup-submit" aria-label="Submit email">&rarr;</button>
              </form>
              <p class="lp-signup-status" id="lpSignupStatus" role="status" aria-live="polite"></p>

              <div class="lp-footer__contact-meta">
                <div><strong>General Enquiries (Placeholder):</strong> ops@megastore.example</div>
                <div><strong>Support Line (Placeholder):</strong> +1 (555) 010-2400</div>
              </div>

              <div class="lp-socials" aria-label="Links">
                <a href="#contact" class="lp-social-box">LI</a>
                <a href="#contact" class="lp-social-box">X</a>
                <a href="#contact" class="lp-social-box">GH</a>
                <a href="/login" data-route class="lp-social-box">PORTAL</a>
              </div>
            </div>

            <!-- Column 2: Interactive 3-Role Switcher (Only one highlighted) -->
            <div class="lp-footer__cell">
              <p class="lp-footer__eyebrow">OPERATING ROLES</p>
              <div class="lp-roles-list" id="lpRolesList" role="tablist" aria-label="Megastore user roles">
                ${ROLE_PROFILES.map((role, idx) => `
                  <button
                    type="button"
                    role="tab"
                    aria-selected="${idx === 0 ? 'true' : 'false'}"
                    class="lp-role-item ${idx === 0 ? 'is-active' : ''}"
                    data-role-idx="${idx}"
                  >
                    ${escapeHTML(role.name)}
                  </button>
                `).join('')}
              </div>
            </div>

            <!-- Column 3: Preloaded Role Photos + Wide Details -->
            <div class="lp-footer__cell">
              <p class="lp-footer__eyebrow">ROLE DETAILS</p>
              <div class="lp-role-detail-wrap" id="lpRoleDetailPanel">
                <div class="lp-role-detail-copy">
                  <h3 class="lp-display" id="lpRoleTitle" style="font-size:1.85rem;line-height:0.92;margin-bottom:10px;">
                    ${escapeHTML(ROLE_PROFILES[0].title)}
                  </h3>
                  <p id="lpRoleSummary" style="font-size:0.875rem;color:#3B3731;line-height:1.55;margin-bottom:12px;">
                    ${escapeHTML(ROLE_PROFILES[0].summary)}
                  </p>
                  <div id="lpRoleAccess" style="font-size:0.74rem;font-weight:800;text-transform:uppercase;letter-spacing:0.07em;margin-bottom:6px;">
                    ${escapeHTML(ROLE_PROFILES[0].access)}
                  </div>
                  <div id="lpRoleContact" style="font-size:0.8rem;color:#575148;">
                    ${escapeHTML(ROLE_PROFILES[0].contact)}
                  </div>
                </div>
                <div class="lp-role-photo">
                  ${ROLE_PROFILES.map((role, idx) => `
                    <img
                      src="${role.img}"
                      alt="${escapeHTML(role.alt)}"
                      class="lp-role-photo__img ${idx === 0 ? 'is-active' : ''}"
                      data-role-photo-idx="${idx}"
                      loading="eager"
                      decoding="async"
                    >
                  `).join('')}
                </div>
              </div>
            </div>
          </div>
        </div>
      </div>

      <div class="lp-container">
        <div class="lp-footer__bottom">
          <a href="/" data-route aria-label="Megastore top" class="lp-footer__logo-link">
            <img src="/brand/logo-light-transparent.png" alt="Megastore" style="height:44px;width:auto;object-fit:contain;">
          </a>

          <nav class="lp-footer__nav" aria-label="Footer navigation">
            <a href="${linkBase}#platform" ${isDetailPage ? 'data-route' : 'data-lp-scroll="#platform"'}>${renderRollText('PLATFORM')}</a>
            <a href="${linkBase}#modules" ${isDetailPage ? 'data-route' : 'data-lp-scroll="#modules"'}>${renderRollText('MODULES')}</a>
            <a href="${linkBase}#about" ${isDetailPage ? 'data-route' : 'data-lp-scroll="#about"'}>${renderRollText('ABOUT')}</a>
            <a href="#roles" data-lp-scroll="#roles">${renderRollText('ROLES')}</a>
            <a href="/login" data-route>${renderRollText('SIGN IN')}</a>
          </nav>

          <div style="font-size:0.78rem;color:#575148;display:flex;gap:18px;flex-wrap:wrap;">
            <span>&copy; 2026 Megastore</span>
            <span>Multi-Tenant Mall Operations</span>
          </div>
        </div>
      </div>
    </footer>
  `;
}

export function initPublicPageShared(rootEl) {
  const reduced = prefersReducedMotion();
  const cleanups = [];

  // 1. Live Clock
  const clockEl = rootEl.querySelector('#lpLiveClock');
  const clockTimer = setInterval(() => {
    if (clockEl) clockEl.textContent = formatLiveClock();
  }, 1000);
  cleanups.push(() => clearInterval(clockTimer));

  // 2. Lenis Smooth Scroll
  let lenis = null;
  let rafCallback = null;
  if (!reduced) {
    lenis = new Lenis({
      duration: 1.08,
      easing: (t) => Math.min(1, 1.001 - Math.pow(2, -10 * t)),
      smoothWheel: true,
    });
    lenis.on('scroll', ScrollTrigger.update);
    rafCallback = (time) => lenis.raf(time * 1000);
    gsap.ticker.add(rafCallback);
    gsap.ticker.lagSmoothing(0);
    cleanups.push(() => {
      if (rafCallback) gsap.ticker.remove(rafCallback);
      lenis?.destroy();
    });
  }

  function scrollToSection(selector) {
    const target = rootEl.querySelector(selector);
    if (!target) return;
    if (lenis && !reduced) {
      lenis.scrollTo(target, { offset: -76, duration: 1.0 });
    } else {
      target.scrollIntoView({ behavior: reduced ? 'auto' : 'smooth', block: 'start' });
    }
  }

  // 3. Mobile Drawer
  const drawerEl = rootEl.querySelector('#lpMobileDrawer');
  const openMenuBtn = rootEl.querySelector('#lpMobileMenuOpenBtn');
  const closeMenuBtn = rootEl.querySelector('#lpMobileMenuCloseBtn');

  function openMobileDrawer() {
    drawerEl?.classList.add('is-open');
    drawerEl?.setAttribute('aria-hidden', 'false');
    openMenuBtn?.setAttribute('aria-expanded', 'true');
  }

  function closeMobileDrawer() {
    drawerEl?.classList.remove('is-open');
    drawerEl?.setAttribute('aria-hidden', 'true');
    openMenuBtn?.setAttribute('aria-expanded', 'false');
  }

  openMenuBtn?.addEventListener('click', openMobileDrawer);
  closeMenuBtn?.addEventListener('click', closeMobileDrawer);

  rootEl.querySelectorAll('[data-lp-scroll]').forEach((el) => {
    const handler = (e) => {
      e.preventDefault();
      closeMobileDrawer();
      scrollToSection(el.getAttribute('data-lp-scroll'));
    };
    el.addEventListener('click', handler);
    cleanups.push(() => el.removeEventListener('click', handler));
  });

  // 4. Navbar Hide on Scroll Down, Return on Scroll Up
  const navEl = rootEl.querySelector('#lpNav');
  let lastY = window.scrollY;
  const onScrollNav = () => {
    const y = window.scrollY;
    if (!navEl) return;
    if (y > 120 && y > lastY + 8) navEl.classList.add('is-hidden');
    else if (y < lastY - 6 || y <= 80) navEl.classList.remove('is-hidden');
    lastY = y;
  };
  window.addEventListener('scroll', onScrollNav, { passive: true });
  cleanups.push(() => window.removeEventListener('scroll', onScrollNav));

  // 5. Slanted Click-Point Transition on module/card links
  rootEl.querySelectorAll('a[data-slanted-link]').forEach((link) => {
    const handler = (e) => {
      if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
      e.preventDefault();
      const href = link.getAttribute('href');
      if (!href) return;
      const rect = link.getBoundingClientRect();
      const x = e.clientX || rect.left + rect.width / 2;
      const y = e.clientY || rect.top + rect.height / 2;
      navigate(href, { clickOrigin: { x, y } });
    };
    link.addEventListener('click', handler);
    cleanups.push(() => link.removeEventListener('click', handler));
  });

  // 6. Footer "SAY HELLO" Slide-Up from Behind Previous Section
  const sayHelloEl = rootEl.querySelector('#lpSayHello');
  const footerEl = rootEl.querySelector('.lp-footer');
  if (!reduced && sayHelloEl && footerEl) {
    gsap.fromTo(
      sayHelloEl,
      { yPercent: 58 },
      {
        yPercent: 0,
        ease: 'none',
        scrollTrigger: {
          trigger: footerEl,
          start: 'top bottom',
          end: 'top 52%',
          scrub: 0.4,
        },
      }
    );
  }

  // 7. Interactive 3-Role Switcher (Preloaded Images, Strictly One Active)
  const roleButtons = Array.from(rootEl.querySelectorAll('.lp-role-item'));
  const roleTitle = rootEl.querySelector('#lpRoleTitle');
  const roleSummary = rootEl.querySelector('#lpRoleSummary');
  const roleAccess = rootEl.querySelector('#lpRoleAccess');
  const roleContact = rootEl.querySelector('#lpRoleContact');
  const roleImgs = Array.from(rootEl.querySelectorAll('.lp-role-photo__img'));

  function selectRole(idx) {
    const role = ROLE_PROFILES[idx];
    if (!role) return;
    roleButtons.forEach((b, i) => {
      const active = i === idx;
      b.classList.toggle('is-active', active);
      b.setAttribute('aria-selected', String(active));
    });
    roleImgs.forEach((img, i) => {
      img.classList.toggle('is-active', i === idx);
    });
    if (roleTitle) roleTitle.textContent = role.title;
    if (roleSummary) roleSummary.textContent = role.summary;
    if (roleAccess) roleAccess.textContent = role.access;
    if (roleContact) roleContact.textContent = role.contact;
  }

  roleButtons.forEach((btn) => {
    const idx = Number(btn.getAttribute('data-role-idx'));
    const onActivate = () => selectRole(idx);
    btn.addEventListener('mouseenter', onActivate);
    btn.addEventListener('focus', onActivate);
    btn.addEventListener('click', onActivate);
  });

  // 8. Honest Signup Form
  const signupForm = rootEl.querySelector('#lpSignupForm');
  const signupInput = rootEl.querySelector('#lpSignupEmail');
  const signupStatus = rootEl.querySelector('#lpSignupStatus');
  signupForm?.addEventListener('submit', (e) => {
    e.preventDefault();
    const val = (signupInput?.value || '').trim();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(val)) {
      if (signupStatus) signupStatus.textContent = 'Enter a valid work email address.';
      return;
    }
    if (signupStatus) {
      signupStatus.textContent =
        'Email signup will connect once data storage is enabled. Reach out via ops@megastore.example or Sign In.';
    }
  });

  // 9. Custom Boxed "VIEW" Cursor over clickable images
  cleanups.push(initViewCursor());

  return {
    lenis,
    reduced,
    scrollToSection,
    cleanups,
  };
}
