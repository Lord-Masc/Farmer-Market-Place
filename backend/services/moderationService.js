'use strict';
// User moderation (Stage 10, module I).
//
// SEMANTICS (coordinator decision): suspend sets profiles.suspended_at
// = now() AND hides ALL of that user's products (products.status =
// 'hidden') — that IS the takedown. Reinstate clears suspended_at AND
// restores their products to 'active'. Both actions are audit-logged.
// A suspended user's authenticated API requests are rejected server-side
// by requireAuth, so suspension takes effect immediately on every route.
//
// The two writes (profile + products) are one Postgres RPC call
// (supabase/migrations/20261130_moderation_atomic.sql): the function
// locks the profile row and applies both updates in a single
// transaction, so a crash can no longer leave the user suspended with
// listings still visible (or reinstated with listings still hidden).
// The service keeps its pre-checks below (same 404/409 contract) and
// the function re-checks state under the lock, so a race between two
// admins ends with exactly one winner — the loser gets the same 409
// the pre-check would have returned. The audit-log write still follows
// the RPC: if it throws, the moderation stands but the API errors,
// exactly as before.
const supabaseAdmin = require('../utils/supabaseAdmin');
const { AppError } = require('../utils/errors');
const { logAudit } = require('../utils/auditLog');

const getSingle = (data) => (data && data.length > 0 ? data[0] : null);

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
// Email shape = local@domain; no TLD required (a bare host is still a
// deliverable shape, and the lookup only ever matches an exact stored
// email_address — a wrong shape can never return a user).
const EMAIL_RE = /^[^\s@]+@[^\s@]+$/;

async function fetchProfile(userId) {
  const { data, error } = await supabaseAdmin
    .from('profiles')
    .select('id,role,suspended_at')
    .eq('id', userId);
  if (error) throw error;
  return getSingle(data);
}

// Map a moderate_user exception back to the pre-check contract
// (same message-token pattern as escrowService's RPC mapping).
function mapRpcError(error) {
  const message = String((error && error.message) || '');
  if (/USER_NOT_FOUND/.test(message)) return new AppError(404, 'USER_NOT_FOUND', 'User not found.');
  if (/ALREADY_SUSPENDED/.test(message)) return new AppError(409, 'ALREADY_SUSPENDED', 'This user is already suspended.');
  if (/NOT_SUSPENDED/.test(message)) return new AppError(409, 'NOT_SUSPENDED', 'This user is not suspended.');
  throw error;
}

async function moderateUser(userId, action, suspendedAt) {
  const { data, error } = await supabaseAdmin.rpc('moderate_user', {
    p_user_id: userId,
    p_action: action,
    p_suspended_at: suspendedAt ?? null,
  });
  if (error) throw mapRpcError(error);
  return data;
}

async function suspendUser(adminId, userId) {
  if (userId === adminId) {
    throw new AppError(409, 'SELF_SUSPEND', 'An admin cannot suspend their own account.');
  }
  const target = await fetchProfile(userId);
  if (!target) throw new AppError(404, 'USER_NOT_FOUND', 'User not found.');
  if (target.suspended_at) {
    throw new AppError(409, 'ALREADY_SUSPENDED', 'This user is already suspended.');
  }
  const suspendedAt = new Date().toISOString();
  const result = await moderateUser(userId, 'suspend', suspendedAt);
  const listingsHidden = result.listings_changed;
  await logAudit(adminId, 'moderation.suspended', { user_id: userId, listings_hidden: listingsHidden });
  return { user: { id: result.id, role: result.role, suspended_at: result.suspended_at }, listings_hidden: listingsHidden };
}

async function reinstateUser(adminId, userId) {
  const target = await fetchProfile(userId);
  if (!target) throw new AppError(404, 'USER_NOT_FOUND', 'User not found.');
  if (!target.suspended_at) {
    throw new AppError(409, 'NOT_SUSPENDED', 'This user is not suspended.');
  }
  const result = await moderateUser(userId, 'reinstate', null);
  const listingsRestored = result.listings_changed;
  await logAudit(adminId, 'moderation.reinstated', { user_id: userId, listings_restored: listingsRestored });
  return { user: { id: result.id, role: result.role, suspended_at: result.suspended_at }, listings_restored: listingsRestored };
}

// Admin lookup by UUID or by email (the Moderation page's search box).
// Both shapes return the same { user } shape; anything else — unknown
// UUID, unknown email, or a query that is neither — gets the SAME
// generic 404, so the response never leaks which identifier was wrong.
async function lookupUser(query) {
  if (typeof query !== 'string' || query.length === 0) {
    throw new AppError(404, 'USER_NOT_FOUND', 'User not found.');
  }
  let profile = null;
  if (UUID_RE.test(query)) {
    profile = await fetchProfile(query);
  } else if (EMAIL_RE.test(query)) {
    const { data, error } = await supabaseAdmin
      .from('profiles')
      .select('id,role,suspended_at')
      .eq('email_address', query);
    if (error) throw error;
    profile = getSingle(data);
  } else {
    throw new AppError(404, 'USER_NOT_FOUND', 'User not found.');
  }
  if (!profile) throw new AppError(404, 'USER_NOT_FOUND', 'User not found.');
  return { user: { id: profile.id, role: profile.role, suspended_at: profile.suspended_at } };
}

module.exports = { suspendUser, reinstateUser, lookupUser };
