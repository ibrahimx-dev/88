import type { SupabaseClient } from "@supabase/supabase-js";
import { filterTrialReelDuplicates } from "@/lib/slack";
import type { MetricTotals, Workspace } from "@/lib/types";

interface MetaInsightEntry {
  name?: string;
  values?: Array<{ value?: number | string }>;
}

interface MetaInsightsResponse {
  data?: MetaInsightEntry[];
  error?: { message?: string; code?: number };
}

interface MetaMediaItem {
  id: string;
  caption?: string;
  media_type?: string;
  media_product_type?: string;
  is_shared_to_feed?: boolean;
  permalink?: string;
  thumbnail_url?: string;
  media_url?: string;
  timestamp?: string;
  like_count?: number;
  comments_count?: number;
  total_like_count?: number;
  total_comments_count?: number;
  total_views_count?: number;
  shares_count?: number;
}

interface MediaCounts {
  likes?: number;
  comments?: number;
  views?: number;
  shares?: number;
}

interface MetaMediaListResponse {
  data?: MetaMediaItem[];
  paging?: { next?: string };
  error?: { message?: string; code?: number };
}

interface BrandSyncTarget {
  id: string | null;
  brand_name: string;
  instagram_handle: string;
  instagram_user_id: string;
  meta_access_token: string | null;
}

const ZERO_METRICS: MetricTotals = {
  views: 0,
  reach: 0,
  likes: 0,
  comments: 0,
  shares: 0,
  reshares: 0,
};

export interface ReelInsightsResult {
  metrics: MetricTotals;
  availability: Record<string, boolean>;
  warning?: string;
}

async function queryInsightsEndpoint(
  instagramMediaId: string,
  metricList: string,
  accessToken: string
): Promise<{ ok: boolean; data?: MetaInsightEntry[]; error?: string }> {
  const endpoint = `https://graph.facebook.com/v21.0/${encodeURIComponent(
    instagramMediaId
  )}/insights?metric=${metricList}&period=lifetime&access_token=${encodeURIComponent(
    accessToken
  )}`;

  const res = await fetch(endpoint, { method: "GET", cache: "no-store" });
  const payload = (await res.json()) as MetaInsightsResponse;

  if (!res.ok || payload.error) {
    return {
      ok: false,
      error:
        payload.error?.message ?? `Meta Graph API returned HTTP ${res.status}`,
    };
  }

  return {
    ok: true,
    data: Array.isArray(payload.data) ? payload.data : [],
  };
}

/**
 * Fetches Reel insights from Meta Instagram Graph API v21.0 using `views`
 * (not deprecated `plays` or `impressions`), `reach`, `likes`, `comments`, `shares`,
 * and optional `reposts` -> `reshares`.
 */
export async function fetchReelInsights(
  instagramMediaId: string,
  accessToken: string | null | undefined
): Promise<ReelInsightsResult> {
  const availability: Record<string, boolean> = {
    views: false,
    reach: false,
    likes: false,
    comments: false,
    shares: false,
    reshares: false,
  };

  if (!accessToken) {
    return {
      metrics: { ...ZERO_METRICS },
      availability,
      warning: "No Meta access token configured; skipped insights fetch.",
    };
  }

  try {
    let response = await queryInsightsEndpoint(
      instagramMediaId,
      "views,reach,shares,total_views,total_likes,total_comments",
      accessToken
    );

    let warning: string | undefined;

    // Fallback to reach,shares if any metric is unsupported
    if (!response.ok) {
      const fallback = await queryInsightsEndpoint(
        instagramMediaId,
        "reach,shares",
        accessToken
      );
      if (fallback.ok) {
        response = fallback;
        warning = "extended insights unavailable; synced reach and shares.";
      } else {
        return {
          metrics: { ...ZERO_METRICS },
          availability,
          warning: fallback.error ?? response.error,
        };
      }
    }

    const totals: MetricTotals = { ...ZERO_METRICS };
    let insightViews: number | undefined;
    let insightTotalViews: number | undefined;
    let insightTotalLikes: number | undefined;
    let insightTotalComments: number | undefined;

    for (const entry of response.data ?? []) {
      const name = entry.name;
      const rawVal = entry.values?.[0]?.value;
      const numericVal = Number(rawVal);
      if (!Number.isFinite(numericVal) || numericVal < 0) continue;

      if (name === "views") {
        insightViews = numericVal;
        availability.views = true;
      } else if (name === "total_views") {
        insightTotalViews = numericVal;
        availability.views = true;
      } else if (name === "reach") {
        totals.reach = numericVal;
        availability.reach = true;
      } else if (name === "likes") {
        totals.likes = numericVal;
        availability.likes = true;
      } else if (name === "total_likes") {
        insightTotalLikes = numericVal;
        availability.likes = true;
      } else if (name === "comments") {
        totals.comments = numericVal;
        availability.comments = true;
      } else if (name === "total_comments") {
        insightTotalComments = numericVal;
        availability.comments = true;
      } else if (name === "shares") {
        totals.shares = numericVal;
        availability.shares = true;
      } else if (name === "reposts") {
        totals.reshares = numericVal;
        availability.reshares = true;
      }
    }

    if (insightTotalViews !== undefined || insightViews !== undefined) {
      totals.views = insightTotalViews ?? insightViews ?? 0;
    }
    if (insightTotalLikes !== undefined) {
      totals.likes = insightTotalLikes;
    }
    if (insightTotalComments !== undefined) {
      totals.comments = insightTotalComments;
    }

    return { metrics: totals, availability, ...(warning ? { warning } : {}) };
  } catch (err) {
    return {
      metrics: { ...ZERO_METRICS },
      availability,
      warning:
        err instanceof Error ? err.message : "Network error calling Meta API",
    };
  }
}

/**
 * Discovers recent Reels from `/{instagram_user_id}/media` and upserts them
 * into `stream88.reels` using their numeric Graph API media ID.
 */
export async function discoverBrandReels(params: {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  adminSupabase: SupabaseClient<any, any, any>;
  workspaceId: string;
  brand: BrandSyncTarget;
  fallbackToken: string | null | undefined;
}): Promise<{
  discoveredCount: number;
  deletedTrialCount: number;
  basicCounts: Map<string, MediaCounts>;
  warning?: string;
}> {
  const { adminSupabase, workspaceId, brand, fallbackToken } = params;
  const token = brand.meta_access_token || fallbackToken;
  const basicCounts = new Map<string, MediaCounts>();

  if (!token || !brand.instagram_user_id) {
    return {
      discoveredCount: 0,
      deletedTrialCount: 0,
      basicCounts,
      warning: `Brand "${brand.brand_name}" missing Meta token or Instagram User ID.`,
    };
  }

  const fullFields =
    "id,caption,media_type,media_product_type,is_shared_to_feed,permalink,thumbnail_url,media_url,timestamp,like_count,comments_count,total_like_count,total_comments_count,shares_count";
  const coreFields =
    "id,caption,media_type,media_product_type,is_shared_to_feed,permalink,thumbnail_url,media_url,timestamp,like_count,comments_count";
  const minimalFields =
    "id,caption,media_type,media_product_type,permalink,thumbnail_url,media_url,timestamp,like_count,comments_count";

  try {
    let res = await fetch(
      `https://graph.facebook.com/v21.0/${encodeURIComponent(
        brand.instagram_user_id
      )}/media?fields=${fullFields}&limit=50&access_token=${encodeURIComponent(
        token
      )}`,
      { method: "GET", cache: "no-store" }
    );
    let payload = (await res.json()) as MetaMediaListResponse;

    if (!res.ok || payload.error) {
      const msg = payload.error?.message ?? "";
      const isFieldError =
        payload.error?.code === 100 ||
        msg.toLowerCase().includes("nonexisting field");

      if (isFieldError) {
        res = await fetch(
          `https://graph.facebook.com/v21.0/${encodeURIComponent(
            brand.instagram_user_id
          )}/media?fields=${coreFields}&limit=50&access_token=${encodeURIComponent(
            token
          )}`,
          { method: "GET", cache: "no-store" }
        );
        payload = (await res.json()) as MetaMediaListResponse;

        if (!res.ok || payload.error) {
          const coreMsg = payload.error?.message ?? "";
          if (
            payload.error?.code === 100 ||
            coreMsg.toLowerCase().includes("nonexisting field")
          ) {
            res = await fetch(
              `https://graph.facebook.com/v21.0/${encodeURIComponent(
                brand.instagram_user_id
              )}/media?fields=${minimalFields}&limit=50&access_token=${encodeURIComponent(
                token
              )}`,
              { method: "GET", cache: "no-store" }
            );
            payload = (await res.json()) as MetaMediaListResponse;
          }
        }
      }
    }

    if (!res.ok || payload.error) {
      const errMsg =
        payload.error?.message ??
        `Meta /media returned HTTP ${res.status}`;
      return {
        discoveredCount: 0,
        deletedTrialCount: 0,
        basicCounts,
        warning: `Brand "${brand.brand_name}" (${brand.instagram_user_id}): ${errMsg}`,
      };
    }

    const allFetchedItems: MetaMediaItem[] = [...(payload.data ?? [])];
    let nextUrl = payload.paging?.next;
    for (let page = 1; page < 5 && nextUrl; page++) {
      const nextRes = await fetch(nextUrl, { method: "GET", cache: "no-store" });
      const nextPayload = (await nextRes.json()) as MetaMediaListResponse;
      if (!nextRes.ok || nextPayload.error || !nextPayload.data) break;
      allFetchedItems.push(...nextPayload.data);
      nextUrl = nextPayload.paging?.next;
    }

    const rawPayload = allFetchedItems;

    // 1. Delete any existing Trial Reels (`is_shared_to_feed === false`) already in Supabase
    const explicitTrialIds = rawPayload
      .filter((item) => item.is_shared_to_feed === false && item.id)
      .map((item) => item.id);

    // 2. Keep only main-feed Reels/Videos (exclude `is_shared_to_feed === false`),
    //    then collapse any duplicate/Trial Reel variants.
    const candidateReels = rawPayload.filter(
      (item) =>
        item.is_shared_to_feed !== false &&
        (item.media_product_type?.toUpperCase() === "REELS" ||
          item.media_type?.toUpperCase() === "VIDEO")
    );

    const { kept: mediaItems, removedIds } = filterTrialReelDuplicates(
      candidateReels.map((item) => ({
        ...item,
        views: Number(item.total_views_count ?? 0),
        likes: Number(item.total_like_count ?? item.like_count ?? 0),
      }))
    );

    const allIdsToDelete = Array.from(
      new Set([...explicitTrialIds, ...removedIds])
    );

    let deletedTrialCount = 0;
    if (allIdsToDelete.length > 0) {
      const { count } = await adminSupabase
        .from("reels")
        .delete({ count: "exact" })
        .eq("workspace_id", workspaceId)
        .in("instagram_media_id", allIdsToDelete);
      deletedTrialCount = count ?? allIdsToDelete.length;
    }

    // Optional matching influencer_channel for legacy linking
    const cleanHandle = brand.instagram_handle.replace(/^@+/, "").toLowerCase();
    const { data: matchedChannel } = await adminSupabase
      .from("influencer_channels")
      .select("id")
      .eq("workspace_id", workspaceId)
      .or(
        `instagram_user_id.eq.${brand.instagram_user_id},influencer_handle.ilike.%${cleanHandle}%`
      )
      .limit(1)
      .maybeSingle();

    let discoveredCount = 0;

    for (const item of mediaItems) {
      if (!item.id || !/^\d+$/.test(item.id)) continue;

      const likesVal = item.total_like_count ?? item.like_count;
      const commentsVal = item.total_comments_count ?? item.comments_count;
      const viewsVal = item.total_views_count;
      const sharesVal = item.shares_count;

      if (
        likesVal !== undefined ||
        commentsVal !== undefined ||
        viewsVal !== undefined ||
        sharesVal !== undefined
      ) {
        basicCounts.set(item.id, {
          ...(likesVal !== undefined ? { likes: Number(likesVal) } : {}),
          ...(commentsVal !== undefined
            ? { comments: Number(commentsVal) }
            : {}),
          ...(viewsVal !== undefined ? { views: Number(viewsVal) } : {}),
          ...(sharesVal !== undefined ? { shares: Number(sharesVal) } : {}),
        });
      }

      const mediaType = item.media_type?.toUpperCase();
      const resolvedThumbnail =
        item.thumbnail_url ||
        (mediaType === "IMAGE" || mediaType === "CAROUSEL_ALBUM"
          ? item.media_url
          : null) ||
        null;

      const upsertRow: Record<string, unknown> = {
        workspace_id: workspaceId,
        instagram_media_id: item.id,
        permalink: item.permalink ?? null,
        thumbnail_url: resolvedThumbnail,
        caption: item.caption ?? null,
        published_at: item.timestamp ?? new Date().toISOString(),
        media_product_type: item.media_product_type ?? "REELS",
        ...(brand.id ? { brand_account_id: brand.id } : {}),
        ...(matchedChannel?.id
          ? { influencer_channel_id: matchedChannel.id }
          : {}),
      };

      let { data: upserted, error: upsertError } = await adminSupabase
        .from("reels")
        .upsert(upsertRow, { onConflict: "instagram_media_id" })
        .select("id")
        .single();

      // Only drop the specific optional column missing from schema cache — never drop brand_account_id unnecessarily
      if (upsertError?.message.includes("media_product_type")) {
        delete upsertRow.media_product_type;
        const retry = await adminSupabase
          .from("reels")
          .upsert(upsertRow, { onConflict: "instagram_media_id" })
          .select("id")
          .single();
        upserted = retry.data;
        upsertError = retry.error;
      }

      if (upsertError?.message.includes("brand_account_id")) {
        delete upsertRow.brand_account_id;
        const retry = await adminSupabase
          .from("reels")
          .upsert(upsertRow, { onConflict: "instagram_media_id" })
          .select("id")
          .single();
        upserted = retry.data;
        upsertError = retry.error;
      }

      if (upsertError) {
        return {
          discoveredCount,
          deletedTrialCount,
          basicCounts,
          warning: `Failed to save Reel ${item.id}: ${upsertError.message}`,
        };
      }

      if (upserted?.id) {
        discoveredCount += 1;
      }
    }

    if (brand.id) {
      await adminSupabase
        .from("brand_accounts")
        .update({ last_synced_at: new Date().toISOString() })
        .eq("id", brand.id);
    }

    return { discoveredCount, deletedTrialCount, basicCounts };
  } catch (err) {
    return {
      discoveredCount: 0,
      deletedTrialCount: 0,
      basicCounts,
      warning:
        err instanceof Error ? err.message : "Network error discovering media",
    };
  }
}

export interface SyncWorkspaceResult {
  workspaceId: string;
  discoveredCount: number;
  deletedTrialCount: number;
  syncedCount: number;
  warnings: string[];
}

/**
 * 1. Discovers recent Reels for all active onboarded brands via `/{instagram_user_id}/media`.
 * 2. Fetches insights for active Reels from the last 30 days using `views,reach,likes,comments,shares`.
 * 3. Inserts new metric snapshots without overwriting existing valid metrics with 0.
 */
export async function syncWorkspaceMetrics(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  adminSupabase: SupabaseClient<any, any, any>,
  workspace: Workspace,
  options?: { brandFilter?: string }
): Promise<SyncWorkspaceResult> {
  const warnings: string[] = [];
  let discoveredCount = 0;
  let deletedTrialCount = 0;

  const fallbackToken =
    workspace.meta_access_token || process.env.META_ACCESS_TOKEN;

  // Load onboarded active brand accounts
  const { data: brandRows, error: brandsError } = await adminSupabase
    .from("brand_accounts")
    .select(
      "id, brand_name, instagram_handle, instagram_user_id, meta_access_token"
    )
    .eq("workspace_id", workspace.id)
    .eq("is_active", true);

  const brandTokenMap = new Map<string, string>();
  const brands: BrandSyncTarget[] = [];

  if (brandsError) {
    warnings.push(`Brand accounts query error: ${brandsError.message}`);
  }

  if (!brandsError && brandRows && brandRows.length > 0) {
    for (const b of brandRows as BrandSyncTarget[]) {
      brands.push(b);
      if (b.id && b.meta_access_token) {
        brandTokenMap.set(b.id, b.meta_access_token);
      }
    }
  } else if (process.env.META_IG_USER_ID) {
    // Fallback to .env.local META_IG_USER_ID if no brands are onboarded yet
    brands.push({
      id: null,
      brand_name: workspace.name,
      instagram_handle: "@brand",
      instagram_user_id: process.env.META_IG_USER_ID,
      meta_access_token: null,
    });
  }

  const allBasicCounts = new Map<string, MediaCounts>();

  const brandFilterNorm = options?.brandFilter?.trim().toLowerCase();
  const activeBrands = brandFilterNorm
    ? brands.filter((b) =>
        b.brand_name.toLowerCase().includes(brandFilterNorm)
      )
    : brands;

  for (const brand of activeBrands) {
    const disc = await discoverBrandReels({
      adminSupabase,
      workspaceId: workspace.id,
      brand,
      fallbackToken,
    });
    discoveredCount += disc.discoveredCount;
    deletedTrialCount += disc.deletedTrialCount;
    for (const [k, v] of disc.basicCounts.entries()) {
      allBasicCounts.set(k, v);
    }
    if (disc.warning) warnings.push(disc.warning);
  }

  let { data: reels, error } = await adminSupabase
    .from("reels")
    .select("id, instagram_media_id, brand_account_id")
    .eq("workspace_id", workspace.id)
    .order("published_at", { ascending: false });

  if (error?.message.includes("brand_account_id")) {
    const retry = await adminSupabase
      .from("reels")
      .select("id, instagram_media_id")
      .eq("workspace_id", workspace.id)
      .order("published_at", { ascending: false });
    reels = retry.data as typeof reels;
    error = retry.error;
  }

  if (error) {
    throw new Error(`Failed to query reels for sync: ${error.message}`);
  }

  let syncedCount = 0;
  const reelRows = reels ?? [];
  const BATCH_SIZE = 5;

  for (let i = 0; i < reelRows.length; i += BATCH_SIZE) {
    const batch = reelRows.slice(i, i + BATCH_SIZE);
    const settled = await Promise.allSettled(
      batch.map(async (reel) => {
        const brandAccountId = (reel as { brand_account_id?: string | null })
          .brand_account_id;
        const effectiveToken =
          (brandAccountId ? brandTokenMap.get(brandAccountId) : undefined) ||
          fallbackToken;

        const { metrics, availability, warning } = await fetchReelInsights(
          reel.instagram_media_id,
          effectiveToken
        );

        if (warning) {
          warnings.push(`${reel.instagram_media_id}: ${warning}`);
        }

        const basic = allBasicCounts.get(reel.instagram_media_id);
        if (basic) {
          if (basic.likes !== undefined) {
            metrics.likes = availability.likes
              ? Math.max(metrics.likes, basic.likes)
              : basic.likes;
          }
          if (basic.comments !== undefined) {
            metrics.comments = availability.comments
              ? Math.max(metrics.comments, basic.comments)
              : basic.comments;
          }
          if (basic.views !== undefined) {
            metrics.views = basic.views;
          }
          if (basic.shares !== undefined) {
            metrics.shares = basic.shares;
          }
        }

        const hasAnyMetric =
          availability.views ||
          availability.reach ||
          availability.likes ||
          availability.comments ||
          availability.shares ||
          availability.reshares ||
          Boolean(
            basic &&
              ((basic.likes ?? 0) > 0 ||
                (basic.comments ?? 0) > 0 ||
                (basic.views ?? 0) > 0 ||
                (basic.shares ?? 0) > 0)
          );

        // Never overwrite existing real metrics with a failed/unavailable 0 snapshot
        if (!hasAnyMetric) {
          const { count } = await adminSupabase
            .from("reel_metrics")
            .select("id", { count: "exact", head: true })
            .eq("reel_id", reel.id);

          if ((count ?? 0) > 0) {
            return false;
          }
        }

        const rowWithReshares = {
          reel_id: reel.id,
          views: metrics.views,
          reach: metrics.reach,
          likes: metrics.likes,
          comments: metrics.comments,
          shares: metrics.shares,
          reshares: availability.reshares ? (metrics.reshares ?? 0) : null,
        };

        let { error: insertError } = await adminSupabase
          .from("reel_metrics")
          .insert(rowWithReshares);

        if (insertError?.message.includes("reshares")) {
          const retry = await adminSupabase.from("reel_metrics").insert({
            reel_id: reel.id,
            views: metrics.views,
            reach: metrics.reach,
            likes: metrics.likes,
            comments: metrics.comments,
            shares: metrics.shares,
          });
          insertError = retry.error;
        }

        if (insertError) {
          warnings.push(`${reel.instagram_media_id}: ${insertError.message}`);
          return false;
        }
        return true;
      })
    );

    for (const outcome of settled) {
      if (outcome.status === "fulfilled" && outcome.value) {
        syncedCount += 1;
      } else if (outcome.status === "rejected") {
        warnings.push(
          outcome.reason instanceof Error
            ? outcome.reason.message
            : "Batch sync item failed"
        );
      }
    }
  }

  return {
    workspaceId: workspace.id,
    discoveredCount,
    deletedTrialCount,
    syncedCount,
    warnings,
  };
}
