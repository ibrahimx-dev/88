-- 88_Stream Stage 5: Automated Brand Instagram Monitoring & IST Daily Digest
-- Additive migration in `stream88` schema. Safe to run on existing databases.

create table if not exists stream88.brand_accounts (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references stream88.workspaces(id) on delete cascade,
  brand_name text not null,
  instagram_handle text not null,
  instagram_user_id text not null,
  meta_access_token text,
  slack_channel_id text not null,
  slack_channel_name text,
  digest_time text not null default '19:00',
  digest_timezone text not null default 'Asia/Kolkata',
  is_active boolean not null default true,
  last_synced_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint uq_workspace_brand_account_ig_user unique (workspace_id, instagram_user_id)
);

create index if not exists idx_brand_accounts_workspace_active
  on stream88.brand_accounts(workspace_id, is_active);

-- Add brand_account_id and media_product_type to stream88.reels
-- (instagram_media_id remains text storing numeric Graph API media IDs)
alter table stream88.reels
  add column if not exists media_product_type text,
  add column if not exists brand_account_id uuid references stream88.brand_accounts(id) on delete set null;

create index if not exists idx_reels_brand_account_published
  on stream88.reels(brand_account_id, published_at desc);

-- Enable RLS on stream88.brand_accounts
alter table stream88.brand_accounts enable row level security;

create policy "brand_accounts_select" on stream88.brand_accounts
  for select using (stream88.is_workspace_member(workspace_id));
create policy "brand_accounts_manage" on stream88.brand_accounts
  for all using (stream88.has_workspace_role(workspace_id, array['owner', 'admin', 'manager']))
  with check (stream88.has_workspace_role(workspace_id, array['owner', 'admin', 'manager']));

grant all on all tables in schema stream88 to anon, authenticated, service_role;
grant all on all sequences in schema stream88 to anon, authenticated, service_role;
