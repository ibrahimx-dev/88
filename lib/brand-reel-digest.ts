/**
 * lib/brand-reel-digest.ts
 *
 * Runner for the per-brand, once-daily Slack reel-stats digest.
 * Called by app/api/cron/brand-reel-digest/route.ts (every minute; Vercel cron).
 *
 * Adaptations from the sample provided:
 *  - Uses createAdminClient() (not getAdminClient) — already configured with
 *    db.schema = "stream88", so no .schema() chaining needed.
 *  - Uses postSlackMessage() from lib/slack.ts (returns { ok, ts?, error? })
 *    instead of a throwing fetch wrapper.
 *  - Reads workspace.slack_bot_token first, falls back to SLACK_BOT_TOKEN env.
 *  - Fixed syntax error in sample: Error template-literal → Error(string).
 *  - reshares column may be absent on older DB rows — treated as null safely.
 */

import { createAdminClient, getOrCreateActiveWorkspace } from "@/lib/supabase/admin";
import { postSlackMessage } from "@/lib/slack";
import { buildNoPostMessage, formatCalendarDate } from "@/lib/no-post-message";

// ─── constants ───────────────────────────────────────────────────────────────

const TZ_FALLBACK = "Asia/Kolkata";

// ─── local types ─────────────────────────────────────────────────────────────

interface BrandRow {
  id: string;
  brand_name: string;
  slack_channel_id: string;
  digest_time: string;        // "HH:MM" or "HH:MM:SS"
  digest_timezone: string | null;
  is_active: boolean;
}

interface ReelRow {
  id: string;
  published_at: string;
}

interface MetricRow {
  reel_id: string;
  views: number | null;
  reach: number | null;
  likes: number | null;
  comments: number | null;
  shares: number | null;
  reshares: number | null;
  recorded_at: string;
}

// ─── tiny helpers ─────────────────────────────────────────────────────────────

const pad = (n: number) => String(n).padStart(2, "0");
const fmtNum = (n: number) => n.toLocaleString("en-IN");

// ─── Intl-only timezone helpers (zero extra dependencies) ─────────────────────

function localParts(date: Date, tz: string) {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: tz,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hourCycle: "h23",
  }).formatToParts(date);

  const get = (t: string) =>
    Number(parts.find((p) => p.type === t)?.value ?? "0");

  return {
    y: get("year"),
    m: get("month"),
    d: get("day"),
    hh: get("hour"),
    mm: get("minute"),
    ss: get("second"),
  };
}

/** UTC offset of a timezone at a given instant, in milliseconds. */
function offsetMs(instant: Date, tz: string): number {
  const p = localParts(instant, tz);
  const asUtc = Date.UTC(p.y, p.m - 1, p.d, p.hh, p.mm, p.ss);
  const truncated = Math.floor(instant.getTime() / 1000) * 1000;
  return asUtc - truncated;
}

/** The UTC Date at which a local calendar date begins in the given timezone. */
function zonedMidnightToUtc(y: number, m: number, d: number, tz: string): Date {
  const guess = Date.UTC(y, m - 1, d);
  // Two-pass handles DST edges
  let t = guess - offsetMs(new Date(guess), tz);
  t = guess - offsetMs(new Date(t), tz);
  return new Date(t);
}

/** Add `delta` calendar days to a {y, m, d} tuple (UTC-safe). */
function addDays(y: number, m: number, d: number, delta: number) {
  const dt = new Date(Date.UTC(y, m - 1, d + delta));
  return { y: dt.getUTCFullYear(), m: dt.getUTCMonth() + 1, d: dt.getUTCDate() };
}

/** Human-readable weekday + date label for a {y, m, d} tuple. */
function labelFor(y: number, m: number, d: number) {
  const weekday = WEEKDAYS[new Date(Date.UTC(y, m - 1, d)).getUTCDay()];
  return { weekday, date: `${pad(d)} ${MONTHS[m - 1]} ${y}` };
}

/**
 * Returns true when the brand's digest is due.
 * "Due" = current local time is within 60 minutes after digest_time.
 * This window absorbs cron lag and handles midnight wrap correctly.
 */
function isDue(digestTime: string, now: Date, tz: string): boolean {
  const p = localParts(now, tz);
  const nowMin = p.hh * 60 + p.mm;
  const [h, m] = digestTime.split(":").map(Number);
  const diff = (nowMin - (h * 60 + m) + 1440) % 1440;
  return diff < 60;
}

// ─── Slack message builders ───────────────────────────────────────────────────
// buildNoPostMessage is imported from lib/no-post-message.ts

function buildStatsMessage(
  brand: string,
  weekday: string,
  date: string,
  tz: string,
  reels: ReelRow[],
  latest: Map<string, MetricRow>,
) {
  const timeFmt = new Intl.DateTimeFormat("en-GB", {
    timeZone: tz,
    hour: "2-digit",
    minute: "2-digit",
  });

  let totViews = 0, totReach = 0, totLikes = 0;
  let totComments = 0, totShares = 0, totReshares = 0;

  const reelBlocks = reels.map((r, i) => {
    const m = latest.get(r.id);
    const v  = Number(m?.views    ?? 0);
    const rc = Number(m?.reach    ?? 0);
    const lk = Number(m?.likes    ?? 0);
    const cm = Number(m?.comments ?? 0);
    const sh = Number(m?.shares   ?? 0);
    const rs = Number(m?.reshares ?? 0);

    totViews    += v;
    totReach    += rc;
    totLikes    += lk;
    totComments += cm;
    totShares   += sh;
    totReshares += rs;

    return {
      type: "section",
      text: {
        type: "mrkdwn",
        text:
          `*Reel ${i + 1}* · posted ${timeFmt.format(new Date(r.published_at))}\n` +
          `👁 Views: ${fmtNum(v)} · 📣 Reach: ${fmtNum(rc)}\n` +
          `❤️ Likes: ${fmtNum(lk)} · 💬 Comments: ${fmtNum(cm)} · 🔁 Shares: ${fmtNum(sh)} · ♻️ Reshares: ${fmtNum(rs)}`,
      },
    };
  });

  const text = `Reel stats for ${brand}, posted ${weekday} ${date} (7 days ago): ${reels.length} reel(s).`;

  return {
    text,
    blocks: [
      {
        type: "header",
        text: { type: "plain_text", text: `📊 Reel stats: ${brand}`, emoji: true },
      },
      {
        type: "context",
        elements: [
          {
            type: "mrkdwn",
            text: `Posted ${weekday} ${date} (7 days ago) · ${reels.length} reel(s)`,
          },
        ],
      },
      ...reelBlocks,
      { type: "divider" },
      {
        type: "section",
        text: {
          type: "mrkdwn",
          text:
            `*Totals*\n` +
            `👁 Views: ${fmtNum(totViews)} · 📣 Reach: ${fmtNum(totReach)}\n` +
            `❤️ Likes: ${fmtNum(totLikes)} · 💬 Comments: ${fmtNum(totComments)} · 🔁 Shares: ${fmtNum(totShares)} · ♻️ Reshares: ${fmtNum(totReshares)}`,
        },
      },
    ],
  };
}

// ─── main runner ──────────────────────────────────────────────────────────────

export interface BrandReelDigestResult {
  ranAt: string;
  results: Array<{
    brand: string;
    status: "sent" | "not_due" | "already_sent" | "no_channel" | "error";
    reels?: number;
    target?: string;
    error?: string;
  }>;
}

export async function runBrandReelDigests({
  force = false,
  brandId,
}: {
  force?: boolean;
  brandId?: string;
} = {}): Promise<BrandReelDigestResult> {
  const db = createAdminClient();
  const now = new Date();

  // We also need the workspace for the bot token and fallback channel
  const workspace = await getOrCreateActiveWorkspace(db);
  const botToken = workspace.slack_bot_token || process.env.SLACK_BOT_TOKEN || null;

  // ── load active brands ──────────────────────────────────────────────────────
  let query = db
    .from("brand_accounts")
    .select("id, brand_name, slack_channel_id, digest_time, digest_timezone, is_active")
    .eq("is_active", true);

  if (brandId) query = query.eq("id", brandId);

  const { data: brands, error: brandsErr } = await query;
  if (brandsErr) throw new Error(`Failed to load brands: ${brandsErr.message}`);

  const results: BrandReelDigestResult["results"] = [];

  for (const brand of (brands ?? []) as BrandRow[]) {
    const tz = brand.digest_timezone || TZ_FALLBACK;
    const label = brand.brand_name;

    try {
      // ── due-time check ────────────────────────────────────────────────────
      if (!force && !isDue(brand.digest_time, now, tz)) {
        results.push({ brand: label, status: "not_due" });
        continue;
      }

      // ── compute today's local date key ────────────────────────────────────
      const today = localParts(now, tz);
      const sendDateKey = `${today.y}-${pad(today.m)}-${pad(today.d)}`;

      // ── claim: insert before posting (PK uniqueness prevents duplicates) ──
      if (!force) {
        const { error: claimErr } = await db
          .from("brand_digest_deliveries")
          .insert({ brand_account_id: brand.id, digest_date: sendDateKey });

        if (claimErr) {
          if (claimErr.code === "23505") {
            // Already sent today — another invocation claimed it first.
            results.push({ brand: label, status: "already_sent" });
            continue;
          }
          throw new Error(`Claim failed: ${claimErr.message}`);
        }
      }

      // ── resolve Slack channel ─────────────────────────────────────────────
      const channelId = brand.slack_channel_id || workspace.digest_channel_id;
      if (!channelId || !botToken) {
        // Release claim so a future run can retry once a channel is configured.
        if (!force) {
          await db
            .from("brand_digest_deliveries")
            .delete()
            .match({ brand_account_id: brand.id, digest_date: sendDateKey });
        }
        results.push({
          brand: label,
          status: "no_channel",
          error: !botToken
            ? "SLACK_BOT_TOKEN not set"
            : "No Slack channel configured for brand or workspace",
        });
        continue;
      }

      // ── compute the target date window (7 days ago in brand's timezone) ───
      const target = addDays(today.y, today.m, today.d, -7);
      const next   = addDays(target.y, target.m, target.d,  1);
      const startUtc = zonedMidnightToUtc(target.y, target.m, target.d, tz);
      const endUtc   = zonedMidnightToUtc(next.y,   next.m,   next.d,   tz);
      const { weekday, date } = labelFor(target.y, target.m, target.d);

      // ── fetch reels published on that date ────────────────────────────────
      const { data: reelsRaw, error: reelsErr } = await db
        .from("reels")
        .select("id, published_at")
        .eq("brand_account_id", brand.id)
        .gte("published_at", startUtc.toISOString())
        .lt("published_at", endUtc.toISOString())
        .neq("is_shared_to_feed", false)        // exclude trial reels
        .order("published_at", { ascending: true });

      if (reelsErr) throw new Error(`Reels query failed: ${reelsErr.message}`);

      const reels = (reelsRaw ?? []) as ReelRow[];

      // ── fetch latest metrics row for each reel (single batch query) ────────
      const latestByReel = new Map<string, MetricRow>();

      if (reels.length > 0) {
        const { data: metrics, error: mErr } = await db
          .from("reel_metrics")
          .select("reel_id, views, reach, likes, comments, shares, reshares, recorded_at")
          .in("reel_id", reels.map((r) => r.id))
          .order("recorded_at", { ascending: false });

        if (mErr) throw new Error(`Metrics query failed: ${mErr.message}`);

        // Keep only the first (most-recent) row per reel — the query is already
        // ordered DESC so the first occurrence of each reel_id wins.
        for (const m of (metrics ?? []) as MetricRow[]) {
          if (!latestByReel.has(m.reel_id)) latestByReel.set(m.reel_id, m);
        }
      }

      // ── build Slack message ───────────────────────────────────────────────
      const msg =
        reels.length === 0
          ? buildNoPostMessage(label, weekday, date)
          : buildStatsMessage(label, weekday, date, tz, reels, latestByReel);

      // ── post to Slack ─────────────────────────────────────────────────────
      // postSlackMessage from lib/slack.ts returns { ok, ts?, error? } — never throws.
      const slackRes = await postSlackMessage({
        token: botToken,
        channel: channelId,
        text: msg.text,
        blocks: msg.blocks as Parameters<typeof postSlackMessage>[0]["blocks"],
      });

      if (!slackRes.ok) {
        // Release claim so the next run in the 60-minute window retries.
        if (!force) {
          await db
            .from("brand_digest_deliveries")
            .delete()
            .match({ brand_account_id: brand.id, digest_date: sendDateKey });
        }
        throw new Error(`Slack post failed: ${slackRes.error ?? "unknown error"}`);
      }

      results.push({
        brand: label,
        status: "sent",
        reels: reels.length,
        target: date,
      });
    } catch (err) {
      results.push({
        brand: label,
        status: "error",
        error: err instanceof Error ? err.message : String(err),
      });
    }
  }

  return { ranAt: now.toISOString(), results };
}
