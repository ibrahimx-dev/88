/**
 * Deterministic keyword-based message parser for Slack Reel Analytics (Phase 1).
 * No AI, LLMs, or external NLP libraries — pure TypeScript pattern matching.
 */

export type AnalyticsMetricKey =
  | "reach"
  | "views"
  | "likes"
  | "comments"
  | "shares"
  | "reshares";

export type AnalyticsQueryType =
  | "summary"
  | "top_reels"
  | "lowest_reels"
  | "top_influencer"
  | "comparison"
  | "help"
  | "unknown";

export interface DateRange {
  label: string;
  startIso: string;
  endIso: string;
}

export interface KnownBrandEntity {
  id: string;
  brand_name: string;
  instagram_handle: string;
}

export interface KnownInfluencerEntity {
  id: string;
  influencer_handle: string;
  display_name: string | null;
  campaign_tag: string | null;
  brand_name: string | null;
}

export interface KnownCampaignEntity {
  id: string;
  name: string;
  slug: string;
  campaign_tag: string | null;
}

export interface WorkspaceEntities {
  brands: KnownBrandEntity[];
  influencers: KnownInfluencerEntity[];
  campaigns: KnownCampaignEntity[];
}

export interface ParsedAnalyticsQuery {
  queryType: AnalyticsQueryType;
  metrics: AnalyticsMetricKey[];
  primaryMetric: AnalyticsMetricKey;
  dateRange: DateRange;
  comparisonRange?: DateRange;
  limit: number;
  brand?: KnownBrandEntity;
  influencer?: KnownInfluencerEntity;
  campaign?: KnownCampaignEntity;
  explicitDateMentioned: boolean;
  normalizedText: string;
}

// ─── Timezone-aware date helpers (Intl-only, zero extra deps) ────────────────

const DEFAULT_TZ = "Asia/Kolkata";

function getLocalDateParts(date: Date, timeZone: string) {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hourCycle: "h23",
  }).formatToParts(date);

  const get = (type: string) =>
    Number(parts.find((p) => p.type === type)?.value ?? "0");

  return {
    year: get("year"),
    month: get("month"),
    day: get("day"),
    hour: get("hour"),
    minute: get("minute"),
    second: get("second"),
  };
}

function getTimezoneOffsetMs(instant: Date, timeZone: string): number {
  const p = getLocalDateParts(instant, timeZone);
  const asUtc = Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second);
  const truncated = Math.floor(instant.getTime() / 1000) * 1000;
  return asUtc - truncated;
}

function zonedMidnightToUtc(
  year: number,
  month: number,
  day: number,
  timeZone: string
): Date {
  const guess = Date.UTC(year, month - 1, day, 0, 0, 0, 0);
  let t = guess - getTimezoneOffsetMs(new Date(guess), timeZone);
  t = guess - getTimezoneOffsetMs(new Date(t), timeZone);
  return new Date(t);
}

function addCalendarDays(
  year: number,
  month: number,
  day: number,
  delta: number
) {
  const d = new Date(Date.UTC(year, month - 1, day + delta));
  return {
    year: d.getUTCFullYear(),
    month: d.getUTCMonth() + 1,
    day: d.getUTCDate(),
  };
}

function buildRangeFromLocalDates(
  label: string,
  startYmd: { year: number; month: number; day: number },
  endExclusiveYmd: { year: number; month: number; day: number },
  timeZone: string
): DateRange {
  const startUtc = zonedMidnightToUtc(
    startYmd.year,
    startYmd.month,
    startYmd.day,
    timeZone
  );
  const endExclusiveUtc = zonedMidnightToUtc(
    endExclusiveYmd.year,
    endExclusiveYmd.month,
    endExclusiveYmd.day,
    timeZone
  );
  const endInclusiveUtc = new Date(endExclusiveUtc.getTime() - 1);

  return {
    label,
    startIso: startUtc.toISOString(),
    endIso: endInclusiveUtc.toISOString(),
  };
}

export type TimePeriodToken =
  | { kind: "today" }
  | { kind: "yesterday" }
  | { kind: "this_week" }
  | { kind: "last_week" }
  | { kind: "this_month" }
  | { kind: "last_month" }
  | { kind: "last_n_days"; days: number };

export function resolveTimePeriodRange(
  token: TimePeriodToken,
  now: Date = new Date(),
  timeZone: string = DEFAULT_TZ
): DateRange {
  const today = getLocalDateParts(now, timeZone);
  const todayYmd = { year: today.year, month: today.month, day: today.day };
  const tomorrowYmd = addCalendarDays(today.year, today.month, today.day, 1);

  switch (token.kind) {
    case "today":
      return buildRangeFromLocalDates("Today", todayYmd, tomorrowYmd, timeZone);

    case "yesterday": {
      const yest = addCalendarDays(today.year, today.month, today.day, -1);
      return buildRangeFromLocalDates("Yesterday", yest, todayYmd, timeZone);
    }

    case "this_week": {
      // Monday-start week in local timezone
      const utcDay = new Date(
        Date.UTC(today.year, today.month - 1, today.day)
      ).getUTCDay();
      const diffToMonday = utcDay === 0 ? -6 : 1 - utcDay;
      const monday = addCalendarDays(
        today.year,
        today.month,
        today.day,
        diffToMonday
      );
      return buildRangeFromLocalDates(
        "This Week",
        monday,
        tomorrowYmd,
        timeZone
      );
    }

    case "last_week": {
      const utcDay = new Date(
        Date.UTC(today.year, today.month - 1, today.day)
      ).getUTCDay();
      const diffToMonday = utcDay === 0 ? -6 : 1 - utcDay;
      const thisMonday = addCalendarDays(
        today.year,
        today.month,
        today.day,
        diffToMonday
      );
      const lastMonday = addCalendarDays(
        thisMonday.year,
        thisMonday.month,
        thisMonday.day,
        -7
      );
      return buildRangeFromLocalDates(
        "Last Week",
        lastMonday,
        thisMonday,
        timeZone
      );
    }

    case "this_month": {
      const monthStart = { year: today.year, month: today.month, day: 1 };
      return buildRangeFromLocalDates(
        "This Month",
        monthStart,
        tomorrowYmd,
        timeZone
      );
    }

    case "last_month": {
      const thisMonthStart = { year: today.year, month: today.month, day: 1 };
      const prevMonth =
        today.month === 1
          ? { year: today.year - 1, month: 12, day: 1 }
          : { year: today.year, month: today.month - 1, day: 1 };
      return buildRangeFromLocalDates(
        "Last Month",
        prevMonth,
        thisMonthStart,
        timeZone
      );
    }

    case "last_n_days": {
      const clampedDays = Math.min(Math.max(1, token.days), 365);
      const start = addCalendarDays(
        today.year,
        today.month,
        today.day,
        -(clampedDays - 1)
      );
      return buildRangeFromLocalDates(
        `Last ${clampedDays} Days`,
        start,
        tomorrowYmd,
        timeZone
      );
    }
  }
}

function extractTimeTokens(lowerText: string): TimePeriodToken[] {
  const matches: Array<{ index: number; token: TimePeriodToken }> = [];

  const patterns: Array<{
    regex: RegExp;
    build: (m: RegExpExecArray) => TimePeriodToken;
  }> = [
    { regex: /\btoday\b/g, build: () => ({ kind: "today" }) },
    { regex: /\byesterday\b/g, build: () => ({ kind: "yesterday" }) },
    { regex: /\bthis\s+week\b/g, build: () => ({ kind: "this_week" }) },
    { regex: /\blast\s+week\b/g, build: () => ({ kind: "last_week" }) },
    { regex: /\bthis\s+month\b/g, build: () => ({ kind: "this_month" }) },
    { regex: /\blast\s+month\b/g, build: () => ({ kind: "last_month" }) },
    {
      regex: /\b(?:last|past)\s+(\d{1,3})\s+days?\b/g,
      build: (m) => ({
        kind: "last_n_days",
        days: Number(m[1]) || 7,
      }),
    },
  ];

  for (const { regex, build } of patterns) {
    let m: RegExpExecArray | null;
    while ((m = regex.exec(lowerText)) !== null) {
      matches.push({ index: m.index, token: build(m) });
    }
  }

  matches.sort((a, b) => a.index - b.index);
  return matches.map((m) => m.token);
}

// ─── Metric extraction ───────────────────────────────────────────────────────

export function extractMetrics(lowerText: string): AnalyticsMetricKey[] {
  const found: AnalyticsMetricKey[] = [];

  const metricPatterns: Array<[AnalyticsMetricKey, RegExp]> = [
    ["reach", /\breach\b/],
    ["views", /\b(?:views?|viewed|plays?)\b/],
    ["likes", /\b(?:likes?|liked)\b/],
    ["comments", /\b(?:comments?|commented)\b/],
    ["shares", /\b(?:shares?|shared)\b/],
    ["reshares", /\b(?:reshares?|reposts?|reposted)\b/],
  ];

  for (const [key, regex] of metricPatterns) {
    if (regex.test(lowerText)) {
      found.push(key);
    }
  }

  return found;
}

// ─── Entity extraction ───────────────────────────────────────────────────────

function normalizeEntityCandidate(value: string): string {
  return value
    .toLowerCase()
    .replace(/^@+/, "")
    .replace(/['’]s\b/g, "")
    .replace(/[^a-z0-9\s_-]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function containsWholePhrase(haystack: string, phrase: string): boolean {
  if (!phrase || phrase.length < 2) return false;
  const pattern = new RegExp(`(?:^|\\s)${escapeRegExp(phrase)}(?:$|\\s)`, "i");
  return pattern.test(haystack);
}

function matchEntities(
  cleanedText: string,
  entities: WorkspaceEntities
): {
  brand?: KnownBrandEntity;
  influencer?: KnownInfluencerEntity;
  campaign?: KnownCampaignEntity;
} {
  const normalized = normalizeEntityCandidate(cleanedText);

  let matchedInfluencer: KnownInfluencerEntity | undefined;
  let bestInfLen = 0;

  for (const inf of entities.influencers) {
    const candidates = [
      inf.display_name ? normalizeEntityCandidate(inf.display_name) : "",
      normalizeEntityCandidate(inf.influencer_handle),
    ].filter((c) => c.length >= 2);

    for (const cand of candidates) {
      if (containsWholePhrase(normalized, cand) && cand.length > bestInfLen) {
        matchedInfluencer = inf;
        bestInfLen = cand.length;
      }
    }
  }

  let matchedBrand: KnownBrandEntity | undefined;
  let bestBrandLen = 0;

  for (const brand of entities.brands) {
    const candidates = [
      normalizeEntityCandidate(brand.brand_name),
      normalizeEntityCandidate(brand.instagram_handle),
    ].filter((c) => c.length >= 2);

    for (const cand of candidates) {
      if (containsWholePhrase(normalized, cand) && cand.length > bestBrandLen) {
        matchedBrand = brand;
        bestBrandLen = cand.length;
      }
    }
  }

  let matchedCampaign: KnownCampaignEntity | undefined;
  let bestCampLen = 0;

  for (const camp of entities.campaigns) {
    const candidates = [
      normalizeEntityCandidate(camp.name),
      camp.campaign_tag ? normalizeEntityCandidate(camp.campaign_tag) : "",
      normalizeEntityCandidate(camp.slug),
    ].filter((c) => c.length >= 2);

    for (const cand of candidates) {
      if (containsWholePhrase(normalized, cand) && cand.length > bestCampLen) {
        matchedCampaign = camp;
        bestCampLen = cand.length;
      }
    }
  }

  return {
    brand: matchedBrand,
    influencer: matchedInfluencer,
    campaign: matchedCampaign,
  };
}

// ─── Main Parser ─────────────────────────────────────────────────────────────

export function stripSlackMentions(text: string): string {
  return text
    .replace(/<@[A-Z0-9]+(?:\|[^>]*)?>/gi, " ")
    .replace(/\s+/g, " ")
    .trim();
}

export function parseSlackAnalyticsMessage(
  rawText: string,
  entities: WorkspaceEntities,
  options?: { now?: Date; timeZone?: string }
): ParsedAnalyticsQuery {
  const now = options?.now ?? new Date();
  const timeZone = options?.timeZone || DEFAULT_TZ;

  const cleaned = stripSlackMentions(rawText);
  const lower = cleaned.toLowerCase();

  const metrics = extractMetrics(lower);
  const effectiveMetrics: AnalyticsMetricKey[] =
    metrics.length > 0
      ? metrics
      : ["reach", "views", "likes", "comments", "shares"];
  const primaryMetric: AnalyticsMetricKey = metrics[0] ?? "views";

  const timeTokens = extractTimeTokens(lower);
  const explicitDateMentioned = timeTokens.length > 0;

  const defaultRange = resolveTimePeriodRange(
    { kind: "last_n_days", days: 30 },
    now,
    timeZone
  );
  const dateRange =
    timeTokens.length > 0
      ? resolveTimePeriodRange(timeTokens[0], now, timeZone)
      : defaultRange;

  const { brand, influencer, campaign } = matchEntities(cleaned, entities);

  // Extract limit like "top 5", "lowest 3", "bottom 10"
  const limitMatch = lower.match(/\b(?:top|lowest|bottom|worst|best)\s+(\d{1,2})\b/);
  const limit = limitMatch
    ? Math.min(Math.max(1, Number(limitMatch[1])), 15)
    : 5;

  // 1. Help intent
  if (/^(?:help|commands|examples|\?)$/.test(lower) || /\bwhat can you do\b/.test(lower)) {
    return {
      queryType: "help",
      metrics: effectiveMetrics,
      primaryMetric,
      dateRange,
      limit,
      explicitDateMentioned,
      normalizedText: cleaned,
    };
  }

  // 2. Comparison intent (e.g. "Compare Sathiya's reach this month and last month")
  const isComparison = /\b(?:compare|comparison|versus|vs\.?|compared\s+to)\b/.test(
    lower
  );
  if (isComparison && timeTokens.length >= 2) {
    return {
      queryType: "comparison",
      metrics: effectiveMetrics,
      primaryMetric,
      dateRange: resolveTimePeriodRange(timeTokens[0], now, timeZone),
      comparisonRange: resolveTimePeriodRange(timeTokens[1], now, timeZone),
      limit,
      brand,
      influencer,
      campaign,
      explicitDateMentioned: true,
      normalizedText: cleaned,
    };
  }

  // 3. Top influencer intent (e.g. "Which influencer got the highest reach this month?")
  if (
    /\b(?:which|who|top|best)\s+(?:influencer|creator)\b/.test(lower) ||
    /\binfluencer\s+(?:got|has|with)\s+(?:the\s+)?(?:highest|most|top|best)\b/.test(
      lower
    )
  ) {
    return {
      queryType: "top_influencer",
      metrics: effectiveMetrics,
      primaryMetric: metrics[0] ?? "reach",
      dateRange,
      limit,
      brand,
      campaign,
      explicitDateMentioned,
      normalizedText: cleaned,
    };
  }

  // 4. Lowest-performing Reels intent
  if (
    /\b(?:lowest|worst|bottom|least)(?:[-\s]+performing)?\b/.test(lower) &&
    /\breels?\b/.test(lower)
  ) {
    return {
      queryType: "lowest_reels",
      metrics: effectiveMetrics,
      primaryMetric: metrics[0] ?? "views",
      dateRange,
      limit,
      brand,
      influencer,
      campaign,
      explicitDateMentioned,
      normalizedText: cleaned,
    };
  }

  // 5. Top-performing Reels intent
  if (
    (/\b(?:top|best|highest|most)(?:[-\s]+performing)?\b/.test(lower) &&
      /\breels?\b/.test(lower)) ||
    /\b(?:top|best)\s+\d{1,2}\s+reels?\b/.test(lower)
  ) {
    return {
      queryType: "top_reels",
      metrics: effectiveMetrics,
      primaryMetric: metrics[0] ?? "views",
      dateRange,
      limit,
      brand,
      influencer,
      campaign,
      explicitDateMentioned,
      normalizedText: cleaned,
    };
  }

  // 6. Summary intent: requires at least one known entity OR explicit analytics intent + metric/date
  const hasAnalyticsKeyword =
    /\b(?:analytics|stats|metrics|summary|report|performance|total|how many|show|get|reel|reels)\b/.test(
      lower
    );

  if (
    brand ||
    influencer ||
    campaign ||
    (hasAnalyticsKeyword && (metrics.length > 0 || explicitDateMentioned))
  ) {
    return {
      queryType: "summary",
      metrics: effectiveMetrics,
      primaryMetric,
      dateRange,
      limit,
      brand,
      influencer,
      campaign,
      explicitDateMentioned,
      normalizedText: cleaned,
    };
  }

  // 7. Unknown / unsupported message
  return {
    queryType: "unknown",
    metrics: effectiveMetrics,
    primaryMetric,
    dateRange,
    limit,
    explicitDateMentioned,
    normalizedText: cleaned,
  };
}
