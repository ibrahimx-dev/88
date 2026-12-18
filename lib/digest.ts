import type { SupabaseClient } from "@supabase/supabase-js";
import { syncWorkspaceMetrics } from "@/lib/meta";
import {
  buildDailyDigestBlocks,
  filterTrialReelDuplicates,
  getLastWeekSameWeekdayRangeIst,
  groupReelsByBrand,
  isBrandDigestDue,
  postSlackMessage,
  type BrandDigestItem,
} from "@/lib/slack";
import { buildNoPostMessage, formatCalendarDate } from "@/lib/no-post-message";
import type { MetricTotals, ReelMetric, Workspace } from "@/lib/types";

export interface DigestRunResult {
  workspaceId: string;
  workspaceName: string;
  discoveredCount: number;
  syncedCount: number;
  targetDateIst: string;
  totals: MetricTotals;
  deltas: MetricTotals;
  postedToSlack: boolean;
  brandsSent?: string[];
  skippedReason?: string;
  syncWarnings?: string[];
  slackError?: string;
}

// In-memory idempotency guard for warm runtimes (complemented by DB `report_deliveries`)
const sentTodayByBrand = new Map<string, string>();

async function hasDigestBeenSentForPeriod(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  adminSupabase: SupabaseClient<any, any, any>,
  params: {
    workspaceId: string;
    brandKey: string;
    dateKey: string;
    periodStartIso: string;
    periodEndIso: string;
  }
): Promise<boolean> {
  const memKey = `${params.workspaceId}:${params.brandKey}`;
  if (sentTodayByBrand.get(memKey) === params.dateKey) {
    return true;
  }

  const { data, error } = await adminSupabase
    .from("report_deliveries")
    .select("id")
    .eq("workspace_id", params.workspaceId)
    .eq("report_type", "daily_digest")
    .eq("period_start", params.periodStartIso)
    .eq("period_end", params.periodEndIso)
    .eq("status", "sent")
    .limit(1)
    .maybeSingle();

  if (!error && data?.id) {
    sentTodayByBrand.set(memKey, params.dateKey);
    return true;
  }

  return false;
}

async function recordDigestDelivery(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  adminSupabase: SupabaseClient<any, any, any>,
  params: {
    workspaceId: string;
    brandKey: string;
    dateKey: string;
    periodStartIso: string;
    periodEndIso: string;
    channelId: string;
    messageTs?: string;
  }
) {
  sentTodayByBrand.set(`${params.workspaceId}:${params.brandKey}`, params.dateKey);

  // Best-effort insert into report_deliveries (ignored if table isn't migrated)
  await adminSupabase.from("report_deliveries").insert({
    workspace_id: params.workspaceId,
    report_type: "daily_digest",
    period_start: params.periodStartIso,
    period_end: params.periodEndIso,
    slack_channel_id: params.channelId,
    slack_message_ts: params.messageTs ?? null,
    status: "sent",
    delivered_at: new Date().toISOString(),
  });
}

// ─── helper: derive target calendar date labels from the range startIso ───────
// range.startIso is local midnight UTC for the target day (IST 00:00 − 5h30m).
// Adding the IST offset back gives noon on the correct calendar date.
function targetDateLabels(startIso: string) {
  const ms = new Date(startIso).getTime() + 5.5 * 60 * 60 * 1000;
  const d = new Date(ms);
  return formatCalendarDate(d.getUTCFullYear(), d.getUTCMonth() + 1, d.getUTCDate());
}

// ─── helper: post a no-post message per matching brand ────────────────────────
async function sendNoPostMessages(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  adminSupabase: SupabaseClient<any, any, any>,
  params: {
    workspace: Workspace;
    matchingBrands: Array<{
      id?: string | null;
      brand_name?: string | null;
      slack_channel_id?: string | null;
      digest_time?: string | null;
      digest_timezone?: string | null;
    }>;
    weekday: string;
    dateLabel: string;
    periodStartIso: string;
    periodEndIso: string;
    botToken: string;
    now: Date;
  }
): Promise<{ brandsSent: string[]; slackError?: string }> {
  const { workspace, matchingBrands, weekday, dateLabel, periodStartIso, periodEndIso, botToken, now } = params;
  const brandsSent: string[] = [];
  let slackError: string | undefined;

  for (const b of matchingBrands) {
    const channelId = (b.slack_channel_id as string | null | undefined) ?? workspace.digest_channel_id;
    if (!channelId) continue;

    const tz = String(b.digest_timezone || "Asia/Kolkata");
    const { dateKey } = isBrandDigestDue(now, String(b.digest_time || "19:00"), tz);

    const alreadySent = await hasDigestBeenSentForPeriod(adminSupabase, {
      workspaceId: workspace.id,
      brandKey: String(b.id || b.brand_name).toLowerCase(),
      dateKey,
      periodStartIso,
      periodEndIso,
    });
    if (alreadySent) continue;

    const brandName = String(b.brand_name ?? "");
    const msg = buildNoPostMessage(brandName, weekday, dateLabel);
    const slackRes = await postSlackMessage({
      token: botToken,
      channel: channelId,
      text: msg.text,
      blocks: msg.blocks,
    });

    if (slackRes.ok) {
      brandsSent.push(brandName);
      await recordDigestDelivery(adminSupabase, {
        workspaceId: workspace.id,
        brandKey: String(b.id || b.brand_name).toLowerCase(),
        dateKey,
        periodStartIso,
        periodEndIso,
        channelId,
        messageTs: slackRes.ts,
      });
    } else {
      slackError = slackRes.error ?? "Slack post failed";
    }
  }

  return { brandsSent, slackError };
}

/**
 * Syncs Reels & insights, then posts a Slack digest in IST (`Asia/Kolkata`)
 * strictly for Reels published on the exact calendar day 7 days ago (`today_ist - 7 days`).
 * When `respectSchedule` is true (per-minute cron), only sends once per day at or after
 * each brand's configured `digest_time` in `digest_timezone`.
 *
 * When no reels exist on the target day (or all are trial duplicates), posts a
 * "No post was published by {Brand} last week on {Weekday}, {D Mon YYYY}." message
 * per brand instead of silently skipping.
 */
export async function runWorkspaceDailyDigest(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  adminSupabase: SupabaseClient<any, any, any>,
  workspace: Workspace,
  options?: {
    clientName?: string;
    now?: Date;
    brandFilter?: string;
    respectSchedule?: boolean;
  }
): Promise<DigestRunResult> {
  const now = options?.now ?? new Date();
  // No default brand filter — when nothing is passed, process ALL active brands.
  const brandFilterNorm = options?.brandFilter?.trim().toLowerCase() ?? "";

  // Compute exact `today_ist - 7 days` calendar day (00:00:00 to 23:59:59.999 IST)
  const range = getLastWeekSameWeekdayRangeIst(now);
  const targetDateLabel = `Last ${range.weekdayLabel} (${range.dateLabel} IST)`;

  const emptyTotals: MetricTotals = {
    views: 0,
    reach: 0,
    likes: 0,
    comments: 0,
    shares: 0,
  };

  // Load active brand accounts
  const { data: brandRows } = await adminSupabase
    .from("brand_accounts")
    .select(
      "id, brand_name, instagram_handle, slack_channel_id, digest_time, digest_timezone"
    )
    .eq("workspace_id", workspace.id)
    .eq("is_active", true);

  const brandChannelById = new Map<string, string>();
  const brandHandleById = new Map<string, string>();
  const matchingBrands = (brandRows ?? []).filter((b) =>
    brandFilterNorm
      ? String(b.brand_name ?? "")
          .toLowerCase()
          .includes(brandFilterNorm)
      : true
  );

  for (const b of brandRows ?? []) {
    if (b.id && b.slack_channel_id) {
      brandChannelById.set(b.id, b.slack_channel_id);
    }
    if (b.id && b.instagram_handle) {
      brandHandleById.set(b.id, b.instagram_handle);
    }
  }

  // When running via automated cron, check if any matching brand is due right now
  if (options?.respectSchedule) {
    let anyDueAndUnsent = false;
    let lastScheduleNote = "";

    for (const b of matchingBrands) {
      const tz = String(b.digest_timezone || "Asia/Kolkata");
      const targetTime = String(b.digest_time || "19:00");
      const dueCheck = isBrandDigestDue(now, targetTime, tz);

      if (!dueCheck.due) {
        lastScheduleNote = `${b.brand_name} scheduled for ${targetTime} ${tz} (now ${dueCheck.currentTime}).`;
        continue;
      }

      const alreadySent = await hasDigestBeenSentForPeriod(adminSupabase, {
        workspaceId: workspace.id,
        brandKey: String(b.id || b.brand_name).toLowerCase(),
        dateKey: dueCheck.dateKey,
        periodStartIso: range.startIso,
        periodEndIso: range.endIso,
      });

      if (alreadySent) {
        lastScheduleNote = `${b.brand_name} already sent today (${dueCheck.dateKey}).`;
        continue;
      }

      anyDueAndUnsent = true;
    }

    if (!anyDueAndUnsent) {
      return {
        workspaceId: workspace.id,
        workspaceName: workspace.name,
        discoveredCount: 0,
        syncedCount: 0,
        targetDateIst: targetDateLabel,
        totals: { ...emptyTotals },
        deltas: { ...emptyTotals },
        postedToSlack: false,
        skippedReason:
          lastScheduleNote || "No active brand digest due at this minute.",
      };
    }
  }

  // 1. Auto-discover brand Reels & sync fresh metrics from Meta Graph API
  const syncResult = await syncWorkspaceMetrics(adminSupabase, workspace, {
    brandFilter: brandFilterNorm || undefined,
  });

  // 2. Fetch ONLY Reels posted on exact `today_ist - 7 days`
  let { data: reels, error: reelsError } = await adminSupabase
    .from("reels")
    .select(
      "id, permalink, caption, instagram_media_id, published_at, brand_account_id, brand_name, influencer_channels(influencer_handle, campaign_tag, brand_name, reel_url)"
    )
    .eq("workspace_id", workspace.id)
    .gte("published_at", range.startIso)
    .lte("published_at", range.endIso)
    .order("published_at", { ascending: false });

  if (
    reelsError?.message.includes("brand_name") ||
    reelsError?.message.includes("brand_account_id") ||
    reelsError?.message.includes("reel_url")
  ) {
    const retry = await adminSupabase
      .from("reels")
      .select(
        "id, permalink, caption, instagram_media_id, published_at, influencer_channels(influencer_handle, campaign_tag)"
      )
      .eq("workspace_id", workspace.id)
      .gte("published_at", range.startIso)
      .lte("published_at", range.endIso)
      .order("published_at", { ascending: false });
    reels = retry.data as typeof reels;
    reelsError = retry.error;
  }

  if (reelsError) {
    throw new Error(`Failed to fetch reels for digest: ${reelsError.message}`);
  }

  // 3. No reels on the target date → post a "no post" message per brand instead of skipping.
  if (!reels || reels.length === 0) {
    const botToken = workspace.slack_bot_token || process.env.SLACK_BOT_TOKEN;
    if (!botToken) {
      return {
        workspaceId: workspace.id,
        workspaceName: workspace.name,
        discoveredCount: syncResult.discoveredCount,
        syncedCount: syncResult.syncedCount,
        targetDateIst: targetDateLabel,
        totals: { ...emptyTotals },
        deltas: { ...emptyTotals },
        postedToSlack: false,
        slackError: "Missing Slack Bot Token in workspace settings.",
        ...(syncResult.warnings.length > 0 ? { syncWarnings: syncResult.warnings } : {}),
      };
    }

    const { weekday, date: dateLabel } = targetDateLabels(range.startIso);
    const { brandsSent, slackError } = await sendNoPostMessages(adminSupabase, {
      workspace,
      matchingBrands,
      weekday,
      dateLabel,
      periodStartIso: range.startIso,
      periodEndIso: range.endIso,
      botToken,
      now,
    });

    return {
      workspaceId: workspace.id,
      workspaceName: workspace.name,
      discoveredCount: syncResult.discoveredCount,
      syncedCount: syncResult.syncedCount,
      targetDateIst: targetDateLabel,
      totals: { ...emptyTotals },
      deltas: { ...emptyTotals },
      postedToSlack: brandsSent.length > 0,
      ...(brandsSent.length > 0 ? { brandsSent } : {}),
      ...(slackError && brandsSent.length === 0 ? { slackError } : {}),
      ...(syncResult.warnings.length > 0 ? { syncWarnings: syncResult.warnings } : {}),
    };
  }

  const totals: MetricTotals = { ...emptyTotals, reshares: 0 };
  const previousTotals: MetricTotals = { ...emptyTotals };
  const items: BrandDigestItem[] = [];
  const brandTargetChannel = new Map<string, string>();
  const twentyHoursAgoMs = now.getTime() - 20 * 60 * 60 * 1000;

  for (const reel of reels) {
    if (
      (reel as { is_shared_to_feed?: boolean | null }).is_shared_to_feed ===
      false
    ) {
      continue;
    }

    const { data: snapshots } = await adminSupabase
      .from("reel_metrics")
      .select("*")
      .eq("reel_id", reel.id)
      .order("recorded_at", { ascending: false })
      .limit(30);

    const rows = (snapshots ?? []) as ReelMetric[];
    const latest =
      rows.find(
        (r) =>
          Number(r.views ?? 0) > 0 ||
          Number(r.reach ?? 0) > 0 ||
          Number(r.likes ?? 0) > 0 ||
          Number(r.comments ?? 0) > 0 ||
          Number(r.shares ?? 0) > 0 ||
          (r.reshares !== null && r.reshares !== undefined)
      ) ?? rows[0];

    const latestViews = Number(latest?.views ?? 0);
    const latestReach = Number(latest?.reach ?? 0);
    const latestLikes = Number(latest?.likes ?? 0);
    const latestComments = Number(latest?.comments ?? 0);
    const latestShares = Number(latest?.shares ?? 0);

    const prior =
      rows.find(
        (r) =>
          latest &&
          r.id !== latest.id &&
          new Date(r.recorded_at).getTime() <= twentyHoursAgoMs
      ) ?? rows.find((r) => latest && r.id !== latest.id);

    const priorViews = prior ? Number(prior.views ?? 0) : latestViews;
    const priorReach = prior ? Number(prior.reach ?? 0) : latestReach;
    const priorLikes = prior ? Number(prior.likes ?? 0) : latestLikes;
    const priorComments = prior ? Number(prior.comments ?? 0) : latestComments;
    const priorShares = prior ? Number(prior.shares ?? 0) : latestShares;

    const chRel = reel.influencer_channels as unknown as
      | {
          influencer_handle?: string;
          campaign_tag?: string | null;
          brand_name?: string | null;
          reel_url?: string | null;
        }
      | Array<{
          influencer_handle?: string;
          campaign_tag?: string | null;
          brand_name?: string | null;
          reel_url?: string | null;
        }>
      | null;
    const chObj = Array.isArray(chRel) ? chRel[0] : chRel;

    const brandId = (reel as { brand_account_id?: string | null })
      .brand_account_id;
    const brandName =
      options?.clientName ||
      (reel as { brand_name?: string | null }).brand_name ||
      chObj?.brand_name ||
      chObj?.campaign_tag ||
      workspace.name;

    if (brandId && brandChannelById.has(brandId)) {
      brandTargetChannel.set(brandName, brandChannelById.get(brandId)!);
    }

    const handle =
      chObj?.influencer_handle ||
      (brandId ? brandHandleById.get(brandId) : undefined) ||
      reel.instagram_media_id;

    items.push({
      brandName,
      handle,
      campaignTag: chObj?.campaign_tag ?? null,
      permalink: reel.permalink || chObj?.reel_url || null,
      caption: (reel as { caption?: string | null }).caption ?? null,
      publishedAt:
        (reel as { published_at?: string | null }).published_at ?? null,
      views: latestViews,
      reach: latestReach,
      likes: latestLikes,
      comments: latestComments,
      shares: latestShares,
      reshares:
        latest?.reshares !== null && latest?.reshares !== undefined
          ? Number(latest.reshares)
          : null,
      priorViews,
      priorReach,
      priorLikes,
      priorComments,
      priorShares,
    });
  }

  const filteredItems = brandFilterNorm
    ? items.filter((it) =>
        it.brandName.toLowerCase().includes(brandFilterNorm)
      )
    : items;

  const { kept: dedupedItems } = filterTrialReelDuplicates(
    filteredItems.map((it, idx) => ({
      ...it,
      id: `${it.brandName}:${it.handle}:${it.permalink ?? idx}`,
      timestamp: it.publishedAt ?? null,
    }))
  );

  // All reels were trial duplicates → post a "no post" message per brand.
  if (dedupedItems.length === 0) {
    delete totals.reshares;
    const botToken = workspace.slack_bot_token || process.env.SLACK_BOT_TOKEN;
    if (!botToken) {
      return {
        workspaceId: workspace.id,
        workspaceName: workspace.name,
        discoveredCount: syncResult.discoveredCount,
        syncedCount: syncResult.syncedCount,
        targetDateIst: targetDateLabel,
        totals: { ...emptyTotals },
        deltas: { ...emptyTotals },
        postedToSlack: false,
        slackError: "Missing Slack Bot Token in workspace settings.",
        ...(syncResult.warnings.length > 0 ? { syncWarnings: syncResult.warnings } : {}),
      };
    }

    const { weekday, date: dateLabel } = targetDateLabels(range.startIso);
    const { brandsSent, slackError } = await sendNoPostMessages(adminSupabase, {
      workspace,
      matchingBrands,
      weekday,
      dateLabel,
      periodStartIso: range.startIso,
      periodEndIso: range.endIso,
      botToken,
      now,
    });

    return {
      workspaceId: workspace.id,
      workspaceName: workspace.name,
      discoveredCount: syncResult.discoveredCount,
      syncedCount: syncResult.syncedCount,
      targetDateIst: targetDateLabel,
      totals: { ...emptyTotals },
      deltas: { ...emptyTotals },
      postedToSlack: brandsSent.length > 0,
      ...(brandsSent.length > 0 ? { brandsSent } : {}),
      ...(slackError && brandsSent.length === 0 ? { slackError } : {}),
      ...(syncResult.warnings.length > 0 ? { syncWarnings: syncResult.warnings } : {}),
    };
  }

  totals.views = 0;
  totals.reach = 0;
  totals.likes = 0;
  totals.comments = 0;
  totals.shares = 0;
  let dedupReshares: number | undefined;

  for (const it of dedupedItems) {
    totals.views += it.views;
    totals.reach += it.reach;
    totals.likes += it.likes;
    totals.comments += it.comments;
    totals.shares += it.shares;
    if (it.reshares !== null && it.reshares !== undefined) {
      dedupReshares = (dedupReshares ?? 0) + it.reshares;
    }
    previousTotals.views += it.priorViews;
    previousTotals.reach += it.priorReach;
    previousTotals.likes += it.priorLikes;
    previousTotals.comments += it.priorComments;
    previousTotals.shares += it.priorShares;
  }

  if (dedupReshares !== undefined) {
    totals.reshares = dedupReshares;
  } else {
    delete totals.reshares;
  }

  const deltas: MetricTotals = {
    views: totals.views - previousTotals.views,
    reach: totals.reach - previousTotals.reach,
    likes: totals.likes - previousTotals.likes,
    comments: totals.comments - previousTotals.comments,
    shares: totals.shares - previousTotals.shares,
  };

  const botToken = workspace.slack_bot_token || process.env.SLACK_BOT_TOKEN;
  if (!botToken) {
    return {
      workspaceId: workspace.id,
      workspaceName: workspace.name,
      discoveredCount: syncResult.discoveredCount,
      syncedCount: syncResult.syncedCount,
      targetDateIst: targetDateLabel,
      totals,
      deltas,
      postedToSlack: false,
      ...(syncResult.warnings.length > 0
        ? { syncWarnings: syncResult.warnings }
        : {}),
      slackError: "Missing Slack Bot Token in workspace settings.",
    };
  }

  const todayIstLabel = new Intl.DateTimeFormat("en-IN", {
    timeZone: "Asia/Kolkata",
    dateStyle: "medium",
  }).format(now);

  const brandGroups = groupReelsByBrand(dedupedItems);
  const brandsSent: string[] = [];
  let lastSlackError: string | undefined;

  for (const [brandName, brandItems] of brandGroups.entries()) {
    const targetChannel =
      brandTargetChannel.get(brandName) || workspace.digest_channel_id;
    if (!targetChannel) {
      lastSlackError = `No Slack channel configured for brand "${brandName}". Set a channel on the Brand Accounts page or set a fallback channel in Integrations & Settings.`;
      continue;
    }

    const brandTotals: MetricTotals = { ...emptyTotals };
    const brandPrior: MetricTotals = { ...emptyTotals };
    let brandResharesTotal: number | undefined;

    for (const it of brandItems) {
      brandTotals.views += it.views;
      brandTotals.reach += it.reach;
      brandTotals.likes += it.likes;
      brandTotals.comments += it.comments;
      brandTotals.shares += it.shares;
      if (it.reshares !== null && it.reshares !== undefined) {
        brandResharesTotal = (brandResharesTotal ?? 0) + it.reshares;
      }

      brandPrior.views += it.priorViews;
      brandPrior.reach += it.priorReach;
      brandPrior.likes += it.priorLikes;
      brandPrior.comments += it.priorComments;
      brandPrior.shares += it.priorShares;
    }

    if (brandResharesTotal !== undefined) {
      brandTotals.reshares = brandResharesTotal;
    }

    const brandDeltas: MetricTotals = {
      views: brandTotals.views - brandPrior.views,
      reach: brandTotals.reach - brandPrior.reach,
      likes: brandTotals.likes - brandPrior.likes,
      comments: brandTotals.comments - brandPrior.comments,
      shares: brandTotals.shares - brandPrior.shares,
    };

    const blocks = buildDailyDigestBlocks({
      workspaceName: workspace.name,
      clientName: brandName,
      dateLabel: `${todayIstLabel} (IST)`,
      windowLabel: targetDateLabel,
      trackedReelsCount: brandItems.length,
      totals: brandTotals,
      deltas: brandDeltas,
      topReels: brandItems,
    });

    const slackRes = await postSlackMessage({
      token: botToken,
      channel: targetChannel,
      text: `${brandName} — ${targetDateLabel} Reel Reach Digest`,
      blocks,
    });

    if (slackRes.ok) {
      brandsSent.push(brandName);
      const matchedBrand = matchingBrands.find(
        (b) =>
          String(b.brand_name ?? "").toLowerCase() === brandName.toLowerCase()
      );
      const tz = String(matchedBrand?.digest_timezone || "Asia/Kolkata");
      const { dateKey } = isBrandDigestDue(
        now,
        String(matchedBrand?.digest_time || "19:00"),
        tz
      );
      await recordDigestDelivery(adminSupabase, {
        workspaceId: workspace.id,
        brandKey: String(matchedBrand?.id || brandName).toLowerCase(),
        dateKey,
        periodStartIso: range.startIso,
        periodEndIso: range.endIso,
        channelId: targetChannel,
        messageTs: slackRes.ts,
      });
    } else {
      lastSlackError = slackRes.error ?? "Slack post failed";
    }
  }

  return {
    workspaceId: workspace.id,
    workspaceName: workspace.name,
    discoveredCount: syncResult.discoveredCount,
    syncedCount: syncResult.syncedCount,
    targetDateIst: targetDateLabel,
    totals,
    deltas,
    postedToSlack: brandsSent.length > 0,
    brandsSent,
    ...(syncResult.warnings.length > 0
      ? { syncWarnings: syncResult.warnings }
      : {}),
    ...(lastSlackError && brandsSent.length === 0
      ? { slackError: lastSlackError }
      : {}),
  };
}
