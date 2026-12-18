import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import dotenv from "dotenv";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

// Load .env.local from project root (two levels up from dist/ or src/)
dotenv.config({ path: path.resolve(__dirname, "../../.env.local") });
dotenv.config({ path: path.resolve(__dirname, "../.env") });

export interface AuthorizedWorkspace {
  id: string;
  name: string;
  timezone: string;
}

export interface BrandAccountInfo {
  id: string;
  brand_name: string;
  instagram_handle: string;
  instagram_user_id: string;
  is_active: boolean;
}

export interface InfluencerChannelInfo {
  id: string;
  influencer_handle: string;
  display_name: string | null;
  campaign_tag: string | null;
  is_active: boolean;
}

export interface CampaignInfo {
  id: string;
  name: string;
  slug: string;
  campaign_tag: string | null;
  status: string;
}

export interface ReelMetricsSnapshot {
  views: number | null;
  reach: number | null;
  likes: number | null;
  comments: number | null;
  shares: number | null;
  reshares: number | null;
  saves: number | null;
  recorded_at: string | null;
  metric_availability: Record<string, boolean>;
}

export interface EnrichedReel {
  id: string;
  instagram_media_id: string;
  permalink: string | null;
  thumbnail_url: string | null;
  caption: string | null;
  media_product_type: string | null;
  is_shared_to_feed: boolean | null;
  approval_status: string;
  published_at: string;
  brand_account_id: string | null;
  brand_name: string | null;
  instagram_handle: string | null;
  influencer_channel_id: string | null;
  influencer_handle: string | null;
  influencer_display_name: string | null;
  campaign_id: string | null;
  campaign_name: string | null;
  campaign_tag: string | null;
  metrics: ReelMetricsSnapshot;
  has_metrics_snapshot: boolean;
}

export interface ReelQueryFilters {
  brand_id?: string;
  brand_name?: string;
  influencer_handle?: string;
  start_date?: string;
  end_date?: string;
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Stream88Client = SupabaseClient<any, "stream88", any>;

let cachedClient: Stream88Client | null = null;
let cachedWorkspace: AuthorizedWorkspace | null = null;

export function getSupabaseClient(): Stream88Client {
  if (cachedClient) return cachedClient;

  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;

  if (!url || !serviceKey) {
    throw new Error(
      "Missing NEXT_PUBLIC_SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY in environment."
    );
  }

  cachedClient = createClient(url, serviceKey, {
    db: { schema: "stream88" },
    auth: { autoRefreshToken: false, persistSession: false },
  });

  return cachedClient;
}

/**
 * Resolves the authorized workspace strictly server-side (never from AI input).
 */
export async function getAuthorizedWorkspace(): Promise<AuthorizedWorkspace> {
  if (cachedWorkspace) return cachedWorkspace;

  const supabase = getSupabaseClient();
  const envWorkspaceId = process.env.MCP_WORKSPACE_ID?.trim();

  if (envWorkspaceId) {
    const { data, error } = await supabase
      .from("workspaces")
      .select("id, name, timezone")
      .eq("id", envWorkspaceId)
      .maybeSingle();

    if (error || !data) {
      throw new Error(
        `Configured MCP_WORKSPACE_ID (${envWorkspaceId}) not found.`
      );
    }
    cachedWorkspace = {
      id: data.id,
      name: data.name,
      timezone: data.timezone || "Asia/Kolkata",
    };
    return cachedWorkspace;
  }

  // Prefer a workspace that owns active brand_accounts or reels
  const { data: brandRow } = await supabase
    .from("brand_accounts")
    .select("workspace_id")
    .eq("is_active", true)
    .limit(1)
    .maybeSingle();

  const targetId = brandRow?.workspace_id;
  const wsQuery = targetId
    ? supabase
        .from("workspaces")
        .select("id, name, timezone")
        .eq("id", targetId)
        .maybeSingle()
    : supabase
        .from("workspaces")
        .select("id, name, timezone")
        .order("created_at", { ascending: false })
        .limit(1)
        .maybeSingle();

  const { data: ws, error: wsError } = await wsQuery;
  if (wsError || !ws) {
    throw new Error(
      `Failed to resolve workspace: ${wsError?.message ?? "No workspace found"}`
    );
  }

  cachedWorkspace = {
    id: ws.id,
    name: ws.name,
    timezone: ws.timezone || "Asia/Kolkata",
  };
  return cachedWorkspace;
}

// ─── Date Boundary Helpers ───────────────────────────────────────────────────

function getOffsetMs(instant: Date, timeZone: string): number {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hourCycle: "h23",
  }).formatToParts(instant);

  const get = (t: string) =>
    Number(parts.find((p) => p.type === t)?.value ?? "0");
  const asUtc = Date.UTC(
    get("year"),
    get("month") - 1,
    get("day"),
    get("hour"),
    get("minute"),
    get("second")
  );
  return asUtc - Math.floor(instant.getTime() / 1000) * 1000;
}

export function normalizeDateBound(
  value: string,
  bound: "start" | "end",
  timeZone: string
): string {
  const trimmed = value.trim();
  const dateOnlyMatch = trimmed.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (dateOnlyMatch) {
    const y = Number(dateOnlyMatch[1]);
    const m = Number(dateOnlyMatch[2]);
    const d = Number(dateOnlyMatch[3]);
    const guessUtc =
      bound === "start"
        ? Date.UTC(y, m - 1, d, 0, 0, 0, 0)
        : Date.UTC(y, m - 1, d, 23, 59, 59, 999);
    let t = guessUtc - getOffsetMs(new Date(guessUtc), timeZone);
    t = guessUtc - getOffsetMs(new Date(t), timeZone);
    return new Date(t).toISOString();
  }

  const parsed = new Date(trimmed);
  if (Number.isNaN(parsed.getTime())) {
    throw new Error(`Invalid date format: "${value}". Use ISO YYYY-MM-DD.`);
  }
  return parsed.toISOString();
}

// ─── Trial Reel Deduplication (matches lib/slack.ts) ─────────────────────────

function normalizePermalink(url: string | null | undefined): string {
  if (!url) return "";
  try {
    const parsed = new URL(url.trim());
    return `${parsed.origin.toLowerCase()}${parsed.pathname.replace(/\/+$/, "").toLowerCase()}`;
  } catch {
    return url.trim().split("?")[0].replace(/\/+$/, "").toLowerCase();
  }
}

function deduplicateReels(items: EnrichedReel[]): EnrichedReel[] {
  const bestByPermalink = new Map<string, EnrichedReel>();
  for (const item of items) {
    const key = normalizePermalink(item.permalink) || item.id;
    const existing = bestByPermalink.get(key);
    if (!existing) {
      bestByPermalink.set(key, item);
      continue;
    }
    const itemViews = item.metrics.views ?? -1;
    const existingViews = existing.metrics.views ?? -1;
    if (itemViews > existingViews) {
      bestByPermalink.set(key, item);
    }
  }

  const byPermalink = Array.from(bestByPermalink.values());
  const keptIds = new Set(byPermalink.map((r) => r.id));
  const byCaption = new Map<string, EnrichedReel[]>();

  for (const item of byPermalink) {
    const normCap = (item.caption ?? "")
      .trim()
      .toLowerCase()
      .replace(/\s+/g, " ");
    if (!normCap) continue;
    const group = byCaption.get(normCap) ?? [];
    group.push(item);
    byCaption.set(normCap, group);
  }

  for (const group of byCaption.values()) {
    if (group.length <= 1) continue;
    group.sort(
      (a, b) =>
        (b.metrics.views ?? 0) - (a.metrics.views ?? 0) ||
        (b.metrics.likes ?? 0) - (a.metrics.likes ?? 0)
    );
    const primary = group[0];
    const primaryTs = new Date(primary.published_at).getTime();

    for (let i = 1; i < group.length; i++) {
      const cand = group[i];
      const candTs = new Date(cand.published_at).getTime();
      const within24h = Math.abs(primaryTs - candTs) <= 86_400_000;
      const primaryViews = primary.metrics.views ?? 0;
      const candViews = cand.metrics.views ?? 0;
      const muchLower = primaryViews >= 500 && candViews <= primaryViews * 0.2;

      if ((cand.is_shared_to_feed === false || muchLower) && within24h) {
        keptIds.delete(cand.id);
      }
    }
  }

  return byPermalink.filter((r) => keptIds.has(r.id));
}

// ─── Main Data Fetcher ───────────────────────────────────────────────────────

export async function fetchWorkspaceReelsWithMetrics(
  filters: ReelQueryFilters = {}
): Promise<{
  workspace: AuthorizedWorkspace;
  reels: EnrichedReel[];
  brands: BrandAccountInfo[];
  influencers: InfluencerChannelInfo[];
}> {
  const supabase = getSupabaseClient();
  const workspace = await getAuthorizedWorkspace();

  const [brandsRes, infRes, campRes] = await Promise.all([
    supabase
      .from("brand_accounts")
      .select("id, brand_name, instagram_handle, instagram_user_id, is_active")
      .eq("workspace_id", workspace.id),
    supabase
      .from("influencer_channels")
      .select("id, influencer_handle, display_name, campaign_tag, is_active")
      .eq("workspace_id", workspace.id),
    supabase
      .from("campaigns")
      .select("id, name, slug, campaign_tag, status")
      .eq("workspace_id", workspace.id),
  ]);

  if (brandsRes.error) {
    throw new Error(`Failed to load brand_accounts: ${brandsRes.error.message}`);
  }

  const brands = (brandsRes.data ?? []) as BrandAccountInfo[];
  const influencers = (infRes.data ?? []) as InfluencerChannelInfo[];
  const campaigns = (campRes.data ?? []) as CampaignInfo[];

  const brandById = new Map(brands.map((b) => [b.id, b]));
  const infById = new Map(influencers.map((i) => [i.id, i]));
  const campById = new Map(campaigns.map((c) => [c.id, c]));

  let matchedBrandIds: string[] | null = null;
  if (filters.brand_id) {
    matchedBrandIds = [filters.brand_id];
  } else if (filters.brand_name) {
    const q = filters.brand_name.replace(/^@/, "").trim().toLowerCase();
    matchedBrandIds = brands
      .filter(
        (b) =>
          b.brand_name.toLowerCase().includes(q) ||
          b.instagram_handle.replace(/^@/, "").toLowerCase().includes(q)
      )
      .map((b) => b.id);

    if (matchedBrandIds.length === 0) {
      return { workspace, reels: [], brands, influencers };
    }
  }

  let matchedInfIds: string[] | null = null;
  if (filters.influencer_handle) {
    const q = filters.influencer_handle.replace(/^@/, "").trim().toLowerCase();
    matchedInfIds = influencers
      .filter(
        (i) =>
          i.influencer_handle.replace(/^@/, "").toLowerCase().includes(q) ||
          (i.display_name ?? "").toLowerCase().includes(q)
      )
      .map((i) => i.id);

    if (matchedInfIds.length === 0) {
      return { workspace, reels: [], brands, influencers };
    }
  }

  let reelsQuery = supabase
    .from("reels")
    .select(
      "id, instagram_media_id, permalink, thumbnail_url, caption, media_product_type, is_shared_to_feed, approval_status, published_at, brand_account_id, influencer_channel_id, campaign_id"
    )
    .eq("workspace_id", workspace.id)
    .order("published_at", { ascending: false })
    .limit(1000);

  if (matchedBrandIds) {
    reelsQuery = reelsQuery.in("brand_account_id", matchedBrandIds);
  }
  if (matchedInfIds) {
    reelsQuery = reelsQuery.in("influencer_channel_id", matchedInfIds);
  }
  if (filters.start_date) {
    reelsQuery = reelsQuery.gte(
      "published_at",
      normalizeDateBound(filters.start_date, "start", workspace.timezone)
    );
  }
  if (filters.end_date) {
    reelsQuery = reelsQuery.lte(
      "published_at",
      normalizeDateBound(filters.end_date, "end", workspace.timezone)
    );
  }

  const { data: rawReels, error: reelsError } = await reelsQuery;
  if (reelsError) {
    throw new Error(`Failed to query reels: ${reelsError.message}`);
  }

  const reelRows = rawReels ?? [];
  if (reelRows.length === 0) {
    return { workspace, reels: [], brands, influencers };
  }

  const reelIds = reelRows.map((r) => r.id);
  const { data: metricsRows, error: metricsError } = await supabase
    .from("reel_metrics")
    .select(
      "reel_id, views, reach, likes, comments, shares, recorded_at, metric_availability"
    )
    .in("reel_id", reelIds)
    .order("recorded_at", { ascending: false });

  if (metricsError) {
    throw new Error(`Failed to query reel_metrics: ${metricsError.message}`);
  }

  const latestByReelId = new Map<
    string,
    {
      views: number | null;
      reach: number | null;
      likes: number | null;
      comments: number | null;
      shares: number | null;
      recorded_at: string;
      metric_availability: Record<string, boolean> | null;
    }
  >();

  for (const row of metricsRows ?? []) {
    if (!latestByReelId.has(row.reel_id)) {
      latestByReelId.set(row.reel_id, row);
    }
  }

  const enriched: EnrichedReel[] = reelRows.map((r) => {
    const brand = r.brand_account_id
      ? brandById.get(r.brand_account_id)
      : undefined;
    const inf = r.influencer_channel_id
      ? infById.get(r.influencer_channel_id)
      : undefined;
    const camp = r.campaign_id ? campById.get(r.campaign_id) : undefined;
    const m = latestByReelId.get(r.id);

    const toNumOrNull = (val: unknown): number | null => {
      if (val === null || val === undefined) return null;
      const n = Number(val);
      return Number.isFinite(n) ? n : null;
    };

    const availability: Record<string, boolean> = {
      views: m?.views !== null && m?.views !== undefined,
      reach: m?.reach !== null && m?.reach !== undefined,
      likes: m?.likes !== null && m?.likes !== undefined,
      comments: m?.comments !== null && m?.comments !== undefined,
      shares: m?.shares !== null && m?.shares !== undefined,
      reshares: false,
      saves: false,
      ...(m?.metric_availability ?? {}),
    };

    return {
      id: r.id,
      instagram_media_id: r.instagram_media_id,
      permalink: r.permalink,
      thumbnail_url: r.thumbnail_url,
      caption: r.caption,
      media_product_type: r.media_product_type,
      is_shared_to_feed: r.is_shared_to_feed,
      approval_status: r.approval_status,
      published_at: r.published_at,
      brand_account_id: r.brand_account_id,
      brand_name: brand?.brand_name ?? null,
      instagram_handle: brand?.instagram_handle ?? null,
      influencer_channel_id: r.influencer_channel_id,
      influencer_handle: inf?.influencer_handle ?? null,
      influencer_display_name: inf?.display_name ?? null,
      campaign_id: r.campaign_id,
      campaign_name: camp?.name ?? null,
      campaign_tag: camp?.campaign_tag ?? inf?.campaign_tag ?? null,
      has_metrics_snapshot: Boolean(m),
      metrics: {
        views: toNumOrNull(m?.views),
        reach: toNumOrNull(m?.reach),
        likes: toNumOrNull(m?.likes),
        comments: toNumOrNull(m?.comments),
        shares: toNumOrNull(m?.shares),
        reshares: null, // Not stored in live stream88.reel_metrics
        saves: null, // Not stored in live stream88.reel_metrics
        recorded_at: m?.recorded_at ?? null,
        metric_availability: availability,
      },
    };
  });

  return {
    workspace,
    reels: deduplicateReels(enriched),
    brands,
    influencers,
  };
}
