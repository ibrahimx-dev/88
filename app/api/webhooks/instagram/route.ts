import { NextRequest, NextResponse } from "next/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { buildReelAlertBlocks, postSlackMessage } from "@/lib/slack";
import type { InfluencerChannel, Workspace } from "@/lib/types";

interface NormalizedReelPayload {
  workspace_id?: string;
  influencer_handle?: string;
  instagram_user_id?: string;
  campaign_tag?: string;
  instagram_media_id?: string;
  permalink?: string;
  thumbnail_url?: string;
  caption?: string;
  published_at?: string;
}

/**
 * Meta Instagram Graph API Webhook Verification
 * GET /api/webhooks/instagram?hub.mode=subscribe&hub.verify_token=...&hub.challenge=...
 */
export async function GET(request: NextRequest) {
  const { searchParams } = new URL(request.url);
  const mode = searchParams.get("hub.mode");
  const token = searchParams.get("hub.verify_token");
  const challenge = searchParams.get("hub.challenge");

  const expectedToken = process.env.META_VERIFY_TOKEN;

  if (
    mode === "subscribe" &&
    expectedToken &&
    token === expectedToken &&
    challenge
  ) {
    return new NextResponse(challenge, {
      status: 200,
      headers: { "Content-Type": "text/plain" },
    });
  }

  return NextResponse.json(
    { error: "Webhook verification failed" },
    { status: 403 }
  );
}

function normalizeHandle(handle: string | undefined | null): string {
  if (!handle) return "";
  return handle.trim().replace(/^@+/, "").toLowerCase();
}

function extractPayloads(body: Record<string, unknown>): NormalizedReelPayload[] {
  // 1. Meta Graph API webhook envelope: { object: "instagram", entry: [{ id, changes: [{ field, value }] }] }
  if (Array.isArray(body.entry)) {
    const items: NormalizedReelPayload[] = [];
    for (const entry of body.entry as Array<Record<string, unknown>>) {
      const igUserId =
        typeof entry.id === "string" ? entry.id : undefined;
      const changes = Array.isArray(entry.changes)
        ? (entry.changes as Array<Record<string, unknown>>)
        : [];
      for (const change of changes) {
        const val = (change.value ?? {}) as Record<string, unknown>;
        const mediaId =
          typeof val.media_id === "string"
            ? val.media_id
            : typeof val.id === "string"
              ? val.id
              : undefined;
        if (mediaId) {
          items.push({
            instagram_user_id: igUserId,
            influencer_handle:
              typeof val.username === "string" ? val.username : undefined,
            instagram_media_id: mediaId,
            permalink:
              typeof val.permalink === "string" ? val.permalink : undefined,
            thumbnail_url:
              typeof val.thumbnail_url === "string"
                ? val.thumbnail_url
                : undefined,
            caption: typeof val.caption === "string" ? val.caption : undefined,
            campaign_tag:
              typeof val.campaign_tag === "string"
                ? val.campaign_tag
                : undefined,
          });
        }
      }
    }
    return items;
  }

  // 2. Direct / infini8Graph JSON payload
  return [
    {
      workspace_id:
        typeof body.workspace_id === "string" ? body.workspace_id : undefined,
      influencer_handle:
        typeof body.influencer_handle === "string"
          ? body.influencer_handle
          : undefined,
      instagram_user_id:
        typeof body.instagram_user_id === "string"
          ? body.instagram_user_id
          : undefined,
      campaign_tag:
        typeof body.campaign_tag === "string" ? body.campaign_tag : undefined,
      instagram_media_id:
        typeof body.instagram_media_id === "string"
          ? body.instagram_media_id
          : undefined,
      permalink:
        typeof body.permalink === "string" ? body.permalink : undefined,
      thumbnail_url:
        typeof body.thumbnail_url === "string" ? body.thumbnail_url : undefined,
      caption: typeof body.caption === "string" ? body.caption : undefined,
      published_at:
        typeof body.published_at === "string" ? body.published_at : undefined,
    },
  ];
}

/**
 * Real-Time Reel Routing Ingestion
 * POST /api/webhooks/instagram
 */
export async function POST(request: NextRequest) {
  try {
    const rawBody = (await request.json()) as Record<string, unknown>;
    const payloads = extractPayloads(rawBody);

    if (payloads.length === 0) {
      return NextResponse.json(
        { ok: true, processed: 0, message: "No actionable reel events found" },
        { status: 200 }
      );
    }

    const admin = createAdminClient();
    const results: Array<{
      instagram_media_id: string;
      status: "created" | "duplicate" | "unmatched" | "error";
      reel_id?: string;
      posted_to_slack?: boolean;
      slack_error?: string;
    }> = [];

    for (const item of payloads) {
      if (!item.instagram_media_id) {
        results.push({
          instagram_media_id: "unknown",
          status: "error",
          slack_error: "Missing instagram_media_id",
        });
        continue;
      }

      // Deduplicate via instagram_media_id
      const { data: existingReel } = await admin
        .from("reels")
        .select("id")
        .eq("instagram_media_id", item.instagram_media_id)
        .maybeSingle();

      if (existingReel) {
        results.push({
          instagram_media_id: item.instagram_media_id,
          status: "duplicate",
          reel_id: existingReel.id,
        });
        continue;
      }

      // Find matching active influencer channel
      let channelQuery = admin
        .from("influencer_channels")
        .select("*")
        .eq("is_active", true);

      if (item.workspace_id) {
        channelQuery = channelQuery.eq("workspace_id", item.workspace_id);
      }

      const { data: channels, error: chError } = await channelQuery;
      if (chError) {
        results.push({
          instagram_media_id: item.instagram_media_id,
          status: "error",
          slack_error: chError.message,
        });
        continue;
      }

      const cleanHandle = normalizeHandle(item.influencer_handle);
      const cleanTag = item.campaign_tag?.trim().toLowerCase();

      const matchedChannel = (channels as InfluencerChannel[] | null)?.find(
        (ch) => {
          if (
            item.instagram_user_id &&
            ch.instagram_user_id &&
            ch.instagram_user_id === item.instagram_user_id
          ) {
            return true;
          }
          if (
            cleanHandle &&
            normalizeHandle(ch.influencer_handle) === cleanHandle
          ) {
            return true;
          }
          if (
            cleanTag &&
            ch.campaign_tag &&
            ch.campaign_tag.trim().toLowerCase() === cleanTag
          ) {
            return true;
          }
          return false;
        }
      );

      if (!matchedChannel) {
        results.push({
          instagram_media_id: item.instagram_media_id,
          status: "unmatched",
        });
        continue;
      }

      // Insert Reel record — copy brand_name from the matched influencer channel
      // so the reel is filterable by brand even when brand_account_id is null.
      const { data: insertedReel, error: insertError } = await admin
        .from("reels")
        .insert({
          workspace_id: matchedChannel.workspace_id,
          influencer_channel_id: matchedChannel.id,
          instagram_media_id: item.instagram_media_id,
          permalink: item.permalink ?? null,
          thumbnail_url: item.thumbnail_url ?? null,
          caption: item.caption ?? null,
          approval_status: "pending",
          posted_to_slack: false,
          published_at: item.published_at ?? new Date().toISOString(),
          ...(matchedChannel.brand_name
            ? { brand_name: matchedChannel.brand_name }
            : {}),
        })
        .select("*")
        .single();

      if (insertError || !insertedReel) {
        results.push({
          instagram_media_id: item.instagram_media_id,
          status: "error",
          slack_error: insertError?.message ?? "Failed to insert reel",
        });
        continue;
      }

      // Seed initial metric snapshot row (0s) so dashboard & delta calculations have a baseline
      await admin.from("reel_metrics").insert({
        reel_id: insertedReel.id,
        views: 0,
        reach: 0,
        likes: 0,
        comments: 0,
        shares: 0,
      });

      // Fetch workspace Slack token
      const { data: workspace } = await admin
        .from("workspaces")
        .select("*")
        .eq("id", matchedChannel.workspace_id)
        .single();

      const ws = workspace as Workspace | null;
      let postedToSlack = false;
      let slackError: string | undefined;

      if (ws?.slack_bot_token && matchedChannel.slack_channel_id) {
        const blocks = buildReelAlertBlocks({
          reelId: insertedReel.id,
          influencerHandle: matchedChannel.influencer_handle,
          campaignTag: matchedChannel.campaign_tag ?? item.campaign_tag,
          caption: item.caption,
          permalink: item.permalink,
          thumbnailUrl: item.thumbnail_url,
          instagramMediaId: item.instagram_media_id,
        });

        const slackRes = await postSlackMessage({
          token: ws.slack_bot_token,
          channel: matchedChannel.slack_channel_id,
          text: `New Reel posted by ${matchedChannel.influencer_handle}`,
          blocks,
        });

        if (slackRes.ok && slackRes.ts) {
          postedToSlack = true;
          await admin
            .from("reels")
            .update({
              posted_to_slack: true,
              slack_message_ts: slackRes.ts,
            })
            .eq("id", insertedReel.id);
        } else {
          slackError = slackRes.error ?? "Slack API postMessage failed";
        }
      } else {
        slackError = "Workspace Slack Bot Token or Channel ID not configured";
      }

      results.push({
        instagram_media_id: item.instagram_media_id,
        status: "created",
        reel_id: insertedReel.id,
        posted_to_slack: postedToSlack,
        ...(slackError ? { slack_error: slackError } : {}),
      });
    }

    return NextResponse.json({
      ok: true,
      processed: results.length,
      results,
    });
  } catch (err) {
    return NextResponse.json(
      {
        error:
          err instanceof Error ? err.message : "Failed to process webhook",
      },
      { status: 500 }
    );
  }
}
