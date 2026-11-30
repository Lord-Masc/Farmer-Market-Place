# Live test runbook — full order flow (smoke test, Rishabh only)

The Playwright spec `tests/e2e/verified-order.spec.js` proves the UI
flow against mocks. This runbook is the same flow against the LIVE
sites — it is the only step that proves the real integration. Do it
yourself, in the browser, with test payments. Never run it from a
script, and never use a real card until Razorpay live KYC is done.

## Sites

- Frontend: https://farmer-market-place-six.vercel.app
- Backend: https://farmer-escrow-backend.onrender.com
- Backend health: `GET /health` → `{"status":"ok", ...}`. First hit
  after idle takes ~50 s (Render free tier wakes); the keepalive
  workflow (`.github/workflows/keepalive.yml`, every 10 min) keeps it
  warm, but if it just deployed, wait for the first wake.

## Prereqs

- Two accounts: a farmer and a buyer (different emails/phones). Use a
  second browser or an incognito window for the buyer so the sessions
  do not mix.
- Razorpay is in TEST mode (verified). Pay only with Razorpay's test
  card `4111 1111 1111 1111` (any future expiry, any CVV). A real card
  will fail in test mode — that is expected, not a bug.
- A verified transporter must exist before step 5 (register one at
  `/transporters` and approve it in `/admin/verifications`, or reuse
  an existing verified transporter).

## Steps

1. **Farmer verifies.** Farmer signs up, opens Profile → Farmer
   Verification, uploads an ID photo, clicks "Submit for
   verification". Status shows "under review".
2. **Admin approves.** As admin, open `/admin/verifications`, find
   the pending row, click Approve (confirm the dialog). Farmer's
   profile now shows "Verified farmer".
3. **Farmer lists.** Farmer dashboard → "+ List New Crop": Wheat,
   100 kg, ₹25/kg, 2 photos, a real address. "Your harvest is LIVE".
4. **Buyer orders.** Buyer finds Wheat in the Marketplace, orders
   10 kg, enters a delivery address, sends the request.
5. **Farmer approves, buyer pays.** Farmer dashboard → Orders →
   Approve ("Waiting for Payment..."). Buyer → My Orders → "Pay
   Securely ₹250" → pay with the test card. Checkout shows "Your
   Razorpay payment has been verified and recorded." Order is PAID.
6. **Farmer books the shipment.** Farmer → Orders → "Mark Shipped"
   → pick the verified transporter → "Get Quote" (flat rate or
   per-km) → pick a delivery window → "Book Shipment". "Shipment
   booked — the order is marked shipped." Order is SHIPPED.
7. **Buyer reads the OTP.** Buyer opens the track page ("Track
   shipment →" or `/shipments/<id>/track`). The "Delivery OTP"
   section shows a 6-digit code. Only the buyer sees it — open the
   same URL as the farmer and confirm the OTP section is absent.
8. **Transporter confirms delivery.** As the transporter (or the
   farmer, for self-delivery), open the same track page → "Confirm
   delivery": upload a handover photo, enter the buyer's OTP, click
   "Confirm Delivery". "Delivery confirmed" appears. Order is
   COMPLETED and the payment is RELEASED — check both in the buyer
   and farmer dashboards, and the payment row in the Razorpay
   dashboard (test mode).

## Record

| Step | Expected | Got | Notes |
| --- | --- | --- | --- |
| 1–2 verify | pending → verified | | |
| 3–4 list + order | LIVE, PENDING ₹250 | | |
| 5 pay | PAID, payment HELD | | |
| 6 ship | SHIPPED, shipment booked | | |
| 7 OTP | buyer-only 6-digit OTP | | |
| 8 deliver | COMPLETED, payment RELEASED | | |

## If something fails

- **Backend cold / timeout on step 1:** open `/health` in a tab,
  wait ~60 s for the wake, retry. If it never wakes, check the
  Render dashboard (deploy status, logs — the startup line logs
  "bound in N ms").
- **Payment fails:** check the Razorpay dashboard (test mode) for
  the attempt; confirm the key in Render is the TEST key id. Do not
  retry with a real card.
- **OTP wrong / locked:** after 5 wrong attempts the shipment locks
  for 15 min (backend rule). Wait, then retry with the OTP from the
  buyer's track page.
- **Wrong state, money stuck:** the hourly auto-refund job refunds
  unpaid orders; a paid-but-undelivered order is refunded from the
  Razorpay dashboard (test mode) — note the payment id first.
- **Rollback:** refund the test payment in the Razorpay dashboard,
  then delete the test listing/order from the admin panel. No
  production data is touched by the mocked tests; this runbook is
  the only place live data is created.

## Not covered by this runbook

- Real email/SMS delivery (needs the PR 1 provider keys in Render).
- Razorpay webhook signature against the live backend (the browser
  callback is what step 5 exercises; the webhook path is covered by
  the backend Jest suite with a signed fixture).
- Live GPS / real transporter app (no transporter mobile app exists).
