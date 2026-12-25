-- Trust and OTP guards (2026-12-25 audit, findings C1 C2 C3 C5 C6 C9)
-- FILE ONLY — apply in the Supabase SQL Editor, after
-- 20261130_moderation_atomic.sql and 20261130_price_alert_event_type.sql.
-- Never applied live by an agent. Idempotent: safe to re-run.
--
-- What this closes (all were direct-PostgREST holes; the backend API
-- already behaved correctly, RLS is row-level so it never bound columns):
--  1. A suspended user could PATCH profiles.suspended_at back to NULL
--     (the trust trigger predates the column) and PATCH products.status
--     back to 'active', defeating admin moderation.
--  2. A verified transporter could PATCH transporters.rating to 5; the
--     self-verification trigger guarded only verification_status.
--  3. Order parties and the assigned transporter could read
--     shipments.otp_hash and otp_salt through PostgREST. The delivery
--     OTP is derived from the salt, so the transporter could compute
--     the buyer OTP and confirm delivery without delivering.
--  4. admin_stuck_money and platform_metrics_daily were created with a
--     service_role grant but no REVOKE from anon/authenticated, unlike
--     farmer_stats. Supabase default privileges may have granted them.
--  5. A user could rewrite their own notification title/body/type; the
--     only intended user write is read_at.
--  6. A farmer could attach a crop passport to another farmer's product
--     (product_id is UNIQUE, so this also squats the owner's slot).
--
-- Rollback: forward-fix only once live. To revert a single guard before
-- it has been relied on, re-create the previous function/policy text
-- from the migration named in that section, or drop the new trigger:
--   DROP TRIGGER IF EXISTS prevent_product_status_change ON public.products;
--   DROP TRIGGER IF EXISTS prevent_notification_rewrite ON public.notifications;
--   GRANT SELECT ON public.shipments TO authenticated;  -- reopens hole 3
-- Sections 1, 2 and 6 restore by re-running the function/policy
-- definitions from 20261116, 20261126 and 20261117 respectively.

-- ============ 1. profiles.suspended_at joins the trust guard ============
-- Same body as 20261116_trust_foundation.sql plus suspended_at (added
-- later by 20261125_admin_views.sql). moderate_user is SECURITY DEFINER
-- owned by postgres, so admin suspend/reinstate still passes.
CREATE OR REPLACE FUNCTION public.prevent_trust_escalation()
RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF OLD.role IS DISTINCT FROM NEW.role
     OR OLD.verification_status IS DISTINCT FROM NEW.verification_status
     OR OLD.verified_at IS DISTINCT FROM NEW.verified_at
     OR OLD.verified_by IS DISTINCT FROM NEW.verified_by
     OR OLD.suspended_at IS DISTINCT FROM NEW.suspended_at THEN
    IF current_user NOT IN ('postgres', 'service_role') THEN
      RAISE EXCEPTION 'trust fields are managed by the platform';
    END IF;
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS prevent_trust_escalation ON public.profiles;
CREATE TRIGGER prevent_trust_escalation
  BEFORE UPDATE ON public.profiles
  FOR EACH ROW EXECUTE FUNCTION public.prevent_trust_escalation();

-- products.status is the moderation takedown flag (20261125); owners
-- keep editing every other column of their listings.
CREATE OR REPLACE FUNCTION public.prevent_product_status_change()
RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF OLD.status IS DISTINCT FROM NEW.status
     AND current_user NOT IN ('postgres', 'service_role') THEN
    RAISE EXCEPTION 'product status is managed by the platform';
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS prevent_product_status_change ON public.products;
CREATE TRIGGER prevent_product_status_change
  BEFORE UPDATE ON public.products
  FOR EACH ROW EXECUTE FUNCTION public.prevent_product_status_change();

-- ============ 2. transporter rating joins the self-verification guard ============
-- Same body as 20261126_security_fixes.sql plus rating. There is no
-- total_trips column; rating is the only trust column besides
-- verification_status. Vehicle, areas and rates stay owner-editable.
CREATE OR REPLACE FUNCTION public.prevent_transporter_self_verification()
RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF OLD.verification_status IS DISTINCT FROM NEW.verification_status
     OR OLD.rating IS DISTINCT FROM NEW.rating THEN
    IF current_user NOT IN ('postgres', 'service_role') THEN
      RAISE EXCEPTION 'transporter verification and rating are managed by the platform';
    END IF;
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS prevent_transporter_self_verification ON public.transporters;
CREATE TRIGGER prevent_transporter_self_verification
  BEFORE UPDATE ON public.transporters
  FOR EACH ROW EXECUTE FUNCTION public.prevent_transporter_self_verification();

-- ============ 3. shipment OTP columns leave the public API surface ============
-- A column-level REVOKE alone does nothing while a table-level SELECT
-- grant exists (Supabase grants table privileges to anon/authenticated
-- by default), so revoke the table grant and re-grant every column
-- except otp_hash and otp_salt. The frontend never reads shipments
-- directly; the backend reads them as service_role, which is untouched.
-- NOTE: a future shipments column needs its own GRANT SELECT (col)
-- here or in its migration, or authenticated reads of it will fail.
REVOKE SELECT ON public.shipments FROM anon, authenticated;
REVOKE SELECT (otp_hash, otp_salt) ON public.shipments FROM anon, authenticated;
GRANT SELECT (
  id, order_id, transporter_id, status, price_paise,
  delivery_window_start, delivery_window_end,
  otp_attempts, otp_locked_until, proof_photo_paths, gps_trail,
  created_at, updated_at
) ON public.shipments TO authenticated;

-- ============ 4. admin views: revoke like farmer_stats ============
REVOKE ALL ON public.admin_stuck_money FROM anon, authenticated;
GRANT SELECT ON public.admin_stuck_money TO service_role;
REVOKE ALL ON public.platform_metrics_daily FROM anon, authenticated;
GRANT SELECT ON public.platform_metrics_daily TO service_role;

-- ============ 5. notifications: users flip read_at, nothing else ============
-- The worker writes delivery fields as service_role; the inbox UI only
-- marks read. Pin every other column for non-platform callers.
CREATE OR REPLACE FUNCTION public.prevent_notification_rewrite()
RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF current_user NOT IN ('postgres', 'service_role') AND (
       OLD.user_id IS DISTINCT FROM NEW.user_id
    OR OLD.type IS DISTINCT FROM NEW.type
    OR OLD.title IS DISTINCT FROM NEW.title
    OR OLD.body IS DISTINCT FROM NEW.body
    OR OLD.payload IS DISTINCT FROM NEW.payload
    OR OLD.channel IS DISTINCT FROM NEW.channel
    OR OLD.delivery_status IS DISTINCT FROM NEW.delivery_status
    OR OLD.dedupe_key IS DISTINCT FROM NEW.dedupe_key
    OR OLD.attempts IS DISTINCT FROM NEW.attempts
    OR OLD.next_attempt_at IS DISTINCT FROM NEW.next_attempt_at
    OR OLD.created_at IS DISTINCT FROM NEW.created_at
  ) THEN
    RAISE EXCEPTION 'only read_at can be changed on a notification';
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS prevent_notification_rewrite ON public.notifications;
CREATE TRIGGER prevent_notification_rewrite
  BEFORE UPDATE ON public.notifications
  FOR EACH ROW EXECUTE FUNCTION public.prevent_notification_rewrite();

-- ============ 6. crop passport must belong to the caller's product ============
-- Same policies as 20261117_crop_passport.sql plus product ownership in
-- the WITH CHECK. quality_grade stays self-declared (labelled as such
-- in the API/UI is separate product work, not a policy fix).
DROP POLICY IF EXISTS "Farmers can insert their own passports." ON public.crop_passports;
CREATE POLICY "Farmers can insert their own passports."
  ON public.crop_passports FOR INSERT
  WITH CHECK (
    auth.uid() = farmer_id
    AND EXISTS (
      SELECT 1 FROM public.products p
      WHERE p.id = product_id AND p.farmer_id = auth.uid()
    )
  );

DROP POLICY IF EXISTS "Farmers can update their own passports." ON public.crop_passports;
CREATE POLICY "Farmers can update their own passports."
  ON public.crop_passports FOR UPDATE
  USING (auth.uid() = farmer_id)
  WITH CHECK (
    auth.uid() = farmer_id
    AND EXISTS (
      SELECT 1 FROM public.products p
      WHERE p.id = product_id AND p.farmer_id = auth.uid()
    )
  );
