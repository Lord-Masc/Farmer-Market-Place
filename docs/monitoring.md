# Monitoring — what to watch (no new paid service)

This is a checklist for a human looking at the live system, not a new
service. Nothing here needs a paid plan, an extra vendor, or a deploy:
every signal already exists in Render logs, Supabase, or the app's own
endpoints.

## Health endpoint

`GET /health` on the payment backend (`backend/server.js:72`) is
deliberately lightweight: it returns `{ status: 'ok', time }` and
touches no database, no Supabase client and no Razorpay client, so a
cold Render instance answers it while still waking up. If `/health`
is slow, the instance is down or the process crashed — it is never a
database problem. The frontend never calls it; it exists for the
keepalive ping and for a human curl.

## Render Free tier (the cold start)

The backend runs on Render Free. It sleeps after inactivity and the
first request after a while takes ~50 seconds to wake up. That is
expected, not an incident. A keepalive workflow
(`.github/workflows/keepalive.yml`) pings `/health` every 10 minutes
to keep the instance warm; it is merged and running on `main`. The
ping never fails its run, so a green keepalive run does not prove the
backend is healthy — check `/health` yourself if users report slowness.

## Jobs to watch (all in `backend/server.js`)

| Job | Schedule | What "healthy" looks like |
|---|---|---|
| Auto-refund + refund reconcile | hourly (`0 * * * *`) | Log line `Running Auto Refund Job...`, no repeated errors. A stuck refund shows up in the admin reconciliation page (`/admin/reconciliation`). |
| Unpaid-order reconcile | every 30 min (`*/30 * * * *`) | Log line `Reconciliation result:` with counts. Rising counts mean the webhook/browser callback is missing payments. |
| Notification delivery | every 5 min (`*/5 * * * *`) | Log line `Notification delivery result:`. Pending email/sms rows that never leave `pending` mean the provider (Brevo/httpSMS) is unconfigured or failing — see below. |
| Mandi sync | 11:30 + 20:30 IST (`Asia/Kolkata`) | Log line `Mandi sync result:` with a summary. A failed run leaves yesterday's snapshot in place (labelled stale in the UI) and returns `ok:false` — never a crash. Without `DATA_GOV_API_KEY` it logs and no-ops. |

## Money and trust signals (no new tooling)

- **Stuck money**: `/admin/reconciliation` (backed by the
  `admin_stuck_money` view) lists `confirmed_unpaid`, `completed_held`
  and `refund_reconcile` orders. Any row older than a day deserves a
  look — the hourly refund and 30-minute reconcile jobs should have
  cleared it.
- **Median realisation**: `/api/transparency` (public) and
  `/admin/metrics` return `median_realisation_paise` with
  `median_realisation_unit: 'paise_per_kg'` — orders are normalised by
  `unit_at_order` (1 quintal = 100 kg) before the median. The mandi
  modal is paise per *quintal*; the UI converts it to per-kg before
  comparing. If the two numbers ever look 100x apart, the conversion
  (not the data) is the suspect.
- **Suspensions**: every suspend/reinstate is one atomic RPC call
  (`moderate_user`, migration `20261130_moderation_atomic.sql`) and is
  audit-logged (`moderation.suspended` / `moderation.reinstated` with
  the listings count). A suspension with `listings_hidden: 0` for a
  farmer who had listings is a red flag — the RPC guarantees both
  writes commit together, so a 0 means the listings were already
  hidden, not that the hide failed.
- **Notifications**: `notification_delivery` counts in the metrics
  response. `pending` growing without bound means the worker cannot
  reach Brevo/httpSMS (keys missing on Render) — the worker retries
  with backoff and gives up after 3 attempts (`failed`), it never
  marks a row `sent` without a configured provider.

## What is NOT monitored (honest gaps)

- No uptime alerting: if Render is down, nobody is paged — a human
  notices when `/health` fails. UptimeRobot or similar is a free
  follow-up if Rishabh wants it; it is not set up here.
- No error tracker: backend errors go to Render logs only. Search
  the logs for `Error` after any incident report.
- No Strix scan in this change: the managed pentest is still blocked
  on credits (5 held, ~60+ needed at $1/credit) and needs his explicit
  approval to top up.
