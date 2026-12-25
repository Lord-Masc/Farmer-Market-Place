'use strict';
/**
 * Stock lifecycle + refund recovery (2026-12-25 audit B1/B2/B4).
 * B1: reserved stock is restored exactly once when a refund completes
 *     (and by the sweeper when completion missed it).
 * B2: an unpaid CONFIRMED order past the payment window is cancelled
 *     and its stock released; paid/captured orders are never expired.
 * B4: a refund claim stranded in REFUND_PROCESSING by a crash is
 *     recovered without a second gateway refund.
 * Same in-memory mock pattern as refund.test.js. The
 * restore_order_stock RPC mock mirrors the SQL in
 * supabase/migrations/20261225_stock_restore.sql: row claim via
 * stock_restored_at, REFUNDED/CANCELLED only, quintal = 100 kg.
 */

process.env.SUPABASE_URL = process.env.SUPABASE_URL || 'https://test.supabase.co';
process.env.SUPABASE_SERVICE_ROLE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY || 'test-service-role-key';
process.env.RAZORPAY_KEY_ID = process.env.RAZORPAY_KEY_ID || 'rzp_test_mock';
process.env.RAZORPAY_KEY_SECRET = process.env.RAZORPAY_KEY_SECRET || 'test-secret';

const mockHolder = { supabase: null, razorpay: null };

jest.mock('@supabase/supabase-js', () => ({
  createClient: () => mockHolder.supabase,
}));
jest.mock('razorpay', () => jest.fn().mockImplementation(() => mockHolder.razorpay));

function makeSupabaseMock(db, options = {}) {
  function matches(row, filters) {
    for (const f of filters) {
      if (f.type === 'eq' && row[f.col] !== f.val) return false;
      if (f.type === 'in' && !f.val.includes(row[f.col])) return false;
      if (f.type === 'lt' && !(row[f.col] != null && row[f.col] < f.val)) return false;
      if (f.type === 'is') {
        if (f.val === null) {
          if (row[f.col] !== null && row[f.col] !== undefined) return false;
        } else if (row[f.col] !== f.val) return false;
      }
      if (f.type === 'or') {
        const ok = f.clauses.some((c) => {
          if (c.op === 'is' && c.val === null) return row[c.col] === null || row[c.col] === undefined;
          if (c.op === 'lt') return row[c.col] != null && row[c.col] < c.val;
          if (c.op === 'lte') return row[c.col] != null && row[c.col] <= c.val;
          return false;
        });
        if (!ok) return false;
      }
    }
    return true;
  }

  function execute(q) {
    const table = db[q.table];
    if (!table) return { data: null, error: { message: `table ${q.table} does not exist` } };
    if (q.op === 'select') {
      let rows = table.filter((r) => matches(r, q.filters));
      if (q.orderBy) rows = [...rows].sort((a, b) => (a[q.orderBy] < b[q.orderBy] ? -1 : 1));
      if (q.limit != null) rows = rows.slice(0, q.limit);
      return { data: rows, error: null };
    }
    if (q.op === 'update') {
      const matched = table.filter((r) => matches(r, q.filters));
      for (const r of matched) Object.assign(r, q.fields);
      return { data: matched, error: null };
    }
    if (q.op === 'insert') {
      if (q.table === 'refunds' && table.some((r) => r.order_id === q.row.order_id)) {
        return { data: null, error: { code: '23505', message: 'duplicate key value violates unique constraint "refunds_order_id_key"' } };
      }
      const row = { id: `id_${Math.random().toString(36).slice(2)}`, ...q.row };
      table.push(row);
      return { data: [row], error: null };
    }
    return { data: null, error: { message: 'unsupported op' } };
  }

  function builder(table) {
    const q = { table, op: null, fields: null, row: null, filters: [], limit: null, orderBy: null };
    const api = {
      select() { if (!q.op) q.op = 'select'; return api; },
      update(fields) { q.op = 'update'; q.fields = fields; return api; },
      insert(row) { q.op = 'insert'; q.row = row; return api; },
      eq(col, val) { q.filters.push({ type: 'eq', col, val }); return api; },
      in(col, val) { q.filters.push({ type: 'in', col, val }); return api; },
      lt(col, val) { q.filters.push({ type: 'lt', col, val }); return api; },
      is(col, val) { q.filters.push({ type: 'is', col, val }); return api; },
      or(str) {
        const clauses = String(str).split(',').map((part) => {
          const [col, op, ...rest] = part.split('.');
          const joined = rest.join('.');
          return { col, op, val: op === 'is' && joined === 'null' ? null : joined };
        });
        q.filters.push({ type: 'or', clauses });
        return api;
      },
      order(col) { q.orderBy = col; return api; },
      limit(n) { q.limit = n; return api; },
      then(resolve, reject) {
        return new Promise((res) => setTimeout(res, 1)).then(() => execute(q)).then(resolve, reject);
      },
    };
    return api;
  }

  return {
    from: (table) => builder(table),
    rpc: async (fnName, args) => {
      await new Promise((r) => setTimeout(r, 1));
      if (fnName === 'restore_order_stock') {
        if (options.failRestoreOnce) {
          options.failRestoreOnce = false;
          return { data: null, error: { message: 'restore exploded (mocked)' } };
        }
        const order = db.orders.find((o) => o.id === args.p_order_id);
        if (!order || order.stock_restored_at) return { data: false, error: null };
        if (!['REFUNDED', 'CANCELLED'].includes(order.status)) return { data: false, error: null };
        const qty = order.quantity * (order.unit_at_order === 'quintal' ? 100 : 1);
        const product = db.products.find((p) => p.id === order.product_id);
        if (!product) return { data: false, error: null };
        if (qty > 0) product.quantity += qty;
        order.stock_restored_at = new Date().toISOString();
        return { data: true, error: null };
      }
      // claim_pending_refunds intentionally unavailable: the fallback
      // per-order claim path is exercised, as in autoRefund.test.js.
      return { data: null, error: { message: `function public.${fnName} does not exist` } };
    },
  };
}

function hoursAgo(n) {
  return new Date(Date.now() - n * 60 * 60 * 1000).toISOString();
}
function minutesAgo(n) {
  return new Date(Date.now() - n * 60 * 1000).toISOString();
}

describe('stock lifecycle and refund recovery', () => {
  let service;
  let db;
  let mockOptions;

  beforeEach(() => {
    jest.resetModules();
    db = {
      orders: [], payments: [], refunds: [], products: [],
      notifications: [], notification_preferences: [], audit_log: [], profiles: [],
    };
    mockOptions = { failRestoreOnce: false };
    mockHolder.supabase = makeSupabaseMock(db, mockOptions);
    mockHolder.razorpay = {
      orders: {
        fetchPayments: jest.fn(async () => ({ items: [] })),
      },
      payments: {
        fetchMultipleRefund: jest.fn(async () => ({ items: [] })),
        refund: jest.fn(async () => ({ id: 'rfnd_1' })),
      },
    };
    service = require('../services/escrowService');
  });

  function seedProduct(quantity = 90) {
    const product = { id: 'prod-1', farmer_id: 'farmer_1', quantity, price: 50, user_price: 50 };
    db.products.push(product);
    return product;
  }

  function seedOrder(overrides = {}) {
    const order = {
      id: `order_${Math.random().toString(36).slice(2)}`,
      buyer_id: 'buyer_1', farmer_id: 'farmer_1', product_id: 'prod-1',
      quantity: 10, unit_at_order: 'kg', total_price: 500,
      status: 'REFUND_PENDING', delivery_deadline: null,
      created_at: hoursAgo(72), confirmed_at: hoursAgo(70),
      stock_restored_at: null, refund_claimed_at: null,
      refund_attempts: 0, next_retry_at: null, razorpay_order_id: null,
      ...overrides,
    };
    db.orders.push(order);
    return order;
  }

  function seedPayment(order) {
    db.payments.push({ id: `pay_${order.id}`, order_id: order.id, amount: 500, status: 'HELD', razorpay_payment_id: 'pay_1' });
  }

  test('B1 refund completion restores reserved stock exactly once', async () => {
    const product = seedProduct(90);
    const order = seedOrder();
    seedPayment(order);

    const res = await service.refundOrder(order.id);
    expect(res.success).toBe(true);
    expect(order.status).toBe('REFUNDED');
    expect(product.quantity).toBe(100);
    expect(order.stock_restored_at).toBeTruthy();

    // Replay: no second gateway refund, no second restore.
    const replay = await service.refundOrder(order.id);
    expect(replay.success).toBe(true);
    expect(product.quantity).toBe(100);
    expect(mockHolder.razorpay.payments.refund).toHaveBeenCalledTimes(1);
  });

  test('B1 quintal order restores quantity times 100', async () => {
    const product = seedProduct(800);
    const order = seedOrder({ quantity: 2, unit_at_order: 'quintal', total_price: 10000 });
    db.payments.push({ id: 'p1', order_id: order.id, amount: 10000, status: 'HELD', razorpay_payment_id: 'pay_1' });

    await service.refundOrder(order.id);
    expect(order.status).toBe('REFUNDED');
    expect(product.quantity).toBe(1000);
  });

  test('B1 restore failure routes to reconcile and retry restores once', async () => {
    const product = seedProduct(90);
    const order = seedOrder();
    seedPayment(order);
    mockOptions.failRestoreOnce = true;

    await expect(service.refundOrder(order.id)).rejects.toThrow(/stock restore failed/);
    expect(order.status).toBe('REFUND_RECONCILE');
    expect(product.quantity).toBe(90);

    await service.reconcileRefunds();
    expect(order.status).toBe('REFUNDED');
    expect(product.quantity).toBe(100);
    expect(mockHolder.razorpay.payments.refund).toHaveBeenCalledTimes(1);
  });

  test('B1 sweeper restores a terminal order completion missed, once', async () => {
    const product = seedProduct(90);
    seedOrder({ status: 'REFUNDED' });

    await service.autoRefundJob();
    expect(product.quantity).toBe(100);
    await service.autoRefundJob();
    expect(product.quantity).toBe(100);
  });

  test('B2 unpaid confirmed order past the window cancels and releases stock', async () => {
    const product = seedProduct(90);
    const stale = seedOrder({ status: 'CONFIRMED', confirmed_at: hoursAgo(49) });
    const fresh = seedOrder({ status: 'CONFIRMED', confirmed_at: hoursAgo(1) });
    const paid = seedOrder({ status: 'PAID', confirmed_at: hoursAgo(72), delivery_deadline: hoursAgo(-24) });
    seedPayment(paid);

    await service.autoRefundJob();

    expect(stale.status).toBe('CANCELLED');
    expect(fresh.status).toBe('CONFIRMED');
    expect(paid.status).toBe('PAID');
    expect(product.quantity).toBe(100);
  });

  test('B2 confirmed order with a payment row or captured gateway payment is never expired', async () => {
    const product = seedProduct(80);
    const withPayment = seedOrder({ status: 'CONFIRMED', confirmed_at: hoursAgo(72) });
    seedPayment(withPayment);
    const captured = seedOrder({ status: 'CONFIRMED', confirmed_at: hoursAgo(72), razorpay_order_id: 'order_rzp_1' });
    mockHolder.razorpay.orders.fetchPayments = jest.fn(async () => ({
      items: [{ id: 'pay_9', status: 'captured', amount: 50000 }],
    }));

    await service.autoRefundJob();

    expect(withPayment.status).toBe('CONFIRMED');
    expect(captured.status).toBe('CONFIRMED');
    expect(product.quantity).toBe(80);
  });

  test('B4 stale refund claim with no ledger gateway id is reprocessed once', async () => {
    const product = seedProduct(90);
    const order = seedOrder({ status: 'REFUND_PROCESSING', refund_claimed_at: minutesAgo(31) });
    seedPayment(order);
    db.refunds.push({ id: 'r1', order_id: order.id, gateway_refund_id: null, status: 'PENDING', amount: 500 });

    await service.reconcileRefunds();

    expect(order.status).toBe('REFUNDED');
    expect(product.quantity).toBe(100);
    expect(mockHolder.razorpay.payments.refund).toHaveBeenCalledTimes(1);
  });

  test('B4 stale refund claim with a ledger gateway id reconciles without a second gateway refund', async () => {
    const product = seedProduct(90);
    const order = seedOrder({ status: 'REFUND_PROCESSING', refund_claimed_at: minutesAgo(31) });
    seedPayment(order);
    db.refunds.push({ id: 'r1', order_id: order.id, gateway_refund_id: 'rfnd_done', status: 'REFUNDED', amount: 500 });

    await service.reconcileRefunds();

    expect(order.status).toBe('REFUNDED');
    expect(product.quantity).toBe(100);
    expect(mockHolder.razorpay.payments.refund).not.toHaveBeenCalled();
  });

  test('B4 fresh refund claim is left alone', async () => {
    const order = seedOrder({ status: 'REFUND_PROCESSING', refund_claimed_at: minutesAgo(2) });
    seedPayment(order);

    await service.reconcileRefunds();

    expect(order.status).toBe('REFUND_PROCESSING');
    expect(mockHolder.razorpay.payments.refund).not.toHaveBeenCalled();
  });
});
