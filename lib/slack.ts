import crypto from "crypto";
import type { MetricTotals, SlackChannelOption } from "@/lib/types";

export interface SlackBlock {
  type: string;
  [key: string]: unknown;
}

export interface SlackPostResult {
  ok: boolean;
  ts?: string;
  channel?: string;
  error?: string;
}

export function verifySlackSignature(params: {
  rawBody: string;
  timestamp: string | null;
  signature: string | null;
  signingSecret: string;
}): boolean {
  const { rawBody, timestamp, signature, signingSecret } = params;
  if (!timestamp || !signature || !signingSecret) {
    return false;
  }

  const tsNum = Number(timestamp);
  if (!Number.isFinite(tsNum)) {
    return false;
  }

  // Reject requests older than 5 minutes to prevent replay attacks
  const nowSeconds = Math.floor(Date.now() / 1000);
  if (Math.abs(nowSeconds - tsNum) > 60 * 5) {
    return false;
  }

  const baseString = `v0:${timestamp}:${rawBody}`;
  const hmac = crypto
    .createHmac("sha256", signingSecret)
    .update(baseString, "utf8")
    .digest("hex");
  const expected = `v0=${hmac}`;

  const expectedBuf = Buffer.from(expected, "utf8");
  const signatureBuf = Buffer.from(signature, "utf8");

  if (expectedBuf.length !== signatureBuf.length) {
    return false;
  }

  return crypto.timingSafeEqual(expectedBuf, signatureBuf);
}

function isValidHttpUrl(value: string | null | undefined): value is string {
  if (!value) return false;
  try {
    const parsed = new URL(value);
    return parsed.protocol === "http:" || parsed.protocol === "https:";
  } catch {
    return false;
  }
}

export function buildReelAlertBlocks(params: {
  reelId: string;
  influencerHandle: string;
  campaignTag?: string | null;
  caption?: string | null;
  permalink?: string | null;
  thumbnailUrl?: string | null;
  instagramMediaId: string;
}): SlackBlock[] {
  const {
    reelId,
    influencerHandle,
    campaignTag,
    caption,
    permalink,
    thumbnailUrl,
    instagramMediaId,
  } = params;

  const cleanHandle = influencerHandle.startsWith("@")
    ? influencerHandle
    : `@${influencerHandle}`;

  const snippet = caption
    ? caption.length > 220
      ? `${caption.slice(0, 217)}...`
      : caption
    : "_No caption provided._";

  const sectionBlock: SlackBlock = {
    type: "section",
    text: {
      type: "mrkdwn",
      text: `*Influencer:* ${cleanHandle}${
        campaignTag ? `  •  *Campaign:* \`${campaignTag}\`` : ""
      }\n\n${snippet}`,
    },
  };

  if (isValidHttpUrl(thumbnailUrl)) {
    sectionBlock.accessory = {
      type: "image",
      image_url: thumbnailUrl,
      alt_text: `${cleanHandle} Reel thumbnail`,
    };
  }

  const actionElements: Record<string, unknown>[] = [];

  if (isValidHttpUrl(permalink)) {
    actionElements.push({
      type: "button",
      text: { type: "plain_text", text: "Watch Reel", emoji: true },
      url: permalink,
      action_id: "watch_reel_link",
    });
  }

  actionElements.push(
    {
      type: "button",
      text: { type: "plain_text", text: "Approve Reel", emoji: true },
      style: "primary",
      value: reelId,
      action_id: "approve_reel",
    },
    {
      type: "button",
      text: { type: "plain_text", text: "Request Edit", emoji: true },
      style: "danger",
      value: reelId,
      action_id: "request_edit",
    },
    {
      type: "button",
      text: { type: "plain_text", text: "Assign Task", emoji: true },
      value: reelId,
      action_id: "assign_task",
    }
  );

  return [
    {
      type: "header",
      text: {
        type: "plain_text",
        text: `New Instagram Reel — ${cleanHandle}`,
        emoji: true,
      },
    },
    sectionBlock,
    {
      type: "actions",
      elements: actionElements,
    },
    {
      type: "context",
      elements: [
        {
          type: "mrkdwn",
          text: `88_Stream Real-Time Routing • Media ID: \`${instagramMediaId}\``,
        },
      ],
    },
  ];
}

function formatNumber(n: number): string {
  return new Intl.NumberFormat("en-US").format(Math.round(n));
}

function formatDelta(delta: number): string {
  if (delta > 0) return ` (+${formatNumber(delta)} vs yesterday)`;
  if (delta < 0) return ` (${formatNumber(delta)} vs yesterday)`;
  return " (0 vs yesterday)";
}

function formatMetricValue(val: number | null | undefined): string {
  if (val === null || val === undefined || !Number.isFinite(val)) {
    return "N/A";
  }
  return formatNumber(val);
}

function clampSlackText(text: string, maxLen = 2900): string {
  if (text.length <= maxLen) return text;
  return `${text.slice(0, maxLen - 3)}...`;
}

export function normalizePermalink(url: string | null | undefined): string {
  if (!url) return "";
  try {
    const parsed = new URL(url.trim());
    const pathname = parsed.pathname.replace(/\/+$/, "");
    return `${parsed.origin.toLowerCase()}${pathname.toLowerCase()}`;
  } catch {
    return url.trim().split("?")[0].replace(/\/+$/, "").toLowerCase();
  }
}

export function deduplicateByPermalink<
  T extends {
    permalink?: string | null;
    views?: number;
    likes?: number;
    reach?: number;
  },
>(items: T[], getFallbackKey: (item: T) => string): T[] {
  const bestByKey = new Map<string, T>();

  for (const item of items) {
    const norm = normalizePermalink(item.permalink);
    const key = norm || getFallbackKey(item);
    const existing = bestByKey.get(key);
    if (!existing) {
      bestByKey.set(key, item);
      continue;
    }

    const itemViews = Number(item.views ?? 0);
    const existingViews = Number(existing.views ?? 0);
    const itemLikes = Number(item.likes ?? 0);
    const existingLikes = Number(existing.likes ?? 0);
    const itemReach = Number(item.reach ?? 0);
    const existingReach = Number(existing.reach ?? 0);

    if (
      itemViews > existingViews ||
      (itemViews === existingViews && itemLikes > existingLikes) ||
      (itemViews === existingViews &&
        itemLikes === existingLikes &&
        itemReach > existingReach)
    ) {
      bestByKey.set(key, item);
    }
  }

  return Array.from(bestByKey.values());
}

/**
 * Filters out Trial Reel duplicates (`is_shared_to_feed === false` when a higher-engagement
 * post with the same permalink or same caption within 24h exists) while preserving all
 * legitimate public Reels (including Reels-tab-only posts).
 */
export function filterTrialReelDuplicates<
  T extends {
    id: string;
    permalink?: string | null;
    caption?: string | null;
    timestamp?: string | null;
    is_shared_to_feed?: boolean | null;
    views?: number;
    likes?: number;
  },
>(items: T[]): { kept: T[]; removedIds: string[] } {
  const byPermalink = deduplicateByPermalink(items, (it) => it.id);
  const keptIds = new Set(byPermalink.map((it) => it.id));

  // Second pass: if a `is_shared_to_feed === false` item shares a non-empty caption
  // within 24h of a higher-engagement item, treat the lower-engagement one as a Trial Reel.
  const finalKept: T[] = [];
  const byCaption = new Map<string, T[]>();

  for (const item of byPermalink) {
    const normCap = (item.caption ?? "").trim().toLowerCase().replace(/\s+/g, " ");
    if (!normCap) {
      finalKept.push(item);
      continue;
    }
    const list = byCaption.get(normCap) ?? [];
    list.push(item);
    byCaption.set(normCap, list);
  }

  for (const group of byCaption.values()) {
    if (group.length === 1) {
      finalKept.push(group[0]);
      continue;
    }
    group.sort(
      (a, b) =>
        Number(b.views ?? 0) - Number(a.views ?? 0) ||
        Number(b.likes ?? 0) - Number(a.likes ?? 0)
    );
    const primary = group[0];
    finalKept.push(primary);
    const primaryTs = primary.timestamp ? new Date(primary.timestamp).getTime() : 0;

    for (let i = 1; i < group.length; i++) {
      const candidate = group[i];
      const candTs = candidate.timestamp
        ? new Date(candidate.timestamp).getTime()
        : 0;
      const within24h =
        primaryTs > 0 && candTs > 0 && Math.abs(primaryTs - candTs) <= 86_400_000;

      const isMuchLowerEngagement =
        Number(primary.views ?? 0) >= 500 &&
        Number(candidate.views ?? 0) <= Number(primary.views ?? 0) * 0.2;

      if (
        (candidate.is_shared_to_feed === false || isMuchLowerEngagement) &&
        within24h
      ) {
        keptIds.delete(candidate.id);
      } else {
        finalKept.push(candidate);
      }
    }
  }

  const removedIds = items
    .filter((it) => !keptIds.has(it.id))
    .map((it) => it.id);

  return { kept: finalKept, removedIds };
}

export interface IstDayRange {
  startIso: string;
  endIso: string;
  dateLabel: string;
  weekdayLabel: string;
}

const IST_OFFSET_MS = 330 * 60 * 1000;

/**
 * Returns today's YYYY-MM-DD date and HH:MM 24-hour time in the given IANA timezone.
 */
export function getNowInTimezone(
  now: Date = new Date(),
  timeZone = "Asia/Kolkata"
): { dateKey: string; timeHHMM: string } {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  }).formatToParts(now);

  const get = (type: string) =>
    parts.find((p) => p.type === type)?.value ?? "00";
  const hour = get("hour") === "24" ? "00" : get("hour");
  return {
    dateKey: `${get("year")}-${get("month")}-${get("day")}`,
    timeHHMM: `${hour}:${get("minute")}`,
  };
}

/**
 * Returns true if current time in `timeZone` has reached or passed `digestTime` (`HH:MM`).
 */
export function isBrandDigestDue(
  now: Date,
  digestTime = "19:00",
  timeZone = "Asia/Kolkata"
): { due: boolean; dateKey: string; currentTime: string } {
  const { dateKey, timeHHMM } = getNowInTimezone(now, timeZone);
  const normalizedTarget = /^\d{1,2}:\d{2}$/.test(digestTime.trim())
    ? digestTime.trim().padStart(5, "0")
    : "19:00";

  return {
    due: timeHHMM >= normalizedTarget,
    dateKey,
    currentTime: timeHHMM,
  };
}

/**
 * Computes the exact 00:00:00.000 to 23:59:59.999 IST (`Asia/Kolkata`)
 * window for `today_ist - 7 days` (same weekday last week).
 */
export function getLastWeekSameWeekdayRangeIst(
  now: Date = new Date()
): IstDayRange {
  const istShifted = new Date(now.getTime() + IST_OFFSET_MS);
  const year = istShifted.getUTCFullYear();
  const month = istShifted.getUTCMonth();
  const day = istShifted.getUTCDate() - 7;

  const startUtc = new Date(
    Date.UTC(year, month, day, 0, 0, 0, 0) - IST_OFFSET_MS
  );
  const endUtc = new Date(
    Date.UTC(year, month, day, 23, 59, 59, 999) - IST_OFFSET_MS
  );

  const dateLabel = new Intl.DateTimeFormat("en-IN", {
    timeZone: "Asia/Kolkata",
    month: "short",
    day: "numeric",
    year: "numeric",
  }).format(startUtc);

  const weekdayLabel = new Intl.DateTimeFormat("en-IN", {
    timeZone: "Asia/Kolkata",
    weekday: "long",
  }).format(startUtc);

  return {
    startIso: startUtc.toISOString(),
    endIso: endUtc.toISOString(),
    dateLabel,
    weekdayLabel,
  };
}

export interface Ist7DayRange {
  startIso: string;
  endIso: string;
  startLabel: string;
  endLabel: string;
  windowLabel: string;
}

/**
 * Computes the last 7 days rolling window in IST (`Asia/Kolkata`),
 * from `(today_ist - 6 days) 00:00:00.000 IST` through `today_ist 23:59:59.999 IST`.
 */
export function getLast7DaysRangeIst(now: Date = new Date()): Ist7DayRange {
  const istShifted = new Date(now.getTime() + IST_OFFSET_MS);
  const year = istShifted.getUTCFullYear();
  const month = istShifted.getUTCMonth();
  const day = istShifted.getUTCDate();

  const startUtc = new Date(
    Date.UTC(year, month, day - 6, 0, 0, 0, 0) - IST_OFFSET_MS
  );
  const endUtc = new Date(
    Date.UTC(year, month, day, 23, 59, 59, 999) - IST_OFFSET_MS
  );

  const fmt = new Intl.DateTimeFormat("en-IN", {
    timeZone: "Asia/Kolkata",
    day: "2-digit",
    month: "short",
    year: "numeric",
  });

  const startLabel = fmt.format(startUtc);
  const endLabel = fmt.format(endUtc);

  return {
    startIso: startUtc.toISOString(),
    endIso: endUtc.toISOString(),
    startLabel,
    endLabel,
    windowLabel: `Last 7 Days (${startLabel} – ${endLabel} IST)`,
  };
}

export function formatPostedDateIst(iso?: string | null): string {
  if (!iso) return "Unknown date";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "Unknown date";
  return `${new Intl.DateTimeFormat("en-IN", {
    timeZone: "Asia/Kolkata",
    day: "2-digit",
    month: "short",
    year: "numeric",
    hour: "numeric",
    minute: "2-digit",
    hour12: true,
  }).format(d)} IST`;
}

export interface DigestTopReel {
  handle: string;
  campaignTag: string | null;
  permalink: string | null;
  caption?: string | null;
  publishedAt?: string | null;
  views: number;
  reach: number;
  likes: number;
  comments: number;
  shares: number;
  reshares?: number | null;
}

export interface InfluencerDigestGroup {
  handle: string;
  totalReach: number;
  totalViews: number;
  totalLikes: number;
  totalComments: number;
  totalShares: number;
  totalReshares: number | null;
  reels: DigestTopReel[];
}

export interface BrandDigestItem extends DigestTopReel {
  brandName: string;
  priorViews: number;
  priorReach: number;
  priorLikes: number;
  priorComments: number;
  priorShares: number;
}

/**
 * Groups tracked Reels by Brand / Client Name (preserving case of the first
 * occurrence) and sorts each brand's Reels descending by highest Reach first.
 */
export function groupReelsByBrand(
  items: BrandDigestItem[]
): Map<string, BrandDigestItem[]> {
  const groups = new Map<string, BrandDigestItem[]>();
  const displayNames = new Map<string, string>();

  for (const item of items) {
    const cleanBrand = item.brandName.trim() || "General";
    const key = cleanBrand.toLowerCase();
    if (!displayNames.has(key)) {
      displayNames.set(key, cleanBrand);
    }
    const label = displayNames.get(key)!;
    const list = groups.get(label) ?? [];
    list.push(item);
    groups.set(label, list);
  }

  for (const list of groups.values()) {
    list.sort((a, b) => b.reach - a.reach || b.views - a.views);
  }

  return groups;
}

/**
 * Groups Reels by influencer `@handle` and sorts both each influencer's Reels
 * and the influencer list itself descending by highest Reach first.
 */
export function groupAndSortReelsByReach(
  reels: DigestTopReel[]
): InfluencerDigestGroup[] {
  const byHandle = new Map<string, InfluencerDigestGroup>();

  for (const reel of reels) {
    const cleanHandle = reel.handle.startsWith("@")
      ? reel.handle
      : `@${reel.handle}`;
    const key = cleanHandle.toLowerCase();

    let group = byHandle.get(key);
    if (!group) {
      group = {
        handle: cleanHandle,
        totalReach: 0,
        totalViews: 0,
        totalLikes: 0,
        totalComments: 0,
        totalShares: 0,
        totalReshares: null,
        reels: [],
      };
      byHandle.set(key, group);
    }

    group.totalReach += Number(reel.reach ?? 0);
    group.totalViews += Number(reel.views ?? 0);
    group.totalLikes += Number(reel.likes ?? 0);
    group.totalComments += Number(reel.comments ?? 0);
    group.totalShares += Number(reel.shares ?? 0);

    if (reel.reshares !== null && reel.reshares !== undefined) {
      group.totalReshares = (group.totalReshares ?? 0) + Number(reel.reshares);
    }

    group.reels.push({ ...reel, handle: cleanHandle });
  }

  const groups = Array.from(byHandle.values());
  for (const g of groups) {
    g.reels.sort((a, b) => b.reach - a.reach || b.views - a.views);
  }

  groups.sort(
    (a, b) => b.totalReach - a.totalReach || b.totalViews - a.totalViews
  );

  return groups;
}

export function buildDailyDigestBlocks(params: {
  workspaceName: string;
  clientName?: string;
  dateLabel: string;
  windowLabel?: string;
  trackedReelsCount: number;
  totals: MetricTotals;
  deltas: MetricTotals;
  topReels: DigestTopReel[];
}): SlackBlock[] {
  const {
    workspaceName,
    clientName,
    dateLabel,
    windowLabel = "Last 7 Days (Weekly Reach)",
    trackedReelsCount,
    totals,
    deltas,
    topReels,
  } = params;

  const headingClient = clientName?.trim() || workspaceName;
  const rankedInfluencers = groupAndSortReelsByReach(topReels);

  const blocks: SlackBlock[] = [
    {
      type: "header",
      text: {
        type: "plain_text",
        text: `📊 Reel stats: ${headingClient}`.slice(0, 150),
        emoji: true,
      },
    },
    {
      type: "context",
      elements: [
        {
          type: "mrkdwn",
          text: `*${headingClient}* • ${windowLabel} • ${dateLabel} • ${trackedReelsCount} Reel(s) across ${rankedInfluencers.length} influencer(s)`,
        },
      ],
    },
    { type: "divider" },
    {
      type: "section",
      fields: [
        {
          type: "mrkdwn",
          text: `*Total Reach*\n${formatNumber(totals.reach)}${formatDelta(deltas.reach)}`,
        },
        {
          type: "mrkdwn",
          text: `*Total Views*\n${formatNumber(totals.views)}${formatDelta(deltas.views)}`,
        },
        {
          type: "mrkdwn",
          text: `*Total Likes*\n${formatNumber(totals.likes)}${formatDelta(deltas.likes)}`,
        },
        {
          type: "mrkdwn",
          text: `*Total Comments*\n${formatNumber(totals.comments)}${formatDelta(deltas.comments)}`,
        },
        {
          type: "mrkdwn",
          text: `*Total Shares*\n${formatNumber(totals.shares)}${formatDelta(deltas.shares)}`,
        },
        {
          type: "mrkdwn",
          text: `*Total Reshares*\n${formatMetricValue(totals.reshares)}`,
        },
      ],
    },
    { type: "divider" },
    {
      type: "section",
      text: {
        type: "mrkdwn",
        text: "*Influencers Ranked by Highest Reach*",
      },
    },
  ];

  if (rankedInfluencers.length === 0) {
    blocks.push({
      type: "section",
      text: {
        type: "mrkdwn",
        text: "_No Reels tracked in the current reporting window._",
      },
    });
    return blocks;
  }

  // Slack limits messages to 50 blocks; reserve room for header/summary/overflow note
  const maxInfluencerBlocks = 40;
  const visibleGroups = rankedInfluencers.slice(0, maxInfluencerBlocks);

  visibleGroups.forEach((group, idx) => {
    const rank = idx + 1;
    const isNumericHandle = /^@?\d+$/.test(group.handle);
    const primaryPosted = formatPostedDateIst(group.reels[0]?.publishedAt);

    let headerLine: string;
    if (isNumericHandle) {
      headerLine =
        group.reels.length === 1 && group.reels[0]?.publishedAt
          ? `*#${rank} Posted on ${primaryPosted}* — Reach: *${formatNumber(group.totalReach)}*`
          : `*#${rank} Reel (${group.reels.length} post${group.reels.length === 1 ? "" : "s"})* — Reach: *${formatNumber(group.totalReach)}*`;
    } else if (group.reels.length === 1 && group.reels[0]?.publishedAt) {
      headerLine = `*#${rank} ${group.handle} • Posted on ${primaryPosted}* — Reach: *${formatNumber(group.totalReach)}*`;
    } else {
      headerLine = `*#${rank} ${group.handle}* — Reach: *${formatNumber(group.totalReach)}*`;
    }

    const metricsLine = `Views: *${formatNumber(group.totalViews)}* • Likes: *${formatNumber(group.totalLikes)}* • Comments: *${formatNumber(group.totalComments)}* • Shares: *${formatNumber(group.totalShares)}* • Reshares: *${formatMetricValue(group.totalReshares)}*`;

    let linksLine = "";
    if (group.reels.length === 1) {
      const onlyReel = group.reels[0];
      linksLine = isValidHttpUrl(onlyReel.permalink)
        ? `<${onlyReel.permalink}|Watch Reel>`
        : "_Reel URL unavailable_";
    } else {
      const reelLinks = group.reels.slice(0, 5).map((r, rIdx) => {
        const dateTag = r.publishedAt
          ? formatPostedDateIst(r.publishedAt)
          : `Reel ${rIdx + 1}`;
        const label = `${dateTag} (${formatNumber(r.reach)} reach)`;
        return isValidHttpUrl(r.permalink)
          ? `<${r.permalink}|${label}>`
          : label;
      });
      const extraCount = group.reels.length - reelLinks.length;
      linksLine =
        reelLinks.join("  |  ") +
        (extraCount > 0 ? ` (+${extraCount} more)` : "");
    }

    blocks.push({
      type: "section",
      text: {
        type: "mrkdwn",
        text: clampSlackText(`${headerLine}\n${metricsLine}\n${linksLine}`),
      },
    });
  });

  if (rankedInfluencers.length > visibleGroups.length) {
    blocks.push({
      type: "context",
      elements: [
        {
          type: "mrkdwn",
          text: `_Showing top ${visibleGroups.length} of ${rankedInfluencers.length} influencers by Reach._`,
        },
      ],
    });
  }

  return blocks;
}

export interface BrandDigestPartition<T> {
  withReels: Array<{
    brand: T | null;
    brandName: string;
    items: BrandDigestItem[];
  }>;
  withoutReels: Array<{
    brand: T;
    brandName: string;
  }>;
}

/**
 * Partitions all configured brands into two ordered groups:
 * 1. `withReels`: Brands that published at least one Reel on the target date.
 * 2. `withoutReels`: Brands that published zero Reels on the target date.
 */
export function partitionBrandsForDigest<
  T extends { brand_name?: string | null }
>(
  brands: T[],
  brandGroups: Map<string, BrandDigestItem[]>
): BrandDigestPartition<T> {
  const byLowerName = new Map<
    string,
    { brandName: string; items: BrandDigestItem[] }
  >();

  for (const [brandName, items] of brandGroups.entries()) {
    const key = brandName.trim().toLowerCase();
    const existing = byLowerName.get(key);
    if (existing) {
      existing.items.push(...items);
    } else {
      byLowerName.set(key, { brandName, items: [...items] });
    }
  }

  const withReels: BrandDigestPartition<T>["withReels"] = [];
  const withoutReels: BrandDigestPartition<T>["withoutReels"] = [];
  const matchedKeys = new Set<string>();

  for (const brand of brands) {
    const brandName = String(brand.brand_name ?? "").trim();
    if (!brandName) continue;
    const key = brandName.toLowerCase();
    const group = byLowerName.get(key);

    if (group && group.items.length > 0) {
      matchedKeys.add(key);
      withReels.push({
        brand,
        brandName,
        items: group.items,
      });
    } else {
      withoutReels.push({
        brand,
        brandName,
      });
    }
  }

  for (const [key, group] of byLowerName.entries()) {
    if (!matchedKeys.has(key) && group.items.length > 0) {
      withReels.push({
        brand: null,
        brandName: group.brandName,
        items: group.items,
      });
    }
  }

  return { withReels, withoutReels };
}

export async function postSlackMessage(params: {
  token: string;
  channel: string;
  text: string;
  blocks?: SlackBlock[];
  threadTs?: string;
}): Promise<SlackPostResult> {
  const { token, channel, text, blocks, threadTs } = params;

  const res = await fetch("https://slack.com/api/chat.postMessage", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json; charset=utf-8",
    },
    body: JSON.stringify({
      channel,
      text,
      ...(blocks ? { blocks } : {}),
      ...(threadTs ? { thread_ts: threadTs } : {}),
    }),
  });

  const data = (await res.json()) as SlackPostResult;
  return data;
}

export async function listSlackChannels(
  token: string
): Promise<{ ok: boolean; channels: SlackChannelOption[]; error?: string }> {
  async function fetchAll(types: string) {
    const collected: SlackChannelOption[] = [];
    let cursor: string | undefined;

    for (let page = 0; page < 10; page++) {
      const params = new URLSearchParams({
        types,
        exclude_archived: "true",
        limit: "200",
      });
      if (cursor) {
        params.set("cursor", cursor);
      }

      const res = await fetch(
        `https://slack.com/api/conversations.list?${params.toString()}`,
        {
          method: "GET",
          headers: {
            Authorization: `Bearer ${token}`,
          },
          cache: "no-store",
        }
      );

      const data = (await res.json()) as {
        ok: boolean;
        error?: string;
        channels?: Array<{ id: string; name: string; is_private?: boolean }>;
        response_metadata?: { next_cursor?: string };
      };

      if (!data.ok) {
        return {
          ok: false as const,
          channels: [] as SlackChannelOption[],
          error: data.error ?? "slack_error",
        };
      }

      for (const c of data.channels ?? []) {
        collected.push({
          id: c.id,
          name: c.name,
          is_private: Boolean(c.is_private),
        });
      }

      const nextCursor = data.response_metadata?.next_cursor?.trim();
      if (!nextCursor) break;
      cursor = nextCursor;
    }

    return { ok: true as const, channels: collected };
  }

  let result = await fetchAll("public_channel,private_channel");
  if (!result.ok && result.error === "missing_scope") {
    result = await fetchAll("public_channel");
  }

  if (!result.ok) {
    return { ok: false, channels: [], error: result.error };
  }

  const deduped = Array.from(
    new Map(result.channels.map((c) => [c.id, c])).values()
  ).sort((a, b) => a.name.localeCompare(b.name));

  return { ok: true, channels: deduped };
}

export async function testSlackAuth(token: string): Promise<{
  ok: boolean;
  team?: string;
  user?: string;
  botId?: string;
  error?: string;
}> {
  const res = await fetch("https://slack.com/api/auth.test", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/x-www-form-urlencoded",
    },
  });

  const data = (await res.json()) as {
    ok: boolean;
    team?: string;
    user?: string;
    bot_id?: string;
    error?: string;
  };

  return {
    ok: data.ok,
    team: data.team,
    user: data.user,
    botId: data.bot_id,
    error: data.error,
  };
}

// ─── Daily Status Digest (once-daily, all brands, with "no post" fallback) ──

export interface DailyStatusReel {
  handle: string;
  permalink: string | null;
  caption: string | null;
  publishedAt: string | null;
  views: number;
  reach: number;
  likes: number;
  comments: number;
  shares: number;
}

/**
 * Builds a Slack Block Kit message for one brand's daily status update.
 *
 * - If `reels` is non-empty  → shows brand name, target date, post count, and
 *   per-reel metric summaries.
 * - If `reels` is empty      → posts a clear natural-language "no post" sentence.
 *
 * @param brandName   Display name of the brand (e.g. "Milkymist")
 * @param targetDate  ISO date string of the 7-days-ago calendar day ("YYYY-MM-DD")
 * @param reels       Reels published on that exact date (may be empty)
 */
export function buildDailyStatusBlocks(
  brandName: string,
  targetDate: string,
  reels: DailyStatusReel[]
): SlackBlock[] {
  // Format the date as "DD MMM YYYY" for human readability
  const displayDate = (() => {
    try {
      return new Intl.DateTimeFormat("en-IN", {
        timeZone: "Asia/Kolkata",
        day: "2-digit",
        month: "short",
        year: "numeric",
      }).format(new Date(`${targetDate}T12:00:00+05:30`));
    } catch {
      return targetDate;
    }
  })();

  const header: SlackBlock = {
    type: "header",
    text: {
      type: "plain_text",
      text: `${brandName} — Daily Status Update`,
      emoji: true,
    },
  };

  const context: SlackBlock = {
    type: "context",
    elements: [
      {
        type: "mrkdwn",
        text: `*${brandName}*  •  7 days ago: *${displayDate}*  •  88_Stream Auto-Digest`,
      },
    ],
  };

  // ── No post case ──────────────────────────────────────────────────────────
  if (reels.length === 0) {
    return [
      header,
      context,
      { type: "divider" },
      {
        type: "section",
        text: {
          type: "mrkdwn",
          text: `:calendar: No post was published by *${brandName}* on *${displayDate}* (7 days ago).`,
        },
      },
    ];
  }

  // ── Has post(s) case ──────────────────────────────────────────────────────
  const totalViews   = reels.reduce((s, r) => s + r.views,    0);
  const totalReach   = reels.reduce((s, r) => s + r.reach,    0);
  const totalLikes   = reels.reduce((s, r) => s + r.likes,    0);
  const totalComments = reels.reduce((s, r) => s + r.comments, 0);
  const totalShares  = reels.reduce((s, r) => s + r.shares,   0);

  const summaryBlock: SlackBlock = {
    type: "section",
    fields: [
      { type: "mrkdwn", text: `*Posts on ${displayDate}*\n${reels.length}` },
      { type: "mrkdwn", text: `*Total Views*\n${formatNumber(totalViews)}` },
      { type: "mrkdwn", text: `*Total Reach*\n${formatNumber(totalReach)}` },
      { type: "mrkdwn", text: `*Total Likes*\n${formatNumber(totalLikes)}` },
      { type: "mrkdwn", text: `*Comments*\n${formatNumber(totalComments)}` },
      { type: "mrkdwn", text: `*Shares*\n${formatNumber(totalShares)}` },
    ],
  };

  const reelBlocks: SlackBlock[] = reels.slice(0, 10).map((r, i) => {
    const postedLabel = r.publishedAt
      ? formatPostedDateIst(r.publishedAt)
      : displayDate;
    const captionSnippet = r.caption
      ? r.caption.length > 120
        ? `${r.caption.slice(0, 117)}…`
        : r.caption
      : "_No caption_";
    const watchLink =
      isValidHttpUrl(r.permalink)
        ? `<${r.permalink}|Watch Reel>`
        : "_URL unavailable_";

    return {
      type: "section",
      text: {
        type: "mrkdwn",
        text: clampSlackText(
          `*#${i + 1} @${r.handle.replace(/^@/, "")}* • Posted ${postedLabel}\n` +
          `${captionSnippet}\n` +
          `Views: *${formatNumber(r.views)}*  •  Reach: *${formatNumber(r.reach)}*  •  Likes: *${formatNumber(r.likes)}*  •  Shares: *${formatNumber(r.shares)}*\n` +
          watchLink
        ),
      },
    };
  });

  return [
    header,
    context,
    { type: "divider" },
    summaryBlock,
    { type: "divider" },
    ...reelBlocks,
  ];
}
