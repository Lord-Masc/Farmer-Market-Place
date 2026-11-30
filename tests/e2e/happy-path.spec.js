// Happy path (a): signup -> list -> order -> pay -> ship -> deliver -> release.
//
// UI-flow verification only — see tests/e2e/mock.js for the scope note.
// Every network call is intercepted; no live Supabase, Razorpay, or
// backend is involved. The farmer and the buyer are two browser contexts
// sharing one in-memory mock store (one marketplace).
import { test, expect } from '@playwright/test';
import { openMarketplace, signupFarmer, listWheatCrop, orderWheatAsBuyer, approveOrderAsFarmer, payOrderAsBuyer } from './mock.js';

test('signup -> list -> order -> pay -> ship -> deliver -> release', async ({ browser }) => {
  const { store, farmer, buyer, contexts } = await openMarketplace(browser);

  // 1. Farmer signs up through the real form.
  await signupFarmer(farmer);

  // 2. Farmer lists a crop (2 photos required by the form).
  await listWheatCrop(farmer, store);
  const product = store.products[0];
  expect(product.name).toBe('Wheat');
  expect(product.user_price).toBe(25);

  // 3. Buyer signs up and orders 10 kg of the listing.
  const order = await orderWheatAsBuyer(buyer, store);

  // 4. Farmer approves the order.
  await approveOrderAsFarmer(farmer, order);

  // 5. Buyer pays (Razorpay Checkout is stubbed; the handler fires with
  // fake ids and the mocked backend verifies + holds the payment).
  await payOrderAsBuyer(buyer, store, order);

  // 6. Farmer ships without a transporter (self-delivery path).
  await farmer.goto('/farmer-dashboard?tab=Orders');
  await farmer.getByRole('button', { name: 'Mark Shipped' }).first().click();
  await farmer.getByRole('button', { name: 'Ship Without Transporter' }).click();
  await expect.poll(() => order.status).toBe('SHIPPED');

  // 7. Buyer confirms delivery -> order COMPLETED, payment RELEASED.
  await buyer.goto('/buyer-dashboard?tab=My Orders');
  await buyer.getByRole('button', { name: 'Confirm Received ✅' }).click();
  await buyer.getByRole('button', { name: 'Confirm Delivery →' }).click();
  await expect(buyer.getByText('Order completed successfully.')).toBeVisible();
  expect(order.status).toBe('COMPLETED');
  expect(store.payments[0]?.status).toBe('RELEASED');

  for (const ctx of contexts) await ctx.close();
});
