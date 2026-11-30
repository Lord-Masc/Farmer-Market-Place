-- Stage 9 follow-up (2026-11-30): add 'price_alert' to the
-- notification event-type CHECKs.
--
-- The 20261124_notifications.sql CHECKs were inline, so Postgres
-- auto-named them notifications_type_check and
-- notification_preferences_event_type_check (the deterministic
-- {table}_{column}_check names). This drops both and re-adds the same
-- 24-type lists plus 'price_alert', under explicit constraint names so
-- the next widening has a stable target. No column, table, policy, or
-- index changes; no data is touched.
--
-- FILE ONLY — apply in the Supabase SQL Editor. Never applied live by
-- this PR. Until it is applied, emit('price_alert') inserts fail the
-- CHECK on live (the backend logs the insert error and continues —
-- emit never throws), while the in-app inbox keeps working for the
-- other 24 types. Rollback: re-run the two ALTERs with the 24-type
-- lists from 20261124_notifications.sql.
ALTER TABLE public.notifications
  DROP CONSTRAINT IF EXISTS notifications_type_check,
  ADD CONSTRAINT notifications_type_check CHECK (type IN (
    'order_created', 'order_confirmed', 'order_declined', 'order_paid',
    'order_shipped', 'order_completed', 'refund_requested', 'refunded',
    'offer_received', 'offer_countered', 'offer_accepted', 'offer_rejected',
    'group_joined', 'group_closed', 'settlement_ready',
    'shipment_booked', 'shipment_status', 'shipment_delivered',
    'dispute_filed', 'dispute_status', 'dispute_resolved',
    'verification_submitted', 'verification_approved', 'verification_rejected',
    'price_alert'
  ));

ALTER TABLE public.notification_preferences
  DROP CONSTRAINT IF EXISTS notification_preferences_event_type_check,
  ADD CONSTRAINT notification_preferences_event_type_check CHECK (event_type IN (
    'order_created', 'order_confirmed', 'order_declined', 'order_paid',
    'order_shipped', 'order_completed', 'refund_requested', 'refunded',
    'offer_received', 'offer_countered', 'offer_accepted', 'offer_rejected',
    'group_joined', 'group_closed', 'settlement_ready',
    'shipment_booked', 'shipment_status', 'shipment_delivered',
    'dispute_filed', 'dispute_status', 'dispute_resolved',
    'verification_submitted', 'verification_approved', 'verification_rejected',
    'price_alert'
  ));
