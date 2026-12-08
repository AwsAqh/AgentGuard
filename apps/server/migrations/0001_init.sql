CREATE TABLE IF NOT EXISTS api_keys (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL,
  key_hash varchar(64) NOT NULL UNIQUE,
  label varchar(100) NOT NULL DEFAULT 'default',
  created_at timestamptz NOT NULL DEFAULT now(),
  revoked_at timestamptz
);

CREATE TABLE IF NOT EXISTS events (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  tenant_id uuid NOT NULL,
  event_id varchar(128) NOT NULL,
  type varchar(16) NOT NULL CHECK (type IN ('warn','block','settle','error')),
  occurred_at timestamptz NOT NULL,
  received_at timestamptz NOT NULL DEFAULT now(),
  agent_id varchar(128),
  run_id varchar(128),
  customer_id varchar(128),
  model varchar(128),
  cost_micro_usd bigint NOT NULL CHECK (cost_micro_usd >= 0),
  input_tokens integer CHECK (input_tokens >= 0),
  output_tokens integer CHECK (output_tokens >= 0),
  UNIQUE (tenant_id, event_id)
);
CREATE INDEX IF NOT EXISTS events_tenant_time_id_idx ON events (tenant_id, id DESC);
CREATE INDEX IF NOT EXISTS events_tenant_agent_time_idx ON events (tenant_id, agent_id, occurred_at DESC);

CREATE TABLE IF NOT EXISTS api_rate_limits (
  key_hash varchar(64) PRIMARY KEY,
  window_started_at bigint NOT NULL,
  request_count integer NOT NULL CHECK (request_count >= 0)
);

CREATE TABLE IF NOT EXISTS agentguard_reservations (
  reservation_id text PRIMARY KEY,
  amount_micro_usd bigint NOT NULL CHECK (amount_micro_usd >= 0),
  created_at bigint NOT NULL,
  expires_at bigint NOT NULL
);
CREATE TABLE IF NOT EXISTS agentguard_reservation_scopes (
  reservation_id text NOT NULL REFERENCES agentguard_reservations(reservation_id) ON DELETE CASCADE,
  scope_key text NOT NULL,
  scope text NOT NULL,
  limit_micro_usd bigint NOT NULL CHECK (limit_micro_usd >= 0),
  on_exceed text NOT NULL CHECK (on_exceed IN ('block','warn')),
  warn_at_ppm integer NOT NULL CHECK (warn_at_ppm BETWEEN 0 AND 1000000),
  window_type text NOT NULL CHECK (window_type IN ('perRun','rolling','calendar')),
  window_duration_ms bigint,
  check_at bigint NOT NULL,
  resets_at bigint,
  PRIMARY KEY (reservation_id, scope_key)
);
CREATE INDEX IF NOT EXISTS agentguard_reservation_scope_key_idx ON agentguard_reservation_scopes (scope_key);
CREATE TABLE IF NOT EXISTS agentguard_spend_entries (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  reservation_id text NOT NULL,
  scope_key text NOT NULL,
  amount_micro_usd bigint NOT NULL CHECK (amount_micro_usd >= 0),
  occurred_at bigint NOT NULL
);
CREATE INDEX IF NOT EXISTS agentguard_spend_scope_time_idx ON agentguard_spend_entries (scope_key, occurred_at);
