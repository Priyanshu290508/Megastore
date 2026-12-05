/**
 * MEGASTORE — Shared Module Detail Page Template (/modules/:slug)
 * Implements all 6 modules (Inventory, Reordering, Sales, Tenants, Staff, Exports)
 * in plain, mall-manager-friendly language without technical DB/code jargon.
 */

import gsap from 'gsap';
import { ScrollTrigger } from 'gsap/ScrollTrigger';
import { MallState } from '../core/state.js';
import { registerRouteCleanup } from '../core/router.js';
import { renderBreadcrumbs } from '../core/breadcrumbs.js';
import { escapeHTML } from '../utils/formatters.js';
import { prefersReducedMotion } from '../utils/motion.js';
import {
  renderPublicNavbar,
  renderPublicFooter,
  renderPublicButton,
  renderRollText,
  initPublicPageShared,
} from './landingShared.js';

gsap.registerPlugin(ScrollTrigger);

export const MODULE_DETAIL_CONFIGS = {
  inventory: {
    slug: 'inventory',
    name: 'Inventory',
    tag: 'MODULE 01 / INVENTORY',
    titleLines: ['INVENTORY', 'CONTROL'],
    lead: 'Track every product batch, expiry date and safety buffer across all mall properties in one shared stockroom view.',
    heroBg: '#D9541E',
    heroText: '#111111',
    isDarkHero: false,
    consoleHref: '/login',
    heroImage: '/media/stockroom.webp',
    heroImageAlt: 'High-density mall retail stockroom bins and inventory racking',
    tags: ['SAFETY BUFFERS', 'BATCH TRACKING', 'EXPIRY ALERTS'],
    questionLines: [
      'HOW DO YOU CATCH',
      'STOCK-OUTS BEFORE',
      'TENANT STORES',
      'LOSE SALES?',
    ],
    howImage: '/media/logistics.webp',
    howImageAlt: 'Fulfillment forklift and palletized inventory replenishment',
    howText:
      'Every store SKU is organized in one searchable, sortable catalog with clear batch and expiry details. Items highlight automatically when stock drops near safety thresholds, approaches expiry, or falls out of stock. Mall managers can select multiple low items for bulk restocking or open the reorder drawer directly beside the table. The console inventory view connects to live store records in the data integration phase.',
    facts: [
      { value: '7', label: 'Clear stock status labels from Negative Stock to Healthy' },
      { value: '9', label: 'Sortable inventory columns with batch and lot details' },
      { value: '3', label: 'Team access roles: Admin, Mall Manager and Staff' },
      { value: '3X', label: 'Safety buffer multiplier suggested for restock quantities' },
    ],
    nextModule: {
      slug: 'reordering',
      title: 'REORDERING',
      href: '/modules/reordering',
      bg: '#EAE2D3',
      text: '#111111',
      isDark: false,
    },
  },

  reordering: {
    slug: 'reordering',
    name: 'Reordering',
    tag: 'MODULE 02 / REORDERING',
    titleLines: ['AUTOMATED', 'REORDERING'],
    lead: 'Create single or batch purchase orders for low stock and track every order from pending approval through confirmed delivery.',
    heroBg: '#EAE2D3',
    heroText: '#111111',
    isDarkHero: false,
    consoleHref: '/login',
    heroImage: '/media/logistics.webp',
    heroImageAlt: 'Warehouse replenishment shelving and orange forklift',
    tags: ['PURCHASE ORDERS', 'BATCH RESTOCK', 'DELIVERY TRACKING'],
    questionLines: [
      'WHY WAIT FOR',
      'EMPTY SHELVES TO',
      'CHASE SUPPLIERS',
      'BY EMAIL?',
    ],
    howImage: '/media/containers.webp',
    howImageAlt: 'Freight and supply chain containers ready for delivery',
    howText:
      'Raise individual purchase orders from any low-stock product or generate batch orders across all stores below their safety buffer in one step. Managers review vendor lead times, approve or reject requests with recorded notes, and mark shipments as sent. Confirming delivery automatically updates store inventory counts, and every order includes a printable PDF copy.',
    facts: [
      { value: '4', label: 'Order workflow steps from Pending to Approved, Shipped and Delivered' },
      { value: '4', label: 'Metric cards tracking queue count, order value, deliveries and on-time rate' },
      { value: 'PDF', label: 'Printable purchase orders generated directly inside the browser' },
      { value: 'AUTO', label: 'Store inventory counts update automatically when delivery is confirmed' },
    ],
    nextModule: {
      slug: 'sales',
      title: 'SALES',
      href: '/modules/sales',
      bg: '#1F4E46',
      text: '#F3EEE3',
      isDark: true,
    },
  },

  sales: {
    slug: 'sales',
    name: 'Sales',
    tag: 'MODULE 03 / SALES',
    titleLines: ['POS SALES', 'ANALYTICS'],
    lead: 'Compare tenant store revenue across any timeframe and spot top performers and week-over-week shifts quickly.',
    heroBg: '#1F4E46',
    heroText: '#F3EEE3',
    isDarkHero: true,
    consoleHref: '/login',
    heroImage: '/media/retail-pos.webp',
    heroImageAlt: 'Modern retail checkout counter with tablet register',
    tags: ['REVENUE CHARTS', 'STORE LEADERBOARD', 'TREND LINES'],
    questionLines: [
      'WHICH TENANT STORES',
      'ARE GROWING AND',
      'WHICH NEED HELP',
      'THIS WEEK?',
    ],
    howImage: '/media/analytics.webp',
    howImageAlt: 'Laptop displaying retail charts and sales comparisons',
    howText:
      'Switch cleanly between Today, 7 Days, 30 Days or a custom calendar range to compare mall revenue side by side. A bar chart highlights the top six earning stores at a glance, complete with hover totals for fast checks. Below the chart, an eight-column leaderboard ranks every store with units sold, 7-day trend sparklines, turnover rates and register health.',
    facts: [
      { value: '4', label: 'Date filter options: Today, 7 Days, 30 Days and Custom range' },
      { value: 'TOP 6', label: 'Highest-earning stores visualised in the interactive revenue bar chart' },
      { value: '8', label: 'Sortable leaderboard columns covering rank, sales, turnover and register status' },
      { value: '7-DAY', label: 'Trend lines showing week-over-week direction for every store' },
    ],
    nextModule: {
      slug: 'tenants',
      title: 'TENANTS',
      href: '/modules/tenants',
      bg: '#D4942A',
      text: '#111111',
      isDark: false,
    },
  },

  tenants: {
    slug: 'tenants',
    name: 'Tenants',
    tag: 'MODULE 04 / TENANTS',
    titleLines: ['TENANT', 'DIRECTORY'],
    lead: 'Keep every retail store, lease end date, register status and store manager contact organised in one place.',
    heroBg: '#D4942A',
    heroText: '#111111',
    isDarkHero: false,
    consoleHref: '/login',
    heroImage: '/media/apparel-racks.webp',
    heroImageAlt: 'Minimalist apparel retail boutique interior inside a shopping mall',
    tags: ['STORE DIRECTORY', 'LEASE ALERTS', 'REGISTER STATUS'],
    questionLines: [
      'WHERE DO YOU CHECK',
      'EXPIRING LEASES AND',
      'OFFLINE REGISTERS',
      'AT ONCE?',
    ],
    howImage: '/media/mall-atrium.webp',
    howImageAlt: 'Multi-level shopping mall gallery and tenant storefronts',
    howText:
      'Browse every shop across mall floors using either visual store cards or a compact table list. Filter quickly by floor, retail category, or status while four summary cards surface total stores, registers online or offline, and leases expiring within 90 days. Click any tenant to inspect manager phone and email details, recent sales and low-stock products.',
    facts: [
      { value: '2', label: 'Switchable directory layouts: visual card grid and compact list table' },
      { value: '90D', label: 'Lease expiry alerts flagging upcoming store renewals within 90 days' },
      { value: '4', label: 'Summary cards for total stores, POS online, POS offline and expiring leases' },
      { value: 'LIVE', label: 'Register online and offline status displayed beside store lease details' },
    ],
    nextModule: {
      slug: 'staff',
      title: 'STAFF',
      href: '/modules/staff',
      bg: '#24364D',
      text: '#F3EEE3',
      isDark: true,
    },
  },

  staff: {
    slug: 'staff',
    name: 'Staff',
    tag: 'MODULE 05 / STAFF',
    titleLines: ['STAFF &', 'ROSTERS'],
    lead: 'Plan floor shifts, assign staff to specific mall zones and follow active store audits with clear role permissions.',
    heroBg: '#24364D',
    heroText: '#F3EEE3',
    isDarkHero: true,
    consoleHref: '/login',
    heroImage: '/media/team-meeting.webp',
    heroImageAlt: 'Mall operations staff reviewing shift schedules together',
    tags: ['SHIFT SCHEDULING', 'ZONE COVERAGE', 'ROLE ACCESS'],
    questionLines: [
      'WHO IS COVERING',
      'EACH MALL ZONE',
      'AND RUNNING FLOOR',
      'AUDITS TODAY?',
    ],
    howImage: '/media/cashier-team.webp',
    howImageAlt: 'Store associate assisting shoppers at counter',
    howText:
      'Keep shift timings, assigned mall zones, contact details and active audit counts in one clear team roster. Admins and Mall Managers can add staff members, update duty status and adjust schedules cleanly without messy side spreadsheets. Floor staff have view access to the roster so shifts stay transparent while roster edits stay protected.',
    facts: [
      { value: '3', label: 'Access roles across the platform: Admin, Mall Manager and Staff' },
      { value: '2', label: 'Management roles (Admin and Mall Manager) able to schedule and edit rosters' },
      { value: 'VIEW', label: 'Staff members have clear read-only access to view shifts and zones' },
      { value: '1', label: 'Unified duty table covering zone coverage, shift times and active audits' },
    ],
    nextModule: {
      slug: 'exports',
      title: 'EXPORTS',
      href: '/modules/exports',
      bg: '#E4DAC6',
      text: '#111111',
      isDark: false,
    },
  },

  exports: {
    slug: 'exports',
    name: 'Exports',
    tag: 'MODULE 06 / EXPORTS',
    titleLines: ['EXPORT', 'CENTER'],
    lead: 'Download clean CSV sheets, multi-tab Excel workbooks and executive PDF reports directly inside your browser.',
    heroBg: '#E4DAC6',
    heroText: '#111111',
    isDarkHero: false,
    consoleHref: '/login',
    heroImage: '/media/analytics.webp',
    heroImageAlt: 'Laptop displaying retail tables and summary charts',
    tags: ['CSV & EXCEL', 'EXECUTIVE PDF', 'EXPORT HISTORY'],
    questionLines: [
      'NEED BOARDROOM',
      'REPORTS WITHOUT',
      'REFORMATTING',
      'SPREADSHEETS?',
    ],
    howImage: '/media/mall-arch.webp',
    howImageAlt: 'Modern shopping mall interior promenade',
    howText:
      'Generate ready-to-share CSV, Excel and PDF downloads directly in your browser without server delays or manual formatting. Pick any single dataset — Inventory, Reordering, Sales, Staff or Tenants — or export everything together as a 5-sheet workbook or 3-page landscape PDF digest. Your last 10 downloads remain logged in export history for quick checks.',
    facts: [
      { value: '3', label: 'Export formats available: CSV, formatted Excel and printable PDF' },
      { value: '5', label: 'Operational datasets covered: Inventory, Reordering, Sales, Staff and Tenants' },
      { value: '3-PAGE', label: 'Landscape executive PDF report built directly in the browser' },
      { value: '5-SHEET', label: 'Complete multi-tab Excel workbook bundling every dataset' },
      { value: '10', label: 'Recent downloads saved in the local export history log' },
    ],
    nextModule: {
      slug: 'inventory',
      title: 'INVENTORY',
      href: '/modules/inventory',
      bg: '#D9541E',
      text: '#111111',
      isDark: false,
    },
  },
};

export function renderModuleDetailPage(rootEl, slug) {
  const mod = MODULE_DETAIL_CONFIGS[slug] || MODULE_DETAIL_CONFIGS.inventory;
  const heroBtnVariant = mod.isDarkHero ? 'cream' : 'ink';
  const tagBorder = mod.isDarkHero ? 'rgba(243,238,227,0.4)' : 'rgba(17,17,17,0.4)';
  const nextBorder = mod.nextModule.isDark ? 'rgba(243,238,227,0.4)' : 'rgba(17,17,17,0.4)';

  rootEl.innerHTML = `
    <div class="lp-root" id="lpModuleDetailRoot">
      ${renderPublicNavbar({ isDetailPage: true })}

      <main>
        <!-- 1. Full-Screen Solid Colour Hero -->
        <section
          class="md-hero"
          style="background-color:${mod.heroBg};color:${mod.heroText};"
          aria-labelledby="mdHeroTitle"
        >
          <div class="lp-container">
            <div id="mdBreadcrumbMount" class="md-breadcrumbs-wrap"></div>
            <span class="lp-tag" style="border-color:${tagBorder};color:${mod.heroText};">
              ${escapeHTML(mod.tag)}
            </span>
            <h1 class="lp-display md-hero__title" id="mdHeroTitle">
              ${mod.titleLines.map((line) => `<span class="md-hero-line" style="display:block;">${escapeHTML(line)}</span>`).join('')}
            </h1>
          </div>

          <div class="lp-container">
            <div class="md-hero__bottom">
              <p class="md-hero__lead">${escapeHTML(mod.lead)}</p>
              ${renderPublicButton({
                href: mod.consoleHref,
                label: 'SIGN IN TO EXPLORE',
                variant: heroBtnVariant,
              })}
            </div>
          </div>
        </section>

        <!-- 2. Full-Width Scaling & Parallax Image -->
        <section class="md-full-media" aria-label="${escapeHTML(mod.heroImageAlt)}">
          <div class="lp-container">
            <div class="md-full-media__frame" id="mdFullMediaFrame">
              <img
                src="${mod.heroImage}"
                alt="${escapeHTML(mod.heroImageAlt)}"
                class="md-full-media__img"
                id="mdFullMediaImg"
                decoding="async"
              >
            </div>
          </div>
        </section>

        <!-- 3. Ink Section: Tags + Giant Line-by-Line Question -->
        <section class="md-question-band" aria-labelledby="mdQuestionHeadline">
          <div class="lp-container">
            <div class="md-question__tags">
              ${mod.tags.map((t) => `<span class="lp-tag lp-tag--on-ink">${escapeHTML(t)}</span>`).join('')}
            </div>
            <h2 class="lp-display md-question__headline" id="mdQuestionHeadline">
              ${mod.questionLines.map((line) => `
                <span class="md-q-line">
                  <span class="md-q-line__inner">${escapeHTML(line)}</span>
                </span>
              `).join('')}
            </h2>
          </div>
        </section>

        <!-- 4. Two Columns: Small Photo Left + HOW IT WORKS Right -->
        <section class="md-how-band" aria-labelledby="mdHowTitle">
          <div class="lp-container md-how__grid">
            <div class="md-how__photo">
              <img src="${mod.howImage}" alt="${escapeHTML(mod.howImageAlt)}" loading="lazy" decoding="async">
            </div>
            <div>
              <span class="lp-tag lp-tag--on-ink" style="margin-bottom:18px;">WORKFLOW</span>
              <h2 class="lp-display" id="mdHowTitle" style="font-size:clamp(2.4rem,5vw,4.5rem);margin-bottom:18px;">
                HOW IT WORKS
              </h2>
              <p style="max-width:56ch;font-size:1.02rem;line-height:1.65;color:rgba(243,238,227,0.85);margin-bottom:28px;">
                ${escapeHTML(mod.howText)}
              </p>
              ${renderPublicButton({
                href: '/#modules',
                label: 'ALL MODULES',
                variant: 'cream',
              })}
            </div>
          </div>
        </section>

        <!-- 5. Large Fact Rows with Thin Dividers -->
        <section class="md-facts-band" aria-label="Module capabilities overview">
          <div class="lp-container">
            <span class="lp-tag lp-tag--on-ink" style="margin-bottom:28px;">KEY CAPABILITIES</span>
            <div>
              ${mod.facts.map((fact) => `
                <div class="md-fact-row">
                  <div class="lp-display md-fact-row__val">${escapeHTML(fact.value)}</div>
                  <div class="md-fact-row__label">${escapeHTML(fact.label)}</div>
                </div>
              `).join('')}
            </div>
          </div>
        </section>

        <!-- 6. Next Module Colour Banner -->
        <a
          href="${mod.nextModule.href}"
          data-slanted-link
          class="md-next-module"
          style="background-color:${mod.nextModule.bg};color:${mod.nextModule.text};"
        >
          <div class="lp-container md-next-module__inner">
            <div>
              <span class="lp-tag" style="border-color:${nextBorder};color:${mod.nextModule.text};">NEXT MODULE</span>
              <div class="lp-display md-next-module__title">
                ${renderRollText(mod.nextModule.title)}
              </div>
            </div>
            <div class="md-next-module__arrow" aria-hidden="true">&rarr;</div>
          </div>
        </a>
      </main>

      ${renderPublicFooter({ isDetailPage: true })}
    </div>
  `;

  renderBreadcrumbs(rootEl.querySelector('#mdBreadcrumbMount'), MallState);

  const { cleanups } = initPublicPageShared(rootEl);

  if (!prefersReducedMotion()) {
    const heroLines = rootEl.querySelectorAll('.md-hero-line');
    gsap.from(heroLines, {
      y: 42,
      opacity: 0,
      duration: 0.62,
      stagger: 0.08,
      ease: 'power3.out',
      clearProps: 'transform,opacity',
    });

    const fullFrame = rootEl.querySelector('#mdFullMediaFrame');
    const fullImg = rootEl.querySelector('#mdFullMediaImg');
    if (fullFrame && fullImg) {
      gsap.fromTo(
        fullFrame,
        { scale: 0.94 },
        {
          scale: 1,
          ease: 'none',
          scrollTrigger: {
            trigger: fullFrame,
            start: 'top bottom',
            end: 'top 25%',
            scrub: true,
          },
        }
      );
      gsap.fromTo(
        fullImg,
        { yPercent: -10 },
        {
          yPercent: 4,
          ease: 'none',
          scrollTrigger: {
            trigger: fullFrame,
            start: 'top bottom',
            end: 'bottom top',
            scrub: true,
          },
        }
      );
    }

    const qLines = rootEl.querySelectorAll('.md-q-line__inner');
    if (qLines.length) {
      gsap.from(qLines, {
        yPercent: 105,
        opacity: 0,
        duration: 0.65,
        stagger: 0.11,
        ease: 'power3.out',
        clearProps: 'transform,opacity',
        scrollTrigger: {
          trigger: '#mdQuestionHeadline',
          start: 'top 82%',
          once: true,
        },
      });
    }
  }

  registerRouteCleanup(() => {
    cleanups.forEach((fn) => fn());
    ScrollTrigger.getAll().forEach((st) => st.kill());
  });
}
