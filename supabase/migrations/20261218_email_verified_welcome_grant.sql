-- SILACIA Research OS — Email-Verified Welcome Grant Migration (idempotent)
-- Run this in the Supabase SQL Editor after 20261218_security_hardening.sql.

DO $$
DECLARE
  v_con RECORD;
BEGIN
  FOR v_con IN
    SELECT c.conname
      FROM pg_constraint c
      JOIN pg_class t ON t.oid = c.conrelid
      JOIN pg_namespace n ON n.oid = t.relnamespace
     WHERE n.nspname = 'public'
       AND t.relname = 'auth_challenges'
       AND c.contype = 'c'
       AND pg_get_constraintdef(c.oid) ILIKE '%kind%'
  LOOP
    EXECUTE format('ALTER TABLE public.auth_challenges DROP CONSTRAINT %I', v_con.conname);
  END LOOP;
END $$;

ALTER TABLE public.auth_challenges
  ADD CONSTRAINT auth_challenges_kind_check
  CHECK (kind IN ('mfa', 'reset', 'email_verify'));

DROP FUNCTION IF EXISTS public.claim_welcome_bonus(TEXT, BIGINT);
CREATE OR REPLACE FUNCTION public.claim_welcome_bonus(
  p_user_id TEXT,
  p_amount BIGINT
)
RETURNS TABLE(
  granted BOOLEAN,
  token_balance BIGINT,
  reason TEXT
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_tier TEXT;
  v_balance BIGINT;
  v_granted BOOLEAN;
  v_amount BIGINT := greatest(1, least(1000000, coalesce(p_amount, 0)));
BEGIN
  SELECT u.access_tier, u.token_balance, u.welcome_bonus_granted
    INTO v_tier, v_balance, v_granted
    FROM public.users u
   WHERE u.id = p_user_id
     FOR UPDATE;

  IF NOT FOUND THEN
    RETURN QUERY SELECT false, 0::BIGINT, 'NOT_FOUND'::TEXT;
    RETURN;
  END IF;

  IF v_tier = 'administrator' THEN
    RETURN QUERY SELECT false, 0::BIGINT, 'EXEMPT'::TEXT;
    RETURN;
  END IF;

  IF v_granted THEN
    RETURN QUERY SELECT false, v_balance, 'ALREADY_GRANTED'::TEXT;
    RETURN;
  END IF;

  v_balance := v_balance + v_amount;

  UPDATE public.users
     SET token_balance = v_balance,
         welcome_bonus_granted = true
   WHERE id = p_user_id;

  INSERT INTO public.token_transactions (
    id, user_id, kind, tokens_delta, balance_after,
    amount_usd_cents, reference_id, description, created_at
  ) VALUES (
    'tok_welcome_' || p_user_id,
    p_user_id,
    'welcome_grant',
    v_amount,
    v_balance,
    NULL,
    'WELCOME-100K',
    'Email-verified welcome grant (' || v_amount::TEXT || ' free tokens)',
    now()
  )
  ON CONFLICT (id) DO NOTHING;

  RETURN QUERY SELECT true, v_balance, NULL::TEXT;
END;
$$;

DROP FUNCTION IF EXISTS public.silacia_schema_check();
CREATE OR REPLACE FUNCTION public.silacia_schema_check()
RETURNS TEXT[]
LANGUAGE sql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT coalesce(array_agg(req.fn), ARRAY[]::TEXT[])
  FROM unnest(ARRAY[
    'charge_research_tokens',
    'reserve_research_tokens',
    'settle_research_tokens',
    'fulfill_stripe_checkout_order',
    'claim_welcome_bonus',
    'check_rate_limit',
    'get_workspace_usage',
    'delete_user_account_tx'
  ]) AS req(fn)
  WHERE NOT EXISTS (
    SELECT 1
      FROM pg_proc p
      JOIN pg_namespace n ON n.oid = p.pronamespace
     WHERE n.nspname = 'public'
       AND p.proname = req.fn
  );
$$;

REVOKE ALL ON FUNCTION public.claim_welcome_bonus(TEXT, BIGINT) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.silacia_schema_check() FROM PUBLIC, anon, authenticated;

GRANT EXECUTE ON FUNCTION public.claim_welcome_bonus(TEXT, BIGINT) TO service_role;
GRANT EXECUTE ON FUNCTION public.silacia_schema_check() TO service_role;
