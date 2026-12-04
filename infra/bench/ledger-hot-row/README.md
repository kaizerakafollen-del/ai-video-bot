# Замер «горячей строки» системного счёта (ADR-0008)

Сравнивает два варианта проводки пополнения на реальном Postgres:

- `topup-with-system-cache.sql` — обновляет `cached_*` и пользовательского, и системного счёта
  (`GENERATION_REVENUE`);
- `topup-no-system-cache.sql` — `cached_*` обновляется только у пользовательского счёта.

```bash
createdb avp_bench
DATABASE_URL=postgresql://USER:PASS@localhost:5432/avp_bench pnpm db:migrate:deploy
psql avp_bench -f infra/bench/ledger-hot-row/setup.sql
for v in topup-with-system-cache topup-no-system-cache; do
  for c in 8 32 64; do
    pgbench -n -f infra/bench/ledger-hot-row/$v.sql -c $c -j 2 -T 8 avp_bench | grep -E 'tps|latency average'
  done
done
```

Тестовые данные в БД остаются (ledger append-only): используйте одноразовую базу и удалите её после замера.
Результаты на 2 vCPU, Postgres 16, 2026-12-03 — в [ADR-0008](../../../docs/adr/0008-system-account-hot-rows.md).
