# SmartServe — Software Requirements Specification (SRS)

**Status:** Draft v0.1 — pending Phase 0 prerequisites.
**Companion to:** `docs/SmartServe_PRD.md` (PRD draft v0.1).
**Source document:** `C:\SmartServe\SmartServe_Project_Document.pdf`.
**Derived from:** Architecture review decision log (Rounds 0–6). Cross-references use IDs `D#` (decisions), `B#` (blockers), `US-#` (PRD user stories).

> ## ⚠️ Inputs Required Before This Document Is Final
>
> Per the consolidated decision log, the following must be resolved before this SRS can be considered final:
>
> 1. **B1 — Tech lead appointed by sponsor.** All owner fields below read "Tech lead TBD" until then.
> 2. **B2 — Sponsor written confirmation that v1 targets one named restaurant.** All architecture and data-model statements below are conditional on this.
> 3. **B3 — External privacy counsel engagement approved by sponsor.** Retention periods and any data-handling guarantees below are placeholders pending B6.
> 4. **B4 — ACS Email verification note completed, go/no-go recorded.** Email-related requirements depend on the outcome.
> 5. **B5 — Microsoft Entra External ID verification note completed, go/no-go recorded.** Auth-related requirements depend on the outcome.
> 6. **B6 — Retention periods provided by external privacy counsel.** All numeric retention values below are placeholders.
> 7. **B7 — GDPR compliance claim.** Not made.
>
> The functional and non-functional requirements in this document are derived from the PRD and the architecture decisions. Where a downstream artefact is required (Auth ADR, threat model, schema design, verification notes, retention policy), the requirement is captured here and the artefact is listed as a separate deliverable. Requirements that depend on an unresolved blocker are marked **[BLOCKED: <B#>]**.

---

## 1. Scope

### 1.1 In Scope (v1)

- One named restaurant, single-tenant (per D17, B2).
- Customer-facing web app: menu browse, account, order placement, reservation booking.
- Staff-facing web app (same Next.js application, role-based routes per D12): order queue, table management, menu management.
- Owner-facing web app (same Next.js application, owner role): menu CRUD, table layout, staff admin.
- Five backend services: Auth, Restaurant, Order, Reservation, Notification (inline per D9).
- Azure hosting in an EU region (D3, D10) with PostgreSQL Flexible Server (D5), .NET 8 + EF Core.
- Hybrid auth: Entra External ID for staff (pending B5) + self-rolled JWT for customers (D6, D7).
- Transactional email via Azure Communication Services Email (pending B4) with documented SendGrid fallback.

### 1.2 Out of Scope (v1)

- Reporting Service (D8).
- AI features (D2): recommendations, forecasting, dynamic pricing, voice.
- Native mobile apps (D12).
- Separate admin frontend (D12).
- Multi-tenancy (D17).
- SMS / push notifications.
- Payment processing (unless explicitly added during requirements elicitation with the restaurant owner).
- Loyalty programs.
- Localization beyond English.

---

## 2. Definitions and Acronyms

| Term | Definition |
|---|---|
| **v1** | First production release; single restaurant, no AI, no reporting. |
| **v2** | Subsequent release; adds Reporting Service, AI features, native mobile, separate admin frontend, multi-tenancy. |
| **Auth Service** | Backend service issuing and validating self-rolled JWTs for customers. |
| **IdP** | Identity Provider. For v1 staff users: Microsoft Entra External ID (subject to B5). |
| **ADR** | Architecture Decision Record. |
| **DPIA** | Data Protection Impact Assessment. |
| **DPO** | Data Protection Officer. |
| **PII** | Personally Identifiable Information. |
| **ACS** | Azure Communication Services (Email). |
| **EF Core** | Entity Framework Core. |
| **A11y** | Accessibility. |

---

## 3. System Context

### 3.1 Users and External Systems

| Actor / System | Type | Notes |
|---|---|---|
| Customer (browser) | Human | Auth: self-rolled JWT (D6). |
| Staff (browser) | Human | Auth: Entra External ID (pending B5). |
| Restaurant owner (browser) | Human | Auth: Entra External ID with elevated role. |
| ACS Email | External service | Transactional email; pending B4. |
| Entra External ID | External service | Staff IdP; pending B5. |
| Azure Key Vault | Internal | JWT signing key storage. |
| Azure Monitor / App Insights | Internal | Logging, metrics, traces. |

### 3.2 Deployment Topology (high level)

- All services and the Next.js app deploy to a single Azure region in the EU (specific region TBD on justified target market).
- Single-tenant: no `restaurant_id` / tenant column required in v1, subject to B2 confirmation.
- Data: Azure Database for PostgreSQL Flexible Server. Backups and logs reside in the same region.
- Secrets: Azure Key Vault.

---

## 4. Functional Requirements

Requirements are grouped by service and by user-facing capability. Each requirement has a stable ID (`FR-#`) for traceability. User-story references (US-#) link back to the PRD.

### 4.1 Auth Service (Customer JWT)

| ID | Requirement | Source | Status |
|---|---|---|---|
| FR-AUTH-1 | The Auth Service shall issue a signed JWT to a customer upon successful registration and login. | US-C4 | Active |
| FR-AUTH-2 | The JWT signing key shall be stored in Azure Key Vault; no key material shall be present in source control or service configuration. | D6 | Active |
| FR-AUTH-3 | The Auth Service shall validate JWTs presented by other services and reject expired or tampered tokens. | D6 | Active |
| FR-AUTH-4 | The Auth Service shall support password reset via email, using the email provider selected in B4. | US-C4 | Active |
| FR-AUTH-5 | The Auth Service shall record the issuance of every authentication event in the audit log (see §9). | D15, FR-OBS-3 | Active |
| FR-AUTH-6 | On receipt of a right-to-erasure request, the Auth Service shall anonymize or delete the customer's profile, order references, and reservation references per the retention policy (B6). | US-C5, D19 | **[BLOCKED: B6]** |
| FR-AUTH-7 | The Auth Service shall integrate with Microsoft Entra External ID for staff authentication. | D6, D7 | **[BLOCKED: B5]** |
| FR-AUTH-8 | The Auth Service shall expose a `/me` endpoint that returns the authenticated customer's profile and role, given a valid JWT. | US-C4 | Active |

### 4.2 Restaurant Service (Menu, Tables)

| ID | Requirement | Source | Status |
|---|---|---|---|
| FR-REST-1 | The Restaurant Service shall expose CRUD endpoints for menu items (name, description, price, category, availability). | US-O1 | Active |
| FR-REST-2 | The Restaurant Service shall expose endpoints to list menu items to authenticated customers. | US-C1 | Active |
| FR-REST-3 | The Restaurant Service shall expose endpoints to manage table layout and capacity (owner role). | US-O2 | Active |
| FR-REST-4 | The Restaurant Service shall expose endpoints to update and read table status (`free`, `occupied`, `reserved`, `cleaning`) for staff. | US-S3 | Active |
| FR-REST-5 | All write operations on menu or table data shall require an `owner` role. | D6 | Active |
| FR-REST-6 | Menu item price shall be stored as a decimal with currency; monetary calculations shall not use floating-point. | Best practice | Active |
| FR-REST-7 | Soft-delete of menu items shall be supported; the retention policy (B6) shall govern hard deletion. | D19 | **[BLOCKED: B6]** |

### 4.3 Order Service (Orders + Inline Notification)

| ID | Requirement | Source | Status |
|---|---|---|---|
| FR-ORD-1 | The Order Service shall accept an order from an authenticated customer tied to a table number. | US-C2 | Active |
| FR-ORD-2 | The Order Service shall publish the order to the staff order queue within 30 seconds p95. | SC-2 | Active |
| FR-ORD-3 | The Order Service shall send an order-confirmation email to the customer on order placement, using the email provider selected in B4. | US-C2, D9 | **[BLOCKED: B4]** |
| FR-ORD-4 | The Order Service shall expose staff endpoints to list the order queue and mark an order as `served`. | US-S1, US-S2 | Active |
| FR-ORD-5 | The Order Service shall record every order-state transition (`placed`, `in_progress`, `served`, `cancelled`) in the audit log. | FR-OBS-3 | Active |
| FR-ORD-6 | The Order Service shall enforce a single-tenant data model (no `restaurant_id` column) for v1, contingent on B2. | D17, B2 | **[BLOCKED: B2]** |
| FR-ORD-7 | Inline notification logic shall be co-located with the Order Service; no separate Notification Service in v1. | D9 | Active |
| FR-ORD-8 | Failed email sends shall be retried with exponential backoff and surfaced in the observability dashboard; persistent failures shall be logged for manual intervention. | D15 | **[BLOCKED: B4]** |

### 4.4 Reservation Service (Reservations + Inline Reminder)

| ID | Requirement | Source | Status |
|---|---|---|---|
| FR-RES-1 | The Reservation Service shall accept a reservation for a date, time, party size, and customer identity. | US-C3 | Active |
| FR-RES-2 | The Reservation Service shall reject reservations that exceed available table capacity at the requested time. | US-C3, US-S3 | Active |
| FR-RES-3 | The Reservation Service shall send a confirmation email to the customer on reservation creation, using the email provider selected in B4. | US-C3 | **[BLOCKED: B4]** |
| FR-RES-4 | The Reservation Service shall send a reminder email to the customer no later than 24 hours before the reservation time, using the email provider selected in B4. | US-C3 | **[BLOCKED: B4]** |
| FR-RES-5 | The Reservation Service shall record reservation-state transitions in the audit log. | FR-OBS-3 | Active |
| FR-RES-6 | Inline reminder logic shall be co-located with the Reservation Service; no separate Notification Service in v1. | D9 | Active |
| FR-RES-7 | The Reservation Service shall enforce a single-tenant data model for v1, contingent on B2. | D17, B2 | **[BLOCKED: B2]** |

### 4.5 Frontend (Next.js)

| ID | Requirement | Source | Status |
|---|---|---|---|
| FE-1 | The application shall be a single responsive Next.js web app. | D12 | Active |
| FE-2 | Routes shall be role-gated: `customer`, `staff`, `owner`. | D12, D6 | Active |
| FE-3 | The customer-facing routes shall obtain a JWT from the Auth Service and present it on subsequent API calls. | D6 | Active |
| FE-4 | The staff and owner routes shall use the IdP (B5) for authentication. | D6, D7 | **[BLOCKED: B5]** |
| FE-5 | The application shall be accessible per WCAG 2.1 Level AA. | Best practice | Active (smoke-tested in Phase 4) |
| FE-6 | The application shall not ship a separate native mobile app or separate admin frontend in v1. | D12 | Active (out-of-scope statement) |

---

## 5. Non-Functional Requirements

### 5.1 Performance

| ID | Requirement | Source |
|---|---|---|
| NFR-PERF-1 | Order placement round-trip (customer → staff queue): < 30 seconds p95. | SC-2 |
| NFR-PERF-2 | Menu page load (customer): < 2 seconds on typical broadband. | US-C1 |
| NFR-PERF-3 | All API endpoints shall return within 500 ms p95 under nominal load (definition of "nominal load" to be refined during Phase 1 with the restaurant owner). | Best practice |

### 5.2 Availability and Reliability

| ID | Requirement | Source |
|---|---|---|
| NFR-AVAIL-1 | Uptime ≥ 99% during business hours over a 30-day post-launch window. | SC-4 |
| NFR-AVAIL-2 | A rollback runbook shall exist and be rehearsed before production go-live. | D15, Phase 5 gate |
| NFR-AVAIL-3 | Backups of the PostgreSQL database shall be enabled per Azure Flexible Server defaults; backup retention duration is pending B6. | D19 **[BLOCKED: B6]** |

### 5.3 Security

| ID | Requirement | Source |
|---|---|---|
| NFR-SEC-1 | All inter-service and client-service traffic shall use HTTPS. | D6 |
| NFR-SEC-2 | Secrets (JWT signing key, DB credentials, email provider key, IdP client secret) shall be stored in Azure Key Vault; no secrets in source control or env files committed to the repo. | D6 |
| NFR-SEC-3 | Input validation and output encoding shall be applied at every service boundary. | Best practice |
| NFR-SEC-4 | Dependency scanning shall run in CI; high-severity vulnerabilities shall block merge. | Best practice |
| NFR-SEC-5 | A STRIDE-style threat model for the auth flow shall be documented before any auth code is written. | D21, R4 Q11 |
| NFR-SEC-6 | Penetration testing is **not** a v1 deliverable; deferred to v2. | Out of scope |

### 5.4 Maintainability

| ID | Requirement | Source |
|---|---|---|
| NFR-MAINT-1 | Each of the 5 services shall be independently deployable. | Architecture (Round 0) |
| NFR-MAINT-2 | The risk register shall be reviewed weekly by the tech lead, with ~2 hours budgeted. | D15 |
| NFR-MAINT-3 | Schema migrations shall be reversible. | Best practice |

### 5.5 Observability

| ID | Requirement | Source |
|---|---|---|
| FR-OBS-1 | Azure Application Insights shall be the unified telemetry sink for all services and the Next.js app. | D15 |
| FR-OBS-2 | Structured logs shall be emitted by every service in JSON, including correlation IDs. | Best practice |
| FR-OBS-3 | Audit events shall be emitted for: authentication events, order-state transitions, reservation-state transitions, right-to-erasure requests, and any data export. | D19, US-C5 |

### 5.6 Data Protection and GDPR

| ID | Requirement | Source |
|---|---|---|
| NFR-GDPR-1 | A one-page Data Retention Policy shall exist before any customer PII is stored. | D19 |
| NFR-GDPR-2 | Retention durations for customer profile, order history, reservation history, backups, and legally required records shall be provided by external privacy counsel. | D19, D20 **[BLOCKED: B6]** |
| NFR-GDPR-3 | A right-to-erasure workflow shall exist and shall be testable end-to-end. | US-C5, FR-AUTH-6 |
| NFR-GDPR-4 | A Record of Processing Activities (RoPA) and a Data Processing Agreement (DPA) template shall exist. | D11, D20 **[BLOCKED: B3]** |
| NFR-GDPR-5 | No claim of GDPR compliance shall be made in any document or marketing material until B7 is resolved. | D11, R6 Q16 |

### 5.7 Data Residency

| ID | Requirement | Source |
|---|---|---|
| NFR-RES-1 | All production data, backups, and logs shall reside in an EU Azure region. | D10 |
| NFR-RES-2 | Cross-border data transfers shall not occur; the subprocessor list (Azure, ACS, Entra External ID, SendGrid if used) shall be documented. | D10, D11 |

---

## 6. External Interface Requirements

### 6.1 API Style

- REST over HTTPS.
- JSON request and response bodies.
- OpenAPI 3 specification generated for each service in Phase 2.

### 6.2 Authentication Headers

- Customer endpoints: `Authorization: Bearer <jwt>` (issued by Auth Service).
- Staff endpoints: token issued by Entra External ID (B5), validation per ADR.

### 6.3 Email Interface

- Provider: Azure Communication Services Email, **subject to verification note B4**.
- Fallback: SendGrid via Azure Marketplace (subprocessor list updated if used).

### 6.4 Database Interface

- EF Core 8 against PostgreSQL.
- Migrations applied via the standard EF Core tooling.

---

## 7. Data Model (overview, single-tenant contingent on B2)

Detailed schema design is a Phase 2 deliverable. The following entities are anticipated. **No DDL shall be written until B2 is closed** (per R5 Q13 / R6 Q15).

| Entity | Purpose | Notes |
|---|---|---|
| `Customer` | Customer profile | Soft-delete + anonymization per B6 |
| `StaffUser` | Staff identity record | Mirrored from Entra External ID (B5) |
| `MenuItem` | Menu catalog | Soft-delete |
| `Category` | Menu categorization | |
| `Table` | Restaurant tables | Layout, capacity, status |
| `Order` | Customer order | Tied to `Table` and `Customer` |
| `OrderItem` | Line items on an order | |
| `Reservation` | Customer reservation | Tied to `Table` and `Customer` |
| `NotificationRecord` | Audit record of notification attempts | Used by inline notification in Order/Reservation |
| `AuditEvent` | Append-only audit log | Per FR-OBS-3 |
| `ErasureRequest` | Right-to-erasure workflow records | Per US-C5, FR-AUTH-6 |

> **Single-tenant note:** None of the above entities shall include a `restaurant_id` column or tenant discriminator in v1, contingent on sponsor written confirmation (B2). The schema design doc shall explicitly state that multi-tenancy is out of scope for v1.

---

## 8. Design Constraints

- .NET 8 runtime for backend services (D5).
- EF Core 8 for data access.
- Next.js (current LTS) for the frontend (D12).
- PostgreSQL 16 on Azure Flexible Server.
- All Azure resources in the EU region.
- Secrets in Azure Key Vault.
- No payment processing in v1.

---

## 9. Verification and Validation

| Activity | Phase | Owner | Output |
|---|---|---|---|
| Unit tests for each service | Phase 3 | Dev team | Coverage report |
| Integration tests across services | Phase 4 | Dev team | Test report |
| Auth flow security smoke (customer JWT + staff IdP) | Phase 4 | Tech lead | Smoke report **[BLOCKED: B5]** |
| Right-to-erasure smoke | Phase 4 | Tech lead | Smoke report **[BLOCKED: B6]** |
| Accessibility smoke (WCAG 2.1 AA) | Phase 4 | Dev team | Smoke report |
| Notification smoke (order confirmation, reservation reminder) | Phase 4 | Dev team | Smoke report **[BLOCKED: B4]** |
| Production smoke (Phase 5) | Phase 5 | Tech lead | Smoke report |
| Rollback rehearsal | Phase 5 | Tech lead | Runbook + rehearsal record |

---

## 10. CI / CD and Quality Gates

- Source control: Git (host TBD by sponsor / tech lead).
- CI on every pull request: build, unit tests, dependency scan, OpenAPI lint.
- CD: deployment to the EU Azure region in Phase 5; pre-production environments are not a v1 deliverable.
- Branch protection: high-severity dependency findings block merge (NFR-SEC-4).
- Code review: at least one reviewer per change; AI-generated code follows the review checklist captured in the Auth ADR (pending).

---

## 11. Open Items Affecting This SRS

| ID | Item | Owner | Status | Requirements blocked |
|---|---|---|---|---|
| B1 | Tech lead identity | Sponsor | TBD | All owner-attributed work |
| B2 | Single-tenant written confirmation | Sponsor | Pending | FR-ORD-6, FR-RES-7, §7 |
| B3 | External privacy counsel engagement | Sponsor | Planned, not engaged | NFR-GDPR-1..5, FR-AUTH-6 |
| B4 | ACS Email verification | Tech lead (TBD) | Not started | FR-ORD-3, FR-ORD-8, FR-RES-3, FR-RES-4 |
| B5 | Entra External ID verification | Tech lead (TBD) | Not started | FR-AUTH-7, FE-4, NFR-SEC-5 |
| B6 | Retention periods | External counsel | Unknown | FR-AUTH-6, FR-REST-7, NFR-AVAIL-3, NFR-GDPR-2 |
| B7 | GDPR compliance claim | Sponsor + reviewer | Not claimed | NFR-GDPR-5 |
| B8 | Final IdP selection | Tech lead (TBD) | Pending B5 | Same as B5 |
| B9 | Final email provider selection | Tech lead (TBD) | Pending B4 | Same as B4 |

---

## 12. Required Companion Documents (to be produced)

1. `docs/SmartServe_Auth_ADR.md` — Auth architecture decision record (D6, D7, D21). **Pending; gate before any auth code.**
2. `docs/SmartServe_Auth_Threat_Model.md` — One-page STRIDE-style threat model. **Pending; gate before any auth code.**
3. `docs/SmartServe_ACS_Email_Verification.md` — Email provider verification note. **Pending.**
4. `docs/SmartServe_Entra_External_ID_Verification.md` — IdP verification note. **Pending.**
5. `docs/SmartServe_Data_Retention_Policy.md` — One-page retention policy. **Pending; reviewed by external counsel.**
6. `docs/SmartServe_Schema_Design.md` — Single-tenant Postgres schema design. **Pending; blocked on B2.**
7. `docs/SmartServe_API_Contracts.md` — OpenAPI specs for the 5 services. **Pending.**
8. `docs/SmartServe_Frontend_Design.md` — Next.js app structure. **Pending.**
9. `docs/SmartServe_Risk_Register.md` — 11 risks, each with owner, mitigation, and review date. **Pending; owner: tech lead.**
10. `docs/SmartServe_Test_Report.md` — Phase 4 test report. **Pending.**
11. `docs/SmartServe_Rollback_Runbook.md` — Phase 5 rollback runbook. **Pending.**

---

## 13. Approval

This SRS is a **draft**. Sign-off is conditional on resolution of B1–B9.

| Role | Name | Sign-off |
|---|---|---|
| Project sponsor | _TBD_ | _Pending_ |
| Tech lead | _TBD — see B1_ | _Pending_ |
| Restaurant owner | _TBD — see B2_ | _Pending_ |
| External privacy reviewer | _TBD — see B3_ | _Pending_ |

---

*End of SRS draft v0.1.*
