import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { registerMetricTools } from "./tools/metric-tools.js";
import { registerReelsTools } from "./tools/reels-tools.js";
import { registerSummaryTools } from "./tools/summary-tools.js";
const server = new McpServer({
    name: "88-stream-mcp-server",
    version: "1.0.0",
});
registerReelsTools(server);
registerMetricTools(server);
registerSummaryTools(server);
async function main() {
    const transport = new StdioServerTransport();
    await server.connect(transport);
    console.error("[88-stream-mcp] Server running on stdio transport (11 tools registered).");
}
main().catch((err) => {
    console.error("[88-stream-mcp] Fatal startup error:", err instanceof Error ? err.message : err);
    process.exit(1);
});
//# sourceMappingURL=index.js.map