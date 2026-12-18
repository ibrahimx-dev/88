import { NextRequest, NextResponse } from "next/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { postSlackMessage, verifySlackSignature } from "@/lib/slack";
import type { ApprovalStatus, Workspace } from "@/lib/types";

interface SlackInteractionPayload {
  type?: string;
  user?: { id?: string; username?: string; name?: string };
  channel?: { id?: string };
  message?: { ts?: string };
  actions?: Array<{
    action_id?: string;
    value?: string;
  }>;
}

/**
 * Slack Interactive Components Handler
 * POST /api/slack/interactions
 */
export async function POST(request: NextRequest) {
  try {
    const rawBody = await request.text();
    const timestamp = request.headers.get("x-slack-request-timestamp");
    const signature = request.headers.get("x-slack-signature");

    const params = new URLSearchParams(rawBody);
    const payloadStr = params.get("payload");

    if (!payloadStr) {
      return NextResponse.json(
        { error: "Missing Slack payload" },
        { status: 400 }
      );
    }

    const payload = JSON.parse(payloadStr) as SlackInteractionPayload;
    const action = payload.actions?.[0];

    if (!action?.action_id || !action.value) {
      return NextResponse.json({ ok: true });
    }

    const reelId = action.value;
    const admin = createAdminClient();

    // Load reel & its workspace so we can verify against the tenant's signing secret
    const { data: reel, error: reelError } = await admin
      .from("reels")
      .select("id, workspace_id, slack_message_ts, approval_status")
      .eq("id", reelId)
      .maybeSingle();

    if (reelError || !reel) {
      return NextResponse.json({ error: "Reel not found" }, { status: 404 });
    }

    const { data: workspace, error: wsError } = await admin
      .from("workspaces")
      .select("*")
      .eq("id", reel.workspace_id)
      .single();

    if (wsError || !workspace) {
      return NextResponse.json(
        { error: "Workspace not found" },
        { status: 404 }
      );
    }

    const ws = workspace as Workspace;

    if (!ws.slack_signing_secret) {
      return NextResponse.json(
        { error: "Workspace Slack signing secret is not configured" },
        { status: 401 }
      );
    }

    const isValid = verifySlackSignature({
      rawBody,
      timestamp,
      signature,
      signingSecret: ws.slack_signing_secret,
    });

    if (!isValid) {
      return NextResponse.json(
        { error: "Invalid Slack signature" },
        { status: 401 }
      );
    }

    const actor =
      payload.user?.username ?? payload.user?.name ?? payload.user?.id ?? "Someone";
    const threadTs = payload.message?.ts ?? reel.slack_message_ts ?? undefined;
    const channelId = payload.channel?.id;

    let newStatus: ApprovalStatus | null = null;
    let replyText = "";

    if (action.action_id === "approve_reel") {
      newStatus = "approved";
      replyText = `Reel *approved* by @${actor} via 88_Stream.`;
    } else if (action.action_id === "request_edit") {
      newStatus = "needs_edit";
      replyText = `Edits *requested* by @${actor}. Please reply in this thread with feedback.`;
    } else if (action.action_id === "assign_task") {
      replyText = `@${actor} clicked *Assign Task*. Tag a teammate in this thread to assign follow-up actions.`;
    }

    if (newStatus) {
      await admin
        .from("reels")
        .update({ approval_status: newStatus })
        .eq("id", reel.id);
    }

    if (ws.slack_bot_token && channelId && replyText) {
      await postSlackMessage({
        token: ws.slack_bot_token,
        channel: channelId,
        text: replyText,
        threadTs,
      });
    }

    return NextResponse.json({ ok: true });
  } catch (err) {
    return NextResponse.json(
      {
        error:
          err instanceof Error
            ? err.message
            : "Failed to handle Slack interaction",
      },
      { status: 500 }
    );
  }
}
