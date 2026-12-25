-- Stock lifecycle + refund recovery (2026-12-25 audit findings B1/B2/B4).
--
-- Problems this closes:
--   B1 Reserved stock was decremented at confirm and never restored on
--      refund, so every refunded order permanently shrank the listing.
--   B2 An unpaid CONFIRMED order locked its reserved stock forever:
--      there was no cancel/expire path and no confirmed_at to age it by.
--   B4 A crash after the refund claim (REFUND_PENDING ->
--      REFUND_PROCESSING) stranded the order in REFUND_PROCESSING
--      forever: no claim timestamp, no stale-claim sweeper.
--
-- DEPLOY ORDER: apply this migration before or together with the code
-- in the same PR. The backend tolerates the pre-migration schema
-- (restore RPC missing -> logged, refund still completes; expiry and
-- sweepers skip), but stock restore only starts working once this
-- file is applied. Migrations are files only here: a human applies
-- this in the Supabase SQL Editor with a backup and rollback plan
-- (docs/ai/ROLLBACK.md). Rollback: drop the three functions back to
-- their previous definitions (20261115 confirm, 20261111 claim),
-- drop restore_order_stock, and drop the three columns.
--
-- ============ 1. Lifecycle timestamps on orders ============
-- confirmed_at: set by confirm_order_and_reserve_stock below; the
--   unpaid-expiry job ages CONFIRMED orders from here (falling back to
--   created_at for rows confirmed before this migration).
-- stock_restored_at: set exactly once by restore_order_stock when the
--   reserved quantity goes back to the product. This column is the
--   idempotency claim that makes double-restore impossible.
-- refund_claimed_at: set when a refund is claimed
--   (REFUND_PENDING -> REFUND_PROCESSING); the stale-claim sweeper
--   ages REFUND_PROCESSING rows from here.
ALTER TABLE public.orders
  ADD COLUMN IF NOT EXISTS confirmed_at timestamptz,
  ADD COLUMN IF NOT EXISTS stock_restored_at timestamptz,
  ADD COLUMN IF NOT EXISTS refund_claimed_at timestamptz;

-- Historical REFUNDED/CANCELLED orders never got their stock back, but
-- the farmer may already have corrected the listing quantity by hand.
-- Mark them restored so the sweeper does not double-add stock for old
-- orders. To restore one specific historical order on purpose, set
-- its stock_restored_at back to NULL and the hourly sweeper will
-- restore it exactly once.
UPDATE public.orders
  SET stock_restored_at = now()
  WHERE status IN ('REFUNDED', 'CANCELLED')
    AND stock_restored_at IS NULL;

-- ============ 2. restore_order_stock: atomic, exactly once ============
-- Mirror of the decrement inside confirm_order_and_reserve_stock
-- (20261115): same quantity maths (quintal = 100 kg), row lock on the
-- order, service-role only. Returns true only for the one call that
-- actually restored; every replay returns false and changes nothing.
-- Only REFUNDED/CANCELLED orders restore: those are the two terminal
-- states where the goods are not going to the buyer, so the reserved
-- quantity belongs back on the listing.
CREATE OR REPLACE FUNCTION public.restore_order_stock(p_order_id uuid)
RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE v_order public.orders; v_quantity numeric;
BEGIN
  SELECT * INTO v_order FROM public.orders WHERE id = p_order_id FOR UPDATE;
  IF NOT FOUND THEN RETURN false; END IF;
  IF v_order.stock_restored_at IS NOT NULL THEN RETURN false; END IF;
  IF v_order.status NOT IN ('REFUNDED', 'CANCELLED') THEN RETURN false; END IF;
  v_quantity := v_order.quantity * CASE WHEN v_order.unit_at_order = 'quintal' THEN 100 ELSE 1 END;
  IF v_quantity > 0 THEN
    UPDATE public.products SET quantity = quantity + v_quantity
      WHERE id = v_order.product_id;
    -- Product row gone (FK makes this near-impossible): do not mark
    -- restored, so the sweeper keeps surfacing it instead of hiding it.
    IF NOT FOUND THEN RETURN false; END IF;
  END IF;
  UPDATE public.orders SET stock_restored_at = now() WHERE id = p_order_id;
  RETURN true;
END;
$$;
REVOKE ALL ON FUNCTION public.restore_order_stock(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.restore_order_stock(uuid) TO service_role;

-- ============ 3. confirm_order_and_reserve_stock: stamp confirmed_at ============
-- Same logic as 20261115, plus confirmed_at so unpaid CONFIRMED
-- orders can expire (B2). Stock reservation semantics are unchanged.
CREATE OR REPLACE FUNCTION public.confirm_order_and_reserve_stock(p_order_id uuid, p_farmer_id uuid)
RETURNS SETOF public.orders
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE v_order public.orders; v_quantity numeric;
BEGIN
  SELECT * INTO v_order FROM public.orders WHERE id = p_order_id FOR UPDATE;
  IF NOT FOUND OR v_order.farmer_id <> p_farmer_id THEN RAISE EXCEPTION 'ORDER_NOT_ACCESSIBLE'; END IF;
  IF v_order.status NOT IN ('PENDING', 'CREATED') THEN RAISE EXCEPTION 'INVALID_TRANSITION'; END IF;
  v_quantity := v_order.quantity * CASE WHEN v_order.unit_at_order = 'quintal' THEN 100 ELSE 1 END;
  IF v_quantity <= 0 THEN RAISE EXCEPTION 'INVALID_QUANTITY'; END IF;
  UPDATE public.products SET quantity = quantity - v_quantity
    WHERE id = v_order.product_id AND farmer_id = p_farmer_id AND quantity >= v_quantity;
  IF NOT FOUND THEN RAISE EXCEPTION 'INSUFFICIENT_STOCK'; END IF;
  UPDATE public.orders SET status = 'CONFIRMED', confirmed_at = now() WHERE id = p_order_id RETURNING * INTO v_order;
  RETURN NEXT v_order;
END;
$$;
REVOKE ALL ON FUNCTION public.confirm_order_and_reserve_stock(uuid, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.confirm_order_and_reserve_stock(uuid, uuid) TO service_role;

-- ============ 4. claim_pending_refunds: stamp refund_claimed_at ============
-- Same logic as 20261111, plus the claim timestamp the stale-claim
-- sweeper ages REFUND_PROCESSING rows from (B4).
CREATE OR REPLACE FUNCTION public.claim_pending_refunds(p_limit int DEFAULT 50)
RETURNS SETOF public.orders
LANGUAGE sql SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  UPDATE public.orders
  SET status = 'REFUND_PROCESSING', refund_claimed_at = now()
  WHERE id IN (
    SELECT id FROM public.orders
    WHERE status = 'REFUND_PENDING'
      AND (next_retry_at IS NULL OR next_retry_at <= now())
    ORDER BY created_at LIMIT GREATEST(p_limit, 0)
    FOR UPDATE SKIP LOCKED
  )
  RETURNING *;
$$;
REVOKE ALL ON FUNCTION public.claim_pending_refunds(int) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.claim_pending_refunds(int) TO service_role;
