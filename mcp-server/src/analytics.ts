import { z } from "zod";
import type { EnrichedReel } from "./supabase.js";

export type CoreMetricKey = "views" | "reach" | "likes" | "comments" | "shares";

export const CommonFilterSchema = {
  brand_name: z
    .string()
    .trim()
    .min(1)
    .optional()
    .describe("Filter by brand name or Instagram handle (e.g. 'Milkymist', 'cincoindia')."),
  influencer_handle: z
    .string()
    .trim()
    .min(1)
    .optional()
    .describe("Filter by influencer handle or display name."),
  start_date: z
    .string()
    .trim()
    .optional()
    .describe("Start date inclusive (ISO YYYY-MM-DD or ISO datetime)."),
  end_date: z
    .string()
    .trim()
    .optional()
    .describe("End date inclusive (ISO YYYY-MM-DD or ISO datetime)."),
};

export const PaginationSchema = {
  limit: z
    .number()
    .int()
    .min(1)
    .max(100)
    .default(20)
    .describe("Maximum number of Reels to return (1-100, default 20)."),
  offset: z
    .number()
    .int()
    .min(0)
    .default(0)
    .describe("Pagination offset (default 0)."),
};

export function jsonToolResult(payload: unknown) {
  return {
    content: [
      {
        type: "text" as const,
        text: JSON.stringify(payload, null, 2),
      },
    ],
  };
}

export function formatReelSummaryItem(r: EnrichedReel) {
  return {
    id: r.id,
    instagram_media_id: r.instagram_media_id,
    brand_name: r.brand_name,
    instagram_handle: r.instagram_handle,
    influencer_handle: r.influencer_handle,
    campaign_name: r.campaign_name,
    published_at: r.published_at,
    permalink: r.permalink,
    caption: r.caption ? r.caption.slice(0, 220) : null,
    approval_status: r.approval_status,
    metrics: r.metrics,
  };
}

export interface MetricStatsSummary {
  metric: CoreMetricKey;
  total_reels: number;
  reels_with_data: number;
  reels_missing_data: number;
  zero_value_reels: number;
  total: number | null;
  average: number | null;
  median: number | null;
  min: number | null;
  max: number | null;
}

export function computeMetricSummary(
  reels: EnrichedReel[],
  metric: CoreMetricKey
): MetricStatsSummary {
  const validValues: number[] = [];
  let zeroCount = 0;

  for (const r of reels) {
    const v = r.metrics[metric];
    if (v === null || v === undefined) continue;
    validValues.push(v);
    if (v === 0) zeroCount += 1;
  }

  const missingCount = reels.length - validValues.length;
  if (validValues.length === 0) {
    return {
      metric,
      total_reels: reels.length,
      reels_with_data: 0,
      reels_missing_data: missingCount,
      zero_value_reels: 0,
      total: null,
      average: null,
      median: null,
      min: null,
      max: null,
    };
  }

  const sorted = [...validValues].sort((a, b) => a - b);
  const total = validValues.reduce((acc, v) => acc + v, 0);
  const mid = Math.floor(sorted.length / 2);
  const median =
    sorted.length % 2 === 0
      ? Math.round(((sorted[mid - 1] + sorted[mid]) / 2) * 100) / 100
      : sorted[mid];

  return {
    metric,
    total_reels: reels.length,
    reels_with_data: validValues.length,
    reels_missing_data: missingCount,
    zero_value_reels: zeroCount,
    total,
    average: Math.round((total / validValues.length) * 100) / 100,
    median,
    min: sorted[0],
    max: sorted[sorted.length - 1],
  };
}

export function computePeriodDelta(
  currentTotal: number | null,
  previousTotal: number | null
) {
  if (currentTotal === null || previousTotal === null) {
    return {
      absolute_change: null,
      percent_change: null,
    };
  }
  const diff = currentTotal - previousTotal;
  const pct =
    previousTotal === 0
      ? null
      : Math.round((diff / previousTotal) * 10000) / 100;
  return {
    absolute_change: diff,
    percent_change: pct,
  };
}

export function computeEngagementForReel(r: EnrichedReel) {
  const likes = r.metrics.likes;
  const comments = r.metrics.comments;
  const shares = r.metrics.shares;

  const hasAny = likes !== null || comments !== null || shares !== null;
  const totalInteractions = hasAny
    ? (likes ?? 0) + (comments ?? 0) + (shares ?? 0)
    : null;

  const reach = r.metrics.reach;
  const views = r.metrics.views;

  const engagementRateByReachPct =
    totalInteractions !== null && reach !== null && reach > 0
      ? Math.round((totalInteractions / reach) * 10000) / 100
      : null;

  const engagementRateByViewsPct =
    totalInteractions !== null && views !== null && views > 0
      ? Math.round((totalInteractions / views) * 10000) / 100
      : null;

  return {
    total_interactions: totalInteractions,
    engagement_rate_by_reach_pct: engagementRateByReachPct,
    engagement_rate_by_views_pct: engagementRateByViewsPct,
  };
}

export function getMonthDateBounds(monthStr?: string): {
  month: string;
  start_date: string;
  end_date: string;
  previous_month: string;
  previous_start_date: string;
  previous_end_date: string;
} {
  let year: number;
  let month: number;

  if (monthStr) {
    const m = monthStr.match(/^(\d{4})-(\d{2})$/);
    if (!m) {
      throw new Error(`Invalid month "${monthStr}". Expected YYYY-MM.`);
    }
    year = Number(m[1]);
    month = Number(m[2]);
    if (month < 1 || month > 12) {
      throw new Error(`Invalid month "${monthStr}". Month must be 01-12.`);
    }
  } else {
    const now = new Date();
    year = now.getUTCFullYear();
    month = now.getUTCMonth() + 1;
  }

  const pad = (n: number) => String(n).padStart(2, "0");
  const lastDayOfMonth = (y: number, m: number) =>
    new Date(Date.UTC(y, m, 0)).getUTCDate();

  const prevYear = month === 1 ? year - 1 : year;
  const prevMonth = month === 1 ? 12 : month - 1;

  return {
    month: `${year}-${pad(month)}`,
    start_date: `${year}-${pad(month)}-01`,
    end_date: `${year}-${pad(month)}-${pad(lastDayOfMonth(year, month))}`,
    previous_month: `${prevYear}-${pad(prevMonth)}`,
    previous_start_date: `${prevYear}-${pad(prevMonth)}-01`,
    previous_end_date: `${prevYear}-${pad(prevMonth)}-${pad(lastDayOfMonth(prevYear, prevMonth))}`,
  };
}
