<div align="center">

# 🌾 AgroConnect — Farmer Marketplace

[![Typing SVG](https://readme-typing-svg.demolab.com?font=Fira+Code&size=22&pause=1000&color=16A34A&center=true&vCenter=true&width=650&lines=Farmers+list.+Buyers+order.;Razorpay-verified+payments.;Supabase+Auth+%2B+Row+Level+Security.;Atomic+stock+reservation%2C+idempotent+refunds.)](https://github.com/Lord-Masc/Farmer-Market-Place)

[![Live Demo](https://img.shields.io/badge/Live%20Demo-Vercel-000000?logo=vercel&logoColor=white)](https://farmer-market-place-six.vercel.app)
[![Backend](https://img.shields.io/badge/Backend-Render-46E3B7?logo=render&logoColor=black)](https://farmer-escrow-backend.onrender.com)
[![React](https://img.shields.io/badge/React-19-61DAFB?logo=react&logoColor=black)](https://react.dev)
[![Vite](https://img.shields.io/badge/Vite-8-646CFF?logo=vite&logoColor=white)](https://vite.dev)
[![Tailwind CSS](https://img.shields.io/badge/Tailwind-4-06B6D4?logo=tailwindcss&logoColor=white)](https://tailwindcss.com)
[![Node.js](https://img.shields.io/badge/Node.js-22-5FA04E?logo=nodedotjs&logoColor=white)](https://nodejs.org)
[![Express](https://img.shields.io/badge/Express-000000?logo=express&logoColor=white)](https://expressjs.com)
[![Supabase](https://img.shields.io/badge/Supabase-3FCF8E?logo=supabase&logoColor=black)](https://supabase.com)
[![PostgreSQL](https://img.shields.io/badge/PostgreSQL-17-4169E1?logo=postgresql&logoColor=white)](https://www.postgresql.org)
[![Razorpay](https://img.shields.io/badge/Razorpay-02042B?logo=razorpay&logoColor=white)](https://razorpay.com)
[![Tests](https://img.shields.io/badge/Tests-Jest%20%2B%20Playwright-C21325?logo=jest&logoColor=white)](backend/tests)

</div>

## About

**AgroConnect** is a 2-sided agri marketplace connecting farmers and buyers, with Razorpay payment verification and order-status tracking.

The problem it solves: a farmer lists produce, a buyer orders it — but who makes sure the money and the goods both move correctly? AgroConnect puts a verified flow in between: the farmer approves the order, stock is reserved atomically (so two buyers can never buy the same last kilo), the buyer pays through Razorpay, the payment is verified server-side, and delivery confirmation moves the order to completed. If an order expires unconfirmed, an hourly job refunds it automatically — exactly once.

- 👨‍🌾 **Farmers** — list products, manage inventory, approve orders, ship and confirm deliveries.
- 🛒 **Buyers** — browse products, place orders, pay securely, track order status.
> Fork of [Lord-Masc/Farmer-Market-Place](https://github.com/Lord-Masc/Farmer-Market-Place) (upstream). My contribution — payment backend, database/security, and the stage modules — is detailed in [My Contribution](#my-contribution); inherited code is the upstream project's.

- 🔒 **Trust built in** — Supabase Auth + PostgreSQL Row Level Security, server-side amount checks, constant-time payment-signature verification, and idempotent refunds (50 parallel refund requests still produce exactly one refund).

## 🔴 Live Demo

| | Link |
|---|---|
| **App (frontend)** | https://farmer-market-place-six.vercel.app |
| **Payment API (backend)** | https://farmer-escrow-backend.onrender.com |

> The backend runs on Render Free — it sleeps after inactivity, so the first request after a while can take ~50 seconds to wake up. The old `farmer-market-place-mu.vercel.app` deployment is retired (it pointed at a deleted Supabase project) — please use the link above.

## What you can use today

Everything below is merged into `main`. Merged is not the same as deployed: the live app above can lag `main` until the owner deploys, so treat this list as what the code does, and check the live app itself for what is actually running there today. Build history (stages 0–11) and pending work live in [docs/ROADMAP.md](docs/ROADMAP.md).

- **Marketplace** — product listings with search by name, category filter, price sort and pagination (`/products`, 12 per page, server-side via PostgREST).
- **Order flow** — farmer approves the order, stock is reserved atomically, the buyer pays through Razorpay, the payment is verified server-side, the farmer ships (transporter booking), and the buyer's delivery OTP confirmation completes the order. Payment states such as `HELD`/`RELEASED` are internal order statuses, not a farmer payout (see [Payment and payout limitation](#payment-and-payout-limitation)).
- **Auto-refund** — an hourly job refunds expired/unconfirmed orders, exactly once per order (see [Refund safety](#refund-safety)). The same job cancels unpaid farmer-approved orders after a 48-hour payment window and returns their reserved stock to the listing; a completed refund also restores the reserved stock exactly once.
- **Trust & verification** — farmer identity verification, crop passports, dispute handling, and Supabase Auth + Row Level Security throughout.
- **Negotiation & group buying** — buyers can negotiate, and group buys pool demand across buyers.
- **FairPrice** — mandi price sync with net-earnings estimates; admins edit the cost assumptions at `/admin/cost-params` (saving versions the row, never overwrites).
- **Notifications** — in-app notifications for order and platform events. Email goes through a Brevo adapter configured on the live backend; SMS and the AI assistant are env-gated and off until their providers are configured (see below).
- **Admin** — platform views and moderation; median farmer realisation is reported in paise per kg (`median_realisation_unit`).
- **PWA** — installable manifest with real 192x192 + 512x512 icons (`public/icon-192.png`, `public/icon-512.png`) and an offline service worker. Lighthouse accessibility 100 on Home, Login, Transparency and Products (mobile, local production build, 2026-11-30).

## Not yet live

Shipped code with a pending switch — details in [docs/ROADMAP.md](docs/ROADMAP.md):

- **FairPrice price-alert notifications** — the `price_alert` event type needs migration `supabase/migrations/20261130_price_alert_event_type.sql` applied before live alerts can insert; until then the emit logs the CHECK failure and continues.
- **Atomic moderation RPC** — `moderate_user` (`20261130_moderation_atomic.sql`) is file-only until applied live.
- **Stock restore + unpaid-order expiry** — needs migration `supabase/migrations/20261225_stock_restore.sql` applied live; until then refunds still complete, but reserved stock is not restored and unpaid approved orders do not expire.
- **AI assistant** — the Groq adapter is merged but no `GROQ_API_KEY` is configured on the live backend, so it fails closed.
- **SMS notifications** — the httpSMS adapter is merged but no gateway phone is linked to the account yet.
- **Razorpay live mode** — payments are verified in test mode; live billing needs merchant KYC. See [Payment and payout limitation](#payment-and-payout-limitation).

## Project structure

```
.
├── src/                  # React frontend (Vite) — what the user sees
│   ├── components/       # Reusable UI pieces (Navbar, Hero, Features, Footer…)
│   ├── pages/            # One file per screen (Home, dashboards, checkout…)
│   ├── services/         # How the frontend talks out: Supabase client, payment API calls, product queries
│   ├── context/          # AuthContext — who is signed in, buyer or farmer
│   ├── hooks/            # Shared React hooks
│   ├── utils/            # Small shared helpers
│   └── assets/           # Static images (currently empty)
├── backend/              # Payment API (Express), runs on Render
│   ├── server.js         # Entry point: mounts routes, starts the hourly auto-refund cron
│   ├── routes/           # URL map: orderRoutes.js → /api/escrow/*
│   ├── controllers/      # escrowController.js — request in, response out
│   ├── services/         # escrowService.js — the real work: Razorpay, stock, refunds
│   ├── middleware/       # requireAuth (Supabase JWT) + security (CORS, headers, rate limit)
│   ├── tests/            # Jest tests — payments, refunds, verification, passports, negotiation, group selling, logistics, disputes, assistant, notifications, admin
│   └── utils/            # Shared errors
├── supabase/migrations/  # THE database source of truth — apply in filename order on a fresh project
├── render.yaml           # Render Blueprint: how the backend deploys (rootDir backend)
├── docs/                 # Roadmap, runbooks, monitoring notes + screenshots
├── scripts/              # refund-concurrency-test.js — the live before/after test
├── .env.example          # Every env var (frontend + backend), names only — copy to .env, never commit real keys
├── package.json          # Frontend scripts: npm run dev, npm run build
└── backend/package.json  # Backend scripts: npm run dev / start (port 5001), npm test
```

How it fits together: Vercel (frontend) → Render (payment backend) → Supabase (Auth + Postgres). The frontend also talks to Supabase directly for login, profiles, and product listings.
Run it locally: `npm run dev` in the root starts the frontend (port 5173) and the payment backend (port 5001) together.
Note: there used to be a second backend in `Server/` — it was dead (nothing called it) and was deleted. The old stale-schema folder was deleted too; `supabase/migrations/` is the only schema.

## Tech Stack
React.js, Tailwind CSS, Node.js, Express.js, Supabase, PostgreSQL

## Tests
Backend: 587 Jest tests across 30 suites passing (run 2026-12-20, `cd backend && npm test -- --runInBand`). Frontend: 6 mocked Playwright specs in `tests/e2e/` (counted 2026-12-20; no live services). CI runs the frontend build + backend tests on every pull request and push to `main`. Live integration against real Razorpay/Supabase is a separate manual smoke test — see [docs/ROADMAP.md](docs/ROADMAP.md).

## My Contribution
Backend and database:
- Payment REST endpoints — `backend/routes/orderRoutes.js` + `backend/controllers/escrowController.js`: `POST /create-order`, `/verify-payment`, `/update-status`, `/ship-order`, `/confirm-delivery`, `/refund`
- Payment service logic — `backend/services/escrowService.js`: server-side amount checks, payment verification, order transitions and idempotent refunds
- Auto-refund cron — `backend/server.js` + `backend/services/escrowService.js`: `node-cron` schedule (`0 * * * *`, hourly) that auto-refunds expired/unconfirmed orders
- Database + security — `supabase/migrations/`: base schema (`20261108_base_schema.sql`), refunds ledger (`20261108_create_refunds.sql`), signup trigger (`20261109_profile_signup_trigger.sql`), hardening (`20261109_security_hardening.sql`, `20261111_transaction_hardening.sql`, `20261112_profile_privacy.sql`, `20261113_payment_binding.sql`, `20261114_orders_farmer_update_policy.sql`)

## API Endpoints

Payment backend (`backend/server.js`, default port 5001). The same routes are
also mounted at `/api/orders/*` for legacy dashboard support.

| Method | Endpoint | Description |
|---|---|---|
| POST | /api/escrow/create-order | Create a Razorpay order for a farmer-approved order |
| POST | /api/escrow/verify-payment | Verify captured payment and mark the order paid |
| POST | /api/escrow/update-status | Farmer updates order status (with stock check) |
| POST | /api/escrow/ship-order | Mark order shipped |
| POST | /api/escrow/confirm-delivery | Mark order completed and update internal payment status |
| POST | /api/escrow/refund | Idempotent refund (see Refund safety) |
| GET | /health | Payment backend health check |

## Refund safety

- One refund per order: the `refunds` table enforces `UNIQUE(order_id)`.
- Atomic claim: only the caller that flips `REFUND_PENDING` to `REFUND_PROCESSING` proceeds; every other caller gets 0 rows.
- The gateway refund id is stored; if it already exists for an order, the gateway is never called again.
- The hourly cron claims a batch with `FOR UPDATE SKIP LOCKED`, so overlapping runs never pick the same order.
- Transient gateway failures return the order to `REFUND_PENDING` with `next_retry_at` exponential backoff; permanent data failures become `REFUND_FAILED`.
- A refund claim stranded in `REFUND_PROCESSING` by a crash is recovered by the hourly reconciler: if the ledger already holds a gateway refund id it completes without calling the gateway again, otherwise the claim is released and reprocessed through the same idempotent path.
- Reserved stock goes back to the listing exactly once when a refund completes or an unpaid approved order expires (48-hour payment window); the restore is claimed atomically in Postgres (`restore_order_stock`, migration `20261225_stock_restore.sql`), so replays cannot double-restore.
- Dispute "replacement" resolution is refused with a clear error: it previously created a second payable order and charged the buyer twice. The schema cannot hold a zero-charge order yet, so admins resolve with a refund and the buyer places a fresh order.

## Setup
1. `git clone` the repo and run `npm install` (root and `backend/` each have their own `package.json` where applicable)
2. Copy each `.env.example` to `.env` and add your own keys — root `.env.example` (frontend), `backend/.env.example`. Never commit a real `.env`.
3. On a FRESH Supabase project, apply every file in `supabase/migrations/` in filename order in the SQL editor.
4. Run the frontend with `npm run dev`; run the payment backend with `npm run dev` in `backend/` (port 5001).

## Deployment
- **Frontend — Vercel:** deploys from this repo. Set `VITE_ESCROW_API_URL` to the Render backend URL (see below), plus `VITE_SUPABASE_URL`, `VITE_SUPABASE_ANON_KEY`, `VITE_RAZORPAY_KEY_ID`, `VITE_GOOGLE_MAPS_API_KEY`.
- **Payment backend — Render:** live at https://farmer-escrow-backend.onrender.com. `render.yaml` (Blueprint) defines the web service — `rootDir: backend`, build `npm install`, start `node server.js`, health check `/health`. Node is a bounded range (`NODE_VERSION: ">=22 <25"`), not an exact pin. Set these in the Render dashboard (never in the repo): `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`, `RAZORPAY_KEY_ID`, `RAZORPAY_KEY_SECRET`. Also read by the backend: `ALLOWED_ORIGINS` (comma-separated CORS allowlist; `FRONTEND_URL` is the single-origin fallback) and `DATA_GOV_API_KEY` (data.gov.in key for the mandi price sync; without it the sync no-ops and FairPrice data goes stale). Optional, env-gated provider adapters (off until set — the stubs fail closed without them): `GROQ_API_KEY` (+ `GROQ_MODEL`) for the AI assistant, `BREVO_API_KEY` + `BREVO_SENDER_EMAIL` (+ `BREVO_SENDER_NAME`) for email notifications, `HTTPSMS_API_KEY` + `HTTPSMS_FROM` for SMS notifications (the httpSMS account also needs a gateway phone linked).
- **Database — Supabase (new project):** create a fresh project, apply all migrations in `supabase/migrations/` in filename order (see Setup step 3), and use its URL/keys in the Vercel and Render env vars above. The old project's keys are not used anywhere in this repo.

## Screenshots
![Homepage — hero and marketplace](docs/screenshots/homepage.png)
![Fresh Today — product listings](docs/screenshots/marketplace.png)
![Farmer and Buyer sections](docs/screenshots/features.png)


## Payment and payout limitation

The app verifies Razorpay payments and records internal payment states. A database status such as `HELD` or `RELEASED` does **not** place funds in a legal escrow account or trigger a farmer payout. Automatic split settlements require a separately configured Razorpay Route/linked-account setup and merchant approval. Until that integration exists, the UI describes payment verification and order completion rather than claiming funds were released to a farmer.

## AI-assisted development workflow

This repository includes a project-specific AI collaboration guide:
- Start with [AGENTS.md](AGENTS.md) before asking an AI coding agent to change code.
- Read [docs/ai/README.md](docs/ai/README.md) for the required documentation workflow.
- Keep handover, decisions, architecture, execution flow, bug/feature traces, constraints, test evidence, and rollback plans current.
- Require a plan before implementation, one logical change per request, and a complete diff review before accepting changes.
- Never merge, deploy, or apply production migrations without explicit approval.
