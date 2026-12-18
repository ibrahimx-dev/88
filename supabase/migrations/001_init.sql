-- 88_Stream Initial Schema Migration
-- Multi-tenant Instagram Reels -> Slack Routing & Daily Executive Digest

create extension if not exists "pgcrypto";
create schema if not exists stream88;

grant usage on schema stream88 to anon, authenticated, service_role;
alter default privileges in schema stream88 grant all on tables to anon, authenticated, service_role;
alter default privileges in schema stream88 grant all on sequences to anon, authenticated, service_role;

-- ============================================================================
-- 1. Workspaces (Agency / Tenant configuration)
-- ============================================================================
create table if not exists stream88.workspaces (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid references auth.users(id) on delete cascade,
  name text not null default 'My Agency Workspace',
  slack_bot_token text,
  slack_signing_secret text,
  digest_channel_id text,
  digest_time_utc text not null default '13:30',
  meta_access_token text,
  created_at timestamptz not null default now()
);

create index if not exists idx_workspaces_owner_id on stream88.workspaces(owner_id);

-- ============================================================================
-- 2. Influencer Channels (Handle / Campaign -> Slack Channel Mapping)
-- ============================================================================
create table if not exists stream88.influencer_channels (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references stream88.workspaces(id) on delete cascade,
  influencer_handle text not null,
  instagram_user_id text,
  campaign_tag text,
  slack_channel_id text not null,
  slack_channel_name text,
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  constraint uq_workspace_influencer_handle unique (workspace_id, influencer_handle)
);

create index if not exists idx_influencer_channels_workspace_id
  on stream88.influencer_channels(workspace_id);
create index if not exists idx_influencer_channels_ig_user_id
  on stream88.influencer_channels(instagram_user_id);

-- ============================================================================
-- 3. Reels (Ingested Instagram Reels & Slack Approval State)
-- ============================================================================
create table if not exists stream88.reels (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references stream88.workspaces(id) on delete cascade,
  influencer_channel_id uuid references stream88.influencer_channels(id) on delete set null,
  instagram_media_id text not null unique,
  permalink text,
  thumbnail_url text,
  caption text,
  approval_status text not null default 'pending'
    check (approval_status in ('pending', 'approved', 'needs_edit')),
  posted_to_slack boolean not null default false,
  slack_message_ts text,
  published_at timestamptz not null default now()
);

create index if not exists idx_reels_workspace_published
  on stream88.reels(workspace_id, published_at desc);
create index if not exists idx_reels_slack_message_ts
  on stream88.reels(slack_message_ts);

-- ============================================================================
-- 4. Reel Metrics (Daily Snapshots for 24h Delta Calculations)
-- ============================================================================
create table if not exists stream88.reel_metrics (
  id uuid primary key default gen_random_uuid(),
  reel_id uuid not null references stream88.reels(id) on delete cascade,
  views bigint not null default 0,
  reach bigint not null default 0,
  likes bigint not null default 0,
  comments bigint not null default 0,
  shares bigint not null default 0,
  recorded_at timestamptz not null default now()
);

create index if not exists idx_reel_metrics_reel_recorded
  on stream88.reel_metrics(reel_id, recorded_at desc);

-- ============================================================================
-- Row Level Security (RLS)
-- ============================================================================
alter table stream88.workspaces enable row level security;
alter table stream88.influencer_channels enable row level security;
alter table stream88.reels enable row level security;
alter table stream88.reel_metrics enable row level security;

-- Workspaces policies
create policy "workspaces_select_own" on stream88.workspaces
  for select using (owner_id = auth.uid());

create policy "workspaces_insert_own" on stream88.workspaces
  for insert with check (owner_id = auth.uid());

create policy "workspaces_update_own" on stream88.workspaces
  for update using (owner_id = auth.uid()) with check (owner_id = auth.uid());

create policy "workspaces_delete_own" on stream88.workspaces
  for delete using (owner_id = auth.uid());

-- Influencer Channels policies
create policy "influencer_channels_select_own" on stream88.influencer_channels
  for select using (
    exists (
      select 1 from stream88.workspaces w
      where w.id = influencer_channels.workspace_id and w.owner_id = auth.uid()
    )
  );

create policy "influencer_channels_insert_own" on stream88.influencer_channels
  for insert with check (
    exists (
      select 1 from stream88.workspaces w
      where w.id = influencer_channels.workspace_id and w.owner_id = auth.uid()
    )
  );

create policy "influencer_channels_update_own" on stream88.influencer_channels
  for update using (
    exists (
      select 1 from stream88.workspaces w
      where w.id = influencer_channels.workspace_id and w.owner_id = auth.uid()
    )
  ) with check (
    exists (
      select 1 from stream88.workspaces w
      where w.id = influencer_channels.workspace_id and w.owner_id = auth.uid()
    )
  );

create policy "influencer_channels_delete_own" on stream88.influencer_channels
  for delete using (
    exists (
      select 1 from stream88.workspaces w
      where w.id = influencer_channels.workspace_id and w.owner_id = auth.uid()
    )
  );

-- Reels policies
create policy "reels_select_own" on stream88.reels
  for select using (
    exists (
      select 1 from stream88.workspaces w
      where w.id = reels.workspace_id and w.owner_id = auth.uid()
    )
  );

create policy "reels_insert_own" on stream88.reels
  for insert with check (
    exists (
      select 1 from stream88.workspaces w
      where w.id = reels.workspace_id and w.owner_id = auth.uid()
    )
  );

create policy "reels_update_own" on stream88.reels
  for update using (
    exists (
      select 1 from stream88.workspaces w
      where w.id = reels.workspace_id and w.owner_id = auth.uid()
    )
  ) with check (
    exists (
      select 1 from stream88.workspaces w
      where w.id = reels.workspace_id and w.owner_id = auth.uid()
    )
  );

create policy "reels_delete_own" on stream88.reels
  for delete using (
    exists (
      select 1 from stream88.workspaces w
      where w.id = reels.workspace_id and w.owner_id = auth.uid()
    )
  );

-- Reel Metrics policies
create policy "reel_metrics_select_own" on stream88.reel_metrics
  for select using (
    exists (
      select 1 from stream88.reels r
      join stream88.workspaces w on w.id = r.workspace_id
      where r.id = reel_metrics.reel_id and w.owner_id = auth.uid()
    )
  );

create policy "reel_metrics_insert_own" on stream88.reel_metrics
  for insert with check (
    exists (
      select 1 from stream88.reels r
      join stream88.workspaces w on w.id = r.workspace_id
      where r.id = reel_metrics.reel_id and w.owner_id = auth.uid()
    )
  );

grant all on all tables in schema stream88 to anon, authenticated, service_role;
grant all on all sequences in schema stream88 to anon, authenticated, service_role;

-- ============================================================================
-- pg_cron + pg_net Scheduled Daily Digest (7:00 PM IST = 13:30 UTC)
-- ============================================================================
-- Enable pg_cron and pg_net in Supabase Dashboard -> Database -> Extensions,
-- and expose 'stream88' in Supabase Dashboard -> Settings -> API -> Exposed schemas.
-- Then run the following SQL in the SQL Editor (replacing YOUR_APP_URL and YOUR_CRON_SECRET):
--
-- create extension if not exists pg_cron;
-- create extension if not exists pg_net;
--
-- select cron.schedule(
--   '88-stream-daily-digest-7pm-ist',
--   '30 13 * * *',
--   $$
--   select
--     net.http_post(
--       url := 'https://YOUR_APP_URL/api/cron/daily-digest',
--       headers := jsonb_build_object(
--         'Content-Type', 'application/json',
--         'Authorization', 'Bearer YOUR_CRON_SECRET'
--       ),
--       body := '{}'::jsonb
--     ) as request_id;
--   $$
-- );
