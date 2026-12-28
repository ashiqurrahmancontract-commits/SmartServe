# SmartServe — Front End

The operator UI for SmartServe: a Next.js 16 (App Router) application written
in TypeScript, styled with Tailwind CSS 4 and tested with Vitest.

The root [`README.md`](../README.md) covers the system as a whole; this file
covers only the front end. See [`../docs/OPERATIONS.md`](../docs/OPERATIONS.md)
for the deployment runbook.

---

## Getting started

```bash
npm install
cp .env.example .env.local    # then edit
npm run dev
```

The app runs on [http://localhost:3000](http://localhost:3000).

---

## Configuration

All front-end configuration lives in `.env.local`, which is git-ignored.
`.env.example` is the committed template and contains placeholders only.

| Variable | Meaning |
|---|---|
| `NEXT_PUBLIC_DATA_SOURCE` | `demo` for browser-local demo data, `live` to call the .NET services |
| `NEXT_PUBLIC_API_AUTH_URL` | Base URL of the Auth Service |
| `NEXT_PUBLIC_API_INVENTORY_URL` | Base URL of the Inventory Service |
| `NEXT_PUBLIC_API_REPORTING_URL` | Base URL of the Reporting Service |

**The app never silently mixes the two data sources.** In `live` mode a
failing API surfaces an error rather than quietly displaying demo numbers.

**`NEXT_PUBLIC_*` variables are inlined at build time.** Changing them
requires a rebuild (`npm run build`), not just a restart. A container image
built with one set of URLs serves that set forever.

The front end holds **no secrets**. The JWT is obtained at runtime by signing
in and is never read from configuration.

---

## Scripts

| Script | Purpose |
|---|---|
| `npm run dev` | Development server with hot reload |
| `npm run build` | Production build |
| `npm start` | Serve the production build |
| `npm run lint` | ESLint (flat config) |
| `npm run typecheck` | `tsc --noEmit` |
| `npm test` | Vitest, single run |
| `npm run test:watch` | Vitest, watch mode |

---

## Structure

```
src/
├── app/
│   ├── login/            Sign-in page (unauthenticated)
│   ├── (app)/            Authenticated shell — layout, navigation, guards
│   │   ├── dashboard/    Role-aware summary
│   │   ├── inventory/    Ingredients
│   │   ├── batches/      Batch tracking and expiry
│   │   ├── movements/    Stock movements
│   │   ├── waste/        Waste records
│   │   ├── suppliers/    Suppliers
│   │   ├── purchase-orders/
│   │   ├── locations/    Storage locations
│   │   ├── alerts/       Low-stock and expiry alerts
│   │   ├── reports/      Reporting views
│   │   ├── users/        Staff accounts (owner only)
│   │   ├── settings/     Settings
│   │   └── profile/      Own profile
├── components/           Shared UI, grouped by feature
├── lib/                  API client, auth context, types, helpers
└── ...
```

The `(app)` route group is the authenticated shell: it holds the navigation,
the route guard and the role-based menu. The `login` route sits outside it.

---

## Authorisation

Role-based navigation and route protection are a **convenience**. The real
boundary is server-side: the API rejects what a role may not do, and cost
fields are omitted from responses entirely for cost-blind roles (FE-6).

---

## Before deploying

```bash
npm run lint && npm run typecheck && npm test && npm run build
```

Build the production bundle with the correct `NEXT_PUBLIC_*` values already
set — they are baked into the JavaScript at build time.
