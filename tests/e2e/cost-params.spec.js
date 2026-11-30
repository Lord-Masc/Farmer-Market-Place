// Admin cost parameters (c): the admin dashboard links to the page,
// the current row renders with its version, editing a value versions
// it (v1 -> v2, old row off), and a new scope can be created.
//
// UI-flow verification only — see tests/e2e/mock.js for the scope note.
// Every network call is intercepted; no live Supabase or backend is
// involved. The admin is seeded like dispute.spec.js (the app has no
// admin signup/login form).
import { test, expect } from '@playwright/test';
import { createStore, installMocks, seedAdmin, seedSession } from './mock.js';

test('admin cost params: view -> edit versions -> create scope', async ({ browser }) => {
  const store = createStore();
  const adminCtx = await browser.newContext();
  const admin = await adminCtx.newPage();
  await installMocks(admin, store);
  seedAdmin(store);
  store.costParams.push({
    id: 'cp-1', version: 1, is_current: true, state: null, commodity_class: null,
    transport_paise_per_quintal: 15000, packaging_paise_per_quintal: 2000,
    platform_fee_paise_per_quintal: 1000, commission_pct: 2, wastage_pct: 3,
    created_by: 'admin', created_at: new Date().toISOString(),
  });
  await seedSession(admin, store, 'admin@mock.local');

  // 1. The admin dashboard links to the page.
  await admin.goto('/admin');
  await expect(admin.getByRole('heading', { name: 'Admin dashboard' })).toBeVisible();
  await admin.getByRole('link', { name: /Cost parameters/ }).click();
  await expect(admin).toHaveURL(/\/admin\/cost-params/);

  // 2. The current row renders (global scope, v1) with rupee values.
  await expect(admin.getByText('Cost parameters').first()).toBeVisible();
  await expect(admin.getByText('All states · All commodities')).toBeVisible();
  await expect(admin.getByText('v1 · current')).toBeVisible();
  const row = admin.locator('section', { hasText: 'v1 · current' });
  await expect(row.getByLabel('Transport (₹/quintal)')).toHaveValue('150');
  await expect(row.getByLabel('Commission (%)')).toHaveValue('2');

  // 3. Editing a value versions the row: v1 goes off, v2 is current.
  await row.getByLabel('Transport (₹/quintal)').fill('200');
  await admin.getByRole('button', { name: 'Save new version' }).click();
  // The row's own "Saved — now v2." text unmounts when the save reloads
  // the list — the v2 badge is the durable signal.
  await expect(admin.getByText('v2 · current')).toBeVisible();
  expect(store.costParams).toHaveLength(2);
  expect(store.costParams.find((p) => p.id === 'cp-1').is_current).toBe(false);
  const v2 = store.costParams.find((p) => p.is_current);
  expect(v2.version).toBe(2);
  expect(v2.transport_paise_per_quintal).toBe(20000); // ₹200 in paise
  expect(v2.packaging_paise_per_quintal).toBe(2000); // untouched fields kept

  // 4. A new scope can be created (409 if the scope already exists is
  // the backend rule; the mock enforces the same — here it is new).
  await admin.getByRole('button', { name: 'Add a scope' }).click();
  const create = admin.locator('section', { hasText: 'New scope' });
  await create.getByLabel('State (blank = all states)').fill('Uttar Pradesh');
  await create.getByLabel('Transport (₹/quintal)').fill('100');
  await create.getByLabel('Packaging (₹/quintal)').fill('10');
  await create.getByLabel('Platform fee (₹/quintal)').fill('5');
  await create.getByLabel('Commission (%)').fill('2');
  await create.getByLabel('Wastage (%)').fill('3');
  await admin.getByRole('button', { name: 'Create parameters' }).click();
  await expect(admin.getByText('Uttar Pradesh · All commodities')).toBeVisible();
  expect(store.costParams.filter((p) => p.is_current)).toHaveLength(2);

  await adminCtx.close();
});
