-- ============================================================================
-- 88_Stream Stage 2: Additive Multi-Tenant SaaS & Analytics Upgrade
-- Uses the dedicated `stream88` schema. Safe, non-destructive migration.
-- ============================================================================

-- 1. Workspace Members (RBAC for Multi-User Organizations)
-- ----------------------------------------------------------------------------
create table if not exists stream88.workspace_members (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references stream88.workspaces(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  role text not null default 'member'
    check (role in ('owner', 'admin', 'manager', 'viewer')),
  invited_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint uq_workspace_member unique (workspace_id, user_id)
);

create index if not exists idx_workspace_members_user_id
  on stream88.workspace_members(user_id);
create index if not exists idx_workspace_members_workspace_role
  on stream88.workspace_members(workspace_id, role);

-- 2. RLS Authorization Helper Functions
-- ----------------------------------------------------------------------------
create or replace function stream88.is_workspace_member(p_workspace_id uuid)
returns boolean
language sql
stable
security definer
set search_path = stream88
as $$
  select exists (
    select 1 from stream88.workspaces w
    where w.id = p_workspace_id and w.owner_id = auth.uid()
  )
  or exists (
    select 1 from stream88.workspace_members wm
    where wm.workspace_id = p_workspace_id and wm.user_id = auth.uid()
  );
$$;

create or replace function stream88.has_workspace_role(p_workspace_id uuid, p_roles text[])
returns boolean
language sql
stable
security definer
set search_path = stream88
as $$
  select exists (
    select 1 from stream88.workspaces w
    where w.id = p_workspace_id
      and w.owner_id = auth.uid()
      and 'owner' = any(p_roles)
  )
  or exists (
    select 1 from stream88.workspace_members wm
    where wm.workspace_id = p_workspace_id
      and wm.user_id = auth.uid()
      and wm.role = any(p_roles)
  );
$$;

-- 3. Connected Slack Workspaces (1 Customer Workspace -> Many Slack Workspaces)
-- ----------------------------------------------------------------------------
create table if not exists stream88.slack_workspaces (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references stream88.workspaces(id) on delete cascade,
  slack_team_id text not null,
  slack_team_name text not null,
  bot_user_id text,
  bot_token text not null,
  signing_secret text,
  is_default boolean not null default false,
  is_active boolean not null default true,
  connected_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint uq_workspace_slack_team unique (workspace_id, slack_team_id)
);

create index if not exists idx_slack_workspaces_workspace_id
  on stream88.slack_workspaces(workspace_id);
create index if not exists idx_slack_workspaces_team_id
  on stream88.slack_workspaces(slack_team_id);

-- 4. Connected Instagram Professional Accounts
-- ----------------------------------------------------------------------------
create table if not exists stream88.instagram_accounts (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references stream88.workspaces(id) on delete cascade,
  ownership_type text not null default 'company_managed'
    check (ownership_type in ('influencer_owned', 'company_managed')),
  instagram_user_id text not null,
  username text not null,
  account_name text,
  access_token text,
  token_expires_at timestamptz,
  token_status text not null default 'active'
    check (token_status in ('active', 'expiring', 'expired', 'revoked')),
  scopes text[],
  last_synced_at timestamptz,
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint uq_workspace_ig_user unique (workspace_id, instagram_user_id)
);

create index if not exists idx_instagram_accounts_workspace_id
  on stream88.instagram_accounts(workspace_id);
create index if not exists idx_instagram_accounts_username
  on stream88.instagram_accounts(workspace_id, username);

-- 5. Campaigns & Multi-Influencer Assignments
-- ----------------------------------------------------------------------------
create table if not exists stream88.campaigns (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references stream88.workspaces(id) on delete cascade,
  name text not null,
  slug text not null,
  description text,
  campaign_tag text,
  status text not null default 'active'
    check (status in ('draft', 'active', 'paused', 'completed')),
  slack_workspace_id uuid references stream88.slack_workspaces(id) on delete set null,
  default_slack_channel_id text,
  default_slack_channel_name text,
  start_date date,
  end_date date,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint uq_workspace_campaign_slug unique (workspace_id, slug)
);

create unique index if not exists uq_campaigns_workspace_tag
  on stream88.campaigns(workspace_id, lower(campaign_tag))
  where campaign_tag is not null;

create index if not exists idx_campaigns_workspace_status
  on stream88.campaigns(workspace_id, status);

create table if not exists stream88.campaign_influencers (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references stream88.workspaces(id) on delete cascade,
  campaign_id uuid not null references stream88.campaigns(id) on delete cascade,
  influencer_channel_id uuid not null references stream88.influencer_channels(id) on delete cascade,
  assigned_at timestamptz not null default now(),
  constraint uq_campaign_influencer unique (campaign_id, influencer_channel_id)
);

create index if not exists idx_campaign_influencers_workspace
  on stream88.campaign_influencers(workspace_id);
create index if not exists idx_campaign_influencers_influencer
  on stream88.campaign_influencers(influencer_channel_id);

-- 6. Additive Columns on Existing Tables (Non-Destructive)
-- ----------------------------------------------------------------------------
alter table stream88.workspaces
  add column if not exists timezone text not null default 'Asia/Kolkata',
  add column if not exists weekly_report_enabled boolean not null default true,
  add column if not exists weekly_report_slack_workspace_id uuid references stream88.slack_workspaces(id) on delete set null,
  add column if not exists weekly_report_channel_id text,
  add column if not exists weekly_report_day int not null default 1 check (weekly_report_day between 0 and 6),
  add column if not exists weekly_report_hour int not null default 9 check (weekly_report_hour between 0 and 23);

alter table stream88.influencer_channels
  add column if not exists display_name text,
  add column if not exists email text,
  add column if not exists niche text,
  add column if not exists notes text,
  add column if not exists instagram_account_id uuid references stream88.instagram_accounts(id) on delete set null,
  add column if not exists slack_workspace_id uuid references stream88.slack_workspaces(id) on delete set null,
  add column if not exists updated_at timestamptz not null default now();

create index if not exists idx_influencer_channels_ig_account
  on stream88.influencer_channels(instagram_account_id);
create index if not exists idx_influencer_channels_slack_ws
  on stream88.influencer_channels(slack_workspace_id);

alter table stream88.reels
  add column if not exists campaign_id uuid references stream88.campaigns(id) on delete set null,
  add column if not exists instagram_account_id uuid references stream88.instagram_accounts(id) on delete set null,
  add column if not exists slack_workspace_id uuid references stream88.slack_workspaces(id) on delete set null,
  add column if not exists assigned_to text;

create index if not exists idx_reels_campaign_published
  on stream88.reels(campaign_id, published_at desc);
create index if not exists idx_reels_ig_account
  on stream88.reels(instagram_account_id);

-- Preserve existing historical rows; allow NULL for future unavailable metrics
alter table stream88.reel_metrics
  alter column views drop not null,
  alter column views drop default,
  alter column reach drop not null,
  alter column reach drop default,
  alter column likes drop not null,
  alter column likes drop default,
  alter column comments drop not null,
  alter column comments drop default,
  alter column shares drop not null,
  alter column shares drop default,
  add column if not exists metric_availability jsonb not null default '{}'::jsonb;

-- 7. Reel Approval History (Workflow Audit Trail)
-- ----------------------------------------------------------------------------
create table if not exists stream88.reel_approval_events (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references stream88.workspaces(id) on delete cascade,
  reel_id uuid not null references stream88.reels(id) on delete cascade,
  action text not null
    check (action in ('approved', 'needs_edit', 'task_assigned', 'reopened')),
  previous_status text,
  new_status text,
  actor_name text not null,
  actor_slack_user_id text,
  actor_user_id uuid references auth.users(id) on delete set null,
  note text,
  slack_channel_id text,
  slack_thread_ts text,
  created_at timestamptz not null default now()
);

create index if not exists idx_reel_approval_events_reel
  on stream88.reel_approval_events(reel_id, created_at desc);
create index if not exists idx_reel_approval_events_workspace
  on stream88.reel_approval_events(workspace_id, created_at desc);

-- 8. Report Deliveries (Idempotency for Daily Digest & Weekly Executive Report)
-- ----------------------------------------------------------------------------
create table if not exists stream88.report_deliveries (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references stream88.workspaces(id) on delete cascade,
  report_type text not null
    check (report_type in ('daily_digest', 'weekly_report')),
  period_start timestamptz not null,
  period_end timestamptz not null,
  slack_workspace_id uuid references stream88.slack_workspaces(id) on delete set null,
  slack_channel_id text not null,
  slack_message_ts text,
  status text not null default 'pending'
    check (status in ('pending', 'sent', 'failed')),
  summary_payload jsonb not null default '{}'::jsonb,
  error_message text,
  delivered_at timestamptz,
  created_at timestamptz not null default now()
);

create unique index if not exists uq_report_deliveries_sent_period
  on stream88.report_deliveries(workspace_id, report_type, period_start, period_end)
  where status = 'sent';

create index if not exists idx_report_deliveries_workspace_type
  on stream88.report_deliveries(workspace_id, report_type, created_at desc);

-- 9. Audit Logs (Security & Operational Traceability)
-- ----------------------------------------------------------------------------
create table if not exists stream88.audit_logs (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references stream88.workspaces(id) on delete cascade,
  actor_user_id uuid references auth.users(id) on delete set null,
  actor_type text not null default 'system'
    check (actor_type in ('user', 'system', 'slack', 'webhook', 'cron')),
  actor_identifier text,
  event_type text not null,
  resource_type text not null,
  resource_id text,
  metadata jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

create index if not exists idx_audit_logs_workspace_created
  on stream88.audit_logs(workspace_id, created_at desc);
create index if not exists idx_audit_logs_event_type
  on stream88.audit_logs(workspace_id, event_type);

-- 10. Workspace Subscriptions (SaaS Billing Readiness — No Payment Processing)
-- ----------------------------------------------------------------------------
create table if not exists stream88.workspace_subscriptions (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references stream88.workspaces(id) on delete cascade,
  plan_tier text not null default 'starter'
    check (plan_tier in ('free', 'starter', 'growth', 'agency_pro')),
  status text not null default 'trialing'
    check (status in ('trialing', 'active', 'past_due', 'canceled')),
  max_influencers int not null default 25,
  max_campaigns int not null default 10,
  max_slack_workspaces int not null default 3,
  current_period_start timestamptz,
  current_period_end timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint uq_workspace_subscription unique (workspace_id)
);

-- 11. Enable RLS & Create Policies on All New Tables
-- ----------------------------------------------------------------------------
alter table stream88.workspace_members enable row level security;
alter table stream88.slack_workspaces enable row level security;
alter table stream88.instagram_accounts enable row level security;
alter table stream88.campaigns enable row level security;
alter table stream88.campaign_influencers enable row level security;
alter table stream88.reel_approval_events enable row level security;
alter table stream88.report_deliveries enable row level security;
alter table stream88.audit_logs enable row level security;
alter table stream88.workspace_subscriptions enable row level security;

-- workspace_members
create policy "wm_select" on stream88.workspace_members
  for select using (stream88.is_workspace_member(workspace_id));
create policy "wm_manage" on stream88.workspace_members
  for all using (stream88.has_workspace_role(workspace_id, array['owner', 'admin']))
  with check (stream88.has_workspace_role(workspace_id, array['owner', 'admin']));

-- slack_workspaces
create policy "slack_ws_select" on stream88.slack_workspaces
  for select using (stream88.has_workspace_role(workspace_id, array['owner', 'admin', 'manager']));
create policy "slack_ws_manage" on stream88.slack_workspaces
  for all using (stream88.has_workspace_role(workspace_id, array['owner', 'admin']))
  with check (stream88.has_workspace_role(workspace_id, array['owner', 'admin']));

-- instagram_accounts
create policy "ig_acc_select" on stream88.instagram_accounts
  for select using (stream88.has_workspace_role(workspace_id, array['owner', 'admin', 'manager']));
create policy "ig_acc_manage" on stream88.instagram_accounts
  for all using (stream88.has_workspace_role(workspace_id, array['owner', 'admin']))
  with check (stream88.has_workspace_role(workspace_id, array['owner', 'admin']));

-- campaigns
create policy "campaigns_select" on stream88.campaigns
  for select using (stream88.is_workspace_member(workspace_id));
create policy "campaigns_manage" on stream88.campaigns
  for all using (stream88.has_workspace_role(workspace_id, array['owner', 'admin', 'manager']))
  with check (stream88.has_workspace_role(workspace_id, array['owner', 'admin', 'manager']));

-- campaign_influencers
create policy "campaign_inf_select" on stream88.campaign_influencers
  for select using (stream88.is_workspace_member(workspace_id));
create policy "campaign_inf_manage" on stream88.campaign_influencers
  for all using (stream88.has_workspace_role(workspace_id, array['owner', 'admin', 'manager']))
  with check (stream88.has_workspace_role(workspace_id, array['owner', 'admin', 'manager']));

-- reel_approval_events
create policy "approval_events_select" on stream88.reel_approval_events
  for select using (stream88.is_workspace_member(workspace_id));
create policy "approval_events_insert" on stream88.reel_approval_events
  for insert with check (stream88.has_workspace_role(workspace_id, array['owner', 'admin', 'manager']));

-- report_deliveries
create policy "report_deliveries_select" on stream88.report_deliveries
  for select using (stream88.is_workspace_member(workspace_id));
create policy "report_deliveries_insert" on stream88.report_deliveries
  for insert with check (stream88.has_workspace_role(workspace_id, array['owner', 'admin', 'manager']));

-- audit_logs (read-only for owner/admin; immutable)
create policy "audit_logs_select" on stream88.audit_logs
  for select using (stream88.has_workspace_role(workspace_id, array['owner', 'admin']));
create policy "audit_logs_insert" on stream88.audit_logs
  for insert with check (stream88.is_workspace_member(workspace_id));

-- workspace_subscriptions
create policy "subscriptions_select" on stream88.workspace_subscriptions
  for select using (stream88.is_workspace_member(workspace_id));
create policy "subscriptions_manage" on stream88.workspace_subscriptions
  for all using (stream88.has_workspace_role(workspace_id, array['owner']))
  with check (stream88.has_workspace_role(workspace_id, array['owner']));

grant all on all tables in schema stream88 to anon, authenticated, service_role;
grant all on all sequences in schema stream88 to anon, authenticated, service_role;
