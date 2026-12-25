// Full order flow (c): farmer verify -> list -> order -> pay (stubbed
// Razorpay) -> book shipment with a transporter -> buyer reads the OTP
// on the track page -> transporter confirms delivery with OTP + proof
// photo -> payment released.
//
// UI-flow verification only — see tests/e2e/mock.js for the scope note.
// Every network call is intercepted; no live Supabase, Razorpay, or
// backend is involved. The farmer and the buyer are two browser
// contexts sharing one in-memory mock store (one marketplace); the
// admin is a third context, seeded like dispute.spec.js (the app has
// no admin signup/login form). The farmer is also the seeded
// transporter (verified, flat ₹500 rate): the track page only shows
// the delivery-proof form to the shipment's transporter, and the real
// verify-otp endpoint accepts the transporter (or the farmer, for
// self-delivery) — so the same user books and then confirms.
import { test, expect } from '@playwright/test';
import { openMarketplace, signupFarmer, listWheatCrop, orderWheatAsBuyer, approveOrderAsFarmer, payOrderAsBuyer, seedSession, seedTransporter, PNG_1X1, MOCK_SHIPMENT_OTP } from './mock.js';

test('verify -> list -> order -> pay -> book shipment -> OTP delivery -> release', async ({ browser }) => {
  const { store, farmer, buyer, admin, contexts } = await openMarketplace(browser, { admin: true });

  // 1. Farmer signs up, then files a verification document.
  await signupFarmer(farmer);
  const farmerUser = store.users.get('farmer@mock.local');
  seedTransporter(store, farmerUser.id);
  await farmer.goto('/user-profile');
  await expect(farmer.getByText('Farmer Verification')).toBeVisible();
  await farmer.locator('input[type="file"][accept="image/jpeg,image/png,image/webp"]').setInputFiles({ name: 'id-proof.png', mimeType: 'image/png', buffer: PNG_1X1 });
  await farmer.getByRole('button', { name: 'Submit for verification' }).click();
  await expect(farmer.getByText('Your verification document is under review.')).toBeVisible();
  expect(store.verifications).toHaveLength(1);
  expect(store.profiles.find((p) => p.id === farmerUser.id)?.verification_status).toBe('pending');

  // 2. Admin approves it in the verification queue (window.confirm
  // must be accepted — Playwright dismisses dialogs by default).
  await seedSession(admin, store, 'admin@mock.local');
  admin.on('dialog', (dialog) => dialog.accept());
  await admin.goto('/admin/verifications');
  // "Ramu Kumar" also appears in the roles table below the queue, so
  // assert the queue's own "Status: pending" line instead.
  await expect(admin.getByText('Status: pending')).toBeVisible();
  await admin.getByRole('button', { name: 'Approve' }).click();
  await expect(admin.getByText('No pending verifications.')).toBeVisible();
  expect(store.profiles.find((p) => p.id === farmerUser.id)?.verification_status).toBe('verified');

  // 3. Farmer lists a crop (2 photos required by the form).
  await farmer.goto('/farmer-dashboard');
  await listWheatCrop(farmer, store);

  // 4. Buyer signs up and orders 10 kg of the listing.
  const order = await orderWheatAsBuyer(buyer, store);

  // 5. Farmer approves the order.
  await approveOrderAsFarmer(farmer, order);

  // 6. Buyer pays (Razorpay Checkout is stubbed; the handler fires with
  // fake ids and the mocked backend verifies + holds the payment).
  await payOrderAsBuyer(buyer, store, order);

  // 7. Farmer books a shipment with the seeded transporter: quote the
  // flat ₹500 rate, pick a delivery window, book. The order ships.
  await farmer.goto('/farmer-dashboard?tab=Orders');
  await farmer.getByRole('button', { name: 'Mark Shipped' }).first().click();
  await expect(farmer.getByText('Book Delivery')).toBeVisible();
  await farmer.getByText('Truck · UP84T1234').click();
  await farmer.getByRole('button', { name: 'Get Quote' }).click();
  await expect(farmer.getByText('₹500.00 INR')).toBeVisible();
  await farmer.getByLabel('Delivery window start').fill('2026-12-01T10:00');
  await farmer.getByLabel('Delivery window end').fill('2026-12-01T18:00');
  await farmer.getByRole('button', { name: 'Book Shipment' }).click();
  await expect(farmer.getByText('Shipment booked — the order is marked shipped.')).toBeVisible();
  expect(store.shipments).toHaveLength(1);
  expect(order.status).toBe('SHIPPED');
  const shipment = store.shipments[0];
  expect(shipment.price_paise).toBe(50000); // flat rate, paise

  // 8. Buyer opens the track page: the OTP is shown ONLY to the buyer.
  await buyer.goto(`/shipments/${shipment.id}/track`);
  await expect(buyer.getByText('Delivery OTP')).toBeVisible();
  await expect(buyer.getByText(MOCK_SHIPMENT_OTP)).toBeVisible();

  // 9. The transporter (the farmer, here) confirms delivery on the same
  // track page: proof photo + the OTP the buyer shows. Payment releases.
  await farmer.goto(`/shipments/${shipment.id}/track`);
  await expect(farmer.getByRole('heading', { name: 'Confirm delivery' })).toBeVisible();
  await farmer.locator('#proof-photo').setInputFiles({ name: 'proof.png', mimeType: 'image/png', buffer: PNG_1X1 });
  await farmer.getByRole('button', { name: 'Upload photo' }).click();
  await expect(farmer.getByText('Photo uploaded.')).toBeVisible();
  await farmer.locator('#delivery-otp').fill(MOCK_SHIPMENT_OTP);
  await farmer.getByRole('button', { name: 'Confirm Delivery' }).click();
  // DeliveryProof's own "Delivery confirmed" section unmounts as soon
  // as the parent refetches and sees status delivered — the stable UI
  // signals are the delivered status badge + the history entry.
  await expect.poll(() => shipment.status).toBe('delivered');
  await expect(farmer.getByText('delivered', { exact: true }).first()).toBeVisible();
  expect(order.status).toBe('COMPLETED');
  expect(store.payments[0]?.status).toBe('RELEASED');
  expect(shipment.status).toBe('delivered');

  for (const ctx of contexts) await ctx.close();
});
