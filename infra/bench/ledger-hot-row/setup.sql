-- Подготовка данных для замера (ADR-0008). Запускать на ОТДЕЛЬНОЙ БД с применёнными миграциями.
-- 300 пользователей с USER-счетами и таблица-индекс для случайного выбора счёта.
CREATE TABLE IF NOT EXISTS bench_accounts (n int PRIMARY KEY, id uuid);
TRUNCATE bench_accounts;

INSERT INTO users (id, updated_at) SELECT gen_random_uuid(), now() FROM generate_series(1, 300);

INSERT INTO wallet_accounts (kind, user_id, updated_at)
  SELECT 'USER', u.id, now() FROM users u
  WHERE NOT EXISTS (SELECT 1 FROM wallet_accounts a WHERE a.user_id = u.id)
  LIMIT 300;

INSERT INTO bench_accounts
  SELECT row_number() OVER (), id FROM wallet_accounts WHERE kind = 'USER' LIMIT 300;
