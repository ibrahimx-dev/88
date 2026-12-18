import assert from "node:assert/strict";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const serverEntry = path.resolve(__dirname, "index.js");
async function callTool(client, name, args = {}) {
    const res = await client.callTool({ name, arguments: args });
    const content = res.content;
    assert.ok(!res.isError, `Tool ${name} returned an error: ${content[0]?.text ?? "unknown"}`);
    assert.ok(content.length > 0 && content[0].text, `Tool ${name} returned empty content`);
    return JSON.parse(content[0].text);
}
async function main() {
    const transport = new StdioClientTransport({
        command: process.execPath,
        args: [serverEntry],
    });
    const client = new Client({
        name: "88-stream-test-client",
        version: "1.0.0",
    });
    await client.connect(transport);
    try {
        const listed = await client.listTools();
        const names = listed.tools.map((t) => t.name).sort();
        console.log("Registered tools (" + names.length + "):", names.join(", "));
        assert.equal(names.length, 12, "Expected exactly 12 tools");
        const r1 = await callTool(client, "get_reels", { brand_name: "Milkymist", limit: 3 });
        console.log("1. get_reels:", { total_matched: r1.pagination.total_matched, returned: r1.pagination.returned });
        const r2 = await callTool(client, "get_top_reels", { sort_by: "views", limit: 3 });
        console.log("2. get_top_reels:", { returned: r2.returned, top1_views: r2.top_reels[0]?.metrics?.views });
        const r3 = await callTool(client, "get_low_reach_reels", { max_reach: 500, limit: 3 });
        console.log("3. get_low_reach_reels:", r3.counts);
        const r4 = await callTool(client, "get_views_analytics", {
            brand_name: "Milkymist",
            start_date: "2026-12-01",
            end_date: "2026-12-31",
            compare_start_date: "2026-11-01",
            compare_end_date: "2026-11-30",
        });
        console.log("4. get_views_analytics:", { total: r4.summary.total, delta: r4.comparison?.delta });
        const r5 = await callTool(client, "get_reach_analytics", {
            brand_name: "Milkymist",
            start_date: "2026-12-01",
            end_date: "2026-12-31",
            compare_start_date: "2026-11-01",
            compare_end_date: "2026-11-30",
        });
        console.log("5. get_reach_analytics:", { total: r5.summary.total, delta: r5.comparison?.delta });
        const r6 = await callTool(client, "get_likes_analytics", { brand_name: "Milkymist", limit: 2 });
        console.log("6. get_likes_analytics:", { total: r6.summary.total, avg: r6.summary.average });
        const r7 = await callTool(client, "get_comments_analytics", { brand_name: "Milkymist", limit: 2 });
        console.log("7. get_comments_analytics:", { total: r7.summary.total, avg: r7.summary.average });
        const r8 = await callTool(client, "get_shares_analytics", { brand_name: "Milkymist", limit: 2 });
        console.log("8. get_shares_analytics:", { total: r8.summary.total, avg: r8.summary.average });
        const r9 = await callTool(client, "get_reshares_analytics", { brand_name: "Milkymist" });
        console.log("9. get_reshares_analytics:", { available: r9.available, total_reshares: r9.total_reshares });
        assert.equal(r9.available, false);
        assert.equal(r9.total_reshares, null);
        const r10 = await callTool(client, "get_engagement_analytics", { brand_name: "Milkymist", limit: 2 });
        console.log("10. get_engagement_analytics:", { totals: r10.totals, rates: r10.engagement_rates });
        const r11 = await callTool(client, "get_monthly_report", { month: "2026-11", brand_name: "Milkymist" });
        console.log("11. get_monthly_report (2026-11):", {
            reels: r11.current_month.reel_count,
            views: r11.current_month.totals.views,
            reach: r11.current_month.totals.reach,
        });
        const r12 = await callTool(client, "compare_periods", {
            brandName: "Milkymist",
            currentStart: "2026-12-01",
            currentEnd: "2026-12-31",
            previousStart: "2026-11-01",
            previousEnd: "2026-11-30",
        });
        console.log("12. compare_periods:", {
            brand: r12.brand,
            current_reels: r12.currentPeriod.metrics.reelsCount,
            previous_reels: r12.previousPeriod.metrics.reelsCount,
            deltaPct: r12.deltaPct,
        });
        const prompts = await client.listPrompts();
        assert.ok(prompts.prompts.some((p) => p.name === "monthly_client_report"), "Expected monthly_client_report prompt");
        const promptRes = await client.getPrompt({
            name: "monthly_client_report",
            arguments: {
                brandName: "Milkymist",
                currentStart: "2026-12-01",
                currentEnd: "2026-12-31",
                previousStart: "2026-11-01",
                previousEnd: "2026-11-30",
            },
        });
        assert.ok(promptRes.messages.length > 0, "Expected prompt messages");
        console.log("13. monthly_client_report prompt: OK");
        console.log("\nALL 12 MCP TOOLS + PROMPT PASSED AGAINST LIVE SUPABASE!");
    }
    finally {
        await client.close();
    }
}
main().catch((err) => {
    console.error("Test failed:", err);
    process.exit(1);
});
//# sourceMappingURL=test-tools.js.map