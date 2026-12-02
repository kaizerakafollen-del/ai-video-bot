# ER_DIAGRAM

Источник истины — `packages/db/prisma/schema.prisma`. Показаны ключевые поля и связи.

```mermaid
erDiagram
  users ||--o| telegram_accounts : has
  users ||--o{ user_consents : gives
  users ||--o| wallet_accounts : owns
  users ||--o{ wallet_transactions : initiates
  users ||--o{ wallet_holds : has
  users ||--o{ payment_orders : places
  users ||--o{ assets : uploads
  users ||--o{ generation_quotes : requests
  users ||--o{ generation_requests : creates
  users ||--o{ support_tickets : opens
  users ||--o{ admin_audit_logs : "acts (admin)"

  wallet_accounts ||--o{ wallet_entries : "posted to"
  wallet_transactions ||--|{ wallet_entries : "consists of (>=2)"

  topup_packages ||--o{ payment_orders : "sold as"
  payment_orders ||--o{ payment_events : "receives"
  payment_orders ||--o{ refunds : "refunded by"

  providers ||--o{ provider_credentials : "secret refs"
  providers ||--o{ ai_models : serves
  ai_models ||--o| model_capabilities : has
  ai_models ||--o{ model_pricing_versions : "priced by"
  ai_models |o--o| model_pricing_versions : "current version"

  model_pricing_versions ||--o{ generation_quotes : prices
  ai_models ||--o{ generation_quotes : for
  generation_quotes ||--o| generation_requests : "accepted as"
  ai_models ||--o{ generation_requests : uses
  providers ||--o{ generation_requests : executes
  generation_requests ||--o| wallet_holds : "reserves"
  generation_requests ||--o{ generation_inputs : has
  assets ||--o{ generation_inputs : "used as"
  generation_requests ||--o{ provider_jobs : "attempts"
  generation_requests ||--o{ provider_usage_events : "costs"
  providers ||--o{ provider_usage_events : bills
  generation_requests ||--o{ generation_outputs : produces
  assets ||--o{ generation_outputs : "stored as"
  generation_requests ||--o{ refunds : "refunded by"
  user_consents ||--o{ assets : "covers"

  users {
    uuid id PK
    enum status
    enum role
    varchar locale
  }
  telegram_accounts {
    uuid user_id FK,UK
    bigint telegram_id UK
  }
  wallet_accounts {
    uuid id PK
    enum kind "USER|SYSTEM"
    uuid user_id UK "NULL for SYSTEM"
    enum system_code UK
    bigint cached_available
    bigint cached_reserved
  }
  wallet_transactions {
    uuid id PK
    enum type
    varchar idempotency_key UK
    varchar reference_type
    uuid reference_id
  }
  wallet_entries {
    uuid transaction_id FK
    uuid account_id FK
    enum bucket "AVAILABLE|RESERVED"
    enum direction "DEBIT|CREDIT"
    bigint amount "> 0"
  }
  wallet_holds {
    uuid generation_id FK,UK
    bigint amount
    enum status "ACTIVE|CAPTURED|RELEASED"
  }
  payment_orders {
    uuid id PK
    bigint xtr_amount
    bigint credits_amount
    varchar invoice_payload UK
    varchar telegram_payment_charge_id UK
    enum status
  }
  payment_events {
    enum source
    varchar event_id "UK(source,event_id)"
  }
  generation_quotes {
    uuid id PK
    bigint price_credits
    bigint provider_cost_estimate_usd_micros
    timestamptz expires_at
  }
  generation_requests {
    uuid id PK
    uuid quote_id FK,UK
    varchar idempotency_key "UK(user_id,key)"
    enum status
    bigint reserved_credits
    bigint captured_credits
    bigint provider_cost_actual_usd_micros
  }
  provider_jobs {
    uuid generation_id FK
    int attempt
    enum status
    varchar provider_task_id UK
    varchar provider_status
  }
  webhook_events {
    varchar provider
    varchar event_key "UK(provider,event_key)"
    bool signature_verified
  }
```

Связь `ai_models.pricing_version_id → model_pricing_versions` и обратная `model_pricing_versions.model_id → ai_models` образуют цикл; обе nullable/последовательно заполняемы (сначала модель, затем версия, затем ссылка на текущую).
