-- 88_Stream Stage 4: Brand / Client Name & Tracked Reel Link on Influencer Routes

alter table stream88.influencer_channels
  add column if not exists brand_name text,
  add column if not exists reel_url text;

alter table stream88.reels
  add column if not exists brand_name text;

create index if not exists idx_influencer_channels_brand_name
  on stream88.influencer_channels(workspace_id, brand_name);

create index if not exists idx_reels_brand_name
  on stream88.reels(workspace_id, brand_name);
