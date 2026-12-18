export type ApprovalStatus = "pending" | "approved" | "needs_edit";

export interface Workspace {
  id: string;
  owner_id: string;
  name: string;
  slack_bot_token: string | null;
  slack_signing_secret: string | null;
  digest_channel_id: string | null;
  digest_time_utc: string;
  meta_access_token: string | null;
  timezone?: string;
  weekly_report_enabled?: boolean;
  weekly_report_slack_workspace_id?: string | null;
  weekly_report_channel_id?: string | null;
  weekly_report_day?: number;
  weekly_report_hour?: number;
  created_at: string;
}

export interface SlackWorkspaceConnection {
  id: string;
  workspace_id: string;
  slack_team_id: string;
  slack_team_name: string;
  bot_user_id: string | null;
  is_default: boolean;
  is_active: boolean;
  connected_at: string;
  updated_at: string;
}

export interface InstagramAccountConnection {
  id: string;
  workspace_id: string;
  ownership_type: "influencer_owned" | "company_managed";
  instagram_user_id: string;
  username: string;
  account_name: string | null;
  token_expires_at: string | null;
  token_status: "active" | "expiring" | "expired" | "revoked";
  scopes: string[] | null;
  last_synced_at: string | null;
  is_active: boolean;
  created_at: string;
  updated_at: string;
}

export interface Campaign {
  id: string;
  workspace_id: string;
  name: string;
  slug: string;
  description: string | null;
  campaign_tag: string | null;
  status: "draft" | "active" | "paused" | "completed";
  slack_workspace_id: string | null;
  default_slack_channel_id: string | null;
  default_slack_channel_name: string | null;
  start_date: string | null;
  end_date: string | null;
  created_at: string;
  updated_at: string;
}

export interface Brand {
  id: string;
  workspace_id: string;
  brand_name: string;
  instagram_handle: string;
  instagram_user_id: string;
  has_meta_token?: boolean;
  slack_channel_id: string;
  slack_channel_name: string | null;
  digest_time: string;
  digest_timezone: string;
  is_active: boolean;
  last_synced_at: string | null;
  created_at: string;
  updated_at: string;
}

export interface InfluencerChannel {
  id: string;
  workspace_id: string;
  influencer_handle: string;
  instagram_user_id: string | null;
  campaign_tag: string | null;
  slack_channel_id: string;
  slack_channel_name: string | null;
  brand_name?: string | null;
  reel_url?: string | null;
  is_active: boolean;
  display_name?: string | null;
  email?: string | null;
  niche?: string | null;
  notes?: string | null;
  instagram_account_id?: string | null;
  slack_workspace_id?: string | null;
  created_at: string;
  updated_at?: string;
}

export interface Reel {
  id: string;
  workspace_id: string;
  influencer_channel_id: string | null;
  instagram_media_id: string;
  permalink: string | null;
  thumbnail_url: string | null;
  caption: string | null;
  approval_status: ApprovalStatus;
  posted_to_slack: boolean;
  slack_message_ts: string | null;
  media_product_type?: string | null;
  is_shared_to_feed?: boolean | null;
  brand_account_id?: string | null;
  brand_name?: string | null;
  campaign_id?: string | null;
  instagram_account_id?: string | null;
  slack_workspace_id?: string | null;
  assigned_to?: string | null;
  published_at: string;
}

export interface ReelMetric {
  id: string;
  reel_id: string;
  views: number | null;
  reach: number | null;
  likes: number | null;
  comments: number | null;
  shares: number | null;
  reshares?: number | null;
  metric_availability?: Record<string, boolean>;
  recorded_at: string;
}

export interface ReelApprovalEvent {
  id: string;
  workspace_id: string;
  reel_id: string;
  action: "approved" | "needs_edit" | "task_assigned" | "reopened";
  previous_status: string | null;
  new_status: string | null;
  actor_name: string;
  actor_slack_user_id: string | null;
  actor_user_id: string | null;
  note: string | null;
  slack_channel_id: string | null;
  slack_thread_ts: string | null;
  created_at: string;
}

export interface ReportDelivery {
  id: string;
  workspace_id: string;
  report_type: "daily_digest" | "weekly_report";
  period_start: string;
  period_end: string;
  slack_workspace_id: string | null;
  slack_channel_id: string;
  slack_message_ts: string | null;
  status: "pending" | "sent" | "failed";
  summary_payload: Record<string, unknown>;
  error_message: string | null;
  delivered_at: string | null;
  created_at: string;
}

export interface ReelWithDetails extends Reel {
  influencer_channels?: Pick<
    InfluencerChannel,
    "influencer_handle" | "campaign_tag" | "slack_channel_name"
  > | null;
  latest_metric?: ReelMetric | null;
}

export interface SlackChannelOption {
  id: string;
  name: string;
  is_private: boolean;
}

export interface MetricTotals {
  views: number;
  reach: number;
  likes: number;
  comments: number;
  shares: number;
  reshares?: number;
}
