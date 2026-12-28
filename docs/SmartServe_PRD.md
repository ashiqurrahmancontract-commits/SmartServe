# SmartServe — Product Requirements Document (PRD)

**Status:** Draft v0.1 — pending Phase 0 prerequisites.
**Source document:** `C:\SmartServe\SmartServe_Project_Document.pdf`.
**Derived from:** Architecture review decision log (Rounds 0–6). Cross-references use IDs `D#` (decisions), `B#` (blockers), `B/B#`-prefix entries.

> ## ⚠️ Inputs Required Before This Document Is Final
>
> Per the consolidated decision log, the following must be resolved before this PRD can be considered final:
>
> 1. **B1 — Tech lead appointed by sponsor.** All owner fields below read "Tech lead TBD" until then.
> 2. **B2 — Sponsor written confirmation that v1 targets one named restaurant and multi-tenancy is out of scope.** All v1 scope statements are conditional on this.
> 3. **B3 — External privacy counsel engagement approved by sponsor.** No GDPR claims below can be made until a signed review exists.
> 4. **B4 / D21 — ACS Email verification note completed, go/no-go recorded.** Email integration references below depend on the outcome.
> 5. **B5 / D21 — Microsoft Entra External ID verification note completed, go/no-go recorded.** Staff auth references below depend on the outcome.
> 6. **B6 / D19 — Retention periods provided by external privacy counsel.** All retention durations below are placeholders pending counsel.
> 7. **B7 — GDPR compliance claim.** Not made. The GDPR posture described below is *draft documentation*, not a compliance assertion.
>
> Resolving these items is the Phase 0 prerequisite gate. Until they are closed, this PRD is a planning artefact, not an authorization to implement.

---

## 1. Product Overview

### 1.1 Purpose

SmartServe is a restaurant management web application that digitizes and streamlines core in-restaurant operations: menu management, order placement, table reservations, and basic staff administration. v1 serves a single restaurant location.

### 1.2 Target Users (v1)

| Population | Description | Auth path (per D6, D7, D8-B5) |
|---|---|---|
| Customers | Diners browsing the menu, placing orders, and making reservations | Self-rolled JWT issued by Auth Service |
| Restaurant staff (front-of-house) | Hosts, servers, kitchen — manage tables, view/advance orders | Microsoft Entra External ID (subject to verification note B5) |
| Restaurant owner / manager | Single named owner; manages menu, views tables, staff admin | Entra External ID, elevated role |

### 1.3 Out of Scope for v1 (per D8, deferred decisions)

- Reporting Service (deferred to v2 — R3 Q6).
- AI features: personalized recommendations, demand forecasting, dynamic pricing, voice assistant (deferred to v2 — R1 Q2).
- Native mobile applications (deferred — R3 Q8).
- Separate admin frontend (deferred — R3 Q8).
- Multi-tenancy / multi-restaurant support (deferred — R5 Q13, conditional on B2).
- Third-party POS or payment-gateway integrations beyond what is required to demonstrate the core flow.

---

## 2. Goals and Success Criteria

### 2.1 Business Goals

- Replace the named restaurant's existing manual (paper / spreadsheet) workflow for orders, reservations, and table management.
- Provide a single source of truth for menu items, prices, and availability.
- Establish a data and operational baseline that v2 features (reporting, AI recommendations) can build on.

### 2.2 Success Criteria (v1)

| ID | Criterion | Measurement | Target |
|---|---|---|---|
| SC-1 | Restaurant owner confirms the system replaces the existing workflow for the named scope | Owner sign-off | 100% of named workflows migrated |
| SC-2 | Order placement round-trip (customer → kitchen display) | Measured end-to-end | < 30 seconds p95 |
| SC-3 | Reservation confirmation delivery (customer) | Measured | 100% of confirmed reservations result in a notification (subject to email provider choice — see §6.3) |
| SC-4 | Uptime during a 30-day post-launch window | Azure Monitor | ≥ 99% during business hours |
| SC-5 | Right-to-erasure request turnaround | Manual + logged | ≤ 30 days, per B6 |

### 2.3 Non-Goals (v1)

- Customer-facing payment processing (assumed out of scope unless added by the restaurant owner during requirements elicitation).
- Loyalty programs.
- Multi-language support beyond English.
- Any analytics beyond what the restaurant owner explicitly requires for daily operations.

---

## 3. User Stories

Stories are grouped by user population. Acceptance criteria are intentionally detailed; the SRS (§-level functional requirements) will derive from these.

### 3.1 Customer

- **US-C1:** As a customer, I can browse the menu by category so that I can decide what to order.
  - *Acceptance:* Menu loads within 2s on a typical broadband connection; categories match the restaurant's menu structure.
- **US-C2:** As a customer, I can place an order tied to a table so that the kitchen receives it.
  - *Acceptance:* Order appears in the staff order queue within 30 seconds p95; an order confirmation is delivered to the customer (per email provider choice — §6.3).
- **US-C3:** As a customer, I can make a reservation for a date, time, and party size so that my table is held.
  - *Acceptance:* Confirmation delivered; reminder delivered ≥ 24h before reservation (subject to email provider — §6.3).
- **US-C4:** As a customer, I can create an account so that my order and reservation history persist.
  - *Acceptance:* Account creation requires email verification; password reset is supported (mechanism per auth ADR — `docs/SmartServe_Auth_ADR.md`, pending).
- **US-C5:** As a customer, I can request deletion of my account so that my personal data is removed.
  - *Acceptance:* Request is logged; data within the documented retention scope is erased or anonymized within the period set by B6; legal/tax records are retained per B6.

### 3.2 Restaurant Staff (Front-of-House)

- **US-S1:** As front-of-house staff, I can see a real-time queue of open orders so that I can manage service flow.
- **US-S2:** As front-of-house staff, I can mark an order as served so that the kitchen and the customer are updated.
- **US-S3:** As front-of-house staff, I can view and update table status (free / occupied / reserved / cleaning) so that reservations and walk-ins can be seated accurately.
- **US-S4:** As front-of-house staff, I am authenticated via the staff identity provider (per B5 — Entra External ID, pending verification) so that session handling matches the security model.

### 3.3 Restaurant Owner / Manager

- **US-O1:** As owner, I can add, edit, and remove menu items (name, description, price, category, availability) so that the menu reflects current offerings.
- **US-O2:** As owner, I can view and update table layout and capacity so that reservations can be sized appropriately.
- **US-O3:** As owner, I can manage staff accounts (invite, deactivate) so that only current staff have access.
- **US-O4 (deferred):** As owner, I can view end-of-day, sales, peak-hour, and top-selling-item reports. **Out of v1 scope** (D8); placeholder for v2 Reporting Service.

---

## 4. Functional Scope

The following scope is derived directly from the decision log. Any feature not listed here is out of scope for v1.

### 4.1 v1 Capabilities

| Capability | Primary service(s) | Notes |
|---|---|---|
| Customer browsing & account mgmt | Next.js app, Auth Service | Self-rolled JWT for customers per D6 |
| Menu management | Restaurant Service | Owner-only routes |
| Order placement & queue | Order Service | Inline notification (D9); no separate Notification Service |
| Reservation booking & reminders | Reservation Service | Inline notification (D9) |
| Table management | Restaurant Service | Floor plan + table state |
| Staff authentication & roles | Auth Service + Entra External ID (pending B5) | Hybrid model per D6 |
| Customer-facing auth | Auth Service (self-rolled JWT) | Per D6 |

### 4.2 v2 Capabilities (parking lot)

- Reporting Service (D8).
- Personalized recommendations, demand forecasting, dynamic pricing, voice assistant (D2).
- Native mobile apps (D12).
- Separate admin frontend (D12).
- Multi-tenancy (D17).

---

## 5. Constraints and Assumptions

### 5.1 Constraints

- **Hosting:** Fully Azure, EU region (D3, D10 — region TBD on justified target market).
- **Database:** Azure Database for PostgreSQL Flexible Server (D5).
- **Frontend:** One responsive Next.js application with role-based routes (D12).
- **Backend runtime:** .NET 8 with EF Core (D5).
- **Team:** 3 experienced .NET / full-stack developers (per project document). One is appointed tech lead (B1 — TBD).
- **Timeline:** 11–13 working days, planning estimate (D4), **not** a delivery commitment (per Q18 clarification).
- **GDPR posture:** Draft documentation only; no compliance claim until B3, B6, B7 are resolved.

### 5.2 Assumptions

| # | Assumption | Validated by |
|---|---|---|
| A1 | The project sponsor confirms v1 serves one named restaurant. | B2 (sponsor written confirmation) |
| A2 | The named restaurant owner is available for requirements elicitation in Phase 1. | Tech lead (B10) |
| A3 | Microsoft Entra External ID is a viable IdP for restaurant staff pending verification note B5. | B5 + go/no-go (B8) |
| A4 | Azure Communication Services Email is a viable transactional email provider pending verification note B4. | B4 + go/no-go (B9) |
| A5 | An external privacy counsel / DPO-as-a-service provider can be engaged within Phase 0. | B3 (sponsor approves budget) |

---

## 6. Cross-Cutting Requirements

### 6.1 Authentication and Authorization (per D6, D7; full design pending ADR)

- **Customers** authenticate via self-rolled JWT issued by the Auth Service. JWT signing key lives in Azure Key Vault. Token validation is performed by each service.
- **Staff (restaurant owner, manager, front-of-house)** authenticate via Microsoft Entra External ID, **subject to verification note B5 / D21**. The final IdP decision (Entra External ID vs. an alternative) is open until B5's go/no-go is recorded.
- **Authorization** is role-based: `customer`, `staff`, `owner`. Role is embedded in the token (JWT for customers; Entra-issued token claims for staff, per ADR).
- **The full split (token issuance, validation, user storage, frontend session handling, two-IdP coexistence)** is documented in the Auth ADR (pending — `docs/SmartServe_Auth_ADR.md`).

### 6.2 Data Retention and GDPR Posture (per D11, D19, D20)

- A one-page **Data Retention Policy** is required before schema design (D19). It is drafted by the tech lead and reviewed by external privacy counsel (D20).
- Specific retention periods for customer profiles, order history, reservations, anonymization, backups, and legally required records are **not invented in this PRD**. They are placeholders pending B6 (external counsel).
- **No GDPR-compliance claim is made in this PRD or any derived document until B7 is resolved.**
- Right-to-erasure (US-C5) is in scope; implementation depends on B6 periods and the data model.

### 6.3 Notification Mechanism (per D9)

- v1 uses the simplest maintainable approach: notification logic lives inline in the Order Service and Reservation Service.
- Email provider: **Azure Communication Services Email**, subject to verification note B4 / D21. SendGrid is the documented fallback (subprocessor list updated if used).
- SMS and push notification are out of scope for v1.

### 6.4 Observability

- Azure-native monitoring: Azure Monitor + Application Insights + Log Analytics. Concrete observability design is part of Phase 2 deliverables and is captured in the SRS (§7).
- Right-to-erasure requests, auth events, and order-state transitions are explicitly logged.

### 6.5 Security

- Secrets in Azure Key Vault.
- All inter-service traffic over HTTPS.
- Threat model for auth flows documented in `docs/SmartServe_Auth_Threat_Model.md` (pending).
- Input validation, output encoding, and dependency scanning are baseline CI requirements (captured in SRS §10).

---

## 7. Release Plan

### 7.1 Phases (per D4, R6 Q18)

| Phase | Duration | Purpose | Gate |
|---|---|---|---|
| 0 — Prerequisites | 1–2 calendar days (sponsor time) | Tech lead appointed; single-tenant confirmed; privacy counsel budget approved | B1, B2, B3 closed |
| 1 — Requirements | 2 working days | Detailed requirements with restaurant owner; retention policy draft | Owner sign-off; retention submitted to counsel |
| 2 — Design | 2 working days | Schema, contracts, ADRs, threat model, two verification notes | All Phase 2 docs reviewed; external privacy sign-off on retention |
| 3 — Implementation | 4–5 working days | 5 services + Next.js + DB + email integration | Code complete; migrations runnable locally |
| 4 — Testing | 2 working days | Integration, auth smoke, GDPR smoke, a11y smoke | Test report signed |
| 5 — Deployment | 1 working day | Azure EU region; sender domain; Entra tenant; production smoke; rollback runbook | Production smoke green |

### 7.2 Re-estimation trigger

The 11–13 day total is a **planning estimate, not a delivery commitment** (per Q18 clarification). The schedule is re-estimated after Phase 1 sign-off, external review feedback, and the two verification-note outcomes.

### 7.3 v1 scope cut, restated

The following are explicitly **out of v1**: Reporting Service (D8), AI features (D2), native mobile apps (D12), separate admin frontend (D12), multi-tenancy (D17).

---

## 8. Open Items Affecting This PRD

These items, if resolved differently than assumed, will require a PRD revision.

| ID | Item | Owner | Current status |
|---|---|---|---|
| B1 | Tech lead identity | Sponsor | TBD |
| B2 | Single-tenant written confirmation | Sponsor | Pending |
| B3 | External privacy counsel engagement | Sponsor | Planned, not engaged |
| B4 | ACS Email verification | Tech lead (TBD) | Not started |
| B5 | Entra External ID verification | Tech lead (TBD) | Not started |
| B6 | Retention periods | External counsel | Unknown |
| B7 | GDPR compliance posture | Sponsor + reviewer | Not claimed |
| B8 | Final IdP selection | Tech lead (TBD) | Pending B5 |
| B9 | Final email provider selection | Tech lead (TBD) | Pending B4 |

---

## 9. Approval

This PRD is a **draft**. Sign-off is conditional on resolution of B1–B9.

| Role | Name | Sign-off |
|---|---|---|
| Project sponsor | _TBD_ | _Pending_ |
| Tech lead | _TBD — see B1_ | _Pending_ |
| Restaurant owner | _TBD — single named owner, see B2_ | _Pending_ |
| External privacy reviewer | _TBD — see B3_ | _Pending_ |

---

*End of PRD draft v0.1.*
