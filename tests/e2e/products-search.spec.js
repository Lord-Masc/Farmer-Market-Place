// Products page: server-side search + category filter + price sort +
// pagination (PR4). The catalogue is seeded straight into the mock store —
// /products is public, no login needed. Every network call is intercepted;
// no live Supabase is involved.
import { test, expect } from '@playwright/test';
import { createStore, installMocks } from './mock.js';

const SEED = [
  { name: 'Tomato', category: 'Vegetables', user_price: 20 },
  { name: 'Potato', category: 'Vegetables', user_price: 15 },
  { name: 'Onion', category: 'Vegetables', user_price: 30 },
  { name: 'Wheat', category: 'Grains', user_price: 25 },
  { name: 'Rice', category: 'Grains', user_price: 40 },
  { name: 'Mango', category: 'Fruits', user_price: 120 },
  { name: 'Banana', category: 'Fruits', user_price: 60 },
  { name: 'Milk', category: 'Dairy', user_price: 55 },
  { name: 'Paneer', category: 'Dairy', user_price: 320 },
  { name: 'Spinach', category: 'Vegetables', user_price: 18 },
  { name: 'Apple', category: 'Fruits', user_price: 150 },
  { name: 'Barley', category: 'Grains', user_price: 22 },
  { name: 'Ghee', category: 'Dairy', user_price: 550 },
];

function seedProducts(store) {
  const base = Date.now();
  SEED.forEach((p, i) => {
    store.products.push({
      id: `prod-${i + 1}`,
      farmer_id: null,
      name: p.name,
      category: p.category,
      user_price: p.user_price,
      price: p.user_price,
      quantity: 100,
      unit: 'kg',
      status: 'active',
      created_at: new Date(base + i * 60000).toISOString(),
    });
  });
}

async function openProducts(page) {
  await page.goto('/products');
  await expect(page.getByRole('heading', { name: 'Fresh Produce Marketplace' })).toBeVisible();
}

test('search narrows the catalogue by name', async ({ page }) => {
  const store = createStore();
  seedProducts(store);
  await installMocks(page, store);
  await openProducts(page);
  await expect(page.getByText('13 products found')).toBeVisible();

  await page.getByLabel('Search products by name').fill('wheat');
  await expect(page.getByText('1 product found')).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Wheat' })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Rice' })).toHaveCount(0);

  await page.getByLabel('Search products by name').fill('zzz-no-such-crop');
  await expect(page.getByText('No products found matching your search.')).toBeVisible();
});

test('category filter and price sort work together', async ({ page }) => {
  const store = createStore();
  seedProducts(store);
  await installMocks(page, store);
  await openProducts(page);

  await page.getByRole('button', { name: 'Vegetables', exact: true }).click();
  await expect(page.getByText('4 products found')).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Tomato' })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Wheat' })).toHaveCount(0);

  await page.getByLabel('Sort products').selectOption('price-asc');
  const firstPrice = page.locator('main .grid > div').first().getByText('₹15', { exact: true });
  await expect(firstPrice).toBeVisible();
});

test('pagination pages through 13 products, 12 per page', async ({ page }) => {
  const store = createStore();
  seedProducts(store);
  await installMocks(page, store);
  await openProducts(page);

  await expect(page.locator('main .grid > div')).toHaveCount(12);
  await expect(page.getByText('Page 1 of 2')).toBeVisible();

  await page.getByRole('button', { name: 'Next →' }).click();
  await expect(page.getByText('Page 2 of 2')).toBeVisible();
  await expect(page.locator('main .grid > div')).toHaveCount(1);
  await expect(page.getByRole('button', { name: 'Next →' })).toBeDisabled();

  await page.getByRole('button', { name: '← Previous' }).click();
  await expect(page.getByText('Page 1 of 2')).toBeVisible();
  await expect(page.locator('main .grid > div')).toHaveCount(12);
});
