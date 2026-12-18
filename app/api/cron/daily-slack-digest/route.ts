import { NextRequest, NextResponse } from "next/server";
import {
  createAdminClient,
  getOrCreateActiveWorkspace,
} from "@/lib/supabase/admin";
import {
  buildDailyStatusBlocks,
  getNowInTimezone,
  postSlackMessage,
  type DailyStatusReel,
} from "@/lib/slack";
import type { ReelMetric } from "@/lib/types";

// ─── helpers ────────────────────────────────────────────────────────────────

/** Returns the YYYY-MM-DD calendar date that is `daysBack` days before `now` in IST. */
function getTargetDateIst(now: Date, daysBack = 7): string {
  const { dateKey } = getNowInTimezone(now, "Asia/Kolkata");
  const [y, m, d] = dateKey.split("-").map(Number);
  const target = new Date(Date.UTC(y, m - 1, d - daysBack));
  const yy = target.getUTCFullYear();
  const mm = String(target.getUTCMonth() + 1).padStart(2, "0");
  const dd = String(target.getUTCDate()).padStart(2, "0");
  return `${yy}-${mm}-${dd}`;
}

/**
 * Converts a YYYY-MM-DD date into inclusive [start, end] ISO timestamps
 * spanning the full calendar day in IST (UTC+5:30).
 */
function istDayRange(dateKey: string): { startIso: string; endIso: string } {
  // IST is UTC+05:30 → 00:00 IST = 18:30 previous UTC day
  //                     23:59:59.999 IST = 18:29:59.999 UTC same day
  const [y, m, d] = dateKey.split("-").map(Number);
  const IST_OFFSET_MS = 5.5 * 60 * 60 * 1000;
  const startIso = new Date(
    Date.UTC(y, m - 1, d, 0, 0, 0, 0) - IST_OFFSET_MS
  ).toISOString();
  const endIso = new Date(
    Date.UTC(y, m - 1, d, 23, 59, 59, 999) - IST_OFFSET_MS
  ).toISOString();
  return { startIso, endIso };
}

/** Posts to either Slack Bot API or incoming webhook, whichever is available. */
async function postToSlack(params: {
  botToken: string | null | undefined;
  webhookUrl: string | null | undefined;
  channelId: string | null | undefined;
  text: string;
  blocks: ReturnType<typeof buildDailyStatusBlocks>;
}): Promise<{ ok: boolean; ts?: string; error?: string }> {
  const { botToken, webhookUrl, channelId, text, blocks } = params;

  // Prefer Bot API when both token and channelId are available
  if (botToken && channelId) {
    return postSlackMessage({ token: botToken, channel: channelId, text, blocks });
  }

  // Fallback to incoming webhook
  if (webhookUrl) {
    try {
      const res = await fetch(webhookUrl, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ text, blocks }),
      });
      if (res.ok) return { ok: true };
      const body = await res.text();
      return { ok: false, error: body || `HTTP ${res.status}` };
    } catch (err) {
      return {
        ok: false,
        error: err instanceof Error ? err.message : "Webhook fetch failed",
      };
    }
  }

  return {
    ok: false,
    error: "No Slack delivery method configured (SLACK_BOT_TOKEN + channel, or SLACK_WEBHOOK_URL).",
  };
}

// ─── idempotency ─────────────────────────────────────────────────────────────

/** In-memory guard for warm Lambda re-use within the same day. */
const sentTodayCache = new Map<string, string>(); // key → dateKey

async function alreadySentToday(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  supabase: ReturnType<typeof createAdminClient>,
  workspaceId: string,
  brandId: string,
  dateKey: string,
  startIso: string,
  endIso: string
): Promise<boolean> {
  const cacheKey = `${workspaceId}:${brandId}`;
  if (sentTodayCache.get(cacheKey) === dateKey) return true;

  const { data } = await supabase
    .from("report_deliveries")
    .select("id")
    .eq("workspace_id", workspaceId)
    .eq("report_type", "daily_digest")
    .eq("period_start", startIso)
    .eq("period_end", endIso)
    .eq("status", "sent")
    .limit(1)
    .maybeSingle();

  if (data?.id) {
    sentTodayCache.set(cacheKey, dateKey);
    return true;
  }
  return false;
}

async function markSent(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  supabase: ReturnType<typeof createAdminClient>,
  workspaceId: string,
  brandId: string,
  dateKey: string,
  startIso: string,
  endIso: string,
  channelId: string,
  messageTs?: string
) {
  sentTodayCache.set(`${workspaceId}:${brandId}`, dateKey);
  // Best-effort — silently ignore if report_deliveries table isn't migrated yet
  await supabase.from("report_deliveries").insert({
    workspace_id: workspaceId,
    report_type: "daily_digest",
    period_start: startIso,
    period_end: endIso,
    slack_channel_id: channelId,
    slack_message_ts: messageTs ?? null,
    status: "sent",
    delivered_at: new Date().toISOString(),
    summary_payload: { source: "daily-slack-digest", brandId, dateKey },
    error_message: null,
  });
}

// ─── route handler ────────────────────────────────────────────────────────────

/**
 * GET /api/cron/daily-slack-digest
 *
 * Protected by `Authorization: Bearer <CRON_SECRET>`.
 * Scheduled once daily in vercel.json at 0 4 * * * (09:30 IST).
 *
 * For every active brand in the workspace:
 *   - Finds all Reels published on the date that was exactly 7 days ago (IST).
 *   - Posts a Slack message whether or not any Reels exist on that date.
 *   - Skips brands already sent today (idempotent).
 *
 * Query param `?force=1` bypasses the idempotency check (for testing).
 */
export async function GET(request: NextRequest) {
  try {
    // ── auth ────────────────────────────────────────────────────────────────
    const cronSecret = process.env.CRON_SECRET;
    const authHeader = request.headers.get("authorization");

    if (!cronSecret || authHeader !== `Bearer ${cronSecret}`) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const force =
      request.nextUrl.searchParams.get("force") === "1" ||
      request.nextUrl.searchParams.get("force") === "true";

    const now = new Date();
    const targetDate = getTargetDateIst(now);
    const { startIso, endIso } = istDayRange(targetDate);
    const { dateKey } = getNowInTimezone(now, "Asia/Kolkata");

    const supabase = createAdminClient();
    const workspace = await getOrCreateActiveWorkspace(supabase);

    const botToken =
      workspace.slack_bot_token || process.env.SLACK_BOT_TOKEN || null;
    const webhookUrl = process.env.SLACK_WEBHOOK_URL || null;

    // ── load active brands ───────────────────────────────────────────────────
    const { data: brands, error: brandsError } = await supabase
      .from("brand_accounts")
      .select("id, brand_name, slack_channel_id, slack_channel_name")
      .eq("workspace_id", workspace.id)
      .eq("is_active", true)
      .order("brand_name", { ascending: true });

    if (brandsError) {
      return NextResponse.json(
        { error: `Failed to load brands: ${brandsError.message}` },
        { status: 500 }
      );
    }

    if (!brands || brands.length === 0) {
      return NextResponse.json({
        ok: true,
        message: "No active brands configured.",
        targetDate,
        results: [],
      });
    }

    // ── process each brand ───────────────────────────────────────────────────
    const results: Array<{
      brand: string;
      status: "sent" | "skipped" | "no_channel" | "error";
      reelCount: number;
      reason?: string;
      slackTs?: string;
    }> = [];

    for (const brand of brands) {
      const brandId = String(brand.id);
      const brandName = String(brand.brand_name);
      const channelId = brand.slack_channel_id as string | null | undefined
        ?? workspace.digest_channel_id
        ?? null;

      // ── idempotency check ──────────────────────────────────────────────────
      if (!force) {
        const sent = await alreadySentToday(
          supabase,
          workspace.id,
          brandId,
          dateKey,
          startIso,
          endIso
        );
        if (sent) {
          results.push({
            brand: brandName,
            status: "skipped",
            reelCount: 0,
            reason: `Already sent for ${dateKey}.`,
          });
          continue;
        }
      }

      // ── no Slack delivery method ───────────────────────────────────────────
      if (!botToken && !webhookUrl) {
        results.push({
          brand: brandName,
          status: "no_channel",
          reelCount: 0,
          reason: "No Slack delivery method configured.",
        });
        continue;
      }

      if (!channelId && !webhookUrl) {
        results.push({
          brand: brandName,
          status: "no_channel",
          reelCount: 0,
          reason: "Brand has no Slack channel configured and SLACK_WEBHOOK_URL is not set.",
        });
        continue;
      }

      // ── fetch reels published on target date ───────────────────────────────
      let reelRows: Array<{
        id: string;
        permalink: string | null;
        caption: string | null;
        instagram_media_id: string;
        published_at: string;
        is_shared_to_feed?: boolean | null;
        influencer_channels?: {
          influencer_handle?: string;
        } | Array<{ influencer_handle?: string }> | null;
      }> = [];

      try {
        const { data: rawReels } = await supabase
          .from("reels")
          .select(
            "id, permalink, caption, instagram_media_id, published_at, is_shared_to_feed, influencer_channels(influencer_handle)"
          )
          .eq("workspace_id", workspace.id)
          .eq("brand_account_id", brandId)
          .gte("published_at", startIso)
          .lte("published_at", endIso)
          .order("published_at", { ascending: false });

        reelRows = (rawReels ?? []).filter(
          (r) => r.is_shared_to_feed !== false
        ) as typeof reelRows;
      } catch {
        // brand_account_id column may not be in schema cache — fall back to brand_name match
        const { data: rawReels } = await supabase
          .from("reels")
          .select(
            "id, permalink, caption, instagram_media_id, published_at, is_shared_to_feed, influencer_channels(influencer_handle)"
          )
          .eq("workspace_id", workspace.id)
          .eq("brand_name", brandName)
          .gte("published_at", startIso)
          .lte("published_at", endIso)
          .order("published_at", { ascending: false });

        reelRows = (rawReels ?? []).filter(
          (r) => r.is_shared_to_feed !== false
        ) as typeof reelRows;
      }

      // ── fetch latest metric for each reel ──────────────────────────────────
      const reelsWithMetrics: DailyStatusReel[] = await Promise.all(
        reelRows.map(async (reel) => {
          const chRaw = reel.influencer_channels;
          const ch = Array.isArray(chRaw) ? chRaw[0] : chRaw;
          const handle =
            ch?.influencer_handle ?? reel.instagram_media_id;

          const { data: metricRow } = await supabase
            .from("reel_metrics")
            .select("views, reach, likes, comments, shares")
            .eq("reel_id", reel.id)
            .order("recorded_at", { ascending: false })
            .limit(1)
            .maybeSingle();

          const m = metricRow as ReelMetric | null;
          return {
            handle,
            permalink: reel.permalink,
            caption: reel.caption,
            publishedAt: reel.published_at,
            views:    Number(m?.views    ?? 0),
            reach:    Number(m?.reach    ?? 0),
            likes:    Number(m?.likes    ?? 0),
            comments: Number(m?.comments ?? 0),
            shares:   Number(m?.shares   ?? 0),
          };
        })
      );

      // ── build and post message ─────────────────────────────────────────────
      const blocks = buildDailyStatusBlocks(brandName, targetDate, reelsWithMetrics);
      const text =
        reelsWithMetrics.length > 0
          ? `${brandName} — ${reelsWithMetrics.length} Reel(s) on ${targetDate} (7 days ago)`
          : `${brandName} — No post on ${targetDate} (7 days ago)`;

      const slackRes = await postToSlack({
        botToken,
        webhookUrl,
        channelId,
        text,
        blocks,
      });

      if (slackRes.ok) {
        await markSent(
          supabase,
          workspace.id,
          brandId,
          dateKey,
          startIso,
          endIso,
          channelId ?? "webhook",
          slackRes.ts
        );
        results.push({
          brand: brandName,
          status: "sent",
          reelCount: reelsWithMetrics.length,
          ...(slackRes.ts ? { slackTs: slackRes.ts } : {}),
        });
      } else {
        results.push({
          brand: brandName,
          status: "error",
          reelCount: reelsWithMetrics.length,
          reason: slackRes.error ?? "Slack post failed",
        });
      }
    }

    const sentCount    = results.filter((r) => r.status === "sent").length;
    const skippedCount = results.filter((r) => r.status === "skipped").length;
    const errorCount   = results.filter((r) => r.status === "error").length;

    return NextResponse.json({
      ok: true,
      targetDate,
      brandsProcessed: brands.length,
      sent: sentCount,
      skipped: skippedCount,
      errors: errorCount,
      results,
    });
  } catch (err) {
    return NextResponse.json(
      {
        error:
          err instanceof Error
            ? err.message
            : "Failed to run daily Slack digest",
      },
      { status: 500 }
    );
  }
}
