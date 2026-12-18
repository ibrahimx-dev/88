import { NextRequest, NextResponse } from "next/server";
import { adminUnauthorizedResponse, requireAdminUser } from "@/lib/auth";
import {
  createAdminClient,
  getOrCreateActiveWorkspace,
} from "@/lib/supabase/admin";

export async function GET() {
  try {
    const auth = await requireAdminUser();
    if (!auth.ok) return adminUnauthorizedResponse(auth);

    const admin = createAdminClient();
    const workspace = await getOrCreateActiveWorkspace(admin);
    return NextResponse.json({ workspace });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Failed to load workspace" },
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
    const body = (await request.json()) as Record<string, unknown>;

    const updates: Record<string, string | null> = {};
    if (typeof body.name === "string" && body.name.trim()) {
      updates.name = body.name.trim();
    }
    if ("slack_bot_token" in body) {
      updates.slack_bot_token =
        typeof body.slack_bot_token === "string" && body.slack_bot_token.trim()
          ? body.slack_bot_token.trim()
          : null;
    }
    if ("slack_signing_secret" in body) {
      updates.slack_signing_secret =
        typeof body.slack_signing_secret === "string" &&
        body.slack_signing_secret.trim()
          ? body.slack_signing_secret.trim()
          : null;
    }
    if ("digest_channel_id" in body) {
      updates.digest_channel_id =
        typeof body.digest_channel_id === "string" &&
        body.digest_channel_id.trim()
          ? body.digest_channel_id.trim()
          : null;
    }
    if (typeof body.digest_time_utc === "string" && body.digest_time_utc.trim()) {
      updates.digest_time_utc = body.digest_time_utc.trim();
    }
    if ("meta_access_token" in body) {
      updates.meta_access_token =
        typeof body.meta_access_token === "string" &&
        body.meta_access_token.trim()
          ? body.meta_access_token.trim()
          : null;
    }

    const candidateUpdates: Record<string, string | null> = { ...updates };
    const skippedColumns: string[] = [];
    let data: unknown = null;
    let lastError: { message: string } | null = null;

    for (let attempt = 0; attempt < 6; attempt++) {
      const res = await admin
        .from("workspaces")
        .update(candidateUpdates)
        .eq("id", workspace.id)
        .select("*")
        .single();

      if (!res.error) {
        data = res.data;
        lastError = null;
        break;
      }

      lastError = res.error;
      const match = res.error.message.match(
        /Could not find the '([^']+)' column of 'workspaces'/
      );
      if (match?.[1] && match[1] in candidateUpdates) {
        skippedColumns.push(match[1]);
        delete candidateUpdates[match[1]];
        if (Object.keys(candidateUpdates).length === 0) {
          break;
        }
        continue;
      }

      break;
    }

    if (lastError && !data) {
      return NextResponse.json({ error: lastError.message }, { status: 400 });
    }

    if (skippedColumns.length > 0) {
      const alterCols = skippedColumns
        .map((col) => `add column if not exists ${col} text`)
        .join(", ");
      return NextResponse.json({
        workspace: data,
        warning: `Saved available settings, but stream88.workspaces is missing column(s) [${skippedColumns.join(", ")}] in Supabase schema cache. Run in Supabase SQL Editor: alter table stream88.workspaces ${alterCols}; notify pgrst, 'reload schema';`,
      });
    }

    return NextResponse.json({ workspace: data });
  } catch (err) {
    return NextResponse.json(
      {
        error:
          err instanceof Error ? err.message : "Failed to update workspace",
      },
      { status: 500 }
    );
  }
}
