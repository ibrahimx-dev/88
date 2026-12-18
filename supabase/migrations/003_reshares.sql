-- 88_Stream Stage 3: Add reshares column to stream88.reel_metrics
-- Maps Meta Instagram Graph API `reposts` insight to `reshares`.

alter table stream88.reel_metrics
  add column if not exists reshares bigint;
