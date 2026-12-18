import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import {
  CommonFilterSchema,
  computeMetricSummary,
  computePeriodDelta,
  formatReelSummaryItem,
  jsonToolResult,
  type CoreMetricKey,
} from "../analytics.js";
import { fetchWorkspaceReelsWithMetrics } from "../supabase.js";

async function runSingleMetricAnalytics(
  metric: CoreMetricKey,
  args: {
    brand_name?: string;
    influencer_handle?: string;
    start_date?: string;
    end_date?: string;
    compare_start_date?: string;
    compare_end_date?: string;
    limit: number;
  }
) {
  const { workspace, reels } = await fetchWorkspaceReelsWithMetrics({
    brand_name: args.brand_name,
    influencer_handle: args.influencer_handle,
    start_date: args.start_date,
    end_date: args.end_date,
  });

  const summary = computeMetricSummary(reels, metric);
  const topReels = [...reels]
    .filter((r) => r.metrics[metric] !== null)
    .sort((a, b) => (b.metrics[metric] ?? 0) - (a.metrics[metric] ?? 0))
    .slice(0, args.limit)
    .map((r, idx) => ({
      rank: idx + 1,
      ...formatReelSummaryItem(r),
    }));

  let comparison: Record<string, unknown> | undefined;
  if (args.compare_start_date || args.compare_end_date) {
    const comp = await fetchWorkspaceReelsWithMetrics({
      brand_name: args.brand_name,
      influencer_handle: args.influencer_handle,
      start_date: args.compare_start_date,
      end_date: args.compare_end_date,
    });
    const prevSummary = computeMetricSummary(comp.reels, metric);
    comparison = {
      comparison_period: {
        start_date: args.compare_start_date ?? null,
        end_date: args.compare_end_date ?? null,
      },
      previous: prevSummary,
      delta: computePeriodDelta(summary.total, prevSummary.total),
    };
  }

  return {
    workspace: workspace.name,
    filters: {
      brand_name: args.brand_name ?? null,
      influencer_handle: args.influencer_handle ?? null,
      start_date: args.start_date ?? null,
      end_date: args.end_date ?? null,
    },
    summary,
    ...(comparison ? { comparison } : {}),
    [`top_reels_by_${metric}`]: topReels,
  };
}

const ComparisonFilterSchema = {
  ...CommonFilterSchema,
  compare_start_date: z
    .string()
    .trim()
    .optional()
    .describe("Optional comparison period start date (ISO YYYY-MM-DD)."),
  compare_end_date: z
    .string()
    .trim()
    .optional()
    .describe("Optional comparison period end date (ISO YYYY-MM-DD)."),
  limit: z
    .number()
    .int()
    .min(1)
    .max(50)
    .default(5)
    .describe("Number of top Reels to include (default 5)."),
};

export function registerMetricTools(server: McpServer) {
  // 4. get_views_analytics
  server.tool(
    "get_views_analytics",
    "Calculate total, average, median, and top Reels by views, with optional period comparison.",
    ComparisonFilterSchema,
    async (args) => jsonToolResult(await runSingleMetricAnalytics("views", args))
  );

  // 5. get_reach_analytics
  server.tool(
    "get_reach_analytics",
    "Calculate total, average, median, zero-reach count, and top Reels by reach, with optional period comparison.",
    ComparisonFilterSchema,
    async (args) => jsonToolResult(await runSingleMetricAnalytics("reach", args))
  );

  // 6. get_likes_analytics
  server.tool(
    "get_likes_analytics",
    "Calculate total and average likes and identify the most-liked Reels.",
    ComparisonFilterSchema,
    async (args) => jsonToolResult(await runSingleMetricAnalytics("likes", args))
  );

  // 7. get_comments_analytics
  server.tool(
    "get_comments_analytics",
    "Calculate total and average comment counts and identify the most-commented Reels.",
    ComparisonFilterSchema,
    async (args) => {
      const result = await runSingleMetricAnalytics("comments", args);
      return jsonToolResult({
        ...result,
        note: "Individual comment text records are not stored in Supabase; counts come from stream88.reel_metrics.comments.",
      });
    }
  );

  // 8. get_shares_analytics
  server.tool(
    "get_shares_analytics",
    "Calculate total and average shares and identify the most-shared Reels.",
    ComparisonFilterSchema,
    async (args) => jsonToolResult(await runSingleMetricAnalytics("shares", args))
  );

  // 9. get_reshares_analytics
  server.tool(
    "get_reshares_analytics",
    "Retrieve and analyze reshare metrics when genuinely available in the database (never fabricates missing reshares).",
    {
      ...CommonFilterSchema,
    },
    async (args) => {
      const { workspace, reels } = await fetchWorkspaceReelsWithMetrics({
        brand_name: args.brand_name,
        influencer_handle: args.influencer_handle,
        start_date: args.start_date,
        end_date: args.end_date,
      });

      const reelsWithReshares = reels.filter(
        (r) => r.metrics.reshares !== null && r.metrics.reshares !== undefined
      );

      if (reelsWithReshares.length === 0) {
        return jsonToolResult({
          workspace: workspace.name,
          available: false,
          total_reels_checked: reels.length,
          reels_with_reshares: 0,
          total_reshares: null,
          reason:
            "Reshare metrics are not stored in the live stream88.reel_metrics table (reshares column is absent and no reshare snapshots exist). Returning null instead of fabricating 0.",
        });
      }

      const total = reelsWithReshares.reduce(
        (acc, r) => acc + (r.metrics.reshares ?? 0),
        0
      );
      return jsonToolResult({
        workspace: workspace.name,
        available: true,
        total_reels_checked: reels.length,
        reels_with_reshares: reelsWithReshares.length,
        total_reshares: total,
      });
    }
  );
}
