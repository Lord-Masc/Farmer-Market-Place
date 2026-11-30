-- Atomic suspend / reinstate (PR5, 2026-11-30) — file only, never applied
-- live by an agent. Apply in the Supabase SQL Editor after
-- 20261125_admin_views.sql (which defines profiles.suspended_at and
-- products.status).
--
-- Problem: suspendUser / reinstateUser in backend/services/
-- moderationService.js did the profile write and the listings write as
-- two separate PostgREST calls. A crash between them left the user
-- suspended with listings still visible (or reinstated with listings
-- still hidden), and a re-run of suspend hit 409 ALREADY_SUSPENDED
-- without re-hiding. The function below does both writes in one
-- transaction: either the profile AND the listings change, or neither
-- does. The service keeps its pre-checks (SELF_SUSPEND, 404, 409s) and
-- maps the function's exceptions back to the same codes; the function
-- re-checks state under a row lock, so a race between two admins still
-- ends with exactly one winner.
--
-- Grants follow the confirm_order_and_reserve_stock pattern
-- (20261111_transaction_hardening.sql): service_role only. Moderation
-- stays admin-only through the backend; anon/authenticated cannot
-- execute this function directly.
CREATE OR REPLACE FUNCTION public.moderate_user(
  p_user_id uuid,
  p_action text,
  p_suspended_at timestamptz DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_profile public.profiles;
  v_listings int;
  v_suspended_at timestamptz;
BEGIN
  SELECT * INTO v_profile FROM public.profiles WHERE id = p_user_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'USER_NOT_FOUND'; END IF;

  IF p_action = 'suspend' THEN
    IF v_profile.suspended_at IS NOT NULL THEN RAISE EXCEPTION 'ALREADY_SUSPENDED'; END IF;
    v_suspended_at := COALESCE(p_suspended_at, now());
    UPDATE public.profiles SET suspended_at = v_suspended_at WHERE id = p_user_id;
    UPDATE public.products SET status = 'hidden'
      WHERE farmer_id = p_user_id AND status = 'active';
    GET DIAGNOSTICS v_listings = ROW_COUNT;
  ELSIF p_action = 'reinstate' THEN
    IF v_profile.suspended_at IS NULL THEN RAISE EXCEPTION 'NOT_SUSPENDED'; END IF;
    v_suspended_at := NULL;
    UPDATE public.profiles SET suspended_at = NULL WHERE id = p_user_id;
    UPDATE public.products SET status = 'active'
      WHERE farmer_id = p_user_id AND status = 'hidden';
    GET DIAGNOSTICS v_listings = ROW_COUNT;
  ELSE
    RAISE EXCEPTION 'INVALID_ACTION';
  END IF;

  RETURN jsonb_build_object(
    'id', v_profile.id,
    'role', v_profile.role,
    'suspended_at', v_suspended_at,
    'listings_changed', v_listings
  );
END;
$$;

REVOKE ALL ON FUNCTION public.moderate_user(uuid, text, timestamptz) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.moderate_user(uuid, text, timestamptz) TO service_role;
