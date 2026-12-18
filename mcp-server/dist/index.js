import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { create88StreamMcpServer } from "./server-core.js";
async function main() {
    const server = create88StreamMcpServer();
    const transport = new StdioServerTransport();
    await server.connect(transport);
    console.error("[88-stream-mcp] Server running on stdio transport (12 tools + 1 prompt registered).");
}
main().catch((err) => {
    console.error("[88-stream-mcp] Fatal startup error:", err instanceof Error ? err.message : err);
    process.exit(1);
});
//# sourceMappingURL=index.js.map