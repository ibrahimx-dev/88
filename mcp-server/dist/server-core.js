import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { registerMetricTools } from "./tools/metric-tools.js";
import { registerReelsTools } from "./tools/reels-tools.js";
import { registerSummaryTools } from "./tools/summary-tools.js";
/**
 * Shared MCP server factory used by both local stdio (`index.ts`)
 * and Vercel Streamable HTTP (`app/api/mcp/route.ts`).
 */
export function create88StreamMcpServer() {
    const server = new McpServer({
        name: "88-stream-mcp-server",
        version: "1.0.0",
    });
    registerReelsTools(server);
    registerMetricTools(server);
    registerSummaryTools(server);
    return server;
}
//# sourceMappingURL=server-core.js.map