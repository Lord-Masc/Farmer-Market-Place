'use strict';
/**
 * Trust and OTP guards (2026-12-25 audit findings C1 C2 C3 C5 C6 C9):
 * SQL-content tests for supabase/migrations/20261225_trust_otp_guards.sql.
 * Same pattern as securityFixes.test.js — no live Postgres in this repo;
 * a live check after applying must confirm via pg_policies/pg_trigger
 * and a test-account PostgREST attempt per guard.
 */

const fs = require('fs');
const path = require('path');

const sql = fs.readFileSync(
  path.join(__dirname, '../../supabase/migrations/20261225_trust_otp_guards.sql'),
  'utf8',
);

describe('20261225_trust_otp_guards.sql', () => {
  test('trust trigger guards suspended_at', () => {
    expect(sql).toContain('OLD.suspended_at IS DISTINCT FROM NEW.suspended_at');
  });

  test('product status change is platform only', () => {
    expect(sql).toContain('CREATE TRIGGER prevent_product_status_change');
    expect(sql).toContain('OLD.status IS DISTINCT FROM NEW.status');
  });

  test('transporter trigger guards rating', () => {
    expect(sql).toContain('OLD.rating IS DISTINCT FROM NEW.rating');
  });

  test('shipment otp columns are revoked and not re-granted', () => {
    expect(sql).toContain('REVOKE SELECT ON public.shipments FROM anon, authenticated;');
    expect(sql).toContain(
      'REVOKE SELECT (otp_hash, otp_salt) ON public.shipments FROM anon, authenticated;',
    );
    const grant = sql.slice(sql.lastIndexOf('GRANT SELECT ('));
    const columns = grant.slice(0, grant.indexOf(') ON public.shipments'));
    expect(columns).not.toContain('otp_hash');
    expect(columns).not.toContain('otp_salt');
  });

  test('admin views revoked from anon and authenticated', () => {
    expect(sql).toContain('REVOKE ALL ON public.admin_stuck_money FROM anon, authenticated;');
    expect(sql).toContain('REVOKE ALL ON public.platform_metrics_daily FROM anon, authenticated;');
  });

  test('notification rewrite trigger pins content columns', () => {
    expect(sql).toContain('CREATE TRIGGER prevent_notification_rewrite');
    expect(sql).toContain('OLD.title IS DISTINCT FROM NEW.title');
    expect(sql).not.toContain('OLD.read_at IS DISTINCT FROM NEW.read_at');
  });

  test('passport policies bind product ownership', () => {
    const checks = sql.match(/p\.id = product_id AND p\.farmer_id = auth\.uid\(\)/g) || [];
    expect(checks).toHaveLength(2);
  });
});
