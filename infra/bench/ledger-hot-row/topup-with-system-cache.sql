\set n random(1,300)
SELECT id AS acc FROM bench_accounts WHERE n = :n \gset
SELECT id AS sys FROM wallet_accounts WHERE system_code='GENERATION_REVENUE' \gset
\set tx random(1,1000000000)
BEGIN;
SELECT 1 FROM wallet_accounts WHERE id = ':acc' FOR UPDATE;
INSERT INTO wallet_transactions (id,type,idempotency_key) VALUES (gen_random_uuid(),'TOPUP', 'b-' || :tx || '-' || clock_timestamp()::text || random()::text) RETURNING id AS txid \gset
INSERT INTO wallet_entries (transaction_id,account_id,bucket,direction,amount) VALUES (':txid', ':acc','AVAILABLE','CREDIT',1),(':txid', ':sys','AVAILABLE','DEBIT',1);
UPDATE wallet_accounts SET cached_available = cached_available + 1, version = version + 1 WHERE id = ':acc';
UPDATE wallet_accounts SET cached_available = cached_available - 1, version = version + 1 WHERE id = ':sys';
COMMIT;
