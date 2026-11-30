// Shared Playwright mock layer for the Stage 11 regression happy paths.
//
// SCOPE (read this before trusting a green run): these specs verify the
// FRONTEND UI FLOW end-to-end (signup -> list -> order -> pay -> ship ->
// deliver -> release; dispute -> resolve; group buy -> settle; farmer
// verify -> list -> order -> pay -> book shipment -> OTP delivery ->
// release in verified-order.spec.js). They do NOT verify live
// integration. Every network call the app makes is intercepted in the
// browser and answered by the in-memory store below:
//   * Supabase Auth (/auth/v1/*) and PostgREST (/rest/v1/*) on the dummy
//     host https://mock.supabase.co (set via VITE_SUPABASE_URL in
//     playwright.config.js — no real project, no real key).
//   * The escrow backend (/api/*) on http://127.0.0.1:5001 (set via
//     VITE_ESCROW_API_URL) — answered by the same store, not the real API.
//   * Razorpay Checkout is stubbed with window.Razorpay (addInitScript):
//     the handler fires immediately with fake ids; no gateway is loaded.
//   * Google Maps / Google Fonts requests are aborted (the app degrades
//     without them: geocoding is skipped when no key/window.google).
// The backend Jest suite is the contract check for the real API; the
// live smoke test (Rishabh, docs/live-test-runbook.md) is the
// integration check. Nothing here touches production Supabase,
// Razorpay, or any live endpoint.
import { test as base, expect } from '@playwright/test';

export const MOCK_SUPABASE_URL = 'https://mock.supabase.co';
export const MOCK_API_URL = 'http://127.0.0.1:5001';

// Fixed OTP every mocked shipment carries (verified-order.spec.js
// asserts this exact literal on the buyer track page and types it into
// the delivery-proof form). The real backend derives a per-shipment OTP
// from salt+id; the mock keeps one literal so the spec never derives
// an expected value from the code under test.
export const MOCK_SHIPMENT_OTP = '482516';

// Minimal 1x1 PNG for the two photo uploads the listing form requires.
export const PNG_1X1 = globalThis.Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8Xw8AAwMCAO+ip1sAAAAASUVORK5CYII=',
  'base64',
);

const b64url = (obj) =>
  globalThis.Buffer.from(JSON.stringify(obj)).toString('base64url');

export function fakeJwt(userId, email) {
  const header = b64url({ alg: 'none', typ: 'JWT' });
  const payload = b64url({ sub: userId, email, exp: 1893456000, iat: 1763000000 });
  return `${header}.${payload}.mock-signature`;
}

function userIdFromAuth(request) {
  const header = request.headers().authorization || '';
  const token = header.replace(/^Bearer\s+/i, '');
  try {
    return JSON.parse(globalThis.Buffer.from(token.split('.')[1], 'base64url').toString()).sub;
  } catch {
    return null;
  }
}

let seq = 0;
const nextId = (prefix) => `${prefix}-${++seq}-${Date.now().toString(36)}`;

// One store per test file run, shared across the browser contexts in a
// test (farmer + buyer + admin act on the same marketplace).
export function createStore() {
  return {
    users: new Map(), // email -> { id, email, role, first_name, last_name, phone_number, state }
    profiles: [], // { id, email, role, first_name, last_name, phone_number, ... }
    products: [], // { id, farmer_id, name, quantity, unit, user_price, category, ... }
    orders: [], // { id, product_id, buyer_id, farmer_id, quantity, unit, total_price, status, ... }
    payments: [], // { id, order_id, status }
    disputes: [], // { id, order_id, buyer_id, farmer_id, category, status, ... }
    disputeMessages: [], // { id, dispute_id, author_id, author_role, body, created_at }
    verifications: [], // { id, farmer_id, status: 'pending'|'approved'|'rejected', document_path, created_at }
    transporters: [], // { id, user_id, vehicle_type, vehicle_number, service_areas, flat_rate_paise, verification_status }
    shipments: [], // { id, order_id, transporter_id, status, price_paise, delivery_window_start/end, otp, created_at }
    shipmentEvents: [], // { id, shipment_id, status, actor_id, created_at }
    costParams: [], // { id, version, is_current, state, commodity_class, transport/packaging/platform_fee_paise_per_quintal, commission_pct, wastage_pct }
    groupBuys: [], // { id, owner_id, crop, threshold_quantity, unit, deadline, status, total_quantity, ... }
    groupParticipants: [], // { id, group_buy_id, user_id, contribution_quantity, share }
    settlements: [], // { id, group_buy_id, participant_id, amount_paise, status }
  };
}

function sessionFor(store, user) {
  const access_token = fakeJwt(user.id, user.email);
  return {
    access_token,
    token_type: 'bearer',
    expires_in: 3600,
    expires_at: 1893456000,
    refresh_token: `mock-refresh-${user.id}`,
    user: {
      id: user.id,
      email: user.email,
      user_metadata: {
        first_name: user.first_name,
        last_name: user.last_name,
        phone_number: user.phone_number,
        role: user.role,
        state: user.state || null,
      },
      app_metadata: {},
      aud: 'authenticated',
      created_at: new Date().toISOString(),
    },
  };
}

function applyPostgrestFilters(rows, params) {
  let out = [...rows];
  for (const [key, value] of params.entries()) {
    if (key === 'select' || key === 'order' || key === 'limit' || key === 'offset') continue;
    const eq = value.match(/^eq\.(.*)$/);
    const inMatch = value.match(/^in\.\((.*)\)$/);
    const ilike = value.match(/^ilike\.(.*)$/);
    if (eq) out = out.filter((r) => String(r[key]) === decodeURIComponent(eq[1]));
    else if (inMatch) {
      const set = new Set(inMatch[1].split(',').map((v) => decodeURIComponent(v)));
      out = out.filter((r) => set.has(String(r[key])));
    } else if (ilike) {
      // Case-insensitive substring match; % wildcards are stripped, so a
      // search for 'wheat' matches 'Wheat' and 'Wheat Flour' alike.
      // (No decodeURIComponent here: URLSearchParams already decoded the
      // value, and a literal % would throw URIError.)
      const needle = ilike[1].replace(/%/g, '').toLowerCase();
      out = out.filter((r) => String(r[key] ?? '').toLowerCase().includes(needle));
    }
    // Unknown operators are ignored: the mock answers with the full set.
  }
  const order = params.get('order');
  if (order) {
    const [col, dir] = order.split('.');
    out.sort((a, b) => {
      if (a[col] < b[col]) return dir === 'desc' ? 1 : -1;
      if (a[col] > b[col]) return dir === 'desc' ? -1 : 1;
      return 0;
    });
  }
  return out;
}

export async function installMocks(page, store) {
  // Razorpay Checkout stub: loadRazorpay() short-circuits on
  // window.Razorpay, so the real script is never fetched; open() fires
  // the handler with fake ids on the next tick.
  await page.addInitScript(() => {
    window.Razorpay = class {
      constructor(options) { this.options = options; }
      open() {
        setTimeout(() => {
          this.options.handler({
            razorpay_order_id: this.options.order_id,
            razorpay_payment_id: 'pay_mock_1',
            razorpay_signature: 'sig_mock',
          });
        }, 50);
      }
      on() {}
    };
  });

  // External services the app degrades without: fail fast, never hang.
  await page.route('**/maps.googleapis.com/**', (route) => route.abort());
  await page.route('**/fonts.googleapis.com/**', (route) => route.abort());
  await page.route('**/fonts.gstatic.com/**', (route) => route.abort());
  await page.route('**/checkout.razorpay.com/**', (route) => route.abort());
  await page.route('**/source.unsplash.com/**', (route) => route.abort());
  // The mocked upload endpoint returns a mock.supabase.co storage URL;
  // answer image loads for it with the 1x1 PNG instead of hitting the
  // network (the dummy host does not exist).
  await page.route('**/mock.supabase.co/storage/**', (route) =>
    route.fulfill({ status: 200, contentType: 'image/png', body: PNG_1X1 }));

  // ---- Supabase Auth (GoTrue) ----
  await page.route('**/mock.supabase.co/auth/v1/**', async (route) => {
    const req = route.request();
    const url = new URL(req.url());
    const path = url.pathname.replace('/auth/v1/', '');

    if (path === 'signup' && req.method() === 'POST') {
      const body = req.postDataJSON() || {};
      const meta = body.data || {};
      const existing = store.users.get(body.email);
      if (existing) {
        return route.fulfill({ status: 400, contentType: 'application/json', body: JSON.stringify({ error: 'User already registered', msg: 'User already registered' }) });
      }
      const user = {
        id: nextId('user'),
        email: body.email,
        role: meta.role || 'buyer',
        first_name: meta.first_name || '',
        last_name: meta.last_name || '',
        phone_number: meta.phone_number || '',
        state: meta.state || null,
      };
      store.users.set(body.email, user);
      // The handle_new_user trigger creates the profiles row from metadata.
      store.profiles.push({ ...user, created_at: new Date().toISOString() });
      return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(sessionFor(store, user)) });
    }

    if (path === 'token' && req.method() === 'POST') {
      const grant = url.searchParams.get('grant_type');
      if (grant === 'refresh_token') {
        const body = req.postDataJSON() || {};
        const userId = (body.refresh_token || '').replace('mock-refresh-', '');
        const user = [...store.users.values()].find((u) => u.id === userId);
        if (!user) return route.fulfill({ status: 400, contentType: 'application/json', body: JSON.stringify({ error: 'invalid_grant' }) });
        return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(sessionFor(store, user)) });
      }
      const body = req.postDataJSON() || {};
      const user = store.users.get(body.email);
      if (!user) return route.fulfill({ status: 400, contentType: 'application/json', body: JSON.stringify({ error: 'Invalid login credentials', msg: 'Invalid login credentials' }) });
      return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(sessionFor(store, user)) });
    }

    if (path === 'user' && req.method() === 'GET') {
      const userId = userIdFromAuth(req);
      const user = [...store.users.values()].find((u) => u.id === userId);
      if (!user) return route.fulfill({ status: 401, contentType: 'application/json', body: JSON.stringify({ error: 'invalid token' }) });
      return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(sessionFor(store, user).user) });
    }

    if (path === 'logout') {
      return route.fulfill({ status: 204, body: '' });
    }

    return route.fulfill({ status: 404, contentType: 'application/json', body: JSON.stringify({ error: `mock: unhandled auth route ${path}` }) });
  });

  // ---- Supabase PostgREST ----
  await page.route('**/mock.supabase.co/rest/v1/**', async (route) => {
    const req = route.request();
    const url = new URL(req.url());
    const table = url.pathname.replace('/rest/v1/', '');
    const params = url.searchParams;
    const isSingle = (req.headers().accept || '').includes('application/vnd.pgrst.object+json');

    const tableRows = () => {
      if (table === 'public_farmer_profiles') {
        return store.profiles.filter((p) => p.role === 'farmer').map((p) => ({
          id: p.id, first_name: p.first_name, last_name: p.last_name, phone_number: p.phone_number,
        }));
      }
      return store[table] || [];
    };

    if (req.method() === 'GET') {
      const rows = applyPostgrestFilters(tableRows(), params);
      if (isSingle) {
        if (rows.length !== 1) {
          return route.fulfill({ status: 406, contentType: 'application/json', body: JSON.stringify({ code: 'PGRST116', message: 'JSON object requested, multiple (or no) rows returned' }) });
        }
        return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(rows[0]) });
      }
      // Range paging (PostgREST limit/offset, set by supabase-js .range()).
      // The total is taken before slicing so a count=exact request can
      // answer with a real Content-Range header like the live API does.
      const total = rows.length;
      const limit = params.has('limit') ? Number(params.get('limit')) : null;
      const offset = params.has('offset') ? Number(params.get('offset')) : 0;
      const page = limit == null ? rows : rows.slice(offset, offset + limit);
      const headers = {};
      if ((req.headers().prefer || '').includes('count=exact') && page.length > 0) {
        headers['content-range'] = `${offset}-${offset + page.length - 1}/${total}`;
        // Cross-origin fetch hides non-safelisted headers unless exposed —
        // the live PostgREST answers with this header, so the mock must
        // too, or supabase-js reads count as null.
        headers['access-control-expose-headers'] = 'Content-Range';
      }
      return route.fulfill({ status: 200, contentType: 'application/json', headers, body: JSON.stringify(page) });
    }

    if (req.method() === 'POST') {
      const body = req.postDataJSON();
      const rows = Array.isArray(body) ? body : [body];
      const inserted = rows.map((r) => {
        const row = { id: nextId(table.slice(0, -1) || 'row'), created_at: new Date().toISOString(), ...r };
        if (table === 'products') {
          row.price = row.user_price;
          row.status = 'active';
        }
        store[table].push(row);
        return row;
      });
      return route.fulfill({ status: 201, contentType: 'application/json', body: JSON.stringify(inserted) });
    }

    if (req.method() === 'PATCH') {
      const body = req.postDataJSON() || {};
      const rows = applyPostgrestFilters(tableRows(), params);
      rows.forEach((r) => Object.assign(r, body));
      return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(rows) });
    }

    if (req.method() === 'DELETE') {
      const rows = applyPostgrestFilters(tableRows(), params);
      store[table] = tableRows().filter((r) => !rows.includes(r));
      return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(rows) });
    }

    return route.fulfill({ status: 404, contentType: 'application/json', body: JSON.stringify({ error: `mock: unhandled rest method ${req.method()}` }) });
  });

  // ---- Escrow backend API (mock) ----
  await page.route('**/127.0.0.1:5001/api/**', async (route) => {
    const req = route.request();
    const url = new URL(req.url());
    const path = url.pathname.replace(/^\/api/, '');
    const callerId = userIdFromAuth(req);
    const caller = [...store.users.values()].find((u) => u.id === callerId);
    const json = (status, obj) => route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(obj) });
    const body = () => { try { return req.postDataJSON() || {}; } catch { return {}; } };
    const orderTotal = (o) => o.total_price;

    // Order creation (POST /api/orders).
    if (path === '/orders' || path === '/orders/') {
      if (req.method() !== 'POST') return json(404, { error: 'mock: unhandled orders route' });
      const b = body();
      const product = store.products.find((p) => p.id === b.product_id);
      if (!product) return json(404, { error: 'Product not found', code: 'PRODUCT_NOT_FOUND' });
      const multiplier = b.unit === 'quintal' ? 100 : 1;
      const order = {
        id: nextId('order'),
        product_id: product.id,
        buyer_id: callerId,
        farmer_id: product.farmer_id,
        quantity: b.quantity,
        unit: b.unit,
        unit_at_order: b.unit,
        price_at_order: product.user_price,
        total_price: product.user_price * b.quantity * multiplier,
        delivery_address: b.delivery_address,
        buyer_phone: b.buyer_phone,
        status: 'PENDING',
        created_at: new Date().toISOString(),
      };
      store.orders.push(order);
      return json(201, { order });
    }

    // Escrow lifecycle.
    if (path.startsWith('/escrow/')) {
      const b = body();
      const order = store.orders.find((o) => o.id === (b.order_id || b.orderId));
      if (path === '/escrow/update-status') {
        if (!order) return json(404, { error: 'Order not found', code: 'ORDER_NOT_FOUND' });
        order.status = b.newStatus;
        if (b.newStatus === 'CONFIRMED') productDecrement(store, order);
        return json(200, { success: true, order });
      }
      if (path === '/escrow/create-order') {
        if (!order) return json(404, { error: 'Order not found', code: 'ORDER_NOT_FOUND' });
        if (order.status === 'PAID') return json(200, { alreadyPaid: true });
        // Real contract (escrowService.createRazorpayOrder): the response
        // carries order_id — EscrowCheckout's verify step sends it back.
        return json(200, { order_id: order.id, razorpay_order_id: `order_mock_${order.id}`, amount: orderTotal(order) * 100, currency: 'INR' });
      }
      if (path === '/escrow/verify-payment') {
        if (!order) return json(404, { error: 'Order not found', code: 'ORDER_NOT_FOUND' });
        order.status = 'PAID';
        store.payments.push({ id: nextId('payment'), order_id: order.id, status: 'HELD' });
        return json(200, { success: true, order });
      }
      if (path === '/escrow/ship-order') {
        if (!order) return json(404, { error: 'Order not found', code: 'ORDER_NOT_FOUND' });
        order.status = 'SHIPPED';
        return json(200, { success: true, order });
      }
      if (path === '/escrow/confirm-delivery') {
        if (!order) return json(404, { error: 'Order not found', code: 'ORDER_NOT_FOUND' });
        order.status = 'COMPLETED';
        const payment = store.payments.find((p) => p.order_id === order.id);
        if (payment) payment.status = 'RELEASED';
        return json(200, { success: true, order });
      }
      return json(404, { error: `mock: unhandled escrow route ${path}` });
    }

    // Image upload (POST /api/uploads/image?kind=...). Real contract
    // (uploadRoutes): kind=verification/proof returns 201 { path } only —
    // the path starts with verification-docs/ or delivery-proofs/ — while
    // product/profile return { publicUrl, path }. The mock used to return
    // { publicUrl } for every kind, so the verification submit and the
    // delivery-proof upload both sent an undefined path; this is fixed
    // here because verified-order.spec.js exercises both flows.
    if (path === '/uploads/image') {
      const kind = url.searchParams.get('kind') || 'product';
      const dir = kind === 'verification' ? 'verification-docs'
        : kind === 'proof' ? 'delivery-proofs'
        : 'product-images';
      const uploadPath = `${dir}/mock-${Date.now().toString(36)}.png`;
      if (kind === 'verification' || kind === 'proof') {
        return json(201, { path: uploadPath });
      }
      return json(201, { publicUrl: `https://mock.supabase.co/storage/v1/object/public/product-images/mock.jpg`, path: uploadPath });
    }

    // Farmer's own crop passports (dashboard loads them on mount).
    if (path === '/passports/mine' && req.method() === 'GET') {
      return json(200, { lots: [], stats: null });
    }

    // Notifications bell (inbox badge) — empty inbox in the mock.
    if (path === '/notifications' && req.method() === 'GET') {
      return json(200, { notifications: [], unread_count: 0 });
    }

    // Transporters list for the ship modal — verified rows only (real
    // contract: listTransporters never shows unverified transporters).
    // Seeded by seedTransporter(); empty until then, which is what the
    // self-delivery path ("Ship Without Transporter") uses.
    if ((path === '/transporters' || path === '/transporters/') && req.method() === 'GET') {
      const verified = store.transporters.filter((t) => t.verification_status === 'verified');
      return json(200, { transporters: verified });
    }

    // The caller's own transporter row (ShipmentTracking's
    // own-shipment check). Real contract: the row itself, 404 when the
    // caller has no transporter row.
    if (path === '/transporters/mine' && req.method() === 'GET') {
      const mine = store.transporters.find((t) => t.user_id === callerId);
      if (!mine) return json(404, { error: 'No transporter found', code: 'TRANSPORTER_NOT_FOUND' });
      return json(200, mine);
    }

    // Farmer verification (Stage 1): submit a document, admin queue.
    if (path === '/verification/submit' && req.method() === 'POST') {
      const b = body();
      if (!b.document_path) return json(422, { error: 'document_path is required.', code: 'VALIDATION_ERROR' });
      const profile = store.profiles.find((p) => p.id === callerId);
      const row = {
        id: nextId('verification'), farmer_id: callerId, status: 'pending',
        document_path: b.document_path, created_at: new Date().toISOString(),
        farmer: profile ? { first_name: profile.first_name, last_name: profile.last_name } : null,
      };
      store.verifications.push(row);
      // Real contract (verificationService.submitVerification): filing
      // flips profiles.verification_status to 'pending'.
      if (profile) profile.verification_status = 'pending';
      return json(201, row);
    }

    // Admin verification queue + roles (VerificationQueue.jsx loads both
    // on mount; the roles table is served from the mock profiles).
    if (path === '/admin/verifications' && req.method() === 'GET') {
      const status = url.searchParams.get('status');
      const rows = status ? store.verifications.filter((v) => v.status === status) : store.verifications;
      return json(200, { data: rows, pagination: { total: rows.length } });
    }
    const adminVerificationMatch = path.match(/^\/admin\/verifications\/([^/]+)(\/.*)?$/);
    if (adminVerificationMatch) {
      const row = store.verifications.find((v) => v.id === adminVerificationMatch[1]);
      if (!row) return json(404, { error: 'Verification not found', code: 'VERIFICATION_NOT_FOUND' });
      const sub = adminVerificationMatch[2] || '';
      if (sub === '/document' && req.method() === 'GET') {
        return json(200, { signedUrl: `https://mock.supabase.co/storage/v1/object/sign/verification-docs/mock.jpg?token=mock` });
      }
      if (sub === '/approve' && req.method() === 'POST') {
        if (row.status !== 'pending') return json(409, { error: 'Only a pending verification can be approved.', code: 'VERIFICATION_NOT_PENDING' });
        row.status = 'approved';
        const profile = store.profiles.find((p) => p.id === row.farmer_id);
        if (profile) profile.verification_status = 'verified';
        return json(200, row);
      }
      if (sub === '/reject' && req.method() === 'POST') {
        if (row.status !== 'pending') return json(409, { error: 'Only a pending verification can be rejected.', code: 'VERIFICATION_NOT_PENDING' });
        row.status = 'rejected';
        const profile = store.profiles.find((p) => p.id === row.farmer_id);
        if (profile) profile.verification_status = 'rejected';
        return json(200, row);
      }
      return json(404, { error: `mock: unhandled admin verification route ${path}` });
    }
    if (path === '/admin/roles' && req.method() === 'GET') {
      const data = store.profiles.map((p) => ({ ...p, email_address: p.email }));
      return json(200, { data, pagination: { total: data.length } });
    }

    // Shipments (Stage 6): quote, book, track, OTP delivery. Mock OTP
    // is a fixed literal — the real backend derives a per-shipment OTP
    // from salt+id and only ever shows it to the buyer via /track.
    if (path === '/shipments/quote' && req.method() === 'POST') {
      const b = body();
      const order = store.orders.find((o) => o.id === b.order_id);
      if (!order) return json(404, { error: 'Order not found', code: 'ORDER_NOT_FOUND' });
      const transporter = store.transporters.find((t) => t.id === b.transporter_id);
      if (!transporter) return json(404, { error: 'Transporter not found', code: 'TRANSPORTER_NOT_FOUND' });
      if (transporter.verification_status !== 'verified') return json(422, { error: 'Only a verified transporter can be quoted.', code: 'TRANSPORTER_NOT_VERIFIED' });
      // Flat rate wins when set (real contract: computeQuote); per-km
      // needs coordinates the mock profiles never carry, so it 422s.
      if (transporter.flat_rate_paise !== null && transporter.flat_rate_paise !== undefined) {
        return json(200, { price_paise: transporter.flat_rate_paise, distance_km: null, currency: 'INR' });
      }
      return json(422, { error: 'This transporter has no rate set.', code: 'NO_RATE' });
    }
    if ((path === '/shipments' || path === '/shipments/') && req.method() === 'POST') {
      const b = body();
      const order = store.orders.find((o) => o.id === b.order_id);
      if (!order) return json(404, { error: 'Order not found', code: 'ORDER_NOT_FOUND' });
      if (store.shipments.some((s) => s.order_id === order.id)) {
        return json(409, { error: 'This order already has a shipment.', code: 'SHIPMENT_ALREADY_EXISTS' });
      }
      if (order.status !== 'PAID') return json(409, { error: 'Only a paid order can be shipped.', code: 'ORDER_NOT_SHIPPABLE' });
      let transporter = null;
      if (b.transporter_id !== null && b.transporter_id !== undefined) {
        transporter = store.transporters.find((t) => t.id === b.transporter_id);
        if (!transporter) return json(404, { error: 'Transporter not found', code: 'TRANSPORTER_NOT_FOUND' });
        if (transporter.verification_status !== 'verified') return json(422, { error: 'Only a verified transporter can be booked.', code: 'TRANSPORTER_NOT_VERIFIED' });
        if (transporter.flat_rate_paise !== b.price_paise) {
          return json(422, { error: 'price_paise does not match the current quote.', code: 'PRICE_MISMATCH' });
        }
      }
      if (!Number.isInteger(b.price_paise) || b.price_paise < 0) {
        return json(422, { error: 'price_paise must be a non-negative integer.', code: 'VALIDATION_ERROR' });
      }
      const shipment = {
        id: nextId('shipment'), order_id: order.id,
        transporter_id: transporter ? transporter.id : null,
        status: 'booked', price_paise: b.price_paise,
        delivery_window_start: b.delivery_window_start,
        delivery_window_end: b.delivery_window_end,
        otp: MOCK_SHIPMENT_OTP, created_at: new Date().toISOString(),
      };
      store.shipments.push(shipment);
      store.shipmentEvents.push({ id: nextId('event'), shipment_id: shipment.id, status: 'booked', actor_id: callerId, created_at: new Date().toISOString() });
      // Booking ships through the existing escrow path (PAID -> SHIPPED).
      order.status = 'SHIPPED';
      const { otp: _otp, ...publicShipment } = shipment;
      return json(201, publicShipment);
    }
    const shipmentMatch = path.match(/^\/shipments\/([^/]+)(\/.*)?$/);
    if (shipmentMatch) {
      const shipment = store.shipments.find((s) => s.id === shipmentMatch[1]);
      if (!shipment) return json(404, { error: 'Shipment not found or not accessible.', code: 'SHIPMENT_NOT_ACCESSIBLE' });
      const sub = shipmentMatch[2] || '';
      const order = store.orders.find((o) => o.id === shipment.order_id);
      if (sub === '/track' && req.method() === 'GET') {
        const isBuyer = order && order.buyer_id === callerId;
        const isFarmer = order && order.farmer_id === callerId;
        const transporter = store.transporters.find((t) => t.id === shipment.transporter_id);
        const isTransporter = transporter && transporter.user_id === callerId;
        const isAdmin = caller?.role === 'admin';
        if (!isBuyer && !isFarmer && !isTransporter && !isAdmin) {
          return json(404, { error: 'Shipment not found or not accessible.', code: 'SHIPMENT_NOT_ACCESSIBLE' });
        }
        const { otp: _otp, ...publicShipment } = shipment;
        const out = {
          shipment: publicShipment,
          events: store.shipmentEvents.filter((e) => e.shipment_id === shipment.id),
          gps_trail: [],
          proof_photos: [],
        };
        // Only the buyer ever sees the OTP (real contract: trackShipment).
        if (isBuyer) out.otp = shipment.otp;
        return json(200, out);
      }
      if (sub === '/verify-otp' && req.method() === 'POST') {
        const b = body();
        const transporter = store.transporters.find((t) => t.id === shipment.transporter_id);
        const isTransporter = transporter && transporter.user_id === callerId;
        const isSelfDeliverer = shipment.transporter_id === null && order && order.farmer_id === callerId;
        if (!isTransporter && !isSelfDeliverer) return json(403, { error: 'You do not have permission to perform this action.', code: 'FORBIDDEN' });
        if (shipment.status === 'delivered') return json(409, { error: 'This shipment is already delivered.', code: 'SHIPMENT_ALREADY_DELIVERED' });
        if (typeof b.proof_photo_path !== 'string' || !b.proof_photo_path.startsWith('delivery-proofs/')) {
          return json(422, { error: 'A delivery proof photo is required.', code: 'PROOF_REQUIRED' });
        }
        if (b.otp !== shipment.otp) return json(401, { error: 'The OTP is incorrect.', code: 'INVALID_OTP' });
        // Payment releases through the escrow path: order COMPLETED,
        // held payment RELEASED (real contract: verifyOtp).
        if (order) order.status = 'COMPLETED';
        const payment = store.payments.find((p) => p.order_id === shipment.order_id);
        if (payment) payment.status = 'RELEASED';
        shipment.status = 'delivered';
        store.shipmentEvents.push({ id: nextId('event'), shipment_id: shipment.id, status: 'delivered', actor_id: callerId, created_at: new Date().toISOString() });
        const { otp: _otp, ...publicShipment } = shipment;
        return json(200, publicShipment);
      }
      return json(404, { error: `mock: unhandled shipment route ${path}` });
    }

    // Disputes.
    if (path === '/disputes' || path === '/disputes/') {
      if (req.method() === 'POST') {
        const b = body();
        const order = store.orders.find((o) => o.id === b.order_id);
        if (!order) return json(404, { error: 'Order not found', code: 'ORDER_NOT_FOUND' });
        const dispute = {
          id: nextId('dispute'), order_id: order.id, buyer_id: order.buyer_id,
          farmer_id: order.farmer_id, category: b.category, status: 'filed',
          created_at: new Date().toISOString(),
        };
        store.disputes.push(dispute);
        store.disputeMessages.push({
          id: nextId('msg'), dispute_id: dispute.id, author_id: callerId,
          author_role: caller?.role || 'buyer', body: b.description, created_at: new Date().toISOString(),
        });
        return json(201, { dispute });
      }
      const visible = caller?.role === 'admin'
        ? store.disputes
        : store.disputes.filter((d) => d.buyer_id === callerId || d.farmer_id === callerId);
      return json(200, { disputes: visible });
    }
    if (path === '/disputes/stats') {
      const resolved = store.disputes.filter((d) => d.status === 'resolved').length;
      return json(200, {
        total: store.disputes.length, resolved,
        resolution_rate: store.disputes.length ? resolved / store.disputes.length : null,
        avg_resolution_hours: null,
      });
    }
    const disputeMatch = path.match(/^\/disputes\/([^/]+)(\/.*)?$/);
    if (disputeMatch) {
      const dispute = store.disputes.find((d) => d.id === disputeMatch[1]);
      if (!dispute) return json(404, { error: 'Dispute not found', code: 'DISPUTE_NOT_FOUND' });
      const sub = disputeMatch[2] || '';
      if (sub === '' && req.method() === 'GET') {
        return json(200, {
          dispute: { ...dispute, description: store.disputeMessages.find((m) => m.dispute_id === dispute.id)?.body || '' },
          evidence: [],
          messages: store.disputeMessages.filter((m) => m.dispute_id === dispute.id),
          shipment: null,
        });
      }
      if (sub === '/message' && req.method() === 'POST') {
        const b = body();
        const msg = { id: nextId('msg'), dispute_id: dispute.id, author_id: callerId, author_role: caller?.role || 'buyer', body: b.body, created_at: new Date().toISOString() };
        store.disputeMessages.push(msg);
        return json(201, { message: msg });
      }
      return json(404, { error: `mock: unhandled dispute route ${path}` });
    }
    if (path.startsWith('/admin/disputes/')) {
      const m = path.match(/^\/admin\/disputes\/([^/]+)\/(status|resolve)$/);
      if (!m) return json(404, { error: `mock: unhandled admin dispute route ${path}` });
      const dispute = store.disputes.find((d) => d.id === m[1]);
      if (!dispute) return json(404, { error: 'Dispute not found', code: 'DISPUTE_NOT_FOUND' });
      const b = body();
      if (m[2] === 'resolve') {
        if (dispute.status === 'resolved') return json(409, { error: 'Dispute already resolved', code: 'ALREADY_RESOLVED' });
        dispute.status = 'resolved';
        // Real contract (disputeService.resolveDispute): resolution is the
        // outcome STRING, with note/amount as separate flat fields — the
        // detail page renders {dispute.resolution} as a React child, so
        // an object here crashes the page.
        dispute.resolution = b.outcome;
        dispute.resolution_note = b.note || null;
        dispute.resolution_amount_paise = b.amount_paise ?? null;
        if (b.outcome === 'refund') {
          const order = store.orders.find((o) => o.id === dispute.order_id);
          if (order) order.status = 'REFUNDED';
        }
        return json(200, { dispute });
      }
      dispute.status = b.status;
      return json(200, { dispute });
    }

    // Group buys.
    if (path === '/group-buys' || path === '/group-buys/') {
      if (req.method() === 'POST') {
        const b = body();
        const group = {
          id: nextId('group'), owner_id: callerId, crop: b.crop,
          threshold_quantity: b.threshold_quantity, unit: b.unit || 'kg',
          deadline: b.deadline, status: 'open', total_quantity: 0,
          created_at: new Date().toISOString(),
        };
        store.groupBuys.push(group);
        return json(201, { group_buy: group });
      }
      return json(200, { group_buys: store.groupBuys });
    }
    const groupMatch = path.match(/^\/group-buys\/([^/]+)(\/.*)?$/);
    if (groupMatch) {
      const group = store.groupBuys.find((g) => g.id === groupMatch[1]);
      if (!group) return json(404, { error: 'Group buy not found', code: 'GROUP_BUY_NOT_FOUND' });
      const sub = groupMatch[2] || '';
      const participants = store.groupParticipants.filter((p) => p.group_buy_id === group.id);
      if (sub === '' && req.method() === 'GET') {
        return json(200, { group_buy: group, participants });
      }
      if (sub === '/join' && req.method() === 'POST') {
        const b = body();
        const existing = participants.find((p) => p.user_id === callerId);
        if (existing) return json(409, { error: 'Already joined', code: 'ALREADY_JOINED' });
        const participant = {
          id: nextId('participant'), group_buy_id: group.id, user_id: callerId,
          contribution_quantity: b.contribution_quantity, share: null,
        };
        store.groupParticipants.push(participant);
        group.total_quantity = participants.reduce((s, p) => s + Number(p.contribution_quantity), 0) + Number(b.contribution_quantity);
        return json(201, { participant });
      }
      if (sub === '/close' && req.method() === 'POST') {
        const b = body();
        const product = store.products.find((p) => p.id === b.product_id);
        if (!product) return json(404, { error: 'Product not found', code: 'PRODUCT_NOT_FOUND' });
        const totalQty = group.total_quantity;
        const unitPrice = b.unit_price ?? product.user_price;
        const totalPaise = Math.round(unitPrice * totalQty * 100);
        const order = {
          id: nextId('order'), product_id: product.id, buyer_id: callerId,
          farmer_id: product.farmer_id, quantity: totalQty, unit: group.unit,
          unit_at_order: group.unit, price_at_order: unitPrice, total_price: unitPrice * totalQty,
          delivery_address: b.delivery_address, buyer_phone: b.buyer_phone,
          status: 'PENDING', created_at: new Date().toISOString(),
        };
        store.orders.push(order);
        group.status = 'closed';
        group.order_id = order.id;
        group.requirement_id = null;
        // Largest-remainder split of the pooled total across participants.
        const all = store.groupParticipants.filter((p) => p.group_buy_id === group.id);
        const exact = all.map((p) => ({ p, amount: (totalPaise * Number(p.contribution_quantity)) / totalQty }));
        let assigned = 0;
        const rows = exact.map(({ p, amount }) => {
          const base = Math.floor(amount);
          assigned += base;
          return { p, amount: base, frac: amount - base };
        });
        let remainder = totalPaise - assigned;
        rows.sort((a, b2) => b2.frac - a.frac);
        for (const r of rows) { if (remainder <= 0) break; r.amount += 1; remainder -= 1; }
        rows.forEach(({ p, amount }) => {
          p.share = Number(p.contribution_quantity) / totalQty;
          store.settlements.push({ id: nextId('settlement'), group_buy_id: group.id, participant_id: p.id, user_id: p.user_id, contribution_quantity: p.contribution_quantity, share: p.share, amount_paise: amount, status: 'pending' });
        });
        return json(200, { group_buy: group, order });
      }
      if (sub === '/settlement' && req.method() === 'GET') {
        const settlements = store.settlements.filter((s) => s.group_buy_id === group.id);
        if (!settlements.length) return json(404, { error: 'No settlement yet', code: 'SETTLEMENT_NOT_FOUND' });
        const totalPaise = settlements.reduce((s, r) => s + r.amount_paise, 0);
        // Top-level shape: the detail page does setSettlement(data) and
        // reads settlement.settlements / settlement.total_paise.
        return json(200, { group_buy_id: group.id, settlements, total_paise: totalPaise });
      }
      return json(404, { error: `mock: unhandled group route ${path}` });
    }

    // Admin dashboard feeds (Dashboard.jsx loads all four on mount;
    // the disputes stats call has a .catch(() => null) in the page, so
    // no handler is needed for it). Metrics null renders "No data yet".
    if (path === '/admin/metrics' && req.method() === 'GET') {
      return json(200, { metrics: null });
    }
    if (path === '/admin/reconciliation' && req.method() === 'GET') {
      return json(200, { stuck: [] });
    }
    if (path === '/admin/verifications' && req.method() === 'GET') {
      return json(200, { data: [], pagination: { total: 0 } });
    }

    // Admin cost parameters (Stage 3): list current rows, create the
    // first row for a scope, PATCH versions (old row off, new row
    // version+1). Mirrors fairPriceService: partial PATCH keeps omitted
    // fields; a scope clash 409s.
    if (path === '/admin/cost-params' && req.method() === 'GET') {
      const params = store.costParams.filter((p) => p.is_current);
      return json(200, { params });
    }
    if (path === '/admin/cost-params' && req.method() === 'POST') {
      const b = body();
      const scope = (r) => (r.state || null) === (b.state || null) && (r.commodity_class || null) === (b.commodity_class || null);
      if (store.costParams.some((r) => r.is_current && scope(r))) {
        return json(409, { error: 'Cost parameters already exist for this scope — PATCH the existing row to version them.', code: 'COST_PARAMS_EXIST' });
      }
      const row = {
        id: nextId('costparam'), version: 1, is_current: true,
        state: b.state || null, commodity_class: b.commodity_class || null,
        transport_paise_per_quintal: b.transport_paise_per_quintal,
        packaging_paise_per_quintal: b.packaging_paise_per_quintal,
        platform_fee_paise_per_quintal: b.platform_fee_paise_per_quintal,
        commission_pct: b.commission_pct, wastage_pct: b.wastage_pct,
        created_by: callerId, created_at: new Date().toISOString(),
      };
      store.costParams.push(row);
      return json(201, { param: row });
    }
    const costParamMatch = path.match(/^\/admin\/cost-params\/([^/]+)$/);
    if (costParamMatch && req.method() === 'PATCH') {
      const old = store.costParams.find((r) => r.id === costParamMatch[1] && r.is_current);
      if (!old) return json(404, { error: 'Cost parameters not found or not current.', code: 'COST_PARAMS_NOT_FOUND' });
      const b = body();
      const merged = {
        transport_paise_per_quintal: b.transport_paise_per_quintal ?? old.transport_paise_per_quintal,
        packaging_paise_per_quintal: b.packaging_paise_per_quintal ?? old.packaging_paise_per_quintal,
        platform_fee_paise_per_quintal: b.platform_fee_paise_per_quintal ?? old.platform_fee_paise_per_quintal,
        commission_pct: b.commission_pct ?? old.commission_pct,
        wastage_pct: b.wastage_pct ?? old.wastage_pct,
        state: b.state ?? old.state,
        commodity_class: b.commodity_class ?? old.commodity_class,
      };
      const clash = store.costParams.some((r) => r.is_current && r.id !== old.id
        && (r.state || null) === (merged.state || null) && (r.commodity_class || null) === (merged.commodity_class || null));
      if (clash) {
        return json(409, { error: 'Cost parameters already exist for this scope — PATCH that row instead.', code: 'COST_PARAMS_EXIST' });
      }
      old.is_current = false;
      const row = { ...old, ...merged, id: nextId('costparam'), version: (old.version || 1) + 1, is_current: true, created_by: callerId, created_at: new Date().toISOString() };
      store.costParams.push(row);
      return json(200, { param: row });
    }

    // Anything else the UI calls that the mock does not model yet: fail
    // loudly in the test output instead of silently returning empty data.
    return json(404, { error: `mock: unhandled api route ${req.method()} ${path}` });
  });
}

function productDecrement(store, order) {
  const product = store.products.find((p) => p.id === order.product_id);
  if (!product) return;
  const multiplier = order.unit === 'quintal' ? 100 : 1;
  product.quantity = Math.max(0, Number(product.quantity) - Number(order.quantity) * multiplier);
}

// Sign up through the real signup form (role: 'farmer' | 'buyer' |
// 'admin') and wait for the dashboard landing. The mocked signup returns
// a session, so SignUp.jsx navigates to /<role>-dashboard directly.
export async function signupAs(page, { firstName, lastName, email, phone, password, role }) {
  await page.goto(`/signup?role=${role}`);
  // Role toggle buttons: "🛒 I'm a Buyer" / "👨‍🌾 I'm a Farmer".
  await page.getByRole('button', { name: role === 'farmer' ? /I'm a Farmer/ : /I'm a Buyer/ }).click();
  await page.getByPlaceholder('First Name').fill(firstName);
  await page.getByPlaceholder('Last Name').fill(lastName);
  await page.getByPlaceholder('name@example.com').fill(email);
  await page.getByPlaceholder('10-digit mobile number').fill(phone);
  await page.getByPlaceholder('Create a strong password (min 6 chars)').fill(password);
  if (role === 'farmer') {
    // Farm Location (UP District) is a required select for farmers.
    await page.locator('select').first().selectOption({ index: 1 });
  }
  // The submit stays disabled until the terms checkbox is ticked.
  await page.locator('input[type="checkbox"]').check();
  await page.getByRole('button', { name: role === 'farmer' ? 'Create Farmer Account' : 'Create Buyer Account' }).click();
  await page.waitForURL(new RegExp(`/${role}-dashboard`), { timeout: 15000 });
}

// Seed an admin user straight into the mock store: the app has no admin
// signup or admin login toggle (Login.jsx only offers buyer/farmer), so
// the admin session is seeded the way the first-admin bootstrap does it
// in production — a profiles row with role 'admin'.
export function seedAdmin(store, email = 'admin@mock.local') {
  const user = {
    id: nextId('user'), email, role: 'admin',
    first_name: 'Admin', last_name: 'User', phone_number: '9999999999', state: null,
  };
  store.users.set(email, user);
  store.profiles.push({ ...user, created_at: new Date().toISOString() });
  return user;
}

// Seed a verified transporter owned by the given user (flat ₹500
// rate, no per-km pricing — the mock profiles carry no coordinates, so
// a per-km quote would 422). The farmer-as-transporter shape is what
// verified-order.spec.js uses: the same user books the shipment and
// then confirms the OTP delivery on the track page, which is exactly
// who the real verify-otp endpoint accepts (the shipment's transporter).
export function seedTransporter(store, userId) {
  const transporter = {
    id: nextId('transporter'), user_id: userId,
    vehicle_type: 'Truck', vehicle_number: 'UP84T1234',
    service_areas: ['Mathura'], flat_rate_paise: 50000,
    rate_paise_per_km: null, verification_status: 'verified',
    created_at: new Date().toISOString(),
  };
  store.transporters.push(transporter);
  return transporter;
}

// Seed a signed-in session for an already-stored user by writing the
// Supabase storage key before the app loads (gotrue-js reads it in
// getSession on mount). Used for the admin, who has no login form.
export async function seedSession(page, store, email) {
  const user = store.users.get(email);
  if (!user) throw new Error(`mock: no user ${email} in store`);
  const session = sessionFor(store, user);
  await page.addInitScript((s) => {
    localStorage.setItem('sb-mock-auth-token', JSON.stringify(s));
  }, session);
}

// The farmer dashboard opens a "Geotag Your Farm" / "Pin Your Farm"
// modal on first load when the profile has no lat/lng (the mock profile
// has none). Two overlays render stacked; "Dismiss" (second modal) both
// closes and records the dismissal in sessionStorage, so once per
// context. Waits briefly because the modal appears after the async
// profile load — a plain count() check races it.
export async function dismissFarmerLocationModal(page) {
  const dismiss = page.getByRole('button', { name: 'Dismiss', exact: true });
  const later = page.getByRole('button', { name: "I'll tag it later" });
  try {
    await Promise.race([
      dismiss.waitFor({ timeout: 8000 }),
      later.waitFor({ timeout: 8000 }),
    ]);
  } catch {
    return; // modal never appeared (profile already geotagged)
  }
  if (await dismiss.count()) await dismiss.click();
  else if (await later.count()) await later.click();
}

// Buyer-side twin of the farmer location modal ("Set your location",
// "Dismiss (Show All)" button). Same first-load-only behaviour, keyed
// on sessionStorage 'locationDismissed'.
export async function dismissBuyerLocationModal(page) {
  const dismiss = page.getByRole('button', { name: 'Dismiss (Show All)' });
  try {
    await dismiss.waitFor({ timeout: 8000 });
  } catch {
    return; // modal never appeared
  }
  await dismiss.click();
}

// Shared order-flow steps (CI duplication fix): happy-path, dispute,
// group-buy and verified-order all walk the same farmer -> list ->
// buyer -> order -> approve -> pay path with the same fixtures (Ramu /
// Meera, Wheat 100 kg @ Rs 25, 10 kg order). One copy here; the specs
// call these instead of repeating the steps. Each helper asserts the
// step's own success signal.
export async function openMarketplace(browser, { admin = false } = {}) {
  const store = createStore();
  const farmerCtx = await browser.newContext();
  const buyerCtx = await browser.newContext();
  const adminCtx = admin ? await browser.newContext() : null;
  const farmer = await farmerCtx.newPage();
  const buyer = await buyerCtx.newPage();
  const adminPage = adminCtx ? await adminCtx.newPage() : null;
  await installMocks(farmer, store);
  await installMocks(buyer, store);
  if (adminPage) {
    await installMocks(adminPage, store);
    seedAdmin(store);
  }
  return { store, farmer, buyer, admin: adminPage, contexts: [farmerCtx, buyerCtx, adminCtx].filter(Boolean) };
}

export async function signupFarmer(page) {
  await signupAs(page, {
    firstName: 'Ramu', lastName: 'Kumar', email: 'farmer@mock.local',
    phone: '9876500001', password: 'mockpass1', role: 'farmer',
  });
  await dismissFarmerLocationModal(page);
  await expect(page).toHaveURL(/\/farmer-dashboard/);
}

export async function listWheatCrop(page, store) {
  await page.getByRole('button', { name: '+ List New Crop' }).click();
  await page.getByPlaceholder('Wheat...').fill('Wheat');
  await page.locator('form').locator('input[type="number"]').first().fill('100');
  await page.getByPlaceholder('₹').fill('25');
  await page.getByPlaceholder('Specific field location, village, or warehouse address...').fill('Village Rampur, Mathura');
  const photoInputs = page.locator('input[type="file"]');
  await photoInputs.nth(0).setInputFiles({ name: 'crop1.png', mimeType: 'image/png', buffer: PNG_1X1 });
  await photoInputs.nth(1).setInputFiles({ name: 'crop2.png', mimeType: 'image/png', buffer: PNG_1X1 });
  await page.getByRole('button', { name: 'List Harvest' }).click();
  await expect(page.getByText('Your harvest is LIVE in the marketplace!')).toBeVisible();
  expect(store.products).toHaveLength(1);
}

export async function orderWheatAsBuyer(page, store) {
  await signupAs(page, {
    firstName: 'Meera', lastName: 'Sharma', email: 'buyer@mock.local',
    phone: '9876500002', password: 'mockpass1', role: 'buyer',
  });
  await dismissBuyerLocationModal(page);
  await expect(page).toHaveURL(/\/buyer-dashboard/);
  await page.goto('/buyer-dashboard?tab=Marketplace');
  await expect(page.getByText('Wheat', { exact: true }).first()).toBeVisible({ timeout: 15000 });
  await page.getByRole('button', { name: 'Order Now →' }).first().click();
  // Quantity defaults to 1; raise it to 10 kg with the + stepper.
  for (let i = 0; i < 9; i++) {
    await page.getByRole('button', { name: '+', exact: true }).click();
  }
  // Delivery address is empty for a fresh profile: use the Change button.
  await page.getByRole('button', { name: 'Change ✏️' }).nth(1).click();
  await page.getByPlaceholder('Enter full delivery address...').fill('12 MG Road, Mathura, UP');
  await page.getByRole('button', { name: 'Send Order Request →' }).click();
  await page.getByRole('button', { name: 'Send Secure Request →' }).click();
  await expect(page.getByText('Request Sent!')).toBeVisible();
  expect(store.orders).toHaveLength(1);
  const order = store.orders[0];
  expect(order.status).toBe('PENDING');
  expect(order.total_price).toBe(250); // 10 kg x Rs 25
  return order;
}

export async function approveOrderAsFarmer(page, order) {
  await page.goto('/farmer-dashboard?tab=Orders');
  await expect(page.getByText('Wheat').first()).toBeVisible();
  await page.getByRole('button', { name: 'Approve' }).first().click();
  await expect(page.getByText('Waiting for Payment...').first()).toBeVisible();
  expect(order.status).toBe('CONFIRMED');
}

export async function payOrderAsBuyer(page, store, order) {
  await page.goto('/buyer-dashboard?tab=My Orders');
  await page.getByRole('button', { name: /Pay Securely ₹250/ }).click();
  await expect(page).toHaveURL(/\/checkout\?orderId=/);
  await page.getByRole('button', { name: '🔒 Pay ₹250 Securely' }).click();
  await expect(page.getByText('Your Razorpay payment has been verified and recorded.')).toBeVisible({ timeout: 15000 });
  expect(order.status).toBe('PAID');
  expect(store.payments[0]?.status).toBe('HELD');
}

export const test = base;
