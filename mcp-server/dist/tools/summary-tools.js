import { z } from "zod";
import { CommonFilterSchema, computeEngagementForReel, computeMetricSummary, computePeriodDelta, formatReelSummaryItem, getMonthDateBounds, jsonToolResult, } from "../analytics.js";
import { fetchWorkspaceReelsWithMetrics, } from "../supabase.js";
function aggregateEngagement(reels) {
    const likes = computeMetricSummary(reels, "likes");
    const comments = computeMetricSummary(reels, "comments");
    const shares = computeMetricSummary(reels, "shares");
    const reach = computeMetricSummary(reels, "reach");
    const views = computeMetricSummary(reels, "views");
    const hasInteractions = likes.total !== null || comments.total !== null || shares.total !== null;
    const totalInteractions = hasInteractions
        ? (likes.total ?? 0) + (comments.total ?? 0) + (shares.total ?? 0)
        : null;
    const engagementRateByReachPct = totalInteractions !== null && reach.total !== null && reach.total > 0
        ? Math.round((totalInteractions / reach.total) * 10000) / 100
        : null;
    const engagementRateByViewsPct = totalInteractions !== null && views.total !== null && views.total > 0
        ? Math.round((totalInteractions / views.total) * 10000) / 100
        : null;
    return {
        reel_count: reels.length,
        totals: {
            likes: likes.total,
            comments: comments.total,
            shares: shares.total,
            saves: null, // Not stored in live stream88.reel_metrics
            reshares: null, // Not stored in live stream88.reel_metrics
            total_interactions: totalInteractions,
            reach: reach.total,
            views: views.total,
        },
        engagement_rates: {
            by_reach_pct: engagementRateByReachPct,
            by_views_pct: engagementRateByViewsPct,
            formulas: {
                total_interactions: "likes + comments + shares (saves excluded: unavailable)",
                by_reach_pct: "(total_interactions / total_reach) * 100 when total_reach > 0",
                by_views_pct: "(total_interactions / total_views) * 100 when total_views > 0",
            },
        },
    };
}
export function registerSummaryTools(server) {
    // 10. get_engagement_analytics
    server.tool("get_engagement_analytics", "Analyze likes, comments, shares, saves availability, and engagement rates using clearly defined formulas.", {
        ...CommonFilterSchema,
        limit: z
            .number()
            .int()
            .min(1)
            .max(50)
            .default(5)
            .describe("Number of top engaged Reels to return (default 5)."),
    }, async (args) => {
        const { workspace, reels } = await fetchWorkspaceReelsWithMetrics({
            brand_name: args.brand_name,
            influencer_handle: args.influencer_handle,
            start_date: args.start_date,
            end_date: args.end_date,
        });
        const overview = aggregateEngagement(reels);
        // Brand breakdown
        const byBrand = new Map();
        for (const r of reels) {
            const key = r.brand_name ?? "Unassigned";
            const list = byBrand.get(key) ?? [];
            list.push(r);
            byBrand.set(key, list);
        }
        const brandBreakdown = Array.from(byBrand.entries()).map(([brandName, brandReels]) => ({
            brand_name: brandName,
            ...aggregateEngagement(brandReels),
        }));
        const topEngagedReels = [...reels]
            .map((r) => ({
            reel: r,
            engagement: computeEngagementForReel(r),
        }))
            .filter((x) => x.engagement.total_interactions !== null)
            .sort((a, b) => (b.engagement.total_interactions ?? 0) -
            (a.engagement.total_interactions ?? 0))
            .slice(0, args.limit)
            .map((x, idx) => ({
            rank: idx + 1,
            ...formatReelSummaryItem(x.reel),
            engagement: x.engagement,
        }));
        return jsonToolResult({
            workspace: workspace.name,
            ...overview,
            unavailable_metrics: ["saves", "reshares"],
            by_brand: brandBreakdown,
            top_engaged_reels: topEngagedReels,
        });
    });
    // 11. get_monthly_report
    server.tool("get_monthly_report", "Generate a monthly performance summary with brand breakdown, top Reels, and month-on-month comparison.", {
        month: z
            .string()
            .trim()
            .optional()
            .describe("Target month in YYYY-MM format (defaults to current month)."),
        brand_name: CommonFilterSchema.brand_name,
        influencer_handle: CommonFilterSchema.influencer_handle,
    }, async (args) => {
        const bounds = getMonthDateBounds(args.month);
        const [currentRes, previousRes] = await Promise.all([
            fetchWorkspaceReelsWithMetrics({
                brand_name: args.brand_name,
                influencer_handle: args.influencer_handle,
                start_date: bounds.start_date,
                end_date: bounds.end_date,
            }),
            fetchWorkspaceReelsWithMetrics({
                brand_name: args.brand_name,
                influencer_handle: args.influencer_handle,
                start_date: bounds.previous_start_date,
                end_date: bounds.previous_end_date,
            }),
        ]);
        const currentSummary = aggregateEngagement(currentRes.reels);
        const previousSummary = aggregateEngagement(previousRes.reels);
        const byBrand = new Map();
        for (const r of currentRes.reels) {
            const key = r.brand_name ?? "Unassigned";
            const list = byBrand.get(key) ?? [];
            list.push(r);
            byBrand.set(key, list);
        }
        const topReels = [...currentRes.reels]
            .filter((r) => r.metrics.views !== null || r.metrics.reach !== null)
            .sort((a, b) => (b.metrics.views ?? 0) - (a.metrics.views ?? 0) ||
            (b.metrics.reach ?? 0) - (a.metrics.reach ?? 0))
            .slice(0, 3)
            .map((r, idx) => ({
            rank: idx + 1,
            ...formatReelSummaryItem(r),
            engagement: computeEngagementForReel(r),
        }));
        return jsonToolResult({
            workspace: currentRes.workspace.name,
            period: {
                month: bounds.month,
                start_date: bounds.start_date,
                end_date: bounds.end_date,
                timezone: currentRes.workspace.timezone,
            },
            current_month: currentSummary,
            previous_month: {
                month: bounds.previous_month,
                ...previousSummary,
            },
            month_on_month_delta: {
                reel_count_change: currentSummary.reel_count - previousSummary.reel_count,
                views: computePeriodDelta(currentSummary.totals.views, previousSummary.totals.views),
                reach: computePeriodDelta(currentSummary.totals.reach, previousSummary.totals.reach),
                likes: computePeriodDelta(currentSummary.totals.likes, previousSummary.totals.likes),
                comments: computePeriodDelta(currentSummary.totals.comments, previousSummary.totals.comments),
                shares: computePeriodDelta(currentSummary.totals.shares, previousSummary.totals.shares),
            },
            by_brand: Array.from(byBrand.entries()).map(([brandName, list]) => ({
                brand_name: brandName,
                ...aggregateEngagement(list),
            })),
            top_3_reels: topReels,
        });
    });
}
//# sourceMappingURL=summary-tools.js.map