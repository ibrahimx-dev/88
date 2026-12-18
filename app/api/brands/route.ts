import { NextRequest, NextResponse } from "next/server";
import { adminUnauthorizedResponse, requireAdminUser } from "@/lib/auth";
import {
  createAdminClient,
  getOrCreateActiveWorkspace,
} from "@/lib/supabase/admin";

function sanitizeBrandRow(row: Record<string, unknown>) {
  const { meta_access_token, ...rest } = row;
  return {
    ...rest,
    has_meta_token: Boolean(meta_access_token),
  };
}

async function validateBrandMetaAccess(params: {
  instagramUserId: string;
  brandToken: string | null | undefined;
  fallbackToken: string | null | undefined;
}): Promise<string | null> {
  const { instagramUserId, brandToken, fallbackToken } = params;
  const effectiveToken = brandToken || fallbackToken;

  if (!effectiveToken) {
    return "Meta access token was left blank and no fallback token is configured. Add a Meta token to sync Reels for this brand.";
  }

  try {
    const res = await fetch(
      `https://graph.facebook.com/v21.0/${encodeURIComponent(
        instagramUserId
      )}/media?fields=id&limit=1&access_token=${encodeURIComponent(
        effectiveToken
      )}`,
      { method: "GET", cache: "no-store" }
    );
    const payload = (await res.json()) as {
      error?: { message?: string; code?: number };
    };

    if (!res.ok || payload.error) {
      const msg = payload.error?.message ?? `HTTP ${res.status}`;
      if (!brandToken) {
        return `Meta access token was left blank and the fallback token cannot access IG ID ${instagramUserId}: ${msg}`;
      }
      return `Meta token validation failed for IG ID ${instagramUserId}: ${msg}`;
    }

    return null;
  } catch (err) {
    return `Could not verify Meta access for IG ID ${instagramUserId}: ${
      err instanceof Error ? err.message : "Network error"
    }`;
  }
}

export async function GET() {
  try {
    const auth = await requireAdminUser();
    if (!auth.ok) return adminUnauthorizedResponse(auth);

    const admin = createAdminClient();
    const workspace = await getOrCreateActiveWorkspace(admin);

    const { data, error } = await admin
      .from("brand_accounts")
      .select("*")
      .eq("workspace_id", workspace.id)
      .order("created_at", { ascending: false });

    if (error) {
      return NextResponse.json({ error: error.message }, { status: 400 });
    }

    const brands = (data ?? []).map((row) =>
      sanitizeBrandRow(row as Record<string, unknown>)
    );
    return NextResponse.json({ brands });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Failed to load brands" },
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
      brand_name?: string;
      instagram_handle?: string;
      instagram_user_id?: string;
      meta_access_token?: string;
      slack_channel_id?: string;
      slack_channel_name?: string;
      digest_time?: string;
      digest_timezone?: string;
      is_active?: boolean;
    };

    const brandName = body.brand_name?.trim();
    const rawHandle = body.instagram_handle?.trim();
    const igUserId = body.instagram_user_id?.trim();
    const slackChannelId = body.slack_channel_id?.trim();

    if (!brandName || !rawHandle || !igUserId || !slackChannelId) {
      return NextResponse.json(
        {
          error:
            "brand_name, instagram_handle, instagram_user_id, and slack_channel_id are required",
        },
        { status: 400 }
      );
    }

    if (!/^\d+$/.test(igUserId)) {
      return NextResponse.json(
        {
          error:
            "instagram_user_id must be a numeric Instagram Business/Creator ID",
        },
        { status: 400 }
      );
    }

    const normalizedHandle = rawHandle.startsWith("@")
      ? rawHandle.toLowerCase()
      : `@${rawHandle.toLowerCase()}`;

    const candidateInsert: Record<string, unknown> = {
      workspace_id: workspace.id,
      brand_name: brandName,
      instagram_handle: normalizedHandle,
      instagram_user_id: igUserId,
      meta_access_token: body.meta_access_token?.trim() || null,
      slack_channel_id: slackChannelId,
      slack_channel_name: body.slack_channel_name?.trim() || null,
      digest_time: body.digest_time?.trim() || "19:00",
      digest_timezone: body.digest_timezone?.trim() || "Asia/Kolkata",
      is_active: body.is_active ?? true,
    };

    let data: Record<string, unknown> | null = null;
    let lastError: { message: string } | null = null;

    for (let attempt = 0; attempt < 5; attempt++) {
      const res = await admin
        .from("brand_accounts")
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
        /Could not find the '([^']+)' column of 'brand_accounts'/
      );
      if (match?.[1] && match[1] in candidateInsert) {
        delete candidateInsert[match[1]];
        continue;
      }
      break;
    }

    if (lastError || !data) {
      return NextResponse.json(
        { error: lastError?.message ?? "Failed to create brand" },
        { status: 400 }
      );
    }

    const brandToken = body.meta_access_token?.trim() || null;
    const fallbackToken =
      workspace.meta_access_token || process.env.META_ACCESS_TOKEN || null;

    const warning = await validateBrandMetaAccess({
      instagramUserId: igUserId,
      brandToken,
      fallbackToken,
    });

    return NextResponse.json(
      {
        brand: sanitizeBrandRow(data),
        ...(warning ? { warning } : {}),
      },
      { status: 201 }
    );
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Failed to create brand" },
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
      brand_name?: string;
      instagram_handle?: string;
      instagram_user_id?: string;
      meta_access_token?: string;
      slack_channel_id?: string;
      slack_channel_name?: string | null;
      digest_time?: string;
      digest_timezone?: string;
      is_active?: boolean;
    };

    if (!body.id) {
      return NextResponse.json(
        { error: "Brand id is required" },
        { status: 400 }
      );
    }

    const updates: Record<string, unknown> = {
      updated_at: new Date().toISOString(),
    };

    if (typeof body.brand_name === "string" && body.brand_name.trim()) {
      updates.brand_name = body.brand_name.trim();
    }
    if (
      typeof body.instagram_handle === "string" &&
      body.instagram_handle.trim()
    ) {
      const h = body.instagram_handle.trim().toLowerCase();
      updates.instagram_handle = h.startsWith("@") ? h : `@${h}`;
    }
    if (
      typeof body.instagram_user_id === "string" &&
      body.instagram_user_id.trim()
    ) {
      const igId = body.instagram_user_id.trim();
      if (!/^\d+$/.test(igId)) {
        return NextResponse.json(
          {
            error:
              "instagram_user_id must be a numeric Instagram Business/Creator ID",
          },
          { status: 400 }
        );
      }
      updates.instagram_user_id = igId;
    }
    if (
      typeof body.meta_access_token === "string" &&
      body.meta_access_token.trim()
    ) {
      updates.meta_access_token = body.meta_access_token.trim();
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
    if (typeof body.digest_time === "string" && body.digest_time.trim()) {
      updates.digest_time = body.digest_time.trim();
    }
    if (
      typeof body.digest_timezone === "string" &&
      body.digest_timezone.trim()
    ) {
      updates.digest_timezone = body.digest_timezone.trim();
    }
    if (typeof body.is_active === "boolean") {
      updates.is_active = body.is_active;
    }

    const candidateUpdates: Record<string, unknown> = { ...updates };
    let data: Record<string, unknown> | null = null;
    let lastError: { message: string } | null = null;

    for (let attempt = 0; attempt < 5; attempt++) {
      const res = await admin
        .from("brand_accounts")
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
        /Could not find the '([^']+)' column of 'brand_accounts'/
      );
      if (match?.[1] && match[1] in candidateUpdates) {
        delete candidateUpdates[match[1]];
        if (Object.keys(candidateUpdates).length === 0) break;
        continue;
      }
      break;
    }

    if (lastError || !data) {
      return NextResponse.json(
        { error: lastError?.message ?? "Failed to update brand" },
        { status: 400 }
      );
    }

    const savedIgId = String(data.instagram_user_id ?? "");
    const savedBrandToken =
      (data.meta_access_token as string | null | undefined) ?? null;
    const fallbackToken =
      workspace.meta_access_token || process.env.META_ACCESS_TOKEN || null;

    const warning = savedIgId
      ? await validateBrandMetaAccess({
          instagramUserId: savedIgId,
          brandToken: savedBrandToken,
          fallbackToken,
        })
      : null;

    return NextResponse.json({
      brand: sanitizeBrandRow(data),
      ...(warning ? { warning } : {}),
    });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Failed to update brand" },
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
        { error: "Brand id is required" },
        { status: 400 }
      );
    }

    const { error } = await admin
      .from("brand_accounts")
      .delete()
      .eq("id", id)
      .eq("workspace_id", workspace.id);

    if (error) {
      return NextResponse.json({ error: error.message }, { status: 400 });
    }

    return NextResponse.json({ ok: true });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Failed to delete brand" },
      { status: 500 }
    );
  }
}
