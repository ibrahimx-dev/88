import { z } from "zod";
import { CommonFilterSchema, PaginationSchema, computeEngagementForReel, formatReelSummaryItem, jsonToolResult, } from "../analytics.js";
import { fetchWorkspaceReelsWithMetrics } from "../supabase.js";
export function registerReelsTools(server) {
    // 1. get_reels
    server.tool("get_reels", "Retrieve complete Instagram Reel details and latest available metric snapshots (views, reach, likes, comments, shares), deduplicated and workspace-scoped.", {
        ...CommonFilterSchema,
        ...PaginationSchema,
    }, async (args) => {
        const { workspace, reels, brands, influencers } = await fetchWorkspaceReelsWithMetrics({
            brand_name: args.brand_name,
            influencer_handle: args.influencer_handle,
            start_date: args.start_date,
            end_date: args.end_date,
        });
        const page = reels.slice(args.offset, args.offset + args.limit);
        return jsonToolResult({
            workspace: { id: workspace.id, name: workspace.name, timezone: workspace.timezone },
            accounts: {
                brands: brands.map((b) => ({
                    id: b.id,
                    brand_name: b.brand_name,
                    instagram_handle: b.instagram_handle,
                    is_active: b.is_active,
                })),
                influencers: influencers.map((i) => ({
                    id: i.id,
                    influencer_handle: i.influencer_handle,
                    display_name: i.display_name,
                    campaign_tag: i.campaign_tag,
                })),
            },
            pagination: {
                total_matched: reels.length,
                returned: page.length,
                limit: args.limit,
                offset: args.offset,
                has_more: args.offset + page.length < reels.length,
            },
            metric_notes: {
                snapshot_policy: "Latest snapshot per Reel (recorded_at DESC); Trial Reel duplicates removed.",
                unavailable_in_db: ["reshares", "saves"],
                null_vs_zero: "null means metric was not synced or is unsupported; 0 is a genuine zero.",
            },
            reels: page.map((r) => ({
                ...formatReelSummaryItem(r),
                engagement: computeEngagementForReel(r),
            })),
        });
    });
    // 2. get_top_reels
    server.tool("get_top_reels", "Find top-performing Reels sorted descending by views, reach, likes, comments, or shares.", {
        ...CommonFilterSchema,
        sort_by: z
            .enum(["views", "reach", "likes", "comments", "shares"])
            .default("views")
            .describe("Metric to rank Reels by (default: views)."),
        limit: z
            .number()
            .int()
            .min(1)
            .max(50)
            .default(5)
            .describe("Number of top Reels to return (1-50, default 5)."),
    }, async (args) => {
        const { workspace, reels } = await fetchWorkspaceReelsWithMetrics({
            brand_name: args.brand_name,
            influencer_handle: args.influencer_handle,
            start_date: args.start_date,
            end_date: args.end_date,
        });
        const metric = args.sort_by;
        const withMetric = reels.filter((r) => r.metrics[metric] !== null);
        const missingMetricCount = reels.length - withMetric.length;
        const sorted = [...withMetric].sort((a, b) => (b.metrics[metric] ?? 0) - (a.metrics[metric] ?? 0));
        const top = sorted.slice(0, args.limit);
        return jsonToolResult({
            workspace: workspace.name,
            sort_by: metric,
            total_reels_in_scope: reels.length,
            reels_missing_metric: missingMetricCount,
            returned: top.length,
            top_reels: top.map((r, idx) => ({
                rank: idx + 1,
                ...formatReelSummaryItem(r),
                engagement: computeEngagementForReel(r),
            })),
        });
    });
    // 3. get_low_reach_reels
    server.tool("get_low_reach_reels", "Find Reels with zero reach, low reach (below threshold), or missing reach snapshots.", {
        ...CommonFilterSchema,
        max_reach: z
            .number()
            .int()
            .min(0)
            .default(100)
            .describe("Maximum reach threshold inclusive (use 0 for zero-reach Reels, default 100)."),
        include_missing_metrics: z
            .boolean()
            .default(true)
            .describe("Whether to include Reels with null (unsynced) reach separately."),
        limit: z
            .number()
            .int()
            .min(1)
            .max(100)
            .default(20)
            .describe("Maximum Reels to return per category (default 20)."),
    }, async (args) => {
        const { workspace, reels } = await fetchWorkspaceReelsWithMetrics({
            brand_name: args.brand_name,
            influencer_handle: args.influencer_handle,
            start_date: args.start_date,
            end_date: args.end_date,
        });
        const zeroReach = reels.filter((r) => r.metrics.reach === 0);
        const lowReach = reels.filter((r) => r.metrics.reach !== null &&
            r.metrics.reach > 0 &&
            r.metrics.reach <= args.max_reach);
        const missingReach = reels.filter((r) => r.metrics.reach === null);
        return jsonToolResult({
            workspace: workspace.name,
            max_reach_threshold: args.max_reach,
            total_reels_in_scope: reels.length,
            counts: {
                zero_reach: zeroReach.length,
                low_reach_above_zero: lowReach.length,
                missing_reach_snapshot: missingReach.length,
            },
            zero_reach_reels: zeroReach.slice(0, args.limit).map(formatReelSummaryItem),
            low_reach_reels: lowReach
                .sort((a, b) => (a.metrics.reach ?? 0) - (b.metrics.reach ?? 0))
                .slice(0, args.limit)
                .map(formatReelSummaryItem),
            ...(args.include_missing_metrics
                ? {
                    missing_reach_reels: missingReach
                        .slice(0, args.limit)
                        .map(formatReelSummaryItem),
                }
                : {}),
        });
    });
}
//# sourceMappingURL=reels-tools.js.map