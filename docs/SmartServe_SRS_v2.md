# SmartServe — Software Requirements Specification (SRS) v2

**Status:** Draft v2 — Phase 0 prerequisites pending.
**Companion to:** `docs/SmartServe_PRD_v2.md` (PRD v2, the product source of truth).
**Source of truth:** `C:\SmartServe\SmartServe_Project_Document.pdf` (SmartServe_Project_Document.pdf, v1.0).
**Predecessor:** `docs/SmartServe_SRS.md` (v0.1, superseded; describes a different product; retained for audit).
**Cross-references:** `US-#` (PRD user stories), `FR-#` (functional requirements), `NFR-#` (non-functional requirements), `B#` (blockers, see §11).

> **Note on v2 scope.** v0.1 of this document specified an order / reservation / table-management system. That is **not** the SmartServe product. v2 specifies ingredient inventory, batch & expiry tracking, food waste recording, purchase orders, and supplier management, per the source project document and the PRD v2.

---

## 1. Scope

### 1.1 In Scope (v1)

- One named restaurant, single-tenant (per B2).
- Staff-only web app: ingredient catalog, batch & expiry, stock movements, food waste, POs, suppliers, locations, dashboard.
- Four roles: Owner, Manager, Kitchen Staff, Storekeeper (full permission matrix in §4.1).
- Three backend services: Auth, Inventory, Reporting.
- Frontend: one responsive Next.js application with role-based routes, tablet-first.
- Azure hosting in an EU region; PostgreSQL Flexible Server; .NET 8 + EF Core.
- ASP.NET Core Identity + JWT for all four roles.
- Transactional email via SMTP (provider chosen per B4).
- In-app alerts (bell-icon + dashboard widget) for low-stock, expiry, pending/partial POs, recent waste.
- Email alerts for expiry only.
- Right-to-erasure workflow for staff accounts.
- Audit log for auth events, all stock movements, PO state transitions, manual adjustments, user admin, erasure requests.

### 1.2 Out of Scope (v1)

- Point-of-sale (POS), payment processing, online ordering, reservations, table management.
- Customer-facing functionality of any kind.
- AI features (recommendations, forecasting, pricing, voice).
- Native mobile applications.
- Multi-tenancy.
- SMS / push notifications.
- Loyalty programs.
- Multi-currency (single currency, EUR, in v1).
- Multi-language (English only in v1).
- Reporting export (CSV / PDF) — deferred to v2 parking lot.
- Multi-level or threshold-based PO approval — deferred to v2.

---

## 2. Definitions and Acronyms

| Term | Definition |
|---|---|
| **v1** | First production release; single restaurant, single auth, no reporting export. |
| **v2** | Subsequent release; adds reporting export, multi-level PO approval, supplier scoring, etc. (parking lot in PRD Appendix A). |
| **Auth Service** | Backend service issuing and validating JWTs for all staff roles. |
| **Inventory Service** | Backend service for ingredients, batches, locations, movements, suppliers, POs, inline SMTP. |
| **Reporting Service** | Backend service for the dashboard and reports (read-only views over Inventory data). |
| **FEFO** | First-Expired-First-Out. v1 exposes FEFO order; v2 may enforce. |
| **FIFO** | First-In-First-Out. Exposed as a fallback order when batches have no expiry date. |
| **ADR** | Architecture Decision Record. |
| **DPIA** | Data Protection Impact Assessment. |
| **DPO** | Data Protection Officer. |
| **PII** | Personally Identifiable Information. |
| **SMTP** | Simple Mail Transfer Protocol; v1's email transport abstraction. |
| **EF Core** | Entity Framework Core. |
| **JWT** | JSON Web Token. |
| **A11y** | Accessibility. |
| **UoM** | Unit of Measure. |

---

## 3. System Context

### 3.1 Users and External Systems

| Actor / System | Type | Notes |
|---|---|---|
| Owner / Administrator | Human | Auth: ASP.NET Core Identity + JWT |
| Manager | Human | Auth: ASP.NET Core Identity + JWT |
| Kitchen Staff | Human | Auth: ASP.NET Core Identity + JWT |
| Storekeeper | Human | Auth: ASP.NET Core Identity + JWT |
| SMTP provider | External service | Transactional email; provider per B4 |
| Azure Key Vault | Internal | JWT signing key, SMTP credentials, DB credentials |
| Azure Monitor / App Insights | Internal | Logging, metrics, traces |

### 3.2 Deployment Topology (high level)

- All services and the Next.js app deploy to a single Azure region in the EU (specific region TBD on justified target market).
- Single-tenant: no `restaurant_id` / tenant column required in v1, contingent on B2.
- Data: Azure Database for PostgreSQL Flexible Server. Backups and logs reside in the same region.
- Secrets: Azure Key Vault.
- Three backend services, one frontend app, one PostgreSQL database.

### 3.3 Nominal Load (used for NFR targets)

- Concurrent users: 7 max (1 Owner + 1 Manager + 2–3 Kitchen Staff + 1–2 Storekeeper).
- Active ingredients: up to 500.
- Daily stock movements: up to 80 (Receive + Consume + Waste + Adjust + Transfer combined).
- Purchase orders per week: up to 15.
- Peak hour: Monday morning receiving (Storekeeper enters 5–10 PO receipts in 60 minutes).
- Network baseline: restaurant Wi-Fi (typical 10–50 Mbps shared, 20–80 ms latency).

---

## 4. Functional Requirements

Requirements are grouped by service and capability. Each has a stable `FR-#` ID; each traces back to a `US-#` in PRD v2.

### 4.1 Permission Matrix (action-level)

The matrix below is the **source of truth** for all authorization decisions. The executive summary's feature-level matrix in PRD v2 is a derived view.

Legend: ✓ = allowed, — = denied.

| # | Action | Owner | Manager | Kitchen Staff | Storekeeper |
|---|---|:-:|:-:|:-:|:-:|
| 1 | Invite user | ✓ | — | — | — |
| 2 | Deactivate / re-activate user | ✓ | — | — | — |
| 3 | Reset another user's password | ✓ | — | — | — |
| 4 | Edit own profile / change own password | ✓ | ✓ | ✓ | ✓ |
| 5 | Request own account erasure | ✓ | ✓ | ✓ | ✓ |
| 6 | Create ingredient | ✓ | ✓ | — | — |
| 7 | Edit ingredient | ✓ | ✓ | — | — |
| 8 | Deactivate ingredient (soft delete) | ✓ | ✓ | — | — |
| 9 | Edit per-ingredient threshold / lead time / cost | ✓ | — | — | — |
| 10 | Create supplier | ✓ | ✓ | — | ✓ |
| 11 | Edit supplier | ✓ | ✓ | — | ✓ |
| 12 | Deactivate supplier | ✓ | ✓ | — | ✓ |
| 13 | Set preferred supplier for ingredient | ✓ | ✓ | — | — |
| 14 | Create storage location | ✓ | ✓ | — | — |
| 15 | Edit storage location | ✓ | ✓ | — | — |
| 16 | Deactivate storage location | ✓ | ✓ | — | — |
| 17 | Receive stock against PO | ✓ | ✓ | — | ✓ |
| 18 | Receive stock without PO (manual) | ✓ | ✓ | — | ✓ |
| 19 | Record consumption (kitchen usage) | ✓ | ✓ | ✓ | — |
| 20 | Record food waste | ✓ | ✓ | ✓ | ✓ |
| 21 | Manual stock adjustment | ✓ | ✓ | — | ✓ |
| 22 | Transfer between locations | ✓ | ✓ | — | ✓ |
| 23 | Create PO (draft) | ✓ | ✓ | — | ✓ |
| 24 | Approve PO | ✓ | ✓ | — | — |
| 25 | Mark PO as submitted | ✓ | ✓ | — | ✓ |
| 26 | Cancel PO | ✓ | ✓ | — | — |
| 27 | View dashboard | ✓ | ✓ | ✓ (no cost figures) | ✓ (no cost figures) |
| 28 | View waste list with cost impact | ✓ | ✓ | — (cost column hidden) | — (cost column hidden) |
| 29 | View audit log | ✓ | ✓ | — | — |
| 30 | Export reports | — | — | — | — (v1; v2 parking lot) |
| 31 | Acknowledge in-app alert | ✓ | ✓ | ✓ | ✓ |
| 32 | Configure SMTP provider (system setting) | ✓ | — | — | — |

Any action not listed defaults to **denied**.

### 4.2 Auth Service

| ID | Requirement | Source | Status |
|---|---|---|---|
| FR-AUTH-1 | The Auth Service shall issue a signed JWT to a staff user upon successful login. | US-X1 | Active |
| FR-AUTH-2 | The JWT signing key shall be stored in Azure Key Vault; no key material in source control or service configuration. | PRD §6.1 | Active |
| FR-AUTH-3 | The Auth Service shall validate JWTs presented by other services and reject expired or tampered tokens. | PRD §6.1 | Active |
| FR-AUTH-4 | The Auth Service shall support password reset via a one-time email link, using the SMTP provider chosen in B4. | US-X1 | Active |
| FR-AUTH-5 | The Auth Service shall record every authentication event (login success, login failure, logout, password reset request, password change) in the audit log. | US-X1, FR-OBS-3 | Active |
| FR-AUTH-6 | On a right-to-erasure request, the Auth Service shall anonymize the user's profile (name → `Anonymized <user_id>`, email cleared, login disabled) and retain historical audit events with the anonymized reference, per the retention policy (B5, B6). | US-X1 | **[BLOCKED: B5, B6]** |
| FR-AUTH-7 | The Auth Service shall expose a `/me` endpoint that returns the authenticated user's profile, role, and last-login timestamp. | US-X1 | Active |
| FR-AUTH-8 | The Auth Service shall enforce a maximum of 5 failed login attempts per email within 15 minutes, locking the account for 15 minutes and logging the event. | Best practice | Active |
| FR-AUTH-9 | The Auth Service shall not allow the Owner role to be assigned to more than one active user at a time. | PRD §1.2 | Active |
| FR-AUTH-10 | The Auth Service shall not allow a user to be deactivated while they are recorded as the approver of an open (`approved`, `submitted`, `partially_received`) PO; the system shall return an error. | US-O1, integrity | Active |

### 4.3 Inventory Service — Ingredients, Locations, Suppliers

| ID | Requirement | Source | Status |
|---|---|---|---|
| FR-INV-1 | The Inventory Service shall expose CRUD endpoints for ingredients (name, category, unit (UoM), default cost per unit, is_active). | US-M3, US-O2 | Active |
| FR-INV-2 | The Inventory Service shall expose per-ingredient settings: `low_stock_threshold` (decimal + UoM), `expiry_alert_lead_days` (integer ≥ 0), `preferred_supplier_id` (nullable). | US-O2 | Active |
| FR-INV-3 | The Inventory Service shall expose CRUD endpoints for storage locations (name, type, is_active). Minimum 4 seeded (Dry store, Cold store, Freezer, Bar). | US-O3 | Active |
| FR-INV-4 | The Inventory Service shall expose CRUD endpoints for suppliers (name, contact_person, phone, email, address, payment_terms, notes, is_active). | US-M3 | Active |
| FR-INV-5 | The Inventory Service shall expose endpoints to set the preferred supplier for an ingredient (one preferred supplier per ingredient; the previous preferred supplier is automatically unset). | US-M3 | Active |
| FR-INV-6 | The Inventory Service shall validate that `low_stock_threshold ≥ 0` and `expiry_alert_lead_days ≥ 0`; invalid values return HTTP 400. | US-O2 | Active |
| FR-INV-7 | The Inventory Service shall not hard-delete ingredients, suppliers, or locations that have historical stock movements, batches, or POs; soft-delete (is_active = false) is used. Hard-delete is governed by the retention policy (B5). | US-M3 | **[BLOCKED: B5]** |

### 4.4 Inventory Service — Batches

| ID | Requirement | Source | Status |
|---|---|---|---|
| FR-BATCH-1 | The Inventory Service shall create a `Batch` record when stock is received (against a PO or manually). Each batch has an internal `batch_id` (UUID, server-generated) and an optional `supplier_lot_number` (free text). | US-S1, US-S2, US-O2 | Active |
| FR-BATCH-2 | A batch record shall include: ingredient_id, supplier_id, supplier_lot_number (nullable), purchase_order_id (nullable), location_id, quantity_received, quantity_remaining, uom, cost_per_unit, received_date, expiry_date (nullable), status (`open` / `depleted` / `expired`). | US-S1, US-S2 | Active |
| FR-BATCH-3 | When a `Consume`, `Waste`, or `Adjust` movement is recorded, the Inventory Service shall decrement the batch's `quantity_remaining` and update its status to `depleted` when `quantity_remaining = 0`. | US-K1, US-K2, US-S4 | Active |
| FR-BATCH-4 | The Inventory Service shall mark a batch as `expired` when `expiry_date < today` and `quantity_remaining > 0`; this is computed at read time and on a daily background job. | US-K2, US-O2 | Active |
| FR-BATCH-5 | The Inventory Service shall not allow a batch to be created with `expiry_date < received_date`. | Integrity | Active |
| FR-BATCH-6 | The Inventory Service shall list batches for an ingredient sorted by `expiry_date ASC NULLS LAST, received_date ASC` (FEFO with FIFO fallback). | US-K1 | Active |

### 4.5 Inventory Service — Stock Movements

All five movement types share a single `StockMovement` table with a `movement_type` discriminator. The Inventory Service exposes one endpoint per type with type-specific validation.

| ID | Requirement | Source | Status |
|---|---|---|---|
| FR-MOV-1 | The Inventory Service shall accept a `Receive` movement, requiring ingredient, supplier, batch (auto-created per FR-BATCH-1), location, quantity, uom, received_date, and optional expiry_date, supplier_lot_number, cost_per_unit, purchase_order_id. | US-S1, US-S2 | Active |
| FR-MOV-2 | The Inventory Service shall accept a `Consume` movement, requiring ingredient, batch, quantity, uom, and optional notes. The system shall present batches in FEFO order; the user picks one. | US-K1 | Active |
| FR-MOV-3 | The Inventory Service shall accept a `Waste` movement, requiring ingredient, batch (optional — see FR-MOV-3a), quantity, uom, reason (one of: Expired, Spoiled, Damaged, Preparation waste, Overproduction, Accidental loss, Other), date_time (defaults to now), and optional free-text notes. | US-K2, US-S6 | Active |
| FR-MOV-3a | If the waste event is not tied to a specific batch (e.g. general kitchen prep waste where multiple batches are open), the Inventory Service shall deduct from the ingredient's batches in FEFO order until the recorded quantity is fulfilled, recording one movement per affected batch. | US-K2 | Active |
| FR-MOV-4 | The Inventory Service shall accept an `Adjust` movement, requiring ingredient, batch, signed quantity_delta (positive or negative), uom, and a reason (free text, minimum 5 characters). | US-S4 | Active |
| FR-MOV-5 | The Inventory Service shall accept a `Transfer` movement, requiring from_location, to_location, batch, quantity, uom, and optional reason. The service shall record two movements (out of source, in to destination) sharing a `transfer_group_id`. | US-S5 | Active |
| FR-MOV-6 | The Inventory Service shall reject any movement that would result in `quantity_remaining < 0` for a batch, except `Adjust` with negative `quantity_delta` (which requires an explicit reason and is audit-logged). | Integrity | Active |
| FR-MOV-7 | The Inventory Service shall reject any movement that uses a `UoM` not in the ingredient's allowed UoM list (one UoM per ingredient in v1). | Integrity | Active |
| FR-MOV-8 | The Inventory Service shall record every stock movement with `performed_by_user_id`, `performed_at` (server time), and the movement-specific fields; the record is append-only. | US-X2, FR-OBS-3 | Active |
| FR-MOV-9 | The Inventory Service shall expose a list endpoint for stock movements, filterable by ingredient, batch, movement_type, actor, date range. The list is paginated. | US-M4 | Active |

### 4.6 Inventory Service — Purchase Orders

| ID | Requirement | Source | Status |
|---|---|---|---|
| FR-PO-1 | The Inventory Service shall expose a PO header with: `po_number` (server-generated, format `PO-YYYY-NNNN`), supplier_id, status, created_by, approved_by (nullable), created_at, approved_at (nullable), expected_delivery_date, submitted_at (nullable), notes. | US-M1 | Active |
| FR-PO-2 | A PO shall have one or more lines, each with: ingredient_id, quantity, uom, unit_price, received_quantity (default 0). | US-M1 | Active |
| FR-PO-3 | PO status shall follow the state machine: `draft → approved → submitted → partially_received → received`. `draft` may transition to `cancelled`. `approved` and `submitted` may transition to `cancelled`. Invalid transitions return HTTP 409. | US-M1, US-M2 | Active |
| FR-PO-4 | Only users with the "Approve PO" permission (Owner, Manager) may transition a PO from `draft` to `approved`. | US-M2 | Active |
| FR-PO-5 | The Inventory Service shall email the PO to the supplier's contact email when the PO transitions to `submitted`. The email contains PO number, supplier name, expected delivery date, and a line-item table. | US-M1, PRD §6.3 | Active (depends on B4) |
| FR-PO-6 | When a `Receive` movement references a PO line, the Inventory Service shall increment that line's `received_quantity`. When all lines are fully received, the PO moves to `received`. When some but not all lines are received, the PO moves to `partially_received`. | US-S1 | Active |
| FR-PO-7 | A `submitted` PO with no receive activity within 7 days of `expected_delivery_date` shall trigger a `pending_po` in-app alert for Owner and Manager. | PRD §6.3 | Active |
| FR-PO-8 | The Inventory Service shall not allow a `draft` PO to be deleted; it must be `cancelled` to preserve history. | Integrity, FR-OBS-3 | Active |

### 4.7 Inventory Service — Alerts

| ID | Requirement | Source | Status |
|---|---|---|---|
| FR-ALERT-1 | The Inventory Service shall generate a `low_stock` in-app alert when the sum of `quantity_remaining` across an ingredient's open batches falls to or below the ingredient's `low_stock_threshold`. Alert evaluation runs on every relevant stock movement and on a 15-minute background job. | US-O2, US-X2 | Active |
| FR-ALERT-2 | The Inventory Service shall generate an `expiry_soon` in-app alert and **send one email** when a batch enters its `expiry_alert_lead_days` window. | US-O2, US-X2, PRD §6.3 | Active (depends on B4) |
| FR-ALERT-3 | The Inventory Service shall generate an `expired` in-app alert and **send one email** on the day a batch's `expiry_date` is reached. | PRD §6.3 | Active (depends on B4) |
| FR-ALERT-4 | The Inventory Service shall generate a `pending_po` in-app alert per FR-PO-7. | FR-PO-7 | Active |
| FR-ALERT-5 | The Inventory Service shall generate a `waste_trend` in-app alert when total estimated cost impact of waste in the last 7 days exceeds a configurable threshold (default €100/week, set by Owner). | US-M4, US-O2 | Active |
| FR-ALERT-6 | The Inventory Service shall deduplicate alerts: an alert that is currently active for the same subject (ingredient / batch / PO) shall not be re-generated. Alerts are regenerated when acknowledged and the condition recurs. | US-X2 | Active |
| FR-ALERT-7 | Alerts can be acknowledged by any role with read access to the alert; the alert stores `acknowledged_at` and `acknowledged_by_user_id`. | US-X2 | Active |
| FR-ALERT-8 | Email send attempts shall be recorded in `EmailRecord` with status (`queued`, `sent`, `failed`) and any provider response. Failed sends shall be retried with exponential backoff (3 attempts over 24 hours); persistent failures are surfaced in the observability dashboard. | Reliability | Active (depends on B4) |

### 4.8 Inventory Service — Inline SMTP

| ID | Requirement | Source | Status |
|---|---|---|---|
| FR-SMTP-1 | SMTP credentials (host, port, username, password, from-address) shall be stored in Azure Key Vault; no credentials in source control or env files committed to the repo. | PRD §6.5 | Active |
| FR-SMTP-2 | The Inventory Service shall send emails for: account setup link, password reset, PO submission to supplier, expiry-soon alert, expired alert. | PRD §6.3 | Active (depends on B4) |
| FR-SMTP-3 | All outbound emails shall include a fixed `X-SmartServe-Environment` header (value: `production` / `staging`) for traceability. | Operations | Active |

### 4.9 Reporting Service

| ID | Requirement | Source | Status |
|---|---|---|---|
| FR-RPT-1 | The Reporting Service shall expose a dashboard endpoint that returns the five dashboard sections defined in PRD §1 (Stock status count, Soon-to-expire batches, Recent waste summary, Pending POs count, Low-stock alert count). | PRD §1 | Active |
| FR-RPT-2 | The Reporting Service shall expose a list endpoint for soon-to-expire batches (within each ingredient's lead window), filterable by location. | PRD §1 | Active |
| FR-RPT-3 | The Reporting Service shall expose a list endpoint for waste events, with the calculated cost impact (`quantity × ingredient.cost_per_unit` at the time of the event). The cost column is omitted from responses for Kitchen Staff and Storekeeper. | US-K2, US-S6 | Active |
| FR-RPT-4 | The Reporting Service shall expose a stock-by-ingredient endpoint, returning the sum of `quantity_remaining` per ingredient per location, and a flag indicating whether the ingredient is at or below its `low_stock_threshold`. | US-K3 | Active |
| FR-RPT-5 | The Reporting Service shall be read-only; it does not write to any table in the Inventory or Auth schemas. | Architecture | Active |
| FR-RPT-6 | The Reporting Service shall return a `Last refreshed: HH:MM` timestamp on the dashboard response. | US-O2 | Active |

### 4.10 Frontend (Next.js)

| ID | Requirement | Source | Status |
|---|---|---|---|
| FE-1 | The application shall be a single responsive Next.js web app, tablet-first. | PRD §1.3 | Active |
| FE-2 | Routes shall be role-gated: `owner`, `manager`, `kitchen_staff`, `storekeeper`. Unauthenticated users are redirected to login. | PRD §4 | Active |
| FE-3 | The app shall obtain a JWT from the Auth Service on login and present it on subsequent API calls. | PRD §6.1 | Active |
| FE-4 | The app shall be accessible per WCAG 2.1 Level AA. | Best practice | Active (smoke-tested in Phase 4) |
| FE-5 | The dashboard shall render the five sections defined in PRD §1 and shall be tested on tablet form factors (≥ 1024×768) in Phase 4. | PRD §1 | Active |
| FE-6 | The cost-impact column shall not be rendered for Kitchen Staff and Storekeeper, even if the API response includes it; the frontend must filter the field for these roles. | US-K3, US-S6 | Active |
| FE-7 | The app shall not ship a separate native mobile app or admin frontend in v1. | PRD §1.5 | Active (out-of-scope statement) |

### 4.11 Right-to-Erasure

| ID | Requirement | Source | Status |
|---|---|---|---|
| FR-ERS-1 | Any user may submit an erasure request for their own account via a profile action. | US-X1 | Active |
| FR-ERS-2 | An erasure request creates an `ErasureRequest` record with status `pending`. The Auth Service disables login for the user immediately. | US-X1 | Active |
| FR-ERS-3 | A `pending` erasure request is processed within the SLA confirmed in B6 (placeholder: ≤ 30 days). Processing anonymizes the user in active tables and retains historical audit events with the anonymized reference. | US-X1, SC-5 | **[BLOCKED: B6]** |
| FR-ERS-4 | The Owner may view the list of `ErasureRequest` records and their status; processing is automatic per the retention policy. | US-O1 | Active |

---

## 5. Non-Functional Requirements

### 5.1 Performance

| ID | Requirement | Source |
|---|---|---|
| NFR-PERF-1 | Dashboard page load p95 < 2 seconds on typical restaurant Wi-Fi (10–50 Mbps shared, 20–80 ms latency). | PRD §6.6 |
| NFR-PERF-2 | All API endpoints shall return within 500 ms p95 under nominal load (defined in §3.3). | PRD §6.6 |
| NFR-PERF-3 | Time to record a waste event end-to-end (form open to submit on tablet): < 30 seconds p95. | SC-2 |
| NFR-PERF-4 | Time to record a `Receive` movement against a PO (open PO → enter received quantity → submit): < 60 seconds p95. | US-S1 |

### 5.2 Availability and Reliability

| ID | Requirement | Source |
|---|---|---|
| NFR-AVAIL-1 | Uptime ≥ 99% during business hours (08:00–22:00 local) over a 30-day post-launch window. | SC-4 |
| NFR-AVAIL-2 | A rollback runbook shall exist and be rehearsed before production go-live. | Phase 5 gate |
| NFR-AVAIL-3 | Backups of the PostgreSQL database shall be enabled per Azure Flexible Server defaults; backup retention duration is pending B5. | B5 **[BLOCKED: B5]** |
| NFR-AVAIL-4 | The system shall be usable on tablets released in 2018 or later with ≥ 4 GB RAM on a current Chromium-based browser. | PRD §6.6 |

### 5.3 Security

| ID | Requirement | Source |
|---|---|---|
| NFR-SEC-1 | All inter-service and client-service traffic shall use HTTPS. | PRD §6.5 |
| NFR-SEC-2 | Secrets (JWT signing key, DB credentials, SMTP credentials) shall be stored in Azure Key Vault; no secrets in source control or env files committed to the repo. | PRD §6.5 |
| NFR-SEC-3 | Input validation and output encoding shall be applied at every service boundary. | Best practice |
| NFR-SEC-4 | Dependency scanning shall run in CI; high-severity vulnerabilities shall block merge. | Best practice |
| NFR-SEC-5 | A STRIDE-style threat model for the auth flow shall be documented before any auth code is written. | Phase 2 deliverable |
| NFR-SEC-6 | Penetration testing is **not** a v1 deliverable; deferred to v2. | Out of scope |
| NFR-SEC-7 | The Owner role shall be limited to a single active user at any time (enforced in Auth Service per FR-AUTH-9). | US-O1 |
| NFR-SEC-8 | All API responses shall include `Content-Security-Policy`, `X-Content-Type-Options`, `Referrer-Policy`, and `Strict-Transport-Security` headers. | Best practice |

### 5.4 Maintainability

| ID | Requirement | Source |
|---|---|---|
| NFR-MAINT-1 | Each of the 3 services (Auth, Inventory, Reporting) shall be independently deployable. | Architecture |
| NFR-MAINT-2 | The risk register shall be reviewed weekly by the tech lead, with ~2 hours budgeted. | Phase 4 |
| NFR-MAINT-3 | Schema migrations shall be reversible. | Best practice |
| NFR-MAINT-4 | All public service endpoints shall be documented in an OpenAPI 3 specification generated from the service code. | Best practice |

### 5.5 Observability

| ID | Requirement | Source |
|---|---|---|
| NFR-OBS-1 | Azure Application Insights shall be the unified telemetry sink for all services and the Next.js app. | PRD §6.4 |
| NFR-OBS-2 | Structured logs shall be emitted by every service in JSON, including a correlation ID propagated across services per request. | Best practice |
| NFR-OBS-3 | Audit events shall be emitted for: authentication events, all 5 stock movement types, PO state transitions, manual adjustments, user admin actions, right-to-erasure requests, and any data export. Audit events are append-only. | PRD §6.4 |

### 5.6 Data Protection and GDPR

| ID | Requirement | Source |
|---|---|---|
| NFR-GDPR-1 | A one-page Data Retention Policy shall exist before any staff or supplier PII is stored. | PRD §6.2 |
| NFR-GDPR-2 | Retention durations for staff profiles, supplier contacts, stock movements, audit events, backups, and legally required records shall be provided by external privacy counsel. | B5, B6 **[BLOCKED: B5, B6]** |
| NFR-GDPR-3 | A right-to-erasure workflow shall exist and shall be testable end-to-end. | US-X1, FR-ERS-1..4 |
| NFR-GDPR-4 | A Record of Processing Activities (RoPA) and a Data Processing Agreement (DPA) template shall exist. | B3 **[BLOCKED: B3]** |
| NFR-GDPR-5 | No claim of GDPR compliance shall be made in any document or marketing material until B3, B5, and B6 are resolved. | PRD §6.2 |
| NFR-GDPR-6 | A list of subprocessors (Azure, SMTP provider) shall be documented and kept current. | PRD §6.2 |

### 5.7 Data Residency

| ID | Requirement | Source |
|---|---|---|
| NFR-RES-1 | All production data, backups, and logs shall reside in an EU Azure region. | PRD §5.1 |
| NFR-RES-2 | Cross-border data transfers shall not occur; if the chosen SMTP provider routes email via non-EU infrastructure, this shall be disclosed in the Data Retention Policy and approved by counsel (B3). | PRD §5.1 |

### 5.8 Accessibility

| ID | Requirement | Source |
|---|---|---|
| NFR-A11Y-1 | The application shall conform to WCAG 2.1 Level AA. | FE-4 |
| NFR-A11Y-2 | All form controls shall have associated labels; tab order shall be logical; focus states shall be visible. | Best practice |
| NFR-A11Y-3 | Touch targets on the dashboard and primary actions shall be at least 44×44 CSS pixels (tablet ergonomics). | Best practice |

---

## 6. External Interface Requirements

### 6.1 API Style

- REST over HTTPS.
- JSON request and response bodies.
- OpenAPI 3 specification generated for each service in Phase 2.
- All write endpoints require a valid JWT; role is checked against the permission matrix in §4.1.
- All list endpoints support pagination (`page`, `page_size`); default `page_size` = 50, max = 200.

### 6.2 Authentication Headers

- All endpoints (except `/auth/login`, `/auth/password-reset/request`, `/auth/password-reset/confirm`, `/health`): `Authorization: Bearer <jwt>`.
- JWT validation is performed by each service against the signing key in Azure Key Vault.

### 6.3 SMTP Interface

- Provider: any reliable SMTP service, chosen and documented by the tech lead (B4).
- Transport: SMTP with STARTTLS; credentials via Azure Key Vault.
- All outbound emails are recorded in `EmailRecord` (FR-ALERT-8).

### 6.4 Database Interface

- EF Core 8 against PostgreSQL 16.
- Migrations applied via the standard EF Core tooling; reversible per NFR-MAINT-3.
- Reporting Service uses a read-only DB connection (separate user with `SELECT` privileges only).

---

## 7. Data Model (single-tenant, contingent on B2)

The schema is detailed in a Phase 2 deliverable (`docs/SmartServe_Schema_Design.md`). The following 14 entities are anticipated. **No DDL shall be written until B2 is closed.**

### 7.1 Entities

| # | Entity | Purpose | Key fields |
|---|---|---|---|
| 1 | `User` | Staff identity | id, email (unique), name, role, is_active, password_hash, must_reset_password, last_login_at |
| 2 | `Ingredient` | Catalog | id, name, category, uom, is_active, cost_per_unit, low_stock_threshold, expiry_alert_lead_days, preferred_supplier_id (nullable) |
| 3 | `UnitOfMeasure` | Reference table | code (PK: kg, g, l, ml, pcs, box), name |
| 4 | `StorageLocation` | Locations | id, name, type, is_active |
| 5 | `Supplier` | Suppliers | id, name, contact_person, phone, email, address, payment_terms, notes, is_active |
| 6 | `IngredientSupplier` | Ingredient–supplier join | ingredient_id, supplier_id, is_preferred, supplier_sku, last_unit_price |
| 7 | `Batch` | Stock batches | id (UUID), ingredient_id, supplier_id, supplier_lot_number, purchase_order_id, location_id, quantity_received, quantity_remaining, uom, cost_per_unit, received_date, expiry_date, status |
| 8 | `StockMovement` | All 5 movement types | id, movement_type, batch_id, ingredient_id, quantity, uom, from_location_id, to_location_id, reason, transfer_group_id, performed_by_user_id, performed_at, notes |
| 9 | `PurchaseOrder` | PO header | id, po_number, supplier_id, status, created_by, approved_by, created_at, approved_at, expected_delivery_date, submitted_at, notes |
| 10 | `PurchaseOrderLine` | PO lines | id, po_id, ingredient_id, quantity, uom, unit_price, received_quantity |
| 11 | `Alert` | In-app alerts | id, alert_type, severity, ingredient_id, batch_id, po_id, message, created_at, acknowledged_at, acknowledged_by_user_id |
| 12 | `ErasureRequest` | Right-to-erasure | id, subject_user_id, requested_at, processed_at, status, processed_by_user_id |
| 13 | `AuditEvent` | Append-only audit | id, event_type, actor_user_id, subject_type, subject_id, payload_json, occurred_at |
| 14 | `EmailRecord` | Email attempts | id, recipient, subject, body_template, status, provider_response, attempt_count, last_attempt_at, sent_at |

### 7.2 Relationships (summary)

- `Ingredient 1—N Batch`
- `Ingredient N—M Supplier` (via `IngredientSupplier`)
- `StorageLocation 1—N Batch`
- `Batch 1—N StockMovement` (a batch can be the subject of many movements over its lifetime)
- `PurchaseOrder 1—N PurchaseOrderLine`
- `PurchaseOrder 1—N Batch` (nullable; manual receives have no PO)
- `User 1—N StockMovement`, `User 1—N PurchaseOrder (created_by, approved_by)`, `User 1—N ErasureRequest`
- `Alert` is a polymorphic association; nullable FKs to `Ingredient`, `Batch`, `PurchaseOrder` depending on `alert_type`.

### 7.3 Single-tenant note

None of the above entities includes a `restaurant_id` column or tenant discriminator in v1, contingent on sponsor written confirmation (B2). The schema design doc shall explicitly state that multi-tenancy is out of scope for v1.

---

## 8. Design Constraints

- .NET 8 runtime for all backend services.
- EF Core 8 for data access.
- Next.js (current LTS) for the frontend.
- PostgreSQL 16 on Azure Flexible Server.
- All Azure resources in the EU region.
- Secrets in Azure Key Vault.
- ASP.NET Core Identity for auth; JWT for API auth.
- SMTP for outbound email; provider per B4.
- No payment processing, no POS, no native mobile, no multi-tenancy in v1.

---

## 9. Verification and Validation

| Activity | Phase | Owner | Output |
|---|---|---|---|
| Unit tests for each service | Phase 3 | Dev team | Coverage report |
| Integration tests across services (Auth ↔ Inventory, Inventory ↔ Reporting) | Phase 4 | Dev team | Test report |
| Auth flow security smoke (login, password reset, lockout) | Phase 4 | Tech lead | Smoke report |
| Permission matrix test — every cell of §4.1 verified as ✓ or — | Phase 4 | Tech lead | Matrix test report |
| Right-to-erasure smoke | Phase 4 | Tech lead | Smoke report **[BLOCKED: B5, B6]** |
| Alert evaluation smoke (low-stock, expiry, PO, waste-trend) | Phase 4 | Dev team | Smoke report |
| Expiry email smoke (SMTP integration) | Phase 4 | Dev team | Smoke report **[BLOCKED: B4]** |
| Accessibility smoke (WCAG 2.1 AA, touch targets) | Phase 4 | Dev team | Smoke report |
| Tablet ergonomics smoke (≥ 1024×768) | Phase 4 | Dev team | Smoke report |
| Load smoke at nominal load (§3.3) | Phase 4 | Tech lead | Load report |
| Production smoke | Phase 5 | Tech lead | Smoke report |
| Rollback rehearsal | Phase 5 | Tech lead | Runbook + rehearsal record |

---

## 10. CI / CD and Quality Gates

- Source control: Git (host TBD by sponsor / tech lead).
- CI on every pull request: build, unit tests, dependency scan, OpenAPI lint, permission-matrix test.
- CD: deployment to the EU Azure region in Phase 5; pre-production environments are not a v1 deliverable.
- Branch protection: high-severity dependency findings block merge (NFR-SEC-4).
- Code review: at least one reviewer per change; AI-generated code follows the review checklist captured in the Auth ADR.

---

## 11. Phase 0 Prerequisites (Blockers)

| ID | Item | Owner | Status | Requirements blocked |
|---|---|---|---|---|
| B1 | Tech lead identity | Sponsor | TBD | All owner-attributed work in §8 |
| B2 | Restaurant name and city | Sponsor | TBD | Seed data, §7.3, dashboard greeting |
| B3 | External privacy counsel engaged | Sponsor | Planned, not engaged | NFR-GDPR-1..6, FR-AUTH-6, FR-ERS-3 |
| B4 | SMTP provider choice documented | Tech lead (TBD) | Not started | FR-ALERT-2, FR-ALERT-3, FR-ALERT-8, FR-PO-5, FR-SMTP-1..3, FR-AUTH-4 |
| B5 | Data Retention Policy drafted | Tech lead (TBD) + counsel | Not started | FR-AUTH-6, FR-ERS-3, FR-INV-7, NFR-AVAIL-3, NFR-GDPR-1, NFR-GDPR-2 |
| B6 | Right-to-erasure SLA confirmed | External counsel | Unknown | SC-5, FR-ERS-3, NFR-GDPR-2 |
| B7 | Authoritative restaurant name and city used in system | Sponsor | TBD | Production seed, dashboard greeting |

Old v0.1 blockers B4 (ACS Email verification), B5 (Entra External ID verification), B8 (final IdP), and B9 (final email provider) are **removed**: this is a staff-only system with ASP.NET Core Identity + JWT for all roles, and email is any reliable SMTP (B4).

---

## 12. Required Companion Documents (to be produced)

1. `docs/SmartServe_Auth_ADR.md` — Auth architecture decision record (ASP.NET Core Identity + JWT). **Pending; gate before any auth code.**
2. `docs/SmartServe_Auth_Threat_Model.md` — One-page STRIDE-style threat model. **Pending; gate before any auth code.**
3. `docs/SmartServe_SMTP_ADR.md` — SMTP provider choice and rationale (B4). **Pending.**
4. `docs/SmartServe_Data_Retention_Policy.md` — One-page retention policy. **Pending; reviewed by external counsel (B5).**
5. `docs/SmartServe_Schema_Design.md` — Single-tenant Postgres schema design. **Pending; blocked on B2.**
6. `docs/SmartServe_API_Contracts.md` — OpenAPI specs for the 3 services. **Pending.**
7. `docs/SmartServe_Frontend_Design.md` — Next.js app structure. **Pending.**
8. `docs/SmartServe_Risk_Register.md` — Risks, each with owner, mitigation, and review date. **Pending; owner: tech lead.**
9. `docs/SmartServe_Test_Report.md` — Phase 4 test report. **Pending.**
10. `docs/SmartServe_Rollback_Runbook.md` — Phase 5 rollback runbook. **Pending.**

---

## 13. Approval — Full Document

| Role | Name | Sign-off (PRD v2, SRS v2, parking lot, blockers) |
|---|---|---|
| Project sponsor | _TBD_ | _Pending_ |
| Tech lead | _TBD — see B1_ | _Pending_ |
| Restaurant owner | _TBD — see B2_ | _Pending_ |
| External privacy reviewer | _TBD — see B3_ | _Pending_ |

Sign-off here authorizes Phase 3 (implementation) to proceed.

---

## Document Control

| Field | Value |
|---|---|
| Version | v2 (Draft) |
| Predecessor | v0.1 (`docs/SmartServe_SRS.md`, superseded; describes a different product) |
| Companion | `docs/SmartServe_PRD_v2.md` (source) |
| Source | `SmartServe_Project_Document.pdf` |
| Author | Tech lead (TBD, B1) |
| Reviewer | Sponsor, restaurant owner, external privacy counsel |
| Last updated | 2026-10-12 |

---

*End of SRS v2 (Draft).*
