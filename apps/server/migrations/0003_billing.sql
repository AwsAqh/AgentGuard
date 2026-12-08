CREATE TABLE IF NOT EXISTS billing_subscriptions (
  provider varchar(32) NOT NULL,
  provider_subscription_id varchar(128) PRIMARY KEY,
  tenant_id uuid NOT NULL,
  plan_id varchar(16) NOT NULL CHECK (plan_id IN ('pro', 'team')),
  status varchar(16) NOT NULL CHECK (status IN ('active','trialing','past_due','paused','canceled','pending')),
  current_period_ends_at timestamptz,
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS billing_subscriptions_tenant_updated_idx
  ON billing_subscriptions (tenant_id, updated_at DESC);

CREATE TABLE IF NOT EXISTS billing_webhook_events (
  id varchar(128) PRIMARY KEY,
  event_type varchar(64) NOT NULL,
  received_at timestamptz NOT NULL DEFAULT now()
);
