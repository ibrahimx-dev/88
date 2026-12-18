import type { SupabaseClient } from "@supabase/supabase-js";
import { matchesBrandFilter } from "@/lib/brand-filter";
import { filterTrialReelDuplicates, type SlackBlock } from "@/lib/slack";
import { getOrCreateActiveWorkspace } from "@/lib/supabase/admin";
import type {
  AnalyticsMetricKey,
  DateRange,
  KnownBrandEntity,
  KnownCampaignEntity,
  KnownInfluencerEntity,
  ParsedAnalyticsQuery,
  WorkspaceEntities,
} from "@/lib/slack-analytics-parser";

export interface SlackWorkspaceContext {
  workspaceId: string;
  workspaceName: string;
  timezone: string;
  signingSecret: string;
  botToken: string;
  botUserId: string | null;
}

export interface ReelMetricTotals {
  reelCount: number;
  reach: number;
  views: number;
  likes: number;
  comments: number;
  shares: number;
  reshares: number;
}

export interface RankedReelItem {
  id: string;
  permalink: string | null;
  caption: string | null;
  publishedAt: string;
  influencerHandle: string | null;
  brandName: string | null;
  reach: number;
  views: number;
  likes: number;
  comments: number;
  shares: number;
  reshares: number;
}

export interface InfluencerRankingItem {
  influencerHandle: string;
  displayName: string | null;
  reelCount: number;
  reach: number;
  views: number;
  likes: number;
  comments: number;
  shares: number;
}

export interface AnalyticsExecutionResult {
  queryType: ParsedAnalyticsQuery["queryType"];
  subjectLabel: string;
  periodLabel: string;
  totals: ReelMetricTotals;
  comparisonTotals?: ReelMetricTotals;
  comparisonPeriodLabel?: string;
  rankedReels?: RankedReelItem[];
  influencerRankings?: InfluencerRankingItem[];
  missingMetricsNotice?: string;
}

interface RawReelRow {
  id: string;
  workspace_id: string;
  influencer_channel_id: string | null;
  brand_account_id: string | null;
  campaign_id: string | null;
  permalink: string | null;
  caption: string | null;
  is_shared_to_feed?: boolean | null;
  published_at: string;
}

interface RawMetricRow {
  reel_id: string;
  views: number | null;
  reach: number | null;
  likes: number | null;
  comments: number | null;
  shares: number | null;
  recorded_at: string;
}

// ─── Workspace & Entity Resolution ───────────────────────────────────────────

/**
 * Resolves the 88_Stream workspace and Slack credentials for an incoming Slack team_id.
 * Checks `stream88.slack_workspaces` first for multi-tenant isolation, then falls back
 * to the active workspace + environment variables for single-tenant local dev.
 */
export async function resolveSlackWorkspaceContext(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  admin: SupabaseClient<any, any, any>,
  teamId?: string | null
): Promise<SlackWorkspaceContext | null> {
  if (teamId) {
    const { data: slackWs } = await admin
      .from("slack_workspaces")
      .select("workspace_id, bot_token, signing_secret, bot_user_id")
      .eq("slack_team_id", teamId)
      .eq("is_active", true)
      .limit(1)
      .maybeSingle();

    if (slackWs?.workspace_id) {
      const { data: ws } = await admin
        .from("workspaces")
        .select("id, name, timezone, slack_bot_token, slack_signing_secret")
        .eq("id", slackWs.workspace_id)
        .maybeSingle();

      if (ws) {
        const signingSecret =
          slackWs.signing_secret ||
          ws.slack_signing_secret ||
          process.env.SLACK_SIGNING_SECRET ||
          "";
        const botToken =
          slackWs.bot_token ||
          ws.slack_bot_token ||
          process.env.SLACK_BOT_TOKEN ||
          "";

        return {
          workspaceId: ws.id,
          workspaceName: ws.name,
          timezone: ws.timezone || "Asia/Kolkata",
          signingSecret,
          botToken,
          botUserId: slackWs.bot_user_id ?? null,
        };
      }
    }
  }

  // Fallback for single-workspace local development:
  // Prefer a workspace that actually has Slack credentials configured.
  const { data: configuredWs } = await admin
    .from("workspaces")
    .select("id, name, timezone, slack_bot_token, slack_signing_secret")
    .not("slack_signing_secret", "is", null)
    .order("created_at", { ascending: false })
    .limit(1)
    .maybeSingle();

  if (configuredWs) {
    return {
      workspaceId: configuredWs.id,
      workspaceName: configuredWs.name,
      timezone: configuredWs.timezone || "Asia/Kolkata",
      signingSecret:
        configuredWs.slack_signing_secret ||
        process.env.SLACK_SIGNING_SECRET ||
        "",
      botToken:
        configuredWs.slack_bot_token || process.env.SLACK_BOT_TOKEN || "",
      botUserId: null,
    };
  }

  const activeWs = await getOrCreateActiveWorkspace(admin);
  return {
    workspaceId: activeWs.id,
    workspaceName: activeWs.name,
    timezone: activeWs.timezone || "Asia/Kolkata",
    signingSecret:
      activeWs.slack_signing_secret || process.env.SLACK_SIGNING_SECRET || "",
    botToken: activeWs.slack_bot_token || process.env.SLACK_BOT_TOKEN || "",
    botUserId: null,
  };
}

export async function loadWorkspaceEntities(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  admin: SupabaseClient<any, any, any>,
  workspaceId: string
): Promise<WorkspaceEntities> {
  const [brandsRes, influencersRes, campaignsRes] = await Promise.all([
    admin
      .from("brand_accounts")
      .select("id, brand_name, instagram_handle")
      .eq("workspace_id", workspaceId)
      .eq("is_active", true),
    admin
      .from("influencer_channels")
      .select("id, influencer_handle, display_name, campaign_tag")
      .eq("workspace_id", workspaceId)
      .eq("is_active", true),
    admin
      .from("campaigns")
      .select("id, name, slug, campaign_tag")
      .eq("workspace_id", workspaceId),
  ]);

  return {
    brands: (brandsRes.data ?? []) as KnownBrandEntity[],
    influencers: (influencersRes.data ?? []) as KnownInfluencerEntity[],
    campaigns: (campaignsRes.data ?? []) as KnownCampaignEntity[],
  };
}

// ─── Core Supabase Analytics Queries ─────────────────────────────────────────

async function fetchReelsWithLatestMetrics(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  admin: SupabaseClient<any, any, any>,
  workspaceId: string,
  dateRange: DateRange,
  entities: WorkspaceEntities,
  filters: {
    brand?: KnownBrandEntity;
    influencer?: KnownInfluencerEntity;
    campaign?: KnownCampaignEntity;
  }
): Promise<{
  items: RankedReelItem[];
  hasNullMetrics: boolean;
}> {
  // Always scope strictly by workspace_id
  let query = admin
    .from("reels")
    .select(
      "id, workspace_id, influencer_channel_id, brand_account_id, campaign_id, permalink, caption, is_shared_to_feed, published_at"
    )
    .eq("workspace_id", workspaceId)
    .gte("published_at", dateRange.startIso)
    .lte("published_at", dateRange.endIso)
    .order("published_at", { ascending: false })
    .limit(500);

  if (filters.influencer) {
    query = query.eq("influencer_channel_id", filters.influencer.id);
  }
  if (filters.campaign) {
    query = query.eq("campaign_id", filters.campaign.id);
  }

  const { data: reelsData, error: reelsError } = await query;
  if (reelsError) {
    throw new Error(`Failed to query reels: ${reelsError.message}`);
  }

  const rawReels = (reelsData ?? []) as RawReelRow[];
  const infById = new Map(entities.influencers.map((i) => [i.id, i]));
  const brandById = new Map(entities.brands.map((b) => [b.id, b]));

  // Apply brand filter using existing matchesBrandFilter helper
  const filteredReels = filters.brand
    ? rawReels.filter((r) => {
        const linkedBrand = r.brand_account_id
          ? brandById.get(r.brand_account_id)
          : undefined;
        return matchesBrandFilter(
          {
            brandAccountId: r.brand_account_id,
            brandName: linkedBrand?.brand_name,
            instagramHandle: linkedBrand?.instagram_handle,
          },
          filters.brand!
        );
      })
    : rawReels;

  if (filteredReels.length === 0) {
    return { items: [], hasNullMetrics: false };
  }

  const reelIds = filteredReels.map((r) => r.id);
  const { data: metricsData, error: metricsError } = await admin
    .from("reel_metrics")
    .select("reel_id, views, reach, likes, comments, shares, recorded_at")
    .in("reel_id", reelIds)
    .order("recorded_at", { ascending: false });

  if (metricsError) {
    throw new Error(`Failed to query reel metrics: ${metricsError.message}`);
  }

  const latestMetricByReelId = new Map<string, RawMetricRow>();
  for (const row of (metricsData ?? []) as RawMetricRow[]) {
    if (!latestMetricByReelId.has(row.reel_id)) {
      latestMetricByReelId.set(row.reel_id, row);
    }
  }

  let hasNullMetrics = false;

  const combined = filteredReels.map((reel) => {
    const m = latestMetricByReelId.get(reel.id);
    if (!m) {
      hasNullMetrics = true;
    }
    const inf = reel.influencer_channel_id
      ? infById.get(reel.influencer_channel_id)
      : undefined;
    const brand = reel.brand_account_id
      ? brandById.get(reel.brand_account_id)
      : undefined;

    return {
      id: reel.id,
      permalink: reel.permalink,
      caption: reel.caption,
      is_shared_to_feed: reel.is_shared_to_feed,
      timestamp: reel.published_at,
      publishedAt: reel.published_at,
      influencerHandle: inf?.influencer_handle ?? null,
      brandName: brand?.brand_name ?? null,
      reach: Number(m?.reach ?? 0),
      views: Number(m?.views ?? 0),
      likes: Number(m?.likes ?? 0),
      comments: Number(m?.comments ?? 0),
      shares: Number(m?.shares ?? 0),
      reshares: 0,
    };
  });

  // Deduplicate Trial Reels using existing helper from lib/slack.ts
  const { kept } = filterTrialReelDuplicates(combined);
  return { items: kept, hasNullMetrics };
}

function sumTotals(items: RankedReelItem[]): ReelMetricTotals {
  return items.reduce<ReelMetricTotals>(
    (acc, item) => ({
      reelCount: acc.reelCount + 1,
      reach: acc.reach + item.reach,
      views: acc.views + item.views,
      likes: acc.likes + item.likes,
      comments: acc.comments + item.comments,
      shares: acc.shares + item.shares,
      reshares: acc.reshares + item.reshares,
    }),
    {
      reelCount: 0,
      reach: 0,
      views: 0,
      likes: 0,
      comments: 0,
      shares: 0,
      reshares: 0,
    }
  );
}

function buildSubjectLabel(parsed: ParsedAnalyticsQuery): string {
  const parts: string[] = [];
  if (parsed.influencer) {
    parts.push(parsed.influencer.display_name || `@${parsed.influencer.influencer_handle}`);
  }
  if (parsed.brand) {
    parts.push(parsed.brand.brand_name);
  }
  if (parsed.campaign) {
    parts.push(parsed.campaign.name);
  }
  return parts.length > 0 ? parts.join(" · ") : "Workspace";
}

export async function executeSlackAnalyticsQuery(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  admin: SupabaseClient<any, any, any>,
  workspaceId: string,
  parsed: ParsedAnalyticsQuery,
  entities: WorkspaceEntities
): Promise<AnalyticsExecutionResult> {
  const subjectLabel = buildSubjectLabel(parsed);

  if (parsed.queryType === "help" || parsed.queryType === "unknown") {
    return {
      queryType: parsed.queryType,
      subjectLabel,
      periodLabel: parsed.dateRange.label,
      totals: {
        reelCount: 0,
        reach: 0,
        views: 0,
        likes: 0,
        comments: 0,
        shares: 0,
        reshares: 0,
      },
    };
  }

  const { items, hasNullMetrics } = await fetchReelsWithLatestMetrics(
    admin,
    workspaceId,
    parsed.dateRange,
    entities,
    {
      brand: parsed.brand,
      influencer: parsed.influencer,
      campaign: parsed.campaign,
    }
  );

  const totals = sumTotals(items);
  const missingMetricsNotice =
    items.length === 0
      ? `No Reels were found for ${subjectLabel} during ${parsed.dateRange.label}.`
      : hasNullMetrics
        ? "Some Reels do not have synced insight snapshots yet and are counted as 0."
        : undefined;

  if (parsed.queryType === "comparison" && parsed.comparisonRange) {
    const compRes = await fetchReelsWithLatestMetrics(
      admin,
      workspaceId,
      parsed.comparisonRange,
      entities,
      {
        brand: parsed.brand,
        influencer: parsed.influencer,
        campaign: parsed.campaign,
      }
    );
    return {
      queryType: "comparison",
      subjectLabel,
      periodLabel: parsed.dateRange.label,
      totals,
      comparisonPeriodLabel: parsed.comparisonRange.label,
      comparisonTotals: sumTotals(compRes.items),
      missingMetricsNotice,
    };
  }

  if (parsed.queryType === "top_reels" || parsed.queryType === "lowest_reels") {
    const metric = parsed.primaryMetric;
    const ascending = parsed.queryType === "lowest_reels";
    const sorted = [...items].sort((a, b) =>
      ascending ? a[metric] - b[metric] : b[metric] - a[metric]
    );

    return {
      queryType: parsed.queryType,
      subjectLabel,
      periodLabel: parsed.dateRange.label,
      totals,
      rankedReels: sorted.slice(0, parsed.limit),
      missingMetricsNotice,
    };
  }

  if (parsed.queryType === "top_influencer") {
    const infDisplayByHandle = new Map(
      entities.influencers.map((i) => [i.influencer_handle, i.display_name])
    );
    const byInfluencer = new Map<string, InfluencerRankingItem>();

    for (const item of items) {
      const handle = item.influencerHandle ?? "unassigned";
      const existing = byInfluencer.get(handle) ?? {
        influencerHandle: handle,
        displayName: infDisplayByHandle.get(handle) ?? null,
        reelCount: 0,
        reach: 0,
        views: 0,
        likes: 0,
        comments: 0,
        shares: 0,
      };
      existing.reelCount += 1;
      existing.reach += item.reach;
      existing.views += item.views;
      existing.likes += item.likes;
      existing.comments += item.comments;
      existing.shares += item.shares;
      byInfluencer.set(handle, existing);
    }

    const metric = parsed.primaryMetric === "reshares" ? "shares" : parsed.primaryMetric;
    const rankings = Array.from(byInfluencer.values()).sort(
      (a, b) => b[metric] - a[metric]
    );

    return {
      queryType: "top_influencer",
      subjectLabel,
      periodLabel: parsed.dateRange.label,
      totals,
      influencerRankings: rankings.slice(0, parsed.limit),
      missingMetricsNotice,
    };
  }

  return {
    queryType: "summary",
    subjectLabel,
    periodLabel: parsed.dateRange.label,
    totals,
    missingMetricsNotice,
  };
}

// ─── Slack Block Kit Formatting ──────────────────────────────────────────────

const fmt = (n: number) => n.toLocaleString("en-IN");

function formatMetricDelta(current: number, previous: number): string {
  const diff = current - previous;
  const sign = diff > 0 ? "+" : "";
  if (previous === 0) {
    return `${sign}${fmt(diff)}`;
  }
  const pct = ((diff / previous) * 100).toFixed(1);
  return `${sign}${fmt(diff)} (${sign}${pct}%)`;
}

const METRIC_LABELS: Record<AnalyticsMetricKey, string> = {
  reach: "Total Reach",
  views: "Total Views",
  likes: "Total Likes",
  comments: "Total Comments",
  shares: "Total Shares",
  reshares: "Total Reshares",
};

export function buildSupportedExamplesBlocks(isUnknown: boolean): {
  text: string;
  blocks: SlackBlock[];
} {
  const intro = isUnknown
    ? "I couldn't match that to a supported Reel analytics query. Here are examples you can try:"
    : "Here are the Reel analytics questions I can answer:";

  const text = `${intro}\n• Show Sathiya's Reel reach for last month.\n• How many views did Sathiya get this week?\n• Show total likes and comments for Milky Mist.\n• Which influencer got the highest reach this month?\n• Show the top 5 Reels by views.\n• Compare Sathiya's reach this month and last month.\n• Show the lowest-performing Reels this week.`;

  return {
    text,
    blocks: [
      {
        type: "section",
        text: {
          type: "mrkdwn",
          text: `❓ *88_Stream Analytics Assistant*\n${intro}`,
        },
      },
      {
        type: "section",
        text: {
          type: "mrkdwn",
          text: [
            "• _Show Sathiya's Reel reach for last month._",
            "• _How many views did Sathiya get this week?_",
            "• _Show total likes and comments for Milky Mist._",
            "• _Which influencer got the highest reach this month?_",
            "• _Show the top 5 Reels by views._",
            "• _Compare Sathiya's reach this month and last month._",
            "• _Show the lowest-performing Reels this week._",
          ].join("\n"),
        },
      },
      {
        type: "context",
        elements: [
          {
            type: "mrkdwn",
            text: "_Supported periods: today, yesterday, this week, last week, last 7/30 days, this month, last month._",
          },
        ],
      },
    ],
  };
}

export function buildAnalyticsSlackMessage(
  result: AnalyticsExecutionResult,
  parsed: ParsedAnalyticsQuery
): { text: string; blocks: SlackBlock[] } {
  if (result.queryType === "unknown" || result.queryType === "help") {
    return buildSupportedExamplesBlocks(result.queryType === "unknown");
  }

  const footerBlock: SlackBlock = {
    type: "context",
    elements: [
      {
        type: "mrkdwn",
        text: "_Data retrieved from 88_Stream._",
      },
    ],
  };

  if (result.totals.reelCount === 0 && result.queryType !== "comparison") {
    const emptyText = `📊 *${result.subjectLabel} — ${result.periodLabel} Reel Analytics*\n\nNo Reels found for this period.\n_Data retrieved from 88_Stream._`;
    return {
      text: emptyText,
      blocks: [
        {
          type: "section",
          text: {
            type: "mrkdwn",
            text: `📊 *${result.subjectLabel} — ${result.periodLabel} Reel Analytics*\n\n• Total Reels: 0\n• ${result.missingMetricsNotice ?? "No Reel data available for this period."}`,
          },
        },
        footerBlock,
      ],
    };
  }

  if (result.queryType === "comparison" && result.comparisonTotals) {
    const m = parsed.primaryMetric;
    const label = METRIC_LABELS[m].replace(/^Total /, "");
    const lines = [
      `📊 *${result.subjectLabel} — ${result.periodLabel} vs ${result.comparisonPeriodLabel}*`,
      "",
      `• *${result.periodLabel}:* ${fmt(result.totals[m])} ${label.toLowerCase()} (${result.totals.reelCount} Reels)`,
      `• *${result.comparisonPeriodLabel}:* ${fmt(result.comparisonTotals[m])} ${label.toLowerCase()} (${result.comparisonTotals.reelCount} Reels)`,
      `• *Change:* ${formatMetricDelta(result.totals[m], result.comparisonTotals[m])}`,
    ];
    return {
      text: lines.join("\n"),
      blocks: [
        {
          type: "section",
          text: { type: "mrkdwn", text: lines.join("\n") },
        },
        footerBlock,
      ],
    };
  }

  if (result.queryType === "top_influencer") {
    const metric = parsed.primaryMetric === "reshares" ? "shares" : parsed.primaryMetric;
    const rankings = result.influencerRankings ?? [];
    const lines = rankings.map((inf, idx) => {
      const name = inf.displayName
        ? `${inf.displayName} (@${inf.influencerHandle})`
        : `@${inf.influencerHandle}`;
      return `${idx + 1}. *${name}* — ${fmt(inf[metric])} ${metric} (${inf.reelCount} Reels, ${fmt(inf.views)} views)`;
    });

    const header = `🏆 *Top Influencers by ${metric.toUpperCase()} — ${result.periodLabel}*`;
    return {
      text: `${header}\n${lines.join("\n")}`,
      blocks: [
        {
          type: "section",
          text: {
            type: "mrkdwn",
            text: `${header}\n\n${lines.join("\n")}`,
          },
        },
        footerBlock,
      ],
    };
  }

  if (
    (result.queryType === "top_reels" || result.queryType === "lowest_reels") &&
    result.rankedReels
  ) {
    const isLowest = result.queryType === "lowest_reels";
    const titlePrefix = isLowest ? "📉 Lowest-Performing Reels" : "🔥 Top Reels";
    const metric = parsed.primaryMetric;
    const header = `${titlePrefix} (${result.subjectLabel} · ${result.periodLabel} · by ${metric})`;

    const lines = result.rankedReels.map((reel, idx) => {
      const creator = reel.influencerHandle
        ? `@${reel.influencerHandle}`
        : reel.brandName || "Reel";
      const link = reel.permalink ? `<${reel.permalink}|Watch>` : "No link";
      return `${idx + 1}. *${creator}* — ${fmt(reel[metric])} ${metric} (👁️ ${fmt(reel.views)} · 📣 ${fmt(reel.reach)} · ❤️ ${fmt(reel.likes)}) · ${link}`;
    });

    return {
      text: `${header}\n${lines.join("\n")}`,
      blocks: [
        {
          type: "section",
          text: {
            type: "mrkdwn",
            text: `*${header}*\n\n${lines.join("\n")}`,
          },
        },
        footerBlock,
      ],
    };
  }

  // Default: summary
  const summaryLines = [
    `📊 *${result.subjectLabel} — ${result.periodLabel} Reel Analytics*`,
    "",
    `• Total Reels: ${fmt(result.totals.reelCount)}`,
    `• Total Reach: ${fmt(result.totals.reach)}`,
    `• Total Views: ${fmt(result.totals.views)}`,
    `• Total Likes: ${fmt(result.totals.likes)}`,
    `• Total Comments: ${fmt(result.totals.comments)}`,
    `• Total Shares: ${fmt(result.totals.shares)}`,
  ];

  if (result.missingMetricsNotice) {
    summaryLines.push("", `_${result.missingMetricsNotice}_`);
  }

  return {
    text: summaryLines.join("\n"),
    blocks: [
      {
        type: "section",
        text: {
          type: "mrkdwn",
          text: summaryLines.join("\n"),
        },
      },
      footerBlock,
    ],
  };
}
