# SmartServe — Product Requirements Document (PRD) v2

**Status:** Draft v2 — Phase 0 prerequisites pending.
**Companion to:** `docs/SmartServe_SRS_v2.md` (SRS v2, derived from this PRD).
**Source of truth:** `C:\SmartServe\SmartServe_Project_Document.pdf` (SmartServe_Project_Document.pdf, v1.0).
**Predecessor:** `docs/SmartServe_PRD.md` (v0.1, superseded — describes a different product; retained for audit).
**Cross-references:** `US-#` (user stories), `B#` (blockers, see §10).

> **Note on v2 scope.** v0.1 of this document described an order / reservation / table-management system. That is **not** the SmartServe product. v2 corrects the scope to ingredient inventory, batch & expiry tracking, food waste recording, purchase orders, and supplier management, per the source project document.

---

## Executive Summary

SmartServe is a single-tenant, staff-only web application for one named restaurant. It replaces paper and spreadsheet tracking of ingredients, batches, waste, and supplier orders with a single source of truth that the owner, manager, kitchen staff, and storekeeper all use from tablet and desktop browsers.

**What the owner and sponsor sign off on here:** the scope, the four roles, the dashboard, the success criteria, and the seven Phase 0 prerequisites in §10. Engineering detail lives in the SRS.

### The four roles (feature-level permission matrix)

| Capability | Owner | Manager | Kitchen Staff | Storekeeper |
|---|:-:|:-:|:-:|:-:|
| Manage users (invite, deactivate) | Yes | — | — | — |
| System settings (thresholds, lead times) | Yes | — | — | — |
| Manage ingredients (CRUD, categories) | Yes | Yes | — | — |
| Manage suppliers (CRUD, preferred links) | Yes | Yes | — | Yes |
| Manage storage locations | Yes | Yes | — | — |
| Receive stock against a PO | Yes | Yes | — | Yes |
| Receive stock without a PO (manual) | Yes | Yes | — | Yes |
| Record consumption / kitchen usage | Yes | Yes | Yes | — |
| Record food waste | Yes | Yes | Yes | — |
| Manual stock adjustment (reason required) | Yes | Yes | — | Yes |
| Transfer stock between locations | Yes | Yes | — | Yes |
| Create purchase order (draft) | Yes | Yes | — | Yes |
| Approve purchase order | Yes | Yes | — | — |
| Mark PO as submitted / sent | Yes | Yes | — | Yes |
| View reports / dashboard | Yes | Yes | Yes (limited) | Yes (limited) |
| View audit log | Yes | Yes | — | — |
| Request account erasure (self) | Yes | Yes | Yes | Yes |

A full action-level matrix (~50 rows) is in the SRS §4.

### Dashboard (what the owner sees every morning)

A single responsive page with five sections, refreshed on page load, with a visible `Last refreshed: HH:MM` timestamp.

1. **Stock status** — count of ingredients currently at or below their low-stock threshold, with a link to the full list.
2. **Soon-to-expire batches** — list of batches entering the `expiry_alert_lead_days` window per ingredient, sorted by expiry date, with batch ID, ingredient, quantity remaining, and location.
3. **Recent waste (last 7 days)** — total estimated cost impact, top 3 most-wasted ingredients, link to the full waste log.
4. **Pending purchase orders** — count of POs in `draft`, `approved`, `submitted` states, with the oldest `expected_delivery_date` highlighted.
5. **Low-stock alerts (bell-icon badge counter)** — number of currently-active low-stock alerts, clickable to the alerts list.

A bell-icon in the top navigation aggregates in-app alerts across all four alert types (low-stock, expiry, pending-PO, waste-trend). Email alerts are sent **only for expiry** (soon-to-expire and expired) per §6.3.

### Success criteria (v1)

| ID | Criterion | Measurement | Target |
|---|---|---|---|
| SC-1 | The named restaurant's owner confirms SmartServe replaces the existing ingredient / batch / PO / waste workflow | Owner sign-off | 100% of named workflows migrated |
| SC-2 | Time to record a waste event (kitchen staff, tablet) | Measured end-to-end | < 30 seconds p95 |
| SC-3 | Expiry email delivery (per ingredient lead time) | Logged | 100% of batches entering the lead-time window receive one email |
| SC-4 | Uptime during a 30-day post-launch window, business hours | Azure Monitor | ≥ 99% |
| SC-5 | Right-to-erasure request turnaround for staff accounts | Manual + logged | ≤ 30 days (per B6) |

---

## 1. Product Overview

### 1.1 Purpose

SmartServe is a restaurant operations web application for a single named restaurant. It digitizes ingredient inventory, batch and expiry tracking, food waste recording, purchase ordering, and supplier management. v1 serves exactly one restaurant location. There are no customers in the system; all users are staff.

### 1.2 Target Users (v1)

| Population | Description | Auth path |
|---|---|---|
| Owner / Administrator | Single named owner; full system access including user management and system settings | ASP.NET Core Identity + JWT |
| Manager | Day-to-day operations lead; approves POs, manages ingredients/suppliers/locations, full read of reports and audit log | ASP.NET Core Identity + JWT |
| Kitchen Staff | Chefs; record consumption and waste; read-only on stock and reports | ASP.NET Core Identity + JWT |
| Storekeeper | Receiving and stock accuracy; receives against POs, raises POs, records waste, performs manual adjustments | ASP.NET Core Identity + JWT |

### 1.3 In Scope (v1)

- Ingredient catalog with categories and units of measure.
- Per-ingredient low-stock threshold (numeric, set by Owner).
- Per-ingredient expiry alert lead time (in days, set by Owner).
- Batch tracking with internal batch ID and optional supplier lot number, received date, expiry date, location, quantity, cost.
- Storage locations (Dry store, Cold store, Freezer, Bar — minimum 4 seeded, owner can add more).
- Five stock movement types: Receive, Consume, Waste, Adjust, Transfer.
- Food waste recording with reason, notes, recorded-by, and calculated cost impact.
- Supplier management (CRUD, active/inactive, payment terms).
- Preferred supplier per ingredient.
- Purchase order workflow: draft → approved (by Manager/Owner) → submitted → received.
- Single-step Manager/Owner approval on POs (no multi-level or threshold-based approval in v1).
- Basic dashboard: stock status, soon-to-expire batches, recent waste, pending POs, low-stock alert count.
- In-app alerts (bell-icon + dashboard widget) for: low-stock, expiry, pending/partial PO, waste-trend.
- Email alerts (SMTP) for expiry only.
- Right-to-erasure workflow for staff accounts.
- Audit log for auth events, all stock movements, PO state transitions, manual adjustments, user admin, erasure requests.
- Single responsive web UI; tablet-first.

### 1.4 Deferred to v2 (parking lot — see Appendix A)

- Reporting export (CSV / Excel / PDF).
- Multi-level or threshold-based PO approval.
- Supplier performance scoring.
- Email alerts for low-stock, waste-trend, and PO-overdue (in-app only in v1).
- Auto-refresh dashboard / live updates.
- Per-user configurable alert thresholds (v1 uses system-wide per-ingredient thresholds).
- Rolling-average low-stock suggestions.
- FEFO enforcement at write time (v1 exposes FEFO order only).
- Multi-tenancy (single restaurant only).
- Native mobile applications.
- Integration with external POS, accounting, or supplier portals.
- Multi-currency and multi-language support.

### 1.5 Out of Scope (never for this product)

- Point-of-sale (POS) or payment processing.
- Customer-facing interfaces of any kind.
- Online ordering, reservations, or table management.
- Loyalty programs, marketing, CRM.
- AI features: recommendations, demand forecasting, dynamic pricing, voice assistant.
- Native mobile applications (the responsive web app is the only client).
- Multi-currency (single currency, EUR, in v1).
- Multi-language (English only in v1).
- Multi-tenancy (a separate deployment per restaurant is the v1 model; co-tenant deployments are a different product).

---

## 2. Goals and Non-Goals

### 2.1 Business Goals

- Replace the named restaurant's existing paper / spreadsheet tracking for ingredients, batches, waste, and supplier orders.
- Provide a single source of truth for ingredient cost, stock on hand, batch ages, and supplier performance inputs.
- Enable data-driven decisions on purchasing, menu engineering (via waste trends), and supplier negotiation.
- Establish a data and operational baseline that v2 features (reporting export, supplier scoring, multi-tenant chains) can build on.

### 2.2 Non-Goals (v1)

- Replacing any accounting, payroll, or POS system.
- Customer-facing functionality of any kind.
- Real-time collaboration features (presence indicators, live cursors).
- Offline mode (the app requires connectivity; no offline cache in v1).

---

## 3. User Stories

User stories are grouped by role. Each story has stable `US-#` IDs that the SRS will trace to specific functional requirements (`FR-#`). Acceptance criteria are written to be testable in isolation.

### 3.1 Owner / Administrator

- **US-O1:** As Owner, I can invite, deactivate, and re-activate staff users so that only current staff have access.
  - *Acceptance:* Owner can enter name, email, and role (Manager / Kitchen Staff / Storekeeper); the system creates the user with a `must_reset_password` flag and emails a one-time setup link via SMTP. Deactivated users cannot log in but their historical stock movements and audit events remain attributed.
- **US-O2:** As Owner, I can set system-wide per-ingredient settings (low-stock threshold, expiry alert lead time, preferred supplier, cost per unit) so that the system's alerts and reporting match our operation.
  - *Acceptance:* Each ingredient has editable numeric fields `low_stock_threshold` (with unit), `expiry_alert_lead_days` (integer ≥ 0), `preferred_supplier_id` (nullable), `cost_per_unit` (decimal). Changes take effect on the next alert evaluation cycle.
- **US-O3:** As Owner, I can manage storage locations (add, rename, deactivate) so that stock can be tracked by physical location.
  - *Acceptance:* At least 4 locations are seeded (Dry store, Cold store, Freezer, Bar). Owner can add more with a name and type. Deactivated locations cannot be the destination of new transfers but still appear in historical reports.
- **US-O4:** As Owner, I have full read access to the audit log so that I can investigate discrepancies.
  - *Acceptance:* Audit log is filterable by event type, actor, date range, and subject entity. Events are append-only; no edit or delete UI is exposed to any role.
- **US-O5 (deferred to v2):** As Owner, I can export reports (CSV / PDF) for accounting and analysis. Out of v1 scope; see Appendix A.

### 3.2 Manager

- **US-M1:** As Manager, I can create, edit, and submit purchase orders so that suppliers receive accurate orders.
  - *Acceptance:* A PO has supplier, one or more lines (ingredient, quantity, unit, unit price, expected delivery date), status (`draft` → `approved` → `submitted` → `partially_received` → `received` / `cancelled`). Manager can save as draft, edit drafts, and submit approved POs.
- **US-M2:** As Manager, I can approve POs created by Storekeeper or myself so that only authorized orders reach suppliers.
  - *Acceptance:* Only `draft` POs are approvable. Approval records the approver, timestamp, and moves the PO to `approved`. No multi-level approval; no threshold-based routing.
- **US-M3:** As Manager, I can manage ingredients, suppliers, and locations so that the catalog stays current.
  - *Acceptance:* Full CRUD for ingredients, suppliers, and locations per the permission matrix. Soft-delete (is_active = false) is used; hard-delete is governed by the retention policy (B5).
- **US-M4:** As Manager, I can view all reports and the audit log so that I can investigate and report up.
  - *Acceptance:* Same report set as Owner; audit log is read-only.
- **US-M5:** As Manager, I can record any stock movement type (Receive, Consume, Waste, Adjust, Transfer) so that I can correct or cover for any role during service.
  - *Acceptance:* Manager has all stock-write capabilities; the same audit and validation rules apply as for the role that normally performs the action.

### 3.3 Kitchen Staff

- **US-K1:** As Kitchen Staff, I can record consumption (kitchen usage) so that ingredient stock reflects what was used.
  - *Acceptance:* The consume screen shows open batches for the selected ingredient, sorted by expiry date ascending (FEFO order). Staff pick a batch, enter quantity and unit (defaults to the ingredient's unit), submit. The system's chosen batch is the one shown at the top of the list; staff may pick a different one (FEFO is exposed, not enforced).
- **US-K2:** As Kitchen Staff, I can record food waste so that we learn from it.
  - *Acceptance:* Required fields: ingredient, quantity, unit, reason (one of: Expired / Spoiled / Damaged / Preparation waste / Overproduction / Accidental loss / Other), date/time (defaults to now). Optional: free-text notes. The waste list shows the calculated cost impact (`quantity × ingredient.cost_per_unit`).
- **US-K3:** As Kitchen Staff, I can read stock status and reports (limited view) so that I know what is available during service.
  - *Acceptance:* Kitchen Staff sees current stock per ingredient and the dashboard, but does **not** see unit cost or cost-impact figures on reports.
- **US-K4:** As Kitchen Staff, I cannot edit master data (ingredients, suppliers, users) so that catalog integrity is preserved.
  - *Acceptance:* UI hides the relevant menu items; API rejects unauthorized calls with HTTP 403.

### 3.4 Storekeeper

- **US-S1:** As Storekeeper, I can receive stock against a purchase order so that received quantities update batch records.
  - *Acceptance:* Storekeeper opens a `submitted` PO, marks lines as fully or partially received, and the system creates one or more `Batch` records (one per received line) and a corresponding `Receive` stock movement. PO status moves to `partially_received` or `received` based on the cumulative received quantity.
- **US-S2:** As Storekeeper, I can receive stock without a purchase order (e.g. walk-in / emergency purchases) so that deliveries are not lost.
  - *Acceptance:* Manual receive requires ingredient, supplier (mandatory), quantity, unit, location, received date, optional expiry date, optional supplier lot number, optional cost per unit (defaults to the ingredient's `cost_per_unit` if blank). A `Receive` stock movement is recorded.
- **US-S3:** As Storekeeper, I can create draft purchase orders so that the Manager can review and approve.
  - *Acceptance:* Storekeeper creates a PO in `draft` state; cannot approve or submit (no permission escalation).
- **US-S4:** As Storekeeper, I can perform manual stock adjustments with a reason so that discrepancies are corrected and explained.
  - *Acceptance:* Adjustment form requires a reason (free text, minimum 5 characters). Adjustment is recorded as a stock movement with `movement_type = Adjust` and is audit-logged.
- **US-S5:** As Storekeeper, I can transfer stock between locations so that the physical movement of goods is reflected.
  - *Acceptance:* Transfer form requires from-location, to-location, batch, quantity, unit, and optional reason. Two movements are recorded (one out of source, one in to destination) with a shared `transfer_group_id` for audit traceability.
- **US-S6:** As Storekeeper, I can record food waste so that receiving-side waste (e.g. damaged in delivery) is captured.
  - *Acceptance:* Same fields and validation as US-K2.

### 3.5 All Staff (cross-cutting)

- **US-X1:** As any staff member, I can log in, change my password, and request deletion of my account.
  - *Acceptance:* Login uses email + password. Password reset uses a one-time email link via SMTP. Account deletion creates an `ErasureRequest` record; the user is anonymized in active tables (name → `Anonymized <user_id>`, email cleared, login disabled) and historical stock movements and audit events are retained with the anonymized reference per the retention policy (B5, B6).
- **US-X2:** As any staff member, I can see in-app alerts relevant to my role so that I am notified during service.
  - *Acceptance:* Bell-icon badge in the top navigation shows the count of unread, unacknowledged alerts. Alerts are role-scoped (Kitchen Staff and Storekeeper do not see cost-impact figures).

---

## 4. Functional Scope

| Capability | Primary service | Notes |
|---|---|---|
| Authentication, authorization, user management | Auth Service | ASP.NET Core Identity + JWT |
| Ingredient catalog, batches, locations, movements, suppliers, POs | Inventory Service | Tightly coupled; one service in v1 |
| Dashboard, reports | Reporting Service | Read-only, separate from Inventory for query safety |
| Email (SMTP) | Inline in Inventory Service | No separate Notification Service in v1 (deferred to v2) |

Three backend services total: Auth, Inventory, Reporting. Notification logic is inline in the Inventory Service. Frontend is one responsive Next.js application with role-based routes.

---

## 5. Constraints and Assumptions

### 5.1 Constraints

- **Hosting:** Azure, EU region (specific region TBD on justified target market).
- **Database:** Azure Database for PostgreSQL Flexible Server.
- **Frontend:** One responsive Next.js application, role-based routes.
- **Backend runtime:** .NET 8 with EF Core.
- **Team:** 3 experienced .NET / full-stack developers. One is appointed tech lead (B1).
- **Timeline:** 11–13 working days, planning estimate only, not a delivery commitment.
- **Auth model:** Single IdP (ASP.NET Core Identity + JWT) for all four staff roles.
- **Currency / language:** EUR / English only in v1.
- **Client devices:** Tablet-first responsive design; usable on older tablets; restaurant Wi-Fi is the baseline network.

### 5.2 Assumptions

| # | Assumption | Validated by |
|---|---|---|
| A1 | The project sponsor confirms v1 serves one named restaurant. | B2 (sponsor names restaurant + city) |
| A2 | The named restaurant owner is available for requirements elicitation in Phase 1. | Tech lead (sponsor-facilitated) |
| A3 | An external privacy counsel / DPO-as-a-service provider can be engaged for staff + supplier PII review. | B3 (sponsor approves budget) |
| A4 | A free-tier or low-cost transactional SMTP provider is sufficient for expiry alerts and PO / account-setup emails. | B4 (tech lead picks and documents provider) |
| A5 | The restaurant will use the system from one location only; remote access is via web browser, not native apps. | B2 + product decision (out of scope: native mobile) |

---

## 6. Cross-Cutting Requirements

### 6.1 Authentication and Authorization

- **All four staff roles** authenticate via ASP.NET Core Identity; the Auth Service issues a signed JWT on successful login.
- JWT signing key is stored in Azure Key Vault. No key material in source control or service configuration.
- **Authorization** is role-based: `owner`, `manager`, `kitchen_staff`, `storekeeper`. Role is embedded as a claim in the JWT.
- A full action-level permission matrix (~50 rows) is in the SRS §4.1; the executive summary version is in §1 of this PRD.
- Session lifetime: access token 8 hours (single restaurant shift), refresh token 30 days; details in the Auth ADR (companion document, to be produced in Phase 2).

### 6.2 Data Retention and GDPR Posture

SmartServe processes two categories of personal data: **staff PII** (name, email, login history) and **supplier contact PII** (contact person name, email, phone). No customer PII is in the system.

- A one-page **Data Retention Policy** is required before any PII is stored. It is drafted by the tech lead and reviewed by external privacy counsel (B3, B5).
- Specific retention periods for staff profiles, supplier contacts, stock movements, audit events, backups, and legally required records are **placeholders pending B5 and B6**.
- **No GDPR-compliance claim is made in this PRD or any derived document until B5 and B6 are resolved.**
- Right-to-erasure (US-X1) is in scope; it applies to staff accounts. Anonymization (not hard delete) is used for staff whose historical stock movements and audit events must be retained for legal / accounting reasons per B6.

### 6.3 Notification Mechanism (Email)

- v1 uses the simplest maintainable approach: notification logic lives inline in the Inventory Service. No separate Notification Service.
- Email provider: a reliable free-tier / low-cost SMTP service, chosen and documented by the tech lead before Phase 2 design (B4). Examples (any one is acceptable): SendGrid free tier, Mailgun sandbox, AWS SES sandbox, Gmail SMTP via app password, Azure Communication Services Email free tier.
- **Email is sent for:**
  - Account setup / password reset (Auth Service).
  - Expiry alerts (Inventory Service): one email per batch when it enters the `expiry_alert_lead_days` window; one email per batch on the day it expires.
  - PO submission to supplier (Inventory Service): the PO is emailed to the supplier's contact email.
- **In-app alerts (bell-icon + dashboard widget) cover:** low-stock, expiry (in addition to email), pending / partially-received POs, recent-waste summary.
- SMS and push notification are out of scope for v1.

### 6.4 Observability

- Azure-native monitoring: Azure Monitor + Application Insights + Log Analytics. Concrete observability design is a Phase 2 deliverable; specific requirements (NFR-OBS-*) are in the SRS §5.5.
- Audit events are emitted for: authentication events, all stock movements (Receive, Consume, Waste, Adjust, Transfer), PO state transitions, manual adjustments, user admin actions, right-to-erasure requests.

### 6.5 Security

- Secrets in Azure Key Vault: JWT signing key, DB credentials, SMTP credentials.
- All inter-service and client-service traffic over HTTPS.
- STRIDE-style threat model for the auth flow is a Phase 2 deliverable (companion document; see SRS §12).
- Input validation and output encoding at every service boundary.
- Dependency scanning in CI; high-severity vulnerabilities block merge.
- Penetration testing is **not** a v1 deliverable.

### 6.6 Performance Targets (summary; full NFRs in SRS §5)

- p95 page load < 2 seconds on typical restaurant Wi-Fi.
- All API endpoints p95 < 500 ms under nominal load (definition in SRS §5.1).
- Tablet-first responsive design; usable on older tablets (≥ 4 GB RAM, released 2018+).

---

## 7. Data Model (overview)

The full data model with cardinality, keys, and indexes is in the SRS §7. The following 14 entities are anticipated:

| Entity | Purpose |
|---|---|
| `User` | Staff identity, role, status, login audit fields |
| `Ingredient` | Catalog item with thresholds, lead times, cost, preferred supplier |
| `UnitOfMeasure` | Reference table: kg, g, l, ml, pcs, box |
| `StorageLocation` | Dry store, Cold store, Freezer, Bar, … |
| `Supplier` | Supplier CRUD with contact, payment terms, active flag |
| `IngredientSupplier` | Join: preferred supplier, supplier SKU, last unit price |
| `Batch` | Internal batch ID + optional supplier lot; quantity remaining tracked |
| `StockMovement` | All 5 movement types; reason and notes captured |
| `PurchaseOrder` | PO header with state machine |
| `PurchaseOrderLine` | PO line items |
| `Alert` | In-app alerts (low-stock, expiry, PO, waste-trend) |
| `ErasureRequest` | Right-to-erasure workflow records |
| `AuditEvent` | Append-only audit log |
| `EmailRecord` | Record of email attempts (for retry and audit) |

**Single-tenant note:** None of the above entities includes a `restaurant_id` column or tenant discriminator in v1 (B2 confirms single-tenant).

---

## 8. Release Plan

### 8.1 Phases

| Phase | Duration | Purpose | Gate |
|---|---|---|---|
| 0 — Prerequisites | 1–2 calendar days (sponsor time) | Tech lead appointed; restaurant + city named; privacy counsel engaged; SMTP provider chosen; retention policy drafted | B1, B2, B3, B4, B5, B6, B7 closed |
| 1 — Requirements | 2 working days | Detailed requirements with the restaurant owner; finalized thresholds, lead times, storage locations, categories | Owner sign-off on exec summary of PRD v2 |
| 2 — Design | 2 working days | Schema, contracts, ADRs (Auth ADR, SMTP ADR), threat model, retention policy final | All Phase 2 docs reviewed; counsel sign-off on retention |
| 3 — Implementation | 4–5 working days | Auth + Inventory + Reporting services, Next.js app, DB, SMTP integration | Code complete; migrations runnable locally |
| 4 — Testing | 2 working days | Integration, auth smoke, right-to-erasure smoke, a11y smoke, alert smoke | Test report signed |
| 5 — Deployment | 1 working day | Azure EU region; SMTP credentials; production seed; rollback runbook | Production smoke green |

### 8.2 Re-estimation trigger

The 11–13 day total is a planning estimate, not a delivery commitment. The schedule is re-estimated after Phase 1 sign-off, external counsel feedback, and SMTP provider choice (B4).

---

## 9. Definition of Done (v1)

SmartServe v1 is done when all of the following are true:

1. The named restaurant's owner has signed off on the Executive Summary of this PRD.
2. All seven Phase 0 prerequisites (B1–B7) are closed and recorded in §10.
3. The system passes the verification plan in SRS §9.
4. Production smoke (SRS §9) is green in the chosen EU Azure region.
5. The rollback runbook has been rehearsed and the rehearsal record is filed.
6. The Data Retention Policy has been signed by external privacy counsel.

---

## 10. Phase 0 Prerequisites (Blockers)

These items must be closed before this PRD can be considered final. Each is a configuration or staffing fact, not a scope question.

| ID | Blocker | Owner | Current status | What it blocks |
|---|---|---|---|---|
| B1 | Tech lead identity | Sponsor | TBD | All owner-attributed work in §8 |
| B2 | Restaurant name and city | Sponsor | TBD | Seed data, dashboard greeting, scope confirmation |
| B3 | External privacy counsel engaged | Sponsor | Planned, not engaged | B5, B6, GDPR posture claims |
| B4 | SMTP provider choice documented | Tech lead (TBD) | Not started | Phase 2 email ADR, expiry-alert implementation |
| B5 | Data Retention Policy drafted | Tech lead (TBD) + counsel | Not started | Right-to-erasure implementation, schema design |
| B6 | Right-to-erasure SLA confirmed | External counsel | Unknown | SC-5, US-X1 implementation |
| B7 | Authoritative restaurant name and city used in system | Sponsor | TBD | Production seed, dashboard greeting |

Old v0.1 blockers B5 (Entra External ID verification), B8 (final IdP), and B9 (final email provider) are **removed**: this is a staff-only system with a single auth model, and email is any reliable SMTP (B4).

---

## 11. Approval — Executive Summary

| Role | Name | Sign-off (scope, dashboard, matrix) |
|---|---|---|
| Project sponsor | _TBD_ | _Pending_ |
| Restaurant owner | _TBD — see B2_ | _Pending_ |

Sign-off here authorizes Phase 2 (design) to proceed. Full-doc sign-off is at the end of the SRS.

---

## Appendix A — v2 Parking Lot

Items deferred from v1 with rough sizing and dependencies. None of these block v1.

| Item | Rough effort | Dependency on v1 |
|---|---|---|
| Reporting export (CSV / Excel / PDF) | 1–2 days | Reporting Service exists |
| Multi-level or threshold-based PO approval | 1 day | PO state machine in place |
| Supplier performance scoring (on-time delivery, defect rate) | 3–5 days | PO receive data + supplier CRUD |
| Email alerts for low-stock, waste-trend, PO-overdue | 0.5 day | SMTP integration exists |
| Auto-refresh dashboard / live updates | 1 day | Dashboard + SignalR or polling |
| Per-user configurable alert thresholds | 1 day | Threshold model exists |
| Rolling-average low-stock suggestions | 2 days | Sufficient movement history |
| FEFO enforcement at write time (with override) | 1–2 days | Batch + movement model in place |
| Multi-tenancy | 4–6 weeks | Substantial; product redesign |
| Native mobile applications | 3–6 weeks | API stability |
| External POS / accounting / supplier-portal integration | Variable | API contracts stable |
| Multi-currency | 1–2 days | Schema change + UI |
| Multi-language | 2–4 days | Translation pipeline |

---

## Document Control

| Field | Value |
|---|---|
| Version | v2 (Draft) |
| Predecessor | v0.1 (`docs/SmartServe_PRD.md`, superseded; describes a different product) |
| Companion | `docs/SmartServe_SRS_v2.md` (derived) |
| Source | `SmartServe_Project_Document.pdf` |
| Author | Tech lead (TBD, B1) |
| Reviewer | Sponsor, restaurant owner, external privacy counsel |
| Last updated | 2026-10-12 |

---

*End of PRD v2 (Draft).*
