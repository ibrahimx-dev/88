-- 88_Stream Stage 6: Per-brand digest delivery claim table
-- Used by /api/cron/brand-reel-digest to ensure exactly one Slack message
-- per brand per local calendar day (primary-key uniqueness as a claim lock).

create table if not exists stream88.brand_digest_deliveries (
  brand_account_id uuid not null references stream88.brand_accounts(id) on delete cascade,
  digest_date      date not null,
  sent_at          timestamptz not null default now(),
  primary key (brand_account_id, digest_date)
);

alter table stream88.brand_digest_deliveries enable row level security;

-- Only the service-role key (server) reads or writes this table.
-- No auth.uid() policies are needed.

-- Grant access to the service role so the admin client can insert/delete/select.
grant all on stream88.brand_digest_deliveries to service_role;
