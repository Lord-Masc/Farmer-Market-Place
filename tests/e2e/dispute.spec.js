// Happy path (b): dispute -> resolve.
//
// UI-flow verification only — see tests/e2e/mock.js for the scope note.
// A buyer pays for an order (short version of the happy-path setup),
// files a dispute on it, and a seeded admin resolves it with a refund.
// The admin has no signup/login form in the app, so the admin user is
// seeded into the mock store and signed in via the stored session.
import { test, expect } from '@playwright/test';
import { openMarketplace, signupFarmer, listWheatCrop, orderWheatAsBuyer, approveOrderAsFarmer, payOrderAsBuyer, seedSession } from './mock.js';

test('dispute -> resolve (refund)', async ({ browser }) => {
  const { store, farmer, buyer, admin, contexts } = await openMarketplace(browser, { admin: true });

  // Setup: farmer lists, buyer orders, farmer approves, buyer pays.
  await signupFarmer(farmer);
  await listWheatCrop(farmer, store);
  const order = await orderWheatAsBuyer(buyer, store);
  await approveOrderAsFarmer(farmer, order);
  await payOrderAsBuyer(buyer, store, order);

  // 1. Buyer files a dispute on the paid order.
  await buyer.goto('/disputes');
  const form = buyer.locator('form').first();
  await form.locator('select').first().selectOption(order.id);
  await form.locator('select').nth(1).selectOption('quality');
  await buyer.getByPlaceholder('Describe the problem with this order…').fill('The wheat arrived damp and half the sack was spoilt.');
  await buyer.getByRole('button', { name: 'File Dispute' }).click();
  await expect(buyer).toHaveURL(/\/disputes\/dispute-/);
  expect(store.disputes).toHaveLength(1);
  const dispute = store.disputes[0];
  expect(dispute.status).toBe('filed');
  await expect(buyer.getByText('The wheat arrived damp and half the sack was spoilt.').first()).toBeVisible();

  // 2. Admin resolves it with a full refund.
  await seedSession(admin, store, 'admin@mock.local');
  await admin.goto(`/disputes/${dispute.id}`);
  await expect(admin.getByText('Admin review')).toBeVisible();
  const adminForm = admin.locator('form', { hasText: 'Resolve Dispute' });
  await adminForm.locator('select').first().selectOption('refund');
  await admin.getByPlaceholder('Why this outcome…').fill('Quality failure confirmed by the buyer photos.');
  await admin.getByRole('button', { name: 'Resolve Dispute' }).click();
  await expect(admin.getByText('This dispute is resolved — the thread is closed.')).toBeVisible();
  expect(dispute.status).toBe('resolved');
  expect(dispute.resolution).toBe('refund');
  expect(order.status).toBe('REFUNDED');

  // 3. A resolved dispute cannot be re-resolved: the admin form is gone.
  await expect(admin.getByRole('button', { name: 'Resolve Dispute' })).toHaveCount(0);
  await expect(admin.getByText('Admin review')).toHaveCount(0);

  for (const ctx of contexts) await ctx.close();
});
