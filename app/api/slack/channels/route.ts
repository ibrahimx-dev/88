import { NextResponse } from "next/server";
import { adminUnauthorizedResponse, requireAdminUser } from "@/lib/auth";
import {
  createAdminClient,
  getOrCreateActiveWorkspace,
} from "@/lib/supabase/admin";
import { listSlackChannels } from "@/lib/slack";

/**
 * List Slack Channels for the active workspace
 * GET /api/slack/channels
 */
export async function GET() {
  try {
    const auth = await requireAdminUser();
    if (!auth.ok) return adminUnauthorizedResponse(auth);

    const admin = createAdminClient();
    const workspace = await getOrCreateActiveWorkspace(admin);

    const token = workspace.slack_bot_token || process.env.SLACK_BOT_TOKEN;

    if (!token) {
      return NextResponse.json({
        ok: false,
        channels: [],
        error: "Slack Bot Token is not configured in Settings.",
      });
    }

    const result = await listSlackChannels(token);
    return NextResponse.json(result);
  } catch (err) {
    return NextResponse.json(
      {
        ok: false,
        channels: [],
        error:
          err instanceof Error ? err.message : "Failed to fetch Slack channels",
      },
      { status: 500 }
    );
  }
}
