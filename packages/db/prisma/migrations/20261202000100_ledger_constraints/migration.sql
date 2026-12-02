-- Ledger & integrity constraints Prisma cannot express (docs/DATABASE_SCHEMA.md §3, ADR-0003, ADR-0007).
-- Hand-written: keep in sync with schema.prisma when touching these tables.

-- ── 1. Append-only tables ────────────────────────────────────────────────────────────
CREATE FUNCTION forbid_mutation() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION '% is append-only: % is not allowed', TG_TABLE_NAME, TG_OP
    USING ERRCODE = 'restrict_violation';
END;
$$;

CREATE TRIGGER wallet_entries_append_only
  BEFORE UPDATE OR DELETE ON "wallet_entries"
  FOR EACH ROW EXECUTE FUNCTION forbid_mutation();
CREATE TRIGGER wallet_entries_no_truncate
  BEFORE TRUNCATE ON "wallet_entries"
  FOR EACH STATEMENT EXECUTE FUNCTION forbid_mutation();

CREATE TRIGGER wallet_transactions_append_only
  BEFORE UPDATE OR DELETE ON "wallet_transactions"
  FOR EACH ROW EXECUTE FUNCTION forbid_mutation();
CREATE TRIGGER wallet_transactions_no_truncate
  BEFORE TRUNCATE ON "wallet_transactions"
  FOR EACH STATEMENT EXECUTE FUNCTION forbid_mutation();

CREATE TRIGGER admin_audit_logs_append_only
  BEFORE UPDATE OR DELETE ON "admin_audit_logs"
  FOR EACH ROW EXECUTE FUNCTION forbid_mutation();
CREATE TRIGGER admin_audit_logs_no_truncate
  BEFORE TRUNCATE ON "admin_audit_logs"
  FOR EACH STATEMENT EXECUTE FUNCTION forbid_mutation();

-- ── 2. Double-entry balance, checked at COMMIT ───────────────────────────────────────
-- Every wallet_transaction must have >= 2 entries and Σ DEBIT = Σ CREDIT.
-- Fires both for new transactions (catches "no entries") and for new entries.
CREATE FUNCTION assert_wallet_transaction_balanced(txn_id uuid) RETURNS void
LANGUAGE plpgsql AS $$
DECLARE
  n_entries  bigint;
  sum_debit  numeric;
  sum_credit numeric;
BEGIN
  SELECT count(*),
         coalesce(sum(amount) FILTER (WHERE direction = 'DEBIT'), 0),
         coalesce(sum(amount) FILTER (WHERE direction = 'CREDIT'), 0)
    INTO n_entries, sum_debit, sum_credit
    FROM "wallet_entries"
   WHERE transaction_id = txn_id;

  IF n_entries < 2 THEN
    RAISE EXCEPTION 'wallet_transaction % must have at least 2 entries (has %)', txn_id, n_entries
      USING ERRCODE = 'check_violation';
  END IF;
  IF sum_debit <> sum_credit THEN
    RAISE EXCEPTION 'wallet_transaction % is unbalanced: debit % <> credit %', txn_id, sum_debit, sum_credit
      USING ERRCODE = 'check_violation';
  END IF;
END;
$$;

CREATE FUNCTION wallet_entries_check_balance() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  PERFORM assert_wallet_transaction_balanced(NEW.transaction_id);
  RETURN NULL;
END;
$$;

CREATE FUNCTION wallet_transactions_check_balance() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  PERFORM assert_wallet_transaction_balanced(NEW.id);
  RETURN NULL;
END;
$$;

CREATE CONSTRAINT TRIGGER wallet_entries_balanced
  AFTER INSERT ON "wallet_entries"
  DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW EXECUTE FUNCTION wallet_entries_check_balance();

CREATE CONSTRAINT TRIGGER wallet_transactions_balanced
  AFTER INSERT ON "wallet_transactions"
  DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW EXECUTE FUNCTION wallet_transactions_check_balance();

-- ── 3. Positive integer money amounts ────────────────────────────────────────────────
ALTER TABLE "wallet_entries"
  ADD CONSTRAINT wallet_entries_amount_positive CHECK (amount > 0);
ALTER TABLE "wallet_holds"
  ADD CONSTRAINT wallet_holds_amount_positive CHECK (amount > 0);
ALTER TABLE "topup_packages"
  ADD CONSTRAINT topup_packages_amounts_valid
  CHECK (xtr_amount > 0 AND credits_amount > 0 AND bonus_credits >= 0);
ALTER TABLE "payment_orders"
  ADD CONSTRAINT payment_orders_amounts_positive CHECK (xtr_amount > 0 AND credits_amount > 0);
ALTER TABLE "generation_quotes"
  ADD CONSTRAINT generation_quotes_price_positive
  CHECK (price_credits > 0 AND provider_cost_estimate_usd_micros >= 0);
ALTER TABLE "generation_requests"
  ADD CONSTRAINT generation_requests_credits_valid
  CHECK (reserved_credits >= 0 AND captured_credits >= 0 AND captured_credits <= reserved_credits);
ALTER TABLE "refunds"
  ADD CONSTRAINT refunds_target_present
  CHECK (payment_order_id IS NOT NULL OR generation_id IS NOT NULL);
ALTER TABLE "refunds"
  ADD CONSTRAINT refunds_amounts_positive
  CHECK ((xtr_amount IS NULL OR xtr_amount > 0) AND (credits_amount IS NULL OR credits_amount > 0));

-- ── 4. Wallet account kind consistency; user balances never negative ─────────────────
ALTER TABLE "wallet_accounts"
  ADD CONSTRAINT wallet_accounts_kind_consistent CHECK (
    (kind = 'USER' AND user_id IS NOT NULL AND system_code IS NULL
       AND cached_available >= 0 AND cached_reserved >= 0)
    OR (kind = 'SYSTEM' AND user_id IS NULL AND system_code IS NOT NULL)
  );

-- ── 5. Hold status ⇔ timestamps ──────────────────────────────────────────────────────
ALTER TABLE "wallet_holds"
  ADD CONSTRAINT wallet_holds_status_consistent CHECK (
    (status = 'ACTIVE'   AND captured_at IS NULL     AND released_at IS NULL)
    OR (status = 'CAPTURED' AND captured_at IS NOT NULL AND released_at IS NULL)
    OR (status = 'RELEASED' AND released_at IS NOT NULL AND captured_at IS NULL)
  );

-- ── 6. At most one active pricing version per model ──────────────────────────────────
CREATE UNIQUE INDEX model_pricing_versions_one_active_per_model
  ON "model_pricing_versions" (model_id) WHERE active;

-- ── 7. System ledger accounts (the ledger cannot work without them) ──────────────────
INSERT INTO "wallet_accounts" (kind, system_code, updated_at) VALUES
  ('SYSTEM', 'STARS_FUNDING',      CURRENT_TIMESTAMP),
  ('SYSTEM', 'GENERATION_REVENUE', CURRENT_TIMESTAMP),
  ('SYSTEM', 'PROMO',              CURRENT_TIMESTAMP),
  ('SYSTEM', 'ADJUSTMENT',         CURRENT_TIMESTAMP);
