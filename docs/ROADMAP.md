# AgroConnect — Roadmap & build history

This document tracks how AgroConnect was built (stages 0–11, November 2026)
and what is still pending. It is internal process history, not a feature
list — for what works today, see the [README](../README.md).

The marketplace was rebuilt module by module in November 2026.
All stages below are merged into `main`; the live app runs this code.
Items marked **pending** are shipped code with a switch still off.

| Stage | Module | Status | Migration |
|---|---|---|---|
| 0 | Foundations & safety | ✅ Shipped | 7 × `20261115_*.sql` — applied live |
| 1 | Trust foundation | ✅ Shipped | `20261116_trust_foundation.sql` |
| 2 | Digital Crop Passport | ✅ Shipped | `20261117_crop_passport.sql` + `20261117_verification_docs_private.sql` (private `verification-docs` bucket) |
| 3 | FairPrice Intelligence | ✅ Shipped, one step pending | Mandi sync + price alerts + admin cost params merged 2026-11-30; `price_alert` insert pending migration (below) |
| 4 | Negotiation | ✅ Shipped | `20261119_negotiation.sql` |
| 5 | Smart Group Selling | ✅ Shipped | `20261120_group_selling.sql` |
| 6 | Logistics & Delivery | ✅ Shipped | `20261121_logistics.sql` (private `delivery-proofs` bucket) |
| 7 | Dispute & Trust Management | ✅ Shipped | `20261122_disputes.sql` (private `dispute-evidence` bucket) |
| 8 | AI Farmer Assistant | ⚠️ Code shipped, provider pending | `20261123_assistant.sql`; Groq key not configured on the live backend |
| 9 | Notifications & Communication | ✅ Shipped, SMS pending | `20261124_notifications.sql`; in-app + Brevo email configured, httpSMS gateway phone not linked |
| 10 | Admin & Platform Intelligence | ✅ Shipped, one step pending | `20261125_admin_views.sql`; atomic moderation RPC pending migration (below) |
| 11 | Design, mobile, hardening & launch readiness | ✅ Shipped | Wayfind theme, PWA, accessibility pass; Strix pentest not run (below) |

## 2026-11-30 upgrades (merged)

Five upgrade PRs plus a CI fix were merged into `main`:

- Real Groq/Brevo/httpSMS provider adapters (env-gated, fail-closed stubs
  when unset). Brevo key + httpSMS key are set on the Render backend;
  Groq is not configured yet.
- Mocked Playwright full-order e2e specs + Render keepalive workflow +
  live-test runbook.
- FairPrice price alerts (`price_alert` notification event) + admin
  cost-params page.
- Product search/filter/sort/pagination, PWA icons, accessibility pass.
- Security round 2: atomic `moderate_user` RPC (migration file),
  median realisation normalised to paise per kg, monitoring doc.
- CI fix: shared provider HTTP layer (duplication) + date-sensitive
  test fixture fix. CI `verify` + gitleaks green; Sonar quality gate
  passed with 0.0% duplication on new code.

## Pending

- **Price-alert migration** — apply
  `supabase/migrations/20261130_price_alert_event_type.sql` in the
  Supabase SQL Editor before live `price_alert` notifications can
  insert. Until then the emit logs the CHECK failure and continues.
  When the twice-daily mandi sync fires an alert, the user gets a
  `price_alert` notification (in-app immediately; email/SMS via the
  worker once providers are configured). Admins edit the net-earnings
  assumptions at `/admin/cost-params` (saving versions the row, never
  overwrites).
- **Moderation RPC migration** — `20261130_moderation_atomic.sql`
  creates `public.moderate_user(uuid, text, timestamptz)` (SECURITY
  DEFINER, service_role only). File-only until applied live; verify
  with a suspend/reinstate round-trip after applying.
- **Groq key** — sign in to the Groq console and set `GROQ_API_KEY`
  (+ `GROQ_MODEL`) on Render to turn the AI assistant on.
- **SMS gateway** — link an Android gateway phone to the httpSMS
  account and recharge it; then set `HTTPSMS_FROM`.
- **Razorpay live mode** — test mode is verified; live billing needs
  merchant KYC. No legal escrow/payout exists yet (see the README's
  payment limitation section).
- **Live smoke test** — the full order flow runbook
  ([live-test-runbook.md](live-test-runbook.md)) stopped at farmer
  identity verification (needs a genuine ID document upload). Backend
  health and farmer sign-up passed live.
- **Sensitive-data live re-verification** — by design, verification
  documents live in the private `verification-docs` bucket (no storage
  policies; service-role backend only, admins view via 5-minute signed
  URLs), and farmers can delete their own document
  (`DELETE /api/verification/document`, which also withdraws their
  verification). The live bucket/policy state still needs re-verifying
  in the Supabase dashboard by the project owner before real users
  upload identity documents.
- **Security re-audit** — Strix pentest scope is documented in
  [ai/PENTEST_SCOPE.md](ai/PENTEST_SCOPE.md); the run itself needs
  explicit go-ahead (and credits).

## Process notes

- Historical go-live order was 1 → 2 → 4 → 5 → 6 → 7 → 8 → 9 → 10,
  then the Stage 11 theme after the owner's pick. Per stage: apply its
  migration live → create its private bucket where listed → push branch
  files to main → live-verify. Full steps:
  [ai/LAUNCH_CHECKLIST.md](ai/LAUNCH_CHECKLIST.md).
- Backend tests at the Stage 10 merge: 457/457 pass, 25 suites.
  Current: 587/587 pass, 30 suites (run 2026-12-20 on main `9a1cea0`,
  `cd backend && npm test -- --runInBand`). Passing unit tests do not
  establish live Razorpay or Supabase integration.
- End-to-end UI flows (mocked, no live services): 6 Playwright specs
  (counted 2026-12-20; `npx playwright test --config tests/e2e/playwright.config.js`),
  including the full verified order flow with transporter booking and
  OTP delivery. The live version of that flow is a manual smoke test —
  [live-test-runbook.md](live-test-runbook.md).
- The Render backend is kept warm by a 10-minute keepalive workflow
  (`.github/workflows/keepalive.yml`); `/health` is a plain JSON reply
  with no DB or Razorpay init, and startup logs the bind time.
- What to watch in production is documented in
  [monitoring.md](monitoring.md) — no new paid service.

## Audit fix wave (2026-12-25)

A full-codebase audit of `main` at `589fbfe` is recorded in
[AUDIT-2026-12-25.md](AUDIT-2026-12-25.md): 0 critical, 9 high,
36 medium and 22 low findings, plus competitor comparison against
e-NAM, DeHaat, Ninjacart and AgroStar. The fix wave runs as separate
logical changes per cluster (security/RLS, payment/order lifecycle,
frontend, CI/docs) so each can be reviewed and merged on its own.

Status at the time of writing: the CI/docs cluster is done in the
change that added the audit report — lint and mocked Playwright e2e
now run in CI, the eslint config scopes node/jest globals (lint went
from 3808 problems to 0 errors with 8 pre-existing warnings), env
examples and README document `DATA_GOV_API_KEY`, `ALLOWED_ORIGINS`
and `FRONTEND_URL`, and stale live-app/monitoring claims are
corrected. The remaining clusters and the owner steps (applying the
two file-only migrations, Razorpay Route/KYC for farmer payout,
deploying merged main, running the pilot) are tracked in the audit
report's roadmap; nothing there is claimed done until it merges and,
for live behaviour, is verified on the deployed app.
