import crypto from "crypto";
import { NextRequest, NextResponse } from "next/server";
import { adminUnauthorizedResponse, requireAdminUser } from "@/lib/auth";
import {
  createAdminClient,
  getOrCreateActiveWorkspace,
} from "@/lib/supabase/admin";

function isValidInstagramUrl(rawUrl: string): boolean {
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
      return false;
    }
    return parsed.hostname.toLowerCase().includes("instagram.com");
  } catch {
    return false;
  }
}

function extractMediaIdFromReelUrl(reelUrl: string): string {
  try {
    const parsed = new URL(reelUrl);
    const match = parsed.pathname.match(/\/(?:reel|reels|p)\/([A-Za-z0-9_-]+)/i);
    if (match?.[1]) {
      return match[1];
    }
  } catch {
    // Fallback below
  }
  const digest = crypto
    .createHash("sha1")
    .update(reelUrl)
    .digest("hex")
    .slice(0, 12);
  return `reel_${digest}`;
}

async function ensureTrackedReelForRoute(params: {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  admin: any;
  workspaceId: string;
  influencerChannelId: string;
  reelUrl: string;
  brandName: string | null;
}) {
  const { admin, workspaceId, influencerChannelId, reelUrl, brandName } = params;
  const mediaId = extractMediaIdFromReelUrl(reelUrl);

  const { data: existing } = await admin
    .from("reels")
    .select("id")
    .eq("instagram_media_id", mediaId)
    .maybeSingle();

  if (existing) {
    return;
  }

  const insertPayload: Record<string, unknown> = {
    workspace_id: workspaceId,
    influencer_channel_id: influencerChannelId,
    instagram_media_id: mediaId,
    permalink: reelUrl,
    approval_status: "pending",
    posted_to_slack: false,
    ...(brandName ? { brand_name: brandName } : {}),
  };

  let { data: inserted, error } = await admin
    .from("reels")
    .insert(insertPayload)
    .select("id")
    .single();

  if (error?.message.includes("brand_name")) {
    delete insertPayload.brand_name;
    const retry = await admin
      .from("reels")
      .insert(insertPayload)
      .select("id")
      .single();
    inserted = retry.data;
    error = retry.error;
  }

  if (!error && inserted?.id) {
    await admin.from("reel_metrics").insert({
      reel_id: inserted.id,
      views: 0,
      reach: 0,
      likes: 0,
      comments: 0,
      shares: 0,
    });
  }
}

export async function GET() {
  try {
    const auth = await requireAdminUser();
    if (!auth.ok) return adminUnauthorizedResponse(auth);

    const admin = createAdminClient();
    const workspace = await getOrCreateActiveWorkspace(admin);

    const { data, error } = await admin
      .from("influencer_channels")
      .select("*")
      .eq("workspace_id", workspace.id)
      .order("created_at", { ascending: false });

    if (error) {
      return NextResponse.json({ error: error.message }, { status: 400 });
    }

    return NextResponse.json({ influencers: data ?? [] });
  } catch (err) {
    return NextResponse.json(
      {
        error:
          err instanceof Error ? err.message : "Failed to fetch influencers",
      },
      { status: 500 }
    );
  }
}

export async function POST(request: NextRequest) {
  try {
    const auth = await requireAdminUser();
    if (!auth.ok) return adminUnauthorizedResponse(auth);

    const admin = createAdminClient();
    const workspace = await getOrCreateActiveWorkspace(admin);
    const body = (await request.json()) as {
      influencer_handle?: string;
      instagram_user_id?: string;
      campaign_tag?: string;
      slack_channel_id?: string;
      slack_channel_name?: string;
      brand_name?: string;
      brandName?: string;
      clientName?: string;
      reel_url?: string;
      reelUrl?: string;
      is_active?: boolean;
    };

    const rawHandle = body.influencer_handle?.trim();
    const channelId = body.slack_channel_id?.trim();
    const brandName = (
      body.brand_name ??
      body.brandName ??
      body.clientName ??
      ""
    ).trim();
    const reelUrl = (body.reel_url ?? body.reelUrl ?? "").trim();

    if (!rawHandle || !channelId || !brandName) {
      return NextResponse.json(
        {
          error:
            "brand_name, influencer_handle, and slack_channel_id are required",
        },
        { status: 400 }
      );
    }

    if (reelUrl && !isValidInstagramUrl(reelUrl)) {
      return NextResponse.json(
        {
          error:
            "reel_url must be a valid Instagram URL (e.g. https://www.instagram.com/reel/...)",
        },
        { status: 400 }
      );
    }

    const normalizedHandle = rawHandle.startsWith("@")
      ? rawHandle.toLowerCase()
      : `@${rawHandle.toLowerCase()}`;

    const candidateInsert: Record<string, unknown> = {
      workspace_id: workspace.id,
      influencer_handle: normalizedHandle,
      instagram_user_id: body.instagram_user_id?.trim() || null,
      campaign_tag: body.campaign_tag?.trim() || null,
      slack_channel_id: channelId,
      slack_channel_name: body.slack_channel_name?.trim() || null,
      brand_name: brandName,
      reel_url: reelUrl || null,
      is_active: body.is_active ?? true,
    };

    const skippedCols: string[] = [];
    let data: Record<string, unknown> | null = null;
    let lastError: { message: string } | null = null;

    for (let attempt = 0; attempt < 5; attempt++) {
      const res = await admin
        .from("influencer_channels")
        .insert(candidateInsert)
        .select("*")
        .single();

      if (!res.error) {
        data = res.data as Record<string, unknown>;
        lastError = null;
        break;
      }

      lastError = res.error;
      const match = res.error.message.match(
        /Could not find the '([^']+)' column of 'influencer_channels'/
      );
      if (match?.[1] && match[1] in candidateInsert) {
        skippedCols.push(match[1]);
        delete candidateInsert[match[1]];
        continue;
      }
      break;
    }

    if (lastError && !data) {
      return NextResponse.json({ error: lastError.message }, { status: 400 });
    }

    if (reelUrl && data?.id) {
      await ensureTrackedReelForRoute({
        admin,
        workspaceId: workspace.id,
        influencerChannelId: String(data.id),
        reelUrl,
        brandName,
      });
    }

    return NextResponse.json(
      {
        influencer: data,
        ...(skippedCols.length > 0
          ? {
              warning: `Route created, but stream88.influencer_channels is missing [${skippedCols.join(", ")}] in Supabase. Run supabase/migrations/004_brand_and_reel_link.sql.`,
            }
          : {}),
      },
      { status: 201 }
    );
  } catch (err) {
    return NextResponse.json(
      {
        error:
          err instanceof Error ? err.message : "Failed to create influencer",
      },
      { status: 500 }
    );
  }
}

export async function PATCH(request: NextRequest) {
  try {
    const auth = await requireAdminUser();
    if (!auth.ok) return adminUnauthorizedResponse(auth);

    const admin = createAdminClient();
    const workspace = await getOrCreateActiveWorkspace(admin);
    const body = (await request.json()) as {
      id?: string;
      influencer_handle?: string;
      instagram_user_id?: string | null;
      campaign_tag?: string | null;
      slack_channel_id?: string;
      slack_channel_name?: string | null;
      brand_name?: string | null;
      brandName?: string | null;
      clientName?: string | null;
      reel_url?: string | null;
      reelUrl?: string | null;
      is_active?: boolean;
    };

    if (!body.id) {
      return NextResponse.json(
        { error: "Influencer id is required" },
        { status: 400 }
      );
    }

    const updates: Record<string, unknown> = {};
    if (
      typeof body.influencer_handle === "string" &&
      body.influencer_handle.trim()
    ) {
      const h = body.influencer_handle.trim().toLowerCase();
      updates.influencer_handle = h.startsWith("@") ? h : `@${h}`;
    }
    if ("instagram_user_id" in body) {
      updates.instagram_user_id = body.instagram_user_id?.trim() || null;
    }
    if ("campaign_tag" in body) {
      updates.campaign_tag = body.campaign_tag?.trim() || null;
    }
    if (
      typeof body.slack_channel_id === "string" &&
      body.slack_channel_id.trim()
    ) {
      updates.slack_channel_id = body.slack_channel_id.trim();
    }
    if ("slack_channel_name" in body) {
      updates.slack_channel_name = body.slack_channel_name?.trim() || null;
    }

    const rawBrand = body.brand_name ?? body.brandName ?? body.clientName;
    if (rawBrand !== undefined) {
      updates.brand_name = rawBrand?.trim() || null;
    }

    const rawReelUrl = body.reel_url ?? body.reelUrl;
    if (rawReelUrl !== undefined) {
      const cleanedUrl = rawReelUrl?.trim() || "";
      if (cleanedUrl && !isValidInstagramUrl(cleanedUrl)) {
        return NextResponse.json(
          {
            error:
              "reel_url must be a valid Instagram URL (e.g. https://www.instagram.com/reel/...)",
          },
          { status: 400 }
        );
      }
      updates.reel_url = cleanedUrl || null;
    }

    if (typeof body.is_active === "boolean") {
      updates.is_active = body.is_active;
    }

    const candidateUpdates: Record<string, unknown> = { ...updates };
    const skippedCols: string[] = [];
    let data: Record<string, unknown> | null = null;
    let lastError: { message: string } | null = null;

    for (let attempt = 0; attempt < 5; attempt++) {
      const res = await admin
        .from("influencer_channels")
        .update(candidateUpdates)
        .eq("id", body.id)
        .eq("workspace_id", workspace.id)
        .select("*")
        .single();

      if (!res.error) {
        data = res.data as Record<string, unknown>;
        lastError = null;
        break;
      }

      lastError = res.error;
      const match = res.error.message.match(
        /Could not find the '([^']+)' column of 'influencer_channels'/
      );
      if (match?.[1] && match[1] in candidateUpdates) {
        skippedCols.push(match[1]);
        delete candidateUpdates[match[1]];
        if (Object.keys(candidateUpdates).length === 0) break;
        continue;
      }
      break;
    }

    if (lastError && !data) {
      return NextResponse.json({ error: lastError.message }, { status: 400 });
    }

    const savedReelUrl =
      typeof updates.reel_url === "string" ? updates.reel_url : null;
    if (savedReelUrl && data?.id) {
      await ensureTrackedReelForRoute({
        admin,
        workspaceId: workspace.id,
        influencerChannelId: String(data.id),
        reelUrl: savedReelUrl,
        brandName:
          typeof updates.brand_name === "string"
            ? updates.brand_name
            : ((data.brand_name as string | null) ?? null),
      });
    }

    return NextResponse.json({
      influencer: data,
      ...(skippedCols.length > 0
        ? {
            warning: `Updated available fields, but stream88.influencer_channels is missing [${skippedCols.join(", ")}]. Run supabase/migrations/004_brand_and_reel_link.sql.`,
          }
        : {}),
    });
  } catch (err) {
    return NextResponse.json(
      {
        error:
          err instanceof Error ? err.message : "Failed to update influencer",
      },
      { status: 500 }
    );
  }
}

export async function DELETE(request: NextRequest) {
  try {
    const auth = await requireAdminUser();
    if (!auth.ok) return adminUnauthorizedResponse(auth);

    const admin = createAdminClient();
    const workspace = await getOrCreateActiveWorkspace(admin);
    const { searchParams } = new URL(request.url);
    const id = searchParams.get("id");

    if (!id) {
      return NextResponse.json(
        { error: "Influencer id is required" },
        { status: 400 }
      );
    }

    const { error } = await admin
      .from("influencer_channels")
      .delete()
      .eq("id", id)
      .eq("workspace_id", workspace.id);

    if (error) {
      return NextResponse.json({ error: error.message }, { status: 400 });
    }

    return NextResponse.json({ ok: true });
  } catch (err) {
    return NextResponse.json(
      {
        error:
          err instanceof Error ? err.message : "Failed to delete influencer",
      },
      { status: 500 }
    );
  }
}
