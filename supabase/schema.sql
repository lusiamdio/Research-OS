-- SILACIA Research OS — Authoritative PostgreSQL / Supabase Schema
-- Run this in the Supabase SQL Editor for a fresh project.
-- For an existing deployment, run supabase/migrations/20261218_security_hardening.sql instead.
--
-- All tables enable Row Level Security with no anon/authenticated policies (default deny).
-- The Node.js backend accesses Supabase exclusively with the server-side service_role key.

CREATE TABLE IF NOT EXISTS public.users (
  id TEXT PRIMARY KEY,
  email TEXT UNIQUE NOT NULL,
  full_name TEXT NOT NULL,
  country TEXT NOT NULL,
  organisation TEXT NOT NULL,
  role TEXT NOT NULL,
  access_tier TEXT NOT NULL,
  interests JSONB NOT NULL DEFAULT '[]'::jsonb,
  orcid_id TEXT,
  orcid_verified_name TEXT,
  mfa_enabled BOOLEAN NOT NULL DEFAULT false,
  onboarding_completed BOOLEAN NOT NULL DEFAULT false,
  sso_provider TEXT,
  ory_identity_id TEXT,
  token_version INTEGER NOT NULL DEFAULT 1,
  token_balance BIGINT NOT NULL DEFAULT 0 CHECK (token_balance >= 0),
  welcome_bonus_granted BOOLEAN NOT NULL DEFAULT false,
  password_salt TEXT,
  password_hash TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  last_login_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_users_ory_identity_id
  ON public.users (ory_identity_id)
  WHERE ory_identity_id IS NOT NULL;

CREATE UNIQUE INDEX IF NOT EXISTS idx_users_orcid_id
  ON public.users (upper(orcid_id))
  WHERE orcid_id IS NOT NULL;

CREATE TABLE IF NOT EXISTS public.token_transactions (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES public.users (id) ON DELETE CASCADE,
  kind TEXT NOT NULL CHECK (kind IN ('welcome_grant', 'purchase', 'research_spend', 'admin_adjustment')),
  tokens_delta BIGINT NOT NULL,
  balance_after BIGINT NOT NULL,
  amount_usd_cents BIGINT,
  reference_id TEXT,
  description TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_token_tx_user
  ON public.token_transactions (user_id, created_at DESC);

CREATE TABLE IF NOT EXISTS public.token_reservations (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES public.users (id) ON DELETE CASCADE,
  amount BIGINT NOT NULL CHECK (amount >= 0),
  kind TEXT NOT NULL,
  reference_id TEXT,
  expires_at TIMESTAMPTZ NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_token_reservations_user
  ON public.token_reservations (user_id, expires_at);

CREATE TABLE IF NOT EXISTS public.stripe_checkout_orders (
  stripe_session_id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES public.users (id) ON DELETE CASCADE,
  millions INTEGER NOT NULL,
  tokens_amount BIGINT NOT NULL,
  amount_usd_cents BIGINT NOT NULL,
  currency TEXT NOT NULL DEFAULT 'usd',
  status TEXT NOT NULL DEFAULT 'pending',
  payment_intent_id TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  fulfilled_at TIMESTAMPTZ
);

CREATE INDEX IF NOT EXISTS idx_stripe_orders_user
  ON public.stripe_checkout_orders (user_id, created_at DESC);

CREATE TABLE IF NOT EXISTS public.revoked_tokens (
  jti TEXT PRIMARY KEY,
  revoked_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.auth_challenges (
  id TEXT PRIMARY KEY,
  kind TEXT NOT NULL CHECK (kind IN ('mfa', 'reset', 'email_verify')),
  user_ref TEXT NOT NULL,
  secret_code TEXT NOT NULL,
  expires_at TIMESTAMPTZ NOT NULL,
  attempts INTEGER NOT NULL DEFAULT 0
);

CREATE INDEX IF NOT EXISTS idx_auth_challenges_user_ref
  ON public.auth_challenges (lower(user_ref));

CREATE TABLE IF NOT EXISTS public.oauth_states (
  state TEXT PRIMARY KEY,
  provider TEXT NOT NULL CHECK (provider IN ('orcid', 'ory')),
  mode TEXT NOT NULL DEFAULT 'login' CHECK (mode IN ('login', 'link')),
  user_id TEXT REFERENCES public.users (id) ON DELETE CASCADE,
  nonce_hash TEXT NOT NULL,
  code_verifier TEXT,
  redirect_uri TEXT NOT NULL,
  expires_at TIMESTAMPTZ NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_oauth_states_expires
  ON public.oauth_states (expires_at);

CREATE TABLE IF NOT EXISTS public.rate_limits (
  bucket_key TEXT PRIMARY KEY,
  count INTEGER NOT NULL,
  reset_at TIMESTAMPTZ NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_rate_limits_reset
  ON public.rate_limits (reset_at);

CREATE TABLE IF NOT EXISTS public.admin_policy (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  require_institutional_mfa BOOLEAN NOT NULL DEFAULT false,
  allow_self_registration BOOLEAN NOT NULL DEFAULT true,
  enforce_orcid_for_publish BOOLEAN NOT NULL DEFAULT false,
  default_data_residency TEXT NOT NULL DEFAULT 'Single-region (configured in Supabase & Cloud Run)',
  admin_claimed BOOLEAN NOT NULL DEFAULT false,
  claimed_admin_email TEXT
);

CREATE TABLE IF NOT EXISTS public.dossiers (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES public.users (id) ON DELETE CASCADE,
  question TEXT NOT NULL,
  methodology TEXT NOT NULL,
  status TEXT NOT NULL,
  data_json JSONB NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_dossiers_user
  ON public.dossiers (user_id, created_at DESC);

CREATE TABLE IF NOT EXISTS public.library_documents (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES public.users (id) ON DELETE CASCADE,
  title TEXT NOT NULL,
  collection TEXT NOT NULL,
  data_json JSONB NOT NULL,
  uploaded_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_docs_user
  ON public.library_documents (user_id, uploaded_at DESC);

CREATE TABLE IF NOT EXISTS public.datasets (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES public.users (id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  data_json JSONB NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_datasets_user
  ON public.datasets (user_id, created_at DESC);

CREATE TABLE IF NOT EXISTS public.institution_directories (
  domain TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  country TEXT NOT NULL,
  protocol TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Seed singleton governance policy (MFA off for institutional tier until email delivery is verified)
INSERT INTO public.admin_policy (
  id,
  require_institutional_mfa,
  allow_self_registration,
  enforce_orcid_for_publish,
  default_data_residency,
  admin_claimed,
  claimed_admin_email
) VALUES (
  1,
  false,
  true,
  false,
  'Single-region (configured in Supabase & Cloud Run)',
  false,
  NULL
) ON CONFLICT (id) DO NOTHING;

-- Seed default partner institutional directories
INSERT INTO public.institution_directories (domain, name, country, protocol) VALUES
  ('uct.ac.za', 'University of Cape Town', 'South Africa', 'SAML 2.0'),
  ('uonbi.ac.ke', 'University of Nairobi', 'Kenya', 'OIDC'),
  ('ug.edu.gh', 'University of Ghana', 'Ghana', 'SAML 2.0'),
  ('cu.edu.eg', 'Cairo University', 'Egypt', 'OIDC'),
  ('uneca.org', 'UN Economic Commission for Africa', 'Ethiopia', 'SAML 2.0'),
  ('aau.org', 'Association of African Universities', 'Ghana', 'OIDC')
ON CONFLICT (domain) DO NOTHING;

-- Lock down all tables to service_role only (default-deny RLS for anon & authenticated)
ALTER TABLE public.users ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.token_transactions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.token_reservations ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.stripe_checkout_orders ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.revoked_tokens ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.auth_challenges ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.oauth_states ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.rate_limits ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.admin_policy ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.dossiers ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.library_documents ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.datasets ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.institution_directories ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON public.users,
  public.token_transactions,
  public.token_reservations,
  public.stripe_checkout_orders,
  public.revoked_tokens,
  public.auth_challenges,
  public.oauth_states,
  public.rate_limits,
  public.admin_policy,
  public.dossiers,
  public.library_documents,
  public.datasets,
  public.institution_directories
FROM PUBLIC, anon, authenticated;

GRANT ALL ON public.users,
  public.token_transactions,
  public.token_reservations,
  public.stripe_checkout_orders,
  public.revoked_tokens,
  public.auth_challenges,
  public.oauth_states,
  public.rate_limits,
  public.admin_policy,
  public.dossiers,
  public.library_documents,
  public.datasets,
  public.institution_directories
TO service_role;

-- --- Atomic Stored Procedures (service_role only) ---

DROP FUNCTION IF EXISTS public.charge_research_tokens(TEXT, BIGINT, TEXT, TEXT);
CREATE OR REPLACE FUNCTION public.charge_research_tokens(
  p_user_id TEXT,
  p_cost BIGINT,
  p_reference_id TEXT,
  p_description TEXT
)
RETURNS TABLE(
  exempt BOOLEAN,
  token_cost BIGINT,
  token_balance BIGINT,
  transaction_id TEXT,
  insufficient BOOLEAN
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_tier TEXT;
  v_balance BIGINT;
  v_cost BIGINT;
  v_next BIGINT;
  v_tx_id TEXT;
BEGIN
  IF p_cost IS NULL OR p_cost < 1 OR p_cost > 10000 THEN
    RAISE EXCEPTION 'Invalid token charge amount.';
  END IF;
  v_cost := p_cost;

  SELECT u.access_tier, u.token_balance
    INTO v_tier, v_balance
    FROM public.users u
   WHERE u.id = p_user_id
     FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Account not found.';
  END IF;

  IF v_tier = 'administrator' THEN
    RETURN QUERY SELECT true, 0::BIGINT, 0::BIGINT, NULL::TEXT, false;
    RETURN;
  END IF;

  IF v_balance < v_cost THEN
    RETURN QUERY SELECT false, 0::BIGINT, v_balance, NULL::TEXT, true;
    RETURN;
  END IF;

  v_next := v_balance - v_cost;
  v_tx_id := 'tok_spend_' || replace(gen_random_uuid()::text, '-', '');

  UPDATE public.users
     SET token_balance = v_next
   WHERE id = p_user_id;

  INSERT INTO public.token_transactions (
    id, user_id, kind, tokens_delta, balance_after,
    amount_usd_cents, reference_id, description, created_at
  ) VALUES (
    v_tx_id, p_user_id, 'research_spend', -v_cost, v_next,
    NULL, p_reference_id, left(coalesce(p_description, 'Token charge'), 240), now()
  );

  RETURN QUERY SELECT false, v_cost, v_next, v_tx_id, false;
END;
$$;

DROP FUNCTION IF EXISTS public.reserve_research_tokens(TEXT, TEXT, BIGINT, TEXT, TEXT, INTEGER, INTEGER);
CREATE OR REPLACE FUNCTION public.reserve_research_tokens(
  p_reservation_id TEXT,
  p_user_id TEXT,
  p_amount BIGINT,
  p_kind TEXT,
  p_reference_id TEXT,
  p_max_concurrent INTEGER,
  p_ttl_seconds INTEGER
)
RETURNS TABLE(
  ok BOOLEAN,
  exempt BOOLEAN,
  reason TEXT,
  token_balance BIGINT,
  active_count INTEGER
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_tier TEXT;
  v_balance BIGINT;
  v_refund BIGINT;
  v_active INTEGER;
  v_hold BIGINT;
  v_ttl INTEGER;
  v_max INTEGER;
BEGIN
  IF p_amount IS NULL OR p_amount < 0 OR p_amount > 10000 THEN
    RAISE EXCEPTION 'Invalid reservation amount.';
  END IF;
  v_ttl := greatest(30, least(coalesce(p_ttl_seconds, 900), 3600));
  v_max := greatest(1, least(coalesce(p_max_concurrent, 2), 20));

  SELECT u.access_tier, u.token_balance
    INTO v_tier, v_balance
    FROM public.users u
   WHERE u.id = p_user_id
     FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Account not found.';
  END IF;

  -- Refund any expired reservations belonging to this user
  WITH expired AS (
    DELETE FROM public.token_reservations
     WHERE user_id = p_user_id
       AND expires_at <= now()
     RETURNING amount
  )
  SELECT coalesce(sum(amount), 0)::BIGINT INTO v_refund FROM expired;

  IF v_refund > 0 AND v_tier <> 'administrator' THEN
    v_balance := v_balance + v_refund;
    UPDATE public.users SET token_balance = v_balance WHERE id = p_user_id;
  END IF;

  SELECT count(*)::INTEGER
    INTO v_active
    FROM public.token_reservations
   WHERE user_id = p_user_id
     AND kind = p_kind
     AND expires_at > now();

  IF v_active >= v_max THEN
    RETURN QUERY SELECT false, (v_tier = 'administrator'), 'CONCURRENT_LIMIT'::TEXT,
      CASE WHEN v_tier = 'administrator' THEN 0::BIGINT ELSE v_balance END,
      v_active;
    RETURN;
  END IF;

  IF v_tier = 'administrator' THEN
    v_hold := 0;
  ELSE
    v_hold := p_amount;
    IF v_balance < v_hold THEN
      RETURN QUERY SELECT false, false, 'INSUFFICIENT_TOKENS'::TEXT, v_balance, v_active;
      RETURN;
    END IF;
    IF v_hold > 0 THEN
      v_balance := v_balance - v_hold;
      UPDATE public.users SET token_balance = v_balance WHERE id = p_user_id;
    END IF;
  END IF;

  INSERT INTO public.token_reservations (
    id, user_id, amount, kind, reference_id, expires_at, created_at
  ) VALUES (
    p_reservation_id, p_user_id, v_hold, p_kind, p_reference_id,
    now() + make_interval(secs => v_ttl), now()
  );

  RETURN QUERY SELECT true, (v_tier = 'administrator'), NULL::TEXT,
    CASE WHEN v_tier = 'administrator' THEN 0::BIGINT ELSE v_balance END,
    v_active + 1;
END;
$$;

DROP FUNCTION IF EXISTS public.settle_research_tokens(TEXT, BIGINT, TEXT, TEXT);
CREATE OR REPLACE FUNCTION public.settle_research_tokens(
  p_reservation_id TEXT,
  p_actual_cost BIGINT,
  p_reference_id TEXT,
  p_description TEXT
)
RETURNS TABLE(
  settled BOOLEAN,
  exempt BOOLEAN,
  token_cost BIGINT,
  token_balance BIGINT,
  transaction_id TEXT
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_res public.token_reservations%ROWTYPE;
  v_tier TEXT;
  v_balance BIGINT;
  v_cost BIGINT;
  v_refund BIGINT;
  v_tx_id TEXT;
BEGIN
  DELETE FROM public.token_reservations
   WHERE id = p_reservation_id
   RETURNING * INTO v_res;

  IF NOT FOUND THEN
    RETURN QUERY SELECT false, false, 0::BIGINT, 0::BIGINT, NULL::TEXT;
    RETURN;
  END IF;

  SELECT u.access_tier, u.token_balance
    INTO v_tier, v_balance
    FROM public.users u
   WHERE u.id = v_res.user_id
     FOR UPDATE;

  IF NOT FOUND THEN
    RETURN QUERY SELECT true, false, 0::BIGINT, 0::BIGINT, NULL::TEXT;
    RETURN;
  END IF;

  IF v_tier = 'administrator' THEN
    RETURN QUERY SELECT true, true, 0::BIGINT, 0::BIGINT, NULL::TEXT;
    RETURN;
  END IF;

  v_cost := greatest(0, least(v_res.amount, coalesce(p_actual_cost, 0)));
  v_refund := v_res.amount - v_cost;
  IF v_refund > 0 THEN
    v_balance := v_balance + v_refund;
    UPDATE public.users SET token_balance = v_balance WHERE id = v_res.user_id;
  END IF;

  v_tx_id := NULL;
  IF v_cost > 0 THEN
    v_tx_id := 'tok_spend_' || replace(gen_random_uuid()::text, '-', '');
    INSERT INTO public.token_transactions (
      id, user_id, kind, tokens_delta, balance_after,
      amount_usd_cents, reference_id, description, created_at
    ) VALUES (
      v_tx_id,
      v_res.user_id,
      'research_spend',
      -v_cost,
      v_balance,
      NULL,
      coalesce(p_reference_id, v_res.reference_id),
      left(coalesce(p_description, 'Token charge'), 240),
      now()
    );
  END IF;

  RETURN QUERY SELECT true, false, v_cost, v_balance, v_tx_id;
END;
$$;

DROP FUNCTION IF EXISTS public.fulfill_stripe_checkout_order(TEXT, TEXT, TEXT, BIGINT, TEXT);
CREATE OR REPLACE FUNCTION public.fulfill_stripe_checkout_order(
  p_stripe_session_id TEXT,
  p_user_id TEXT,
  p_payment_intent_id TEXT,
  p_amount_total_cents BIGINT,
  p_currency TEXT
)
RETURNS TABLE(
  already_fulfilled BOOLEAN,
  token_balance BIGINT,
  transaction_id TEXT
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_order public.stripe_checkout_orders%ROWTYPE;
  v_balance BIGINT;
  v_next BIGINT;
  v_tx_id TEXT;
BEGIN
  v_tx_id := 'tok_stripe_' || p_stripe_session_id;

  SELECT *
    INTO v_order
    FROM public.stripe_checkout_orders
   WHERE stripe_session_id = p_stripe_session_id
     FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Checkout session not found.';
  END IF;

  IF v_order.user_id <> p_user_id THEN
    RAISE EXCEPTION 'Checkout session does not match account.';
  END IF;

  SELECT u.token_balance
    INTO v_balance
    FROM public.users u
   WHERE u.id = v_order.user_id
     FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Account not found.';
  END IF;

  IF v_order.status = 'fulfilled' THEN
    RETURN QUERY SELECT true, v_balance, v_tx_id;
    RETURN;
  END IF;

  IF lower(coalesce(p_currency, '')) <> lower(v_order.currency)
     OR p_amount_total_cents <> v_order.amount_usd_cents THEN
    RAISE EXCEPTION 'Verified Stripe payment amount or currency did not match order.';
  END IF;

  IF v_order.status <> 'pending' THEN
    RAISE EXCEPTION 'Checkout order is already %.', v_order.status;
  END IF;

  IF v_balance > 9007199254740991 - v_order.tokens_amount THEN
    RAISE EXCEPTION 'Crediting tokens would exceed wallet limit.';
  END IF;

  v_next := v_balance + v_order.tokens_amount;

  UPDATE public.users
     SET token_balance = v_next
   WHERE id = v_order.user_id;

  INSERT INTO public.token_transactions (
    id, user_id, kind, tokens_delta, balance_after,
    amount_usd_cents, reference_id, description, created_at
  ) VALUES (
    v_tx_id,
    v_order.user_id,
    'purchase',
    v_order.tokens_amount,
    v_next,
    v_order.amount_usd_cents,
    coalesce(p_payment_intent_id, v_order.stripe_session_id),
    format('Purchased %sM tokens via Stripe ($%s USD)', v_order.millions, to_char(v_order.amount_usd_cents / 100.0, 'FM999999990.00')),
    now()
  );

  UPDATE public.stripe_checkout_orders
     SET status = 'fulfilled',
         payment_intent_id = p_payment_intent_id,
         fulfilled_at = now()
   WHERE stripe_session_id = v_order.stripe_session_id
     AND status = 'pending';

  RETURN QUERY SELECT false, v_next, v_tx_id;
END;
$$;

DROP FUNCTION IF EXISTS public.check_rate_limit(TEXT, INTEGER, BIGINT);
CREATE OR REPLACE FUNCTION public.check_rate_limit(
  p_bucket_key TEXT,
  p_limit INTEGER,
  p_window_ms BIGINT
)
RETURNS TABLE(
  allowed BOOLEAN,
  retry_after_sec INTEGER
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_now TIMESTAMPTZ := now();
  v_window INTERVAL := make_interval(secs => greatest(1, ceil(p_window_ms / 1000.0))::INTEGER);
  v_count INTEGER;
  v_reset TIMESTAMPTZ;
BEGIN
  IF random() < 0.01 THEN
    DELETE FROM public.rate_limits WHERE reset_at <= v_now;
  END IF;

  INSERT INTO public.rate_limits AS rl (bucket_key, count, reset_at)
  VALUES (p_bucket_key, 1, v_now + v_window)
  ON CONFLICT (bucket_key) DO UPDATE
    SET count = CASE WHEN rl.reset_at <= v_now THEN 1 ELSE rl.count + 1 END,
        reset_at = CASE WHEN rl.reset_at <= v_now THEN v_now + v_window ELSE rl.reset_at END
  RETURNING rl.count, rl.reset_at INTO v_count, v_reset;

  IF v_count > p_limit THEN
    RETURN QUERY SELECT false, greatest(1, ceil(extract(epoch FROM (v_reset - v_now)))::INTEGER);
  ELSE
    RETURN QUERY SELECT true, 0;
  END IF;
END;
$$;

DROP FUNCTION IF EXISTS public.get_workspace_usage(TEXT, TEXT, TEXT);
CREATE OR REPLACE FUNCTION public.get_workspace_usage(
  p_user_id TEXT,
  p_exclude_kind TEXT,
  p_exclude_id TEXT
)
RETURNS TABLE(
  dossier_count INTEGER,
  document_count INTEGER,
  dataset_count INTEGER,
  total_bytes BIGINT,
  exists_for_user BOOLEAN
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_dossiers INTEGER;
  v_docs INTEGER;
  v_datasets INTEGER;
  v_bytes BIGINT;
  v_exists BOOLEAN := false;
BEGIN
  SELECT count(*)::INTEGER, coalesce(sum(octet_length(data_json::text)), 0)::BIGINT
    INTO v_dossiers, v_bytes
    FROM public.dossiers
   WHERE user_id = p_user_id
     AND NOT (p_exclude_kind = 'dossier' AND id = p_exclude_id);

  SELECT count(*)::INTEGER, v_bytes + coalesce(sum(octet_length(data_json::text)), 0)::BIGINT
    INTO v_docs, v_bytes
    FROM public.library_documents
   WHERE user_id = p_user_id
     AND NOT (p_exclude_kind = 'document' AND id = p_exclude_id);

  SELECT count(*)::INTEGER, v_bytes + coalesce(sum(octet_length(data_json::text)), 0)::BIGINT
    INTO v_datasets, v_bytes
    FROM public.datasets
   WHERE user_id = p_user_id
     AND NOT (p_exclude_kind = 'dataset' AND id = p_exclude_id);

  IF p_exclude_kind = 'dossier' AND p_exclude_id IS NOT NULL THEN
    SELECT EXISTS(SELECT 1 FROM public.dossiers WHERE id = p_exclude_id AND user_id = p_user_id) INTO v_exists;
  ELSIF p_exclude_kind = 'document' AND p_exclude_id IS NOT NULL THEN
    SELECT EXISTS(SELECT 1 FROM public.library_documents WHERE id = p_exclude_id AND user_id = p_user_id) INTO v_exists;
  ELSIF p_exclude_kind = 'dataset' AND p_exclude_id IS NOT NULL THEN
    SELECT EXISTS(SELECT 1 FROM public.datasets WHERE id = p_exclude_id AND user_id = p_user_id) INTO v_exists;
  END IF;

  RETURN QUERY SELECT v_dossiers, v_docs, v_datasets, v_bytes, v_exists;
END;
$$;

DROP FUNCTION IF EXISTS public.delete_user_account_tx(TEXT);
CREATE OR REPLACE FUNCTION public.delete_user_account_tx(
  p_user_id TEXT
)
RETURNS BOOLEAN
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_email TEXT;
BEGIN
  SELECT email INTO v_email FROM public.users WHERE id = p_user_id FOR UPDATE;
  IF NOT FOUND THEN
    RETURN false;
  END IF;

  DELETE FROM public.token_reservations WHERE user_id = p_user_id;
  DELETE FROM public.oauth_states WHERE user_id = p_user_id;
  DELETE FROM public.rate_limits WHERE right(bucket_key, length(p_user_id) + 1) = ':' || p_user_id;
  DELETE FROM public.auth_challenges
   WHERE user_ref = p_user_id
      OR lower(user_ref) = lower(v_email);
  DELETE FROM public.token_transactions WHERE user_id = p_user_id;
  DELETE FROM public.stripe_checkout_orders WHERE user_id = p_user_id;
  DELETE FROM public.dossiers WHERE user_id = p_user_id;
  DELETE FROM public.library_documents WHERE user_id = p_user_id;
  DELETE FROM public.datasets WHERE user_id = p_user_id;
  DELETE FROM public.users WHERE id = p_user_id;

  RETURN true;
END;
$$;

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

REVOKE ALL ON FUNCTION public.charge_research_tokens(TEXT, BIGINT, TEXT, TEXT) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.reserve_research_tokens(TEXT, TEXT, BIGINT, TEXT, TEXT, INTEGER, INTEGER) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.settle_research_tokens(TEXT, BIGINT, TEXT, TEXT) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.fulfill_stripe_checkout_order(TEXT, TEXT, TEXT, BIGINT, TEXT) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.claim_welcome_bonus(TEXT, BIGINT) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.check_rate_limit(TEXT, INTEGER, BIGINT) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.get_workspace_usage(TEXT, TEXT, TEXT) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.delete_user_account_tx(TEXT) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.silacia_schema_check() FROM PUBLIC, anon, authenticated;

GRANT EXECUTE ON FUNCTION public.charge_research_tokens(TEXT, BIGINT, TEXT, TEXT) TO service_role;
GRANT EXECUTE ON FUNCTION public.reserve_research_tokens(TEXT, TEXT, BIGINT, TEXT, TEXT, INTEGER, INTEGER) TO service_role;
GRANT EXECUTE ON FUNCTION public.settle_research_tokens(TEXT, BIGINT, TEXT, TEXT) TO service_role;
GRANT EXECUTE ON FUNCTION public.fulfill_stripe_checkout_order(TEXT, TEXT, TEXT, BIGINT, TEXT) TO service_role;
GRANT EXECUTE ON FUNCTION public.claim_welcome_bonus(TEXT, BIGINT) TO service_role;
GRANT EXECUTE ON FUNCTION public.check_rate_limit(TEXT, INTEGER, BIGINT) TO service_role;
GRANT EXECUTE ON FUNCTION public.get_workspace_usage(TEXT, TEXT, TEXT) TO service_role;
GRANT EXECUTE ON FUNCTION public.delete_user_account_tx(TEXT) TO service_role;
GRANT EXECUTE ON FUNCTION public.silacia_schema_check() TO service_role;

-- First administrator bootstrap (run AFTER registering normally AND verifying Resend email delivery,
-- because administrator password sign-in requires email MFA):
--
-- UPDATE public.users
--    SET access_tier = 'administrator',
--        role = 'Institutional administrator',
--        mfa_enabled = true
--  WHERE lower(email) = lower('admin@example.org');
