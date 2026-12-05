/**
 * MEGASTORE — Public Editorial Landing Page (/)
 */

import gsap from 'gsap';
import { ScrollTrigger } from 'gsap/ScrollTrigger';
import { registerRouteCleanup } from '../core/router.js';
import { escapeHTML } from '../utils/formatters.js';
import {
  renderPublicNavbar,
  renderPublicFooter,
  renderPublicButton,
  initPublicPageShared,
} from './landingShared.js';

gsap.registerPlugin(ScrollTrigger);

const HERO_WINDOW_PHOTOS = [
  { src: '/media/mall-atrium.webp', alt: 'Modern multi-store shopping mall atrium' },
  { src: '/media/stockroom.webp', alt: 'Organized retail inventory stockroom shelving' },
  { src: '/media/retail-pos.webp', alt: 'Retail point-of-sale counter terminal' },
  { src: '/media/apparel-racks.webp', alt: 'Minimalist apparel boutique inside a shopping mall' },
  { src: '/media/logistics.webp', alt: 'Warehouse fulfillment racking and forklift' },
];

const MODULES_LIST = [
  { word: 'INVENTORY', align: 'right', img: '/media/stockroom.webp', alt: 'Inventory shelves and stock cartons', href: '/modules/inventory' },
  { word: 'REORDERING', align: 'left', img: '/media/logistics.webp', alt: 'Automated replenishment logistics warehouse', href: '/modules/reordering' },
  { word: 'SALES', align: 'right', img: '/media/retail-pos.webp', alt: 'Retail point-of-sale terminal checkout', href: '/modules/sales' },
  { word: 'TENANTS', align: 'left', img: '/media/apparel-racks.webp', alt: 'Tenant fashion retail store interior', href: '/modules/tenants' },
  { word: 'STAFF', align: 'right', img: '/media/team-meeting.webp', alt: 'Mall operations staff briefing room', href: '/modules/staff' },
  { word: 'EXPORTS', align: 'left', img: '/media/analytics.webp', alt: 'Sales and operational report on laptop', href: '/modules/exports' },
];

const SHOWCASE_CARDS = [
  {
    title: 'INVENTORY CONTROL',
    caption: 'Track product levels, expiry dates and low-stock safety alerts across every mall.',
    img: '/media/stockroom.webp',
    alt: 'Stockroom aisles and shelving',
    pos: 'left',
    shape: 'wide',
    href: '/modules/inventory',
  },
  {
    title: 'AUTOMATED REORDERING',
    caption: 'Move purchase orders from pending approval through shipping and delivery.',
    img: '/media/logistics.webp',
    alt: 'Warehouse replenishment forklift and racks',
    pos: 'right',
    shape: 'square',
    href: '/modules/reordering',
  },
  {
    title: 'TENANT DIRECTORY',
    caption: 'Keep store contacts, floor locations, lease end dates and register status together.',
    img: '/media/apparel-racks.webp',
    alt: 'Apparel store interior with racks',
    pos: 'left',
    shape: 'tall',
    href: '/modules/tenants',
  },
  {
    title: 'POS SALES ANALYTICS',
    caption: 'Compare top-earning stores by date and inspect weekly sales trends.',
    img: '/media/retail-pos.webp',
    alt: 'Retail store counter and register screen',
    pos: 'right',
    shape: 'wide',
    href: '/modules/sales',
  },
  {
    title: 'STAFF & ROSTERS',
    caption: 'Assign mall zones, plan daily shifts and follow active store audits.',
    img: '/media/team-meeting.webp',
    alt: 'Operations team coordinating schedules',
    pos: 'left',
    shape: 'tall',
    href: '/modules/staff',
  },
  {
    title: 'EXPORT CENTER',
    caption: 'Download clean CSV, formatted Excel workbooks and printable PDF reports.',
    img: '/media/analytics.webp',
    alt: 'Analytics spreadsheet and charts on laptop',
    pos: 'right',
    shape: 'wide',
    href: '/modules/exports',
  },
];

export function renderLandingPage(rootEl) {
  rootEl.innerHTML = `
    <div class="lp-root" id="lpRoot">
      ${renderPublicNavbar({ isDetailPage: false })}

      <main>
        <!-- 2 & 3. HERO + CLEAN EXPANDING TRANSITION -->
        <section class="lp-hero-stage" id="lpHeroStage" aria-label="Hero">
          <div class="lp-container">
            <div class="lp-hero__center">
              <h1 class="lp-display lp-hero__headline">
                <span class="lp-hero__line">
                  <span class="lp-hero-word">BYE BYE</span>
                  <span class="lp-hero-word lp-hero-italic" id="lpHeroItalic1">SPREADSHEETS...</span>
                </span>
                <span class="lp-hero__line lp-hero__line--two">
                  <span class="lp-hero-word lp-hero-italic" id="lpHeroItalic2">HELLO</span>
                  <span class="lp-hero-window" id="lpHeroWindow" aria-hidden="true">
                    ${HERO_WINDOW_PHOTOS.map((p, i) => `
                      <img
                        src="${p.src}"
                        alt=""
                        class="lp-hero-window__img ${i === 0 ? 'is-active' : ''}"
                        loading="eager"
                        decoding="${i === 0 ? 'sync' : 'async'}"
                      >
                    `).join('')}
                  </span>
                  <span class="lp-hero-word">MEGASTORE</span>
                </span>
              </h1>
            </div>
          </div>

          <div class="lp-hero__footer">
            <div class="lp-container lp-hero__footer-inner">
              <p class="lp-hero__sub">Inventory, reordering, sales and tenants in one place.</p>
              <button type="button" class="lp-hero__down" id="lpHeroDownBtn" aria-label="Scroll to Modules">
                <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" aria-hidden="true">
                  <line x1="12" y1="5" x2="12" y2="19"></line>
                  <polyline points="19 12 12 19 5 12"></polyline>
                </svg>
              </button>
            </div>
          </div>

          <!-- Solid Ink Panel + Transparent Logo (shown cleanly on unpin handoff >= 80%) -->
          <div class="lp-hero-curtain" id="lpHeroCurtain" aria-hidden="true">
            <img src="/brand/logo-dark-transparent.png" alt="" class="lp-hero-curtain__logo">
          </div>
        </section>

        <!-- 4. MODULES (Cream — Centered Ink Words, Equal-Gap Alternating Photos) -->
        <section class="lp-modules" id="modules" aria-labelledby="lpModulesTag">
          <div class="lp-container">
            <div class="lp-modules__head">
              <span class="lp-tag lp-tag--on-cream" id="lpModulesTag">MODULES</span>
            </div>

            <div class="lp-modules__stack" id="lpModulesStack">
              ${MODULES_LIST.map((mod) => `
                <a
                  href="${mod.href}"
                  data-slanted-link
                  class="lp-module-item lp-module-item--photo-${mod.align}"
                >
                  <span class="lp-display lp-module-word">${mod.word}</span>
                  <span class="lp-module-photo" data-cursor="view">
                    <img src="${mod.img}" alt="${escapeHTML(mod.alt)}" loading="lazy" decoding="async">
                  </span>
                </a>
              `).join('')}
            </div>

            <div class="lp-modules__foot">
              <p class="lp-modules__summary">
                Every stockroom, purchase order, tenant lease and staff roster coordinated in one shared mall workspace.
              </p>
              ${renderPublicButton({
                href: '#about',
                scrollTarget: '#about',
                label: 'SEE HOW IT WORKS',
                variant: 'ink',
                route: false,
              })}
            </div>
          </div>
        </section>

        <!-- 5. ABOUT (Cream, Thin Top Divider) -->
        <section class="lp-about" id="about" aria-labelledby="lpAboutHeadline">
          <div class="lp-container lp-about__grid">
            <div class="lp-about__left">
              <div>
                <span class="lp-tag lp-tag--on-cream">ABOUT US</span>
              </div>

              <div>
                <h2 class="lp-display lp-about__title" id="lpAboutHeadline">
                  ONE CONSOLE<br>FOR BUSY MALLS
                </h2>
                <p class="lp-about__copy">
                  Megastore replaces scattered store spreadsheets and manual purchase emails with clear stock alerts, guided order approvals and mall-wide visibility.
                </p>
                ${renderPublicButton({
                  href: '#platform',
                  scrollTarget: '#platform',
                  label: 'LEARN MORE',
                  variant: 'ink',
                  route: false,
                })}
              </div>
            </div>

            <div class="lp-about__media" id="lpAboutMedia">
              <img
                src="/media/mall-atrium.webp"
                alt="Multi-level shopping mall arcade interior"
                class="lp-about__img"
                id="lpAboutImg"
                loading="lazy"
                decoding="async"
              >
            </div>
          </div>
        </section>

        <!-- 6. SHOWCASE (Ink — Pinned Headline Behind Left/Right Cards + Button After Last Card) -->
        <section class="lp-showcase" id="platform" aria-labelledby="lpShowcaseHeadline">
          <div class="lp-container">
            <div class="lp-showcase__pinned" id="lpShowcasePinned">
              <span class="lp-tag lp-tag--on-ink">PLATFORM</span>
              <h2 class="lp-display lp-showcase__headline" id="lpShowcaseHeadline">
                MALL<br>OPERATIONS
              </h2>
            </div>

            <div class="lp-showcase__cards" id="lpShowcaseCards">
              ${SHOWCASE_CARDS.map((card) => `
                <a
                  href="${card.href}"
                  data-slanted-link
                  class="lp-showcase-card lp-showcase-card--${card.pos} lp-showcase-card--${card.shape}"
                >
                  <div class="lp-showcase-card__media" data-cursor="view">
                    <img src="${card.img}" alt="${escapeHTML(card.alt)}" loading="lazy" decoding="async">
                  </div>
                  <div class="lp-showcase-card__meta">
                    <h3 class="lp-showcase-card__title">${escapeHTML(card.title)}</h3>
                    <p class="lp-showcase-card__caption">${escapeHTML(card.caption)}</p>
                  </div>
                </a>
              `).join('')}
            </div>

            <div class="lp-showcase__cta-row">
              ${renderPublicButton({
                href: '#modules',
                scrollTarget: '#modules',
                label: 'VIEW ALL MODULES',
                variant: 'cream',
                route: false,
              })}
            </div>
          </div>
        </section>

        <!-- 7. CTA (Ink) -->
        <section class="lp-cta" id="cta" aria-labelledby="lpCtaHeadline">
          <div class="lp-container lp-cta__grid">
            <div class="lp-cta__left">
              <span class="lp-tag lp-tag--on-ink">GET STARTED</span>
              <h2 class="lp-display lp-cta__headline" id="lpCtaHeadline">
                WORK<br>SMARTER<br>TODAY
              </h2>
              ${renderPublicButton({
                href: '/login',
                label: 'GET STARTED',
                variant: 'cream',
              })}
            </div>

            <div class="lp-cta__media" id="lpCtaMedia">
              <img
                src="/media/cashier-team.webp"
                alt="Retail associate operating checkout counter display"
                id="lpCtaImg"
                loading="lazy"
                decoding="async"
              >
            </div>
          </div>
        </section>
      </main>

      ${renderPublicFooter({ isDetailPage: false })}
    </div>
  `;

  initLandingMotion(rootEl);
}

function initLandingMotion(rootEl) {
  const { reduced, scrollToSection, cleanups } = initPublicPageShared(rootEl);
  const isDesktop = window.matchMedia('(min-width: 768px)').matches;

  // Clean up any leftover fixed hero expand overlay
  document.querySelectorAll('#lpHeroExpandOverlay').forEach((el) => el.remove());

  // Eagerly warm cache for remaining hero photos
  HERO_WINDOW_PHOTOS.slice(1).forEach((p) => {
    const pre = new Image();
    pre.src = p.src;
  });

  rootEl.querySelector('#lpHeroDownBtn')?.addEventListener('click', () => scrollToSection('#modules'));

  // Slanted Hero Image Window Rapid Photo Cycle (freezes while expanding)
  const windowImgs = Array.from(rootEl.querySelectorAll('.lp-hero-window__img'));
  let activePhotoIdx = 0;
  let isWindowFrozen = false;

  if (windowImgs.length > 1 && !reduced) {
    const cycleTimer = setInterval(() => {
      if (isWindowFrozen) return;
      windowImgs[activePhotoIdx]?.classList.remove('is-active');
      activePhotoIdx = (activePhotoIdx + 1) % windowImgs.length;
      windowImgs[activePhotoIdx]?.classList.add('is-active');
    }, 520);
    cleanups.push(() => clearInterval(cycleTimer));
  }

  const italic1 = rootEl.querySelector('#lpHeroItalic1');
  const italic2 = rootEl.querySelector('#lpHeroItalic2');

  if (reduced) {
    italic1?.classList.add('is-tilted');
    italic2?.classList.add('is-tilted');
    registerRouteCleanup(() => {
      cleanups.forEach((fn) => fn());
      ScrollTrigger.getAll().forEach((st) => st.kill());
    });
    return;
  }

  // Staged Intro (uses clip-path on heroWindow so getBoundingClientRect is exact from frame 0):
  // 1) Headline appears straight -> 2) Italics tilt in -> 3) Slanted image window opens
  const heroWords = rootEl.querySelectorAll('.lp-hero-word');
  const heroWindow = rootEl.querySelector('#lpHeroWindow');
  const heroFooter = rootEl.querySelector('.lp-hero__footer');
  const navEl = rootEl.querySelector('#lpNav');

  const closedWindowPoly = 'polygon(50% 0%, 50% 0%, 50% 100%, 50% 100%)';
  const slantedWindowPoly = 'polygon(10% 0%, 100% 0%, 90% 100%, 0% 100%)';
  const fullRectPoly = 'polygon(0% 0%, 100% 0%, 100% 100%, 0% 100%)';
  const bottomHiddenPoly = 'polygon(0% 100%, 100% 100%, 100% 100%, 0% 100%)';

  gsap.set(heroWindow, { clipPath: closedWindowPoly });
  gsap.set([italic1, italic2], { skewX: 0 });

  const loadTl = gsap.timeline({ defaults: { ease: 'power3.out' } });
  loadTl
    .from(heroWords, { y: 36, opacity: 0, duration: 0.55, stagger: 0.06, clearProps: 'transform,opacity' })
    .to([italic1, italic2], {
      skewX: -11,
      duration: 0.36,
      ease: 'power2.out',
      onComplete: () => {
        italic1?.classList.add('is-tilted');
        italic2?.classList.add('is-tilted');
        gsap.set([italic1, italic2], { clearProps: 'transform' });
      },
    })
    .to(heroWindow, { clipPath: slantedWindowPoly, duration: 0.45, ease: 'power3.out' }, '-=0.1')
    .from(navEl, { yPercent: -100, duration: 0.45, clearProps: 'transform' }, '-=0.3')
    .from(heroFooter, { y: 18, opacity: 0, duration: 0.4, clearProps: 'transform,opacity' }, '-=0.25');

  // Section 3: Exact-Slot Scrubbed Expansion -> Fullscreen -> Solid Ink Logo -> Unpin to Modules
  // Mounted directly on document.body so no transformed parent breaks fixed coordinates.
  const heroStage = rootEl.querySelector('#lpHeroStage');
  const heroCurtain = rootEl.querySelector('#lpHeroCurtain');

  const expandOverlay = document.createElement('div');
  expandOverlay.id = 'lpHeroExpandOverlay';
  expandOverlay.className = 'lp-hero-expand-overlay';
  expandOverlay.setAttribute('aria-hidden', 'true');
  expandOverlay.innerHTML = `
    <img src="${HERO_WINDOW_PHOTOS[0].src}" alt="" class="lp-hero-expand-overlay__img" id="lpHeroExpandImg">
    <div class="lp-hero-expand-overlay__ink" id="lpHeroExpandInk">
      <img src="/brand/logo-dark-transparent.png" alt="" class="lp-hero-expand-overlay__logo" id="lpHeroExpandLogo">
    </div>
  `;
  document.body.appendChild(expandOverlay);
  cleanups.push(() => expandOverlay.remove());

  const expandImg = expandOverlay.querySelector('#lpHeroExpandImg');
  const expandInk = expandOverlay.querySelector('#lpHeroExpandInk');
  const expandLogo = expandOverlay.querySelector('#lpHeroExpandLogo');

  let slotRect = { left: 0, top: 0, width: 120, height: 72 };
  const measureSlot = () => {
    if (!heroStage || !heroWindow) return;
    const stRect = heroStage.getBoundingClientRect();
    const wRect = heroWindow.getBoundingClientRect();
    if (wRect.width > 0 && wRect.height > 0) {
      slotRect = {
        left: wRect.left - stRect.left,
        top: wRect.top - stRect.top,
        width: wRect.width,
        height: wRect.height,
      };
    }
  };
  measureSlot();

  const syncVisibility = (progress) => {
    if (progress <= 0.002) {
      if (isWindowFrozen) isWindowFrozen = false;
      expandOverlay.style.display = 'none';
      if (heroWindow) heroWindow.style.visibility = 'visible';
      if (heroCurtain) heroCurtain.style.opacity = '0';
      return;
    }

    if (!isWindowFrozen) {
      isWindowFrozen = true;
      if (expandImg) expandImg.src = HERO_WINDOW_PHOTOS[activePhotoIdx].src;
    }
    if (heroWindow) heroWindow.style.visibility = 'hidden';

    if (progress >= 0.85) {
      if (heroCurtain) heroCurtain.style.opacity = '1';
      expandOverlay.style.display = 'none';
    } else {
      if (heroCurtain) heroCurtain.style.opacity = '0';
      expandOverlay.style.display = 'block';
    }
  };

  const heroScrollTl = gsap.timeline({
    scrollTrigger: {
      trigger: heroStage,
      start: 'top top',
      end: () => (window.innerWidth < 768 ? '+=105%' : '+=135%'),
      pin: true,
      scrub: 0.4,
      anticipatePin: 1,
      invalidateOnRefresh: true,
      onRefreshInit: measureSlot,
      onUpdate: (self) => syncVisibility(self.progress),
      onLeave: () => syncVisibility(1),
      onEnterBack: (self) => syncVisibility(self.progress),
      onLeaveBack: () => syncVisibility(0),
    },
  });

  heroScrollTl
    .fromTo(
      expandOverlay,
      {
        left: () => slotRect.left,
        top: () => slotRect.top,
        width: () => slotRect.width,
        height: () => slotRect.height,
        clipPath: slantedWindowPoly,
      },
      {
        left: 0,
        top: 0,
        width: () => document.documentElement.clientWidth,
        height: () => heroStage.offsetHeight || window.innerHeight,
        clipPath: fullRectPoly,
        duration: 0.5,
        ease: 'power2.inOut',
      },
      0
    )
    .fromTo(
      expandInk,
      { clipPath: bottomHiddenPoly },
      { clipPath: fullRectPoly, duration: 0.24, ease: 'power2.inOut' },
      0.5
    )
    .fromTo(
      expandLogo,
      { opacity: 0, scale: 0.94 },
      { opacity: 1, scale: 1, duration: 0.14, ease: 'power2.out' },
      0.66
    )
    .to({}, { duration: 0.2 });

  const recalcAfterReady = () => {
    measureSlot();
    ScrollTrigger.refresh();
  };

  if (document.fonts && document.fonts.ready) {
    document.fonts.ready.then(recalcAfterReady);
  }
  const onResizeRefresh = () => recalcAfterReady();
  window.addEventListener('resize', onResizeRefresh, { passive: true });
  cleanups.push(() => window.removeEventListener('resize', onResizeRefresh));

  // Section 4: Modules Word & Photo Differential Speeds
  rootEl.querySelectorAll('.lp-module-item').forEach((row, idx) => {
    const word = row.querySelector('.lp-module-word');
    const photo = row.querySelector('.lp-module-photo');
    const dir = idx % 2 === 0 ? 1 : -1;

    if (word && isDesktop) {
      gsap.fromTo(
        word,
        { y: 14 * dir },
        {
          y: -14 * dir,
          ease: 'none',
          scrollTrigger: {
            trigger: row,
            start: 'top bottom',
            end: 'bottom top',
            scrub: 0.4,
          },
        }
      );
    }

    if (photo) {
      gsap.fromTo(
        photo,
        { y: 34 * dir },
        {
          y: -34 * dir,
          ease: 'none',
          scrollTrigger: {
            trigger: row,
            start: 'top bottom',
            end: 'bottom top',
            scrub: 0.3,
          },
        }
      );
    }
  });

  // Section 5: About Tall Photo Parallax
  const aboutMedia = rootEl.querySelector('#lpAboutMedia');
  const aboutImg = rootEl.querySelector('#lpAboutImg');
  if (aboutMedia && aboutImg) {
    gsap.fromTo(
      aboutImg,
      { yPercent: -10 },
      {
        yPercent: 4,
        ease: 'none',
        scrollTrigger: {
          trigger: aboutMedia,
          start: 'top bottom',
          end: 'bottom top',
          scrub: true,
        },
      }
    );
  }

  // Section 6: Showcase Single Clean Pin Behind Left/Right Cards (Desktop only)
  const showcaseSection = rootEl.querySelector('#platform');
  const showcasePinned = rootEl.querySelector('#lpShowcasePinned');
  const showcaseCards = rootEl.querySelector('#lpShowcaseCards');
  if (showcaseSection && showcasePinned && showcaseCards && isDesktop) {
    ScrollTrigger.create({
      trigger: showcaseSection,
      start: 'top top',
      end: () => `+=${Math.max(240, showcaseCards.offsetHeight - showcasePinned.offsetHeight * 0.45)}`,
      pin: showcasePinned,
      pinSpacing: false,
      invalidateOnRefresh: true,
    });
  }

  // Section 7: CTA Close-up Parallax
  const ctaMedia = rootEl.querySelector('#lpCtaMedia');
  const ctaImg = rootEl.querySelector('#lpCtaImg');
  if (ctaMedia && ctaImg) {
    gsap.fromTo(
      ctaImg,
      { yPercent: -8 },
      {
        yPercent: 4,
        ease: 'none',
        scrollTrigger: {
          trigger: ctaMedia,
          start: 'top bottom',
          end: 'bottom top',
          scrub: true,
        },
      }
    );
  }

  const onLoadRefresh = () => ScrollTrigger.refresh();
  window.addEventListener('load', onLoadRefresh, { once: true });
  cleanups.push(() => window.removeEventListener('load', onLoadRefresh));

  registerRouteCleanup(() => {
    cleanups.forEach((fn) => fn());
    ScrollTrigger.getAll().forEach((st) => st.kill());
  });
}
