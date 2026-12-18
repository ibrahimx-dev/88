import { NextRequest, NextResponse } from "next/server";
import { adminUnauthorizedResponse, requireAdminUser } from "@/lib/auth";
import {
  createAdminClient,
  getOrCreateActiveWorkspace,
} from "@/lib/supabase/admin";
import { testSlackAuth } from "@/lib/slack";

/**
 * Verify Slack Bot Token via Slack auth.test
 * POST /api/slack/test
 */
export async function POST(request: NextRequest) {
  try {
    const auth = await requireAdminUser();
    if (!auth.ok) return adminUnauthorizedResponse(auth);

    const body = (await request.json().catch(() => ({}))) as {
      slack_bot_token?: string;
    };

    let token = body.slack_bot_token?.trim();
    if (!token) {
      const admin = createAdminClient();
      const workspace = await getOrCreateActiveWorkspace(admin);
      token = workspace.slack_bot_token ?? "";
    }

    if (!token) {
      return NextResponse.json(
        { ok: false, error: "Please provide a Slack Bot Token first." },
        { status: 400 }
      );
    }

    const result = await testSlackAuth(token);
    return NextResponse.json(result);
  } catch (err) {
    return NextResponse.json(
      {
        ok: false,
        error: err instanceof Error ? err.message : "Slack auth.test failed",
      },
      { status: 500 }
    );
  }
}
