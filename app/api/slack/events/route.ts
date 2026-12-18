import { NextRequest, NextResponse } from "next/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { postSlackMessage, verifySlackSignature } from "@/lib/slack";
import { parseSlackAnalyticsMessage } from "@/lib/slack-analytics-parser";
import {
  buildAnalyticsSlackMessage,
  executeSlackAnalyticsQuery,
  loadWorkspaceEntities,
  resolveSlackWorkspaceContext,
} from "@/lib/slack-analytics-service";
import {
  SlackEventDeduplicator,
  shouldIgnoreSlackEvent,
  type SlackEventPayload,
} from "@/lib/slack-events-guard";

const eventDeduplicator = new SlackEventDeduplicator();

/**
 * Slack Events API Handler (Phase 1 — Deterministic Keyword Analytics)
 * POST /api/slack/events
 */
export async function POST(request: NextRequest) {
  try {
    const rawBody = await request.text();
    const timestamp = request.headers.get("x-slack-request-timestamp");
    const signature = request.headers.get("x-slack-signature");
    const retryNum = request.headers.get("x-slack-retry-num");

    let payload: SlackEventPayload;
    try {
      payload = JSON.parse(rawBody) as SlackEventPayload;
    } catch {
      return NextResponse.json({ error: "Invalid JSON payload" }, { status: 400 });
    }

    const admin = createAdminClient();
    const workspaceCtx = await resolveSlackWorkspaceContext(
      admin,
      payload.team_id
    );

    if (!workspaceCtx || !workspaceCtx.signingSecret) {
      return NextResponse.json(
        { error: "Slack signing secret is not configured for this workspace" },
        { status: 401 }
      );
    }

    const isValidSignature = verifySlackSignature({
      rawBody,
      timestamp,
      signature,
      signingSecret: workspaceCtx.signingSecret,
    });

    if (!isValidSignature) {
      return NextResponse.json(
        { error: "Invalid Slack signature" },
        { status: 401 }
      );
    }

    // 1. Slack URL Verification Challenge
    if (payload.type === "url_verification") {
      return NextResponse.json({ challenge: payload.challenge ?? "" });
    }

    // 2. Only handle event_callback
    if (payload.type !== "event_callback") {
      return NextResponse.json({ ok: true, ignored: true });
    }

    // 3. Prevent duplicate event processing (Slack retries + dual message/app_mention events)
    if (retryNum) {
      return NextResponse.json({ ok: true, deduplicated: "retry_header" });
    }

    const event = payload.event;
    const dedupeKeys = [
      payload.event_id ? `event:${payload.event_id}` : null,
      event?.channel && event?.ts ? `msg:${event.channel}:${event.ts}` : null,
    ];

    if (eventDeduplicator.isDuplicate(dedupeKeys)) {
      return NextResponse.json({ ok: true, deduplicated: "cache" });
    }

    // 4. Ignore bot messages, subtypes, and empty messages
    const guard = shouldIgnoreSlackEvent(event, workspaceCtx.botUserId);
    if (guard.ignore || !event?.channel || !event?.text) {
      return NextResponse.json({ ok: true, ignored: guard.reason ?? true });
    }

    if (!workspaceCtx.botToken) {
      console.error(
        `[slack/events] Missing Slack bot token for workspace ${workspaceCtx.workspaceId}`
      );
      return NextResponse.json(
        { ok: false, error: "Slack bot token is not configured" },
        { status: 200 }
      );
    }

    // 5. Deterministic keyword parsing + workspace-isolated Supabase query
    const entities = await loadWorkspaceEntities(
      admin,
      workspaceCtx.workspaceId
    );
    const parsed = parseSlackAnalyticsMessage(event.text, entities, {
      timeZone: workspaceCtx.timezone,
    });
    const result = await executeSlackAnalyticsQuery(
      admin,
      workspaceCtx.workspaceId,
      parsed,
      entities
    );

    // 6. Format Block Kit response and post to the same Slack channel (or thread)
    const reply = buildAnalyticsSlackMessage(result, parsed);
    const slackRes = await postSlackMessage({
      token: workspaceCtx.botToken,
      channel: event.channel,
      text: reply.text,
      blocks: reply.blocks,
      ...(event.thread_ts ? { threadTs: event.thread_ts } : {}),
    });

    if (!slackRes.ok) {
      console.error(
        `[slack/events] Slack chat.postMessage failed: ${slackRes.error ?? "unknown_error"}`
      );
      return NextResponse.json({
        ok: false,
        error: slackRes.error ?? "Failed to post Slack message",
      });
    }

    return NextResponse.json({
      ok: true,
      queryType: parsed.queryType,
      ts: slackRes.ts,
    });
  } catch (err) {
    console.error(
      "[slack/events] Unhandled error:",
      err instanceof Error ? err.message : "unknown_error"
    );
    return NextResponse.json(
      { error: "Internal server error" },
      { status: 500 }
    );
  }
}
