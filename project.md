# MallMatrix v2 — Master Project Specification (`PROJECT.md`)

> **Product:** MallMatrix v2 — Multi-Tenant Mall Operations, Inventory, Automated Reordering & POS Analytics Platform
>
> **Scope:** Complete, production-ready web application (non-AI, deterministic operations platform powered **exclusively by Supabase** — PostgreSQL, Auth, RLS, RPC/Triggers, and Storage — with a Vanilla JS + Vite SPA frontend).

---

## 1. Product Vision & Core Capabilities

**MallMatrix v2** is a centralized operations console for shopping mall operators and retail managers overseeing multiple mall properties (`MALL-001` through `MALL-008+`) and dozens of tenant retail stores.

### Core Modules
1. **Executive Dashboard:** Real-time multi-mall KPIs (MTD revenue, critical stock-outs, overdue rent), dynamic sales trend charts, and live module health summaries.
2. **Inventory Management:** Multi-batch SKU catalog with expiry/perishable tracking, safety-buffer alerts, bulk restocking, SKU CRUD, and browser-side CSV/Excel ingestion directly to Supabase.
3. **Reordering & Purchase Order (PO) System:** End-to-end PO lifecycle (`Pending` → `Approved` → `Shipped` → `Delivered` / `Rejected` / `Archived`), batch replenishment for low-stock SKUs, PDF PO generation, and automatic inventory stock increment upon delivery via a PostgreSQL trigger/RPC.
4. **POS Sales Analytics:** Date-filtered store revenue bar charts, sortable store performance leaderboard, 7-day trend sparklines, and turnover rate tracking.
5. **Tenant Stores Directory:** Grid and list directory of all mall tenants with floor/category/status filtering, lease expiry alerts, manager contact info, POS heartbeat monitoring, and new tenant onboarding.
6. **Staff Management:** Mall staff duty roster, zone assignments, shift scheduling, active audit tracking, and full staff CRUD.
7. **Export Center:** Client-side CSV, formatted Excel (`.xlsx`), and multi-page PDF reporting across all modules with export history tracking.
8. **User Profile, Auth & Governance:** Supabase Auth login/logout/password reset, role-based access control (`Admin`, `Mall Manager`, `Staff`) enforced via Supabase Row-Level Security (RLS), user preferences, and live audit logging.

---

## 2. System Architecture & Tech Stack (100% Supabase-Backed)

No custom Python/FastAPI server is required. All data reads, writes, auth, file uploads, and transactional workflows run directly between the Vite SPA and Supabase.

| Layer | Technology | Responsibility |
| :--- | :--- | :--- |
| **Frontend** | Vanilla JS (ES Modules), HTML5, CSS3, **Vite 6** | Single-Page Application (SPA) with Light/Dark themes, USD/INR currency switching, responsive layout, `Ctrl+K` command palette. |
| **Supabase Client** | **`@supabase/supabase-js`** | Direct PostgreSQL queries/mutations, Auth session management, RPC calls, and Storage uploads. |
| **Client Import / Export** | **SheetJS (`xlsx`)**, **jsPDF**, **jsPDF-AutoTable** | Browser-side CSV/Excel parsing (for bulk upload into Supabase) and CSV, styled Excel, single-PO PDF, and multi-page executive PDF exports. |
| **Database & Logic** | **Supabase PostgreSQL 17** (Tables, Views, RPCs, Triggers, RLS) | Primary relational datastore, role-based security policies (RLS), and atomic server-side transactions (e.g., PO delivery → stock increment). |
| **Auth & Storage** | **Supabase Auth** & **Supabase Storage** | Email/password authentication, password reset, JWT session handling, and profile avatar storage (`avatars` bucket). |
| **Hosting** | **Vercel** (Frontend SPA) | Static SPA deployment with rewrite (`/(.*) -> /index.html`). |

---

## 3. User Roles & Permissions (Supabase Auth + RLS)

Authentication is handled by **Supabase Auth**. Permissions are enforced both in the UI and at the database level via **PostgreSQL Row-Level Security (RLS)** policies referencing `profiles.role`.

| Feature / Action | Admin | Mall Manager | Staff |
| :--- | :---: | :---: | :---: |
| View Dashboard, Inventory, Sales, Tenants | Yes | Yes | Yes |
| Add / Edit SKUs & Bulk Restock | Yes | Yes | Restock request only |
| Delete SKUs | Yes | Yes | No |
| Create Purchase Orders (Single / Batch) | Yes | Yes | Yes |
| Approve / Reject / Ship / Deliver POs | Yes | Yes | No |
| Onboard / Edit Tenant Stores | Yes | Yes | No |
| Manage & Schedule Staff | Yes | Yes | View Only |
| Upload CSV / Excel Datasets | Yes | Yes | No |
| Export Reports (CSV / Excel / PDF) | Yes | Yes | Yes |
| Manage Global System Settings | Yes | No | No |

---

## 4. Global Layout & Navigation

### Public Routes
- `/` (`/landing`, `/home`) — Public marketing landing page with hero video, navigation bar, and Sign In / Get Started CTAs.
- `/login` (`/signin`) — Supabase Auth sign-in form with email/password validation, show/hide password toggle, "Remember me", and "Forgot password?" reset flow.
- `*` — 404 Not Found page with redirect to `/dashboard`.

### Protected App Shell (`#appLayout`)
- **Collapsible Sidebar (`250px` / `72px`):**
  - Brand logo (`/`) + `"Create New Order"` CTA button.
  - Navigation links: `Dashboard` (`/dashboard`), `Inventory` (`/inventory`), `Reordering System` (`/reordering`), `Manage Sales` (`/sales`), `Staff Management` (`/staff`), `Tenant Stores` (`/tenants`), `Export Center` (`/export`), and `Inventory Settings` (opens Settings Modal).
  - User profile footer (`/profile`) + Logout button.
- **Two-Row Top Header:**
  - **Utility Row:** Mobile drawer toggle, Global Search (`Ctrl+K` command palette), Mall Switcher dropdown (`MALL-001`–`MALL-008`), live date chip, Refresh Data button, Notifications dropdown (real critical stock alerts, overdue rent tenants, pending POs), Light/Dark theme toggle, and Profile dropdown.
  - **Page Header Row:** Breadcrumbs, page title/subtitle, persistent `"Upload CSV"` button (parses `.csv`/`.xlsx` in browser with SheetJS and batch-upserts directly to Supabase), context-aware Export dropdown (`CSV`, `Excel`, `PDF` with filtered/all scope), and view-specific Primary CTA button.
- **Global Overlays:** Toast notification stack, inline retryable error banner, `Ctrl+K` Command Palette, Settings Modal (USD/INR currency & export totals toggle), and CSV/Excel Upload Modal.

---

## 5. Page-by-Page Functional Specifications

### 5.1 Dashboard (`/dashboard`)
- **Top KPI Strip (3 Cards):**
  1. **MTD Revenue:** Aggregated from `sales_daily_v2` / `dashboard_kpis_v2` with live period-over-period growth % and active POS store count.
  2. **Stock-Out Alerts:** Live count of Critical SKUs (`stock < minBuffer * 0.5`) and Low Buffer SKUs (`stock <= minBuffer`) from `inventory_v2`.
  3. **Rent Overdue:** Total `ar_overdue_inr` and exact count of overdue tenant stores from `dashboard_kpis_v2` / `tenants_v2`.
- **Sales Trend Chart:** Interactive SVG trend chart backed by `sales_daily_v2` with working timeframe toggles (`7 Days`, `30 Days`, `90 Days`), displaying total period revenue, transaction count, and average basket value.
- **Operations Overview Grid (5 Clickable Cards):** Live summary cards for `Inventory`, `Sales`, `Tenants`, `Staff`, and `Reordering`—each displaying real Supabase metrics and navigating to its respective page on click.

### 5.2 Inventory Management (`/inventory`)
- **Toolbar:** Search (name, SKU, tenant, category), dynamic Category filter, and `"Low stock only"` toggle.
- **Bulk Actions:** Selecting rows reveals a bulk action bar to restock selected SKUs via a Supabase RPC (`bulk_restock_inventory`).
- **Table (9 Columns, Sortable & Paginated):** Checkbox, Product Details, SKU Code (with batch/lot badge), Tenant Store, Category, Stock Qty + computed Status Pill (`Negative Stock`, `Expired`, `Expiring Soon`, `Out of Stock`, `Critical`, `Low Buffer`, `Healthy`), Min Buffer, Unit Price, and Row Actions (`Restock` / `Edit`).
- **Modals & Drawers:**
  - **Add / Edit SKU Modal:** Validated form with dynamic Tenant dropdown (`MallState.tenants`), inserting/updating directly in `inventory_v2`.
  - **Restock Side Drawer:** Auto-calculates suggested replenishment qty `max(1, (minBuffer * 3) - stock)`, vendor selection with lead time, live cost preview, and `"Create PO"` insert into `reordering_v2`.

### 5.3 Reordering System (`/reordering`)
- **Metrics Strip (4 Cards):** `Pending Approval Queue`, `Pending PO Valuation`, `Delivered This Cycle`, and `On-Time Logistics Rate` (computed dynamically from `delay_days` and `supplier_lead_time_days`).
- **Toolbar & Table:** Search + status filter (`Pending`, `Approved`, `Shipped`, `Delivered`, `Rejected`) over a 7-column PO table.
- **Workflow Transitions (Persisted to `reordering_v2`):**
  - `Pending` → `Approve` (sets `approved_by`) or `Reject` (requires reason via Reject Modal).
  - `Approved` → `Ship`.
  - `Shipped` → `Deliver` (calls `deliver_purchase_order` RPC or DB trigger to **atomically update `po_status` and increment `qty_on_hand` / `qty_available` in `inventory_v2`**).
  - `Delivered` / `Rejected` → `Archive`.
- **Batch Reorder Modal:** Scans all low-stock SKUs (`stock <= minBuffer`), previews quantities and estimated PO value, and bulk-inserts `Pending` POs into `reordering_v2`.
- **PO Detail Slide-Over Drawer:** Shows 4-step fulfillment timeline, vendor/SLA metadata, line items, `"Download PO (PDF)"` button, and workflow action buttons.

### 5.4 Manage Sales (`/sales`)
- **Date Range Toolbar:** `Today`, `7 Days`, `30 Days`, and `Custom` (start/end date pickers) that query `sales_daily_v2` by `report_date` directly via Supabase.
- **Revenue by Store Bar Chart:** Interactive SVG bar chart of the top 6 stores with hover tooltips and period total.
- **Store Performance Leaderboard Table:** Sortable 8-column table displaying Rank, Tenant Store, Mall Location, Units Sold, Period Gross Sales, real 7-Day Trend Sparkline + WoW %, Turnover Rate bar, and POS Status.

### 5.5 Tenant Stores (`/tenants`)
- **Summary Strip (4 Cards):** `Total Stores`, `POS Online`, `POS Offline`, and `Leases Expiring (90d)` (calculated against current system date).
- **Toolbar:** Search, Floor filter, Category filter, Status filter (`Active`, `Offline`, `Lease Expiring`), Sort dropdown, and persisted Grid/List view toggle.
- **Directory Views:** Paginated Grid cards and 9-column List table with quick-action menus (`View details`, `Call manager`, `Email manager`, `Export CSV/PDF`).
- **Tenant Detail Drawer:** Displays manager contact, lease & rent status, POS telemetry, 7-day sales mini bar chart, and top 5 low-stock SKUs for that store (with `"Filter in Inventory"` shortcut).
- **Onboard / Edit Tenant Modal:** 10-field validated form inserting/updating `tenants_v2`.

### 5.6 Staff Management (`/staff`)
- **Duty Roster Table:** Backed by `staff_v2` displaying Staff Name & ID, Role, Assigned Mall Zone, Shift Status, Shift Timing, Active Audits, Contact, and Edit/Delete actions.
- **Add / Schedule Staff Modal:** Allows Admins and Mall Managers to add staff, assign mall zones, set shift timings, and update duty status directly in `staff_v2`.

### 5.7 Export Center (`/export`)
- **Bulk Exports:** `"Full Report (PDF)"` (3-page landscape executive report) and `"Export Everything (Excel)"` (5-sheet styled `.xlsx` workbook).
- **Dataset Cards (5 Modules):** Individual `CSV`, `Excel`, and `PDF` exports for Inventory, Purchase Orders, Sales, Staff, and Tenants with date-range and summary-totals options.
- **Export History:** Tracks the last 10 generated exports with file name, scope, format, record count, and timestamp.

### 5.8 My Profile (`/profile`)
- **Summary Card:** Avatar upload (stored in Supabase Storage `avatars` bucket), employee details, and live operational stats.
- **6 Tabs:**
  1. `Personal info` — Editable profile details saved to `profiles`.
  2. `Work details` — Role, department, reporting manager, shift timing, assigned zones, and RBAC permission summary.
  3. `Contact & emergency` — Work communication and emergency contact details saved to `profiles`.
  4. `Security` — Live password update via `supabase.auth.updateUser({ password })`.
  5. `Preferences` — Language, currency (`INR`/`USD`), timezone, date format, theme (`Light`/`Dark`), and notification preferences synced to `profiles`.
  6. `Activity` — Filterable, paginated audit trail queried from `audit_logs`.

---

## 6. Database Schema & Supabase Functions (PostgreSQL)

### Existing Core Telemetry Tables (`supabase_v2_schema.sql`)
- **`sales_daily_v2`** — PK `(mall_id, sales_record_id)`: Daily POS sales, discounts, returns, net collections, transactions, footfall, reconciliation diffs.
- **`inventory_v2`** — PK `(mall_id, inventory_id)`: Multi-batch SKU stock, expiry dates, unit cost/MRP/selling price, `qty_on_hand`, `qty_available`, `reorder_point`, `safety_stock`, `stock_status`.
- **`reordering_v2`** — PK `(mall_id, reorder_id)`: PO numbers, suppliers, lead times, ordered/received quantities, unit costs, GST, totals, `po_status`, delivery dates, `delay_days`.
- **`dashboard_kpis_v2`** — PK `(snapshot_date, mall_id, store_id)`: Store-level KPI snapshots across all malls (`mtd_net_sales_inr`, `ar_overdue_inr`, `occupancy_cost_ratio_pct`, `lease_expiry_days_left`, `inventory_health_score`).

### Extension Tables (`supabase_v2_extensions.sql`)
- **`profiles`** — PK `id (auth.users.id)`: User profile, RBAC `role` (`Admin`, `Mall Manager`, `Staff`), `avatar_url`, `emergency_contact`, `preferences`.
- **`tenants_v2`** — PK `id`, Unique `(mall_id, store_id)`: Tenant store directory, manager contacts, lease start/end dates, monthly rent, rent status, POS heartbeat.
- **`staff_v2`** — PK `id`: Mall staff roster, role, assigned zone, shift status/times, active audits, contact info.
- **`audit_logs`** — PK `id`: Timestamped user actions (`user_id`, `mall_id`, `category`, `action`, `details`).

### PostgreSQL RPC Functions & Triggers
- **`deliver_purchase_order(p_mall_id TEXT, p_reorder_id TEXT)` (RPC):** Atomically sets `po_status = 'Delivered'`, records `actual_delivery_date = CURRENT_DATE`, increments `qty_on_hand` and `qty_available` on the matching `(mall_id, store_id, sku_id)` row in `inventory_v2`, and writes an entry to `audit_logs`.
- **`bulk_restock_inventory(p_mall_id TEXT, p_items JSONB)` (RPC):** Atomically increments `qty_on_hand` and `qty_available` for multiple `inventory_id`s in a single transaction and logs to `audit_logs`.
- **`handle_new_user()` (Auth Trigger):** Automatically inserts a default `profiles` row whenever a new user is created in `auth.users`.

### Supabase Storage
- **`avatars` Bucket:** Public-read, authenticated-write bucket scoped by `auth.uid()` for user profile photos.

---

## 7. Frontend Supabase Service Layer (`frontend/src/services/`)

All data operations live in clean, modular ES service files using a shared `supabase` client (`frontend/src/services/supabaseClient.js`):

- **`supabaseClient.js`:** Initializes `createClient(VITE_SUPABASE_URL, VITE_SUPABASE_ANON_KEY)`.
- **`auth.js`:** `signIn`, `signOut`, `resetPassword`, `updatePassword`, `getSession`, `onAuthStateChange`.
- **`api.js`:**
  - `fetchMallBootstrap(mallId)` — Parallel Supabase `.select()` queries for `inventory_v2`, `reordering_v2`, `dashboard_kpis_v2`, `sales_daily_v2`, `tenants_v2`, and `staff_v2`.
  - `createSku`, `updateSku`, `deleteSku`, `bulkRestockSkus` (RPC).
  - `createPurchaseOrder`, `batchCreatePurchaseOrders`, `updatePOStatus`, `deliverPurchaseOrder` (RPC).
  - `fetchSalesByDateRange(mallId, startDate, endDate)` & `fetchSalesTrend(mallId, days)`.
  - `onboardTenant`, `updateTenant`.
  - `createStaff`, `updateStaff`, `deleteStaff`.
  - `uploadDatasetCSV(dataset, file, mallId)` — Parses `.csv`/`.xlsx` client-side via SheetJS (`XLSX.read`) and batch-upserts (250 rows/batch) directly into Supabase.
  - `logAuditEvent(category, action, details)` & `fetchAuditLogs(category, page)`.
- **`profile.js`:** `getProfile`, `updateProfile`, `uploadAvatar` (Supabase Storage), `removeAvatar`.

---

## 8. Development & Deployment Runbook

### Local Development
1. **Configure Environment (`frontend/.env`):**
   ```env
   VITE_SUPABASE_URL=https://vxskwkgznjzxtgszxpms.supabase.co
   VITE_SUPABASE_ANON_KEY=<your-anon-key>
   ```
2. **Run Frontend:**
   ```bash
   cd frontend
   npm install
   npm run dev
   ```
3. **Database Setup:**
   - Apply `supabase_v2_schema.sql` and `supabase_v2_extensions.sql` (tables, RLS policies, RPCs, and `avatars` bucket) in the Supabase SQL Editor.

### Production Verification
- `cd frontend && npm run build` completes with zero errors.
- Zero references to FastAPI (`localhost:8000`), Langflow, Groq, or AI Copilot remain in the frontend.
- All CRUD flows (Inventory, Reordering, Tenants, Staff, Profile, CSV Upload) persist to Supabase and survive a hard browser refresh.
- RLS policies block unauthorized `Staff` users from approving POs, onboarding tenants, or mutating staff records.