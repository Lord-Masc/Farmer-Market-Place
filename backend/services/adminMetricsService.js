'use strict';
// Admin & Platform Intelligence (Stage 10, module I) — read models.
//
// GMV is defined here, once: the sum of total_price over orders with a
// CAPTURED payment (payments.status HELD or RELEASED), in paise
// (orders.total_price is RUPEES, so x 100). A REFUNDED payment is not
// captured money — its order contributes nothing to GMV. Median farmer
// realisation is the median over those same orders of
// (total_price x 100 / quantity-in-kg) in PAISE PER KG. Orders store
// their quantity in unit_at_order (kg default, quintal possible), so
// the quantity is normalised first — 1 quintal = 100 kg, the same
// CASE as the 20261115 price snapshot — and a missing/unknown unit
// counts as kg, matching legacy rows. The unit rides in the response
// as median_realisation_unit so no reader has to guess it; the mandi
// comparison is against modal paise per quintal, so the UI converts
// the mandi figure to per-kg before comparing (see PlatformMetrics).
//
// Honesty rule (same as Stages 7/8): a measurement with no underlying
// data is NULL, never 0. Counts (total_orders, dispute_count,
// groups_total, notification buckets) are 0 when the table is empty —
// zero rows IS a real measurement for a count.
//
// MANDI COMPARISON (Stage 3, landed): the mandi_prices table holds the
// canonical shape — modal_price is RUPEES per quintal, so modal x 100 =
// paise. The read below is GUARDED (same isTableMissing pattern as the
// Stage 8 price tool): a missing table returns null, never an invented
// number.
//
// Reconciliation reads the admin_stuck_money view (migration
// 20261125_admin_views.sql). The live metrics below compute from the
// base tables so they are always fresh; platform_metrics_daily is the
// daily rollup for reporting, not the endpoint source.
const supabaseAdmin = require('../utils/supabaseAdmin');

const CAPTURED_PAYMENT_STATUSES = ['HELD', 'RELEASED'];
const KNOWN_STUCK_CATEGORIES = ['confirmed_unpaid', 'completed_held', 'refund_reconcile'];
const DELIVERED_STATUSES = ['DELIVERED', 'COMPLETED'];

// Small-N suppression (audit finding 8): on the PUBLIC path an exact
// amount or rate computed from fewer than MIN_POPULATION underlying
// rows leaks a single order's private value, so it is null instead.
// The admin path (no flag) always returns the exact values.
const MIN_POPULATION = 5;

// Same table-missing detector as the Stage 8 price tool: PostgREST
// 42P01 / PGRST205, or a "does not exist" message.
function isTableMissing(error) {
  if (!error) return false;
  return error.code === '42P01'
    || error.code === 'PGRST205'
    || /does not exist/i.test(String(error.message || ''));
}

function round4(n) {
  return Math.round(n * 10000) / 10000;
}

function median(values) {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  if (sorted.length % 2 === 1) return sorted[mid];
  return Math.round((sorted[mid - 1] + sorted[mid]) / 2);
}

async function fetchAll(table, columns) {
  const { data, error } = await supabaseAdmin.from(table).select(columns);
  if (error) throw error;
  return data || [];
}

// Modal mandi price in paise, or null: no table (Stage 3 not landed),
// no rows, or no finite prices. Ties keep the first most-frequent price.
async function getMandiModalPaise() {
  try {
    const { data, error } = await supabaseAdmin.from('mandi_prices').select('modal_price');
    if (error) {
      if (isTableMissing(error)) return null;
      throw error;
    }
    const prices = (data || []).map((r) => Number(r.modal_price)).filter(Number.isFinite);
    if (prices.length === 0) return null;
    const counts = new Map();
    for (const p of prices) counts.set(p, (counts.get(p) || 0) + 1);
    let modal = null;
    let best = 0;
    for (const [p, c] of counts) {
      if (c > best) { best = c; modal = p; }
    }
    return Math.round(modal * 100);
  } catch (err) {
    if (isTableMissing(err)) return null;
    throw err;
  }
}

async function getPlatformMetrics({ suppressSmallN = false } = {}) {
  const [orders, payments, groups, participants, notifications, disputes] = await Promise.all([
    fetchAll('orders', 'id,total_price,quantity,unit_at_order,status,created_at,completed_at,delivery_deadline'),
    fetchAll('payments', 'order_id,status'),
    fetchAll('group_buys', 'id,status,order_id'),
    fetchAll('group_buy_participants', 'group_buy_id,contribution_quantity'),
    fetchAll('notifications', 'delivery_status'),
    fetchAll('disputes', 'status,created_at,resolved_at'),
  ]);

  // Dispute stats, computed here from the disputes table directly (same
  // definitions as disputeService.getDisputeStats) so this read-only
  // service does not drag in the escrow/Razorpay load chain — requiring
  // disputeService would pull escrowService, which constructs a Razorpay
  // client at load time and breaks suites that never set Razorpay env.
  const disputeCount = disputes.length;
  const resolutionHours = disputes
    .filter((d) => d.status === 'resolved' && d.created_at && d.resolved_at)
    .map((d) => (new Date(d.resolved_at).getTime() - new Date(d.created_at).getTime()) / 3600000);
  const avgResolutionHours = resolutionHours.length === 0
    ? null
    : (suppressSmallN && resolutionHours.length < MIN_POPULATION
      ? null
      : Math.round((resolutionHours.reduce((a, b) => a + b, 0) / resolutionHours.length) * 100) / 100);
  const mandiModalPaise = await getMandiModalPaise();

  const paidOrderIds = new Set(
    payments
      .filter((p) => CAPTURED_PAYMENT_STATUSES.includes(p.status))
      .map((p) => p.order_id),
  );
  const paidOrders = orders.filter((o) => paidOrderIds.has(o.id));

  const gmvPaise = paidOrders.length === 0
    ? null
    : (suppressSmallN && paidOrders.length < MIN_POPULATION
      ? null
      : paidOrders.reduce((sum, o) => sum + Math.round(Number(o.total_price) * 100), 0));
  const realisations = paidOrders
    .map((o) => {
      // Normalise the quantity to kg before dividing: a quintal order
      // priced per quintal would otherwise read 100x a kg order.
      const qtyKg = Number(o.quantity) * (o.unit_at_order === 'quintal' ? 100 : 1);
      if (!Number.isFinite(qtyKg) || qtyKg <= 0) return null;
      return Math.round((Number(o.total_price) * 100) / qtyKg);
    })
    .filter((v) => v !== null);
  const medianRealisation = suppressSmallN && paidOrders.length < MIN_POPULATION
    ? null
    : median(realisations);

  const disputeRate = orders.length === 0
    ? null
    : (suppressSmallN && orders.length < MIN_POPULATION ? null : round4(disputeCount / orders.length));

  const eligible = orders.filter(
    (o) => DELIVERED_STATUSES.includes(o.status) && o.delivery_deadline && o.completed_at,
  );
  const onTimeRate = eligible.length === 0
    ? null
    : (suppressSmallN && eligible.length < MIN_POPULATION
      ? null
      : round4(eligible.filter((o) => new Date(o.completed_at) <= new Date(o.delivery_deadline)).length / eligible.length));

  const closedGroups = groups.filter((g) => g.status === 'closed');
  const closedIds = new Set(closedGroups.map((g) => g.id));
  const closedParticipants = participants.filter((p) => closedIds.has(p.group_buy_id));
  const pooledQuantity = closedGroups.length === 0
    ? null
    : closedParticipants.reduce((sum, p) => sum + Number(p.contribution_quantity || 0), 0);
  const linkedOrders = closedGroups
    .map((g) => orders.find((o) => o.id === g.order_id))
    .filter(Boolean);
  const pooledGmvPaise = linkedOrders.length === 0
    ? null
    : (suppressSmallN && linkedOrders.length < MIN_POPULATION
      ? null
      : linkedOrders.reduce((sum, o) => sum + Math.round(Number(o.total_price) * 100), 0));

  const notificationDelivery = { sent: 0, failed: 0, deferred: 0, pending: 0 };
  for (const n of notifications) {
    if (Object.prototype.hasOwnProperty.call(notificationDelivery, n.delivery_status)) {
      notificationDelivery[n.delivery_status] += 1;
    }
  }

  return {
    total_orders: orders.length,
    gmv_paise: gmvPaise,
    median_realisation_paise: medianRealisation,
    // Canonical unit of median_realisation_paise: paise per kilogram.
    median_realisation_unit: 'paise_per_kg',
    mandi_modal_paise: mandiModalPaise,
    dispute_rate: disputeRate,
    dispute_count: disputeCount,
    avg_resolution_hours: avgResolutionHours,
    on_time_rate: onTimeRate,
    group_selling: {
      groups_total: groups.length,
      groups_closed: closedGroups.length,
      pooled_quantity: pooledQuantity,
      pooled_gmv_paise: pooledGmvPaise,
    },
    notification_delivery: notificationDelivery,
  };
}

// Stuck money, straight from the admin_stuck_money view. Rows with a
// category outside the three the view defines are dropped, not surfaced.
async function getStuckMoney() {
  const { data, error } = await supabaseAdmin
    .from('admin_stuck_money')
    .select('*')
    .order('created_at', { ascending: false });
  if (error) throw error;
  return (data || [])
    .filter((r) => KNOWN_STUCK_CATEGORIES.includes(r.category))
    .map((r) => ({
      order_id: r.order_id,
      category: r.category,
      amount_paise: r.amount_paise,
      order_status: r.order_status,
      payment_status: r.payment_status ?? null,
      created_at: r.created_at,
    }));
}

module.exports = { getPlatformMetrics, getStuckMoney };
