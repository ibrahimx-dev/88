import { NextRequest, NextResponse } from "next/server";
import { adminUnauthorizedResponse, requireAdminUser } from "@/lib/auth";
import {
  createAdminClient,
  getOrCreateActiveWorkspace,
} from "@/lib/supabase/admin";
import { runWorkspaceDailyDigest } from "@/lib/digest";
import type { Workspace } from "@/lib/types";

async function executeDailyDigest(
  request: NextRequest,
  options?: {
    brandFilter?: string;
    clientName?: string;
    respectSchedule?: boolean;
  }
) {
  const authHeader = request.headers.get("authorization");
  const cronSecret = process.env.CRON_SECRET;
  const isCronAuthorized = Boolean(
    cronSecret && authHeader === `Bearer ${cronSecret}`
  );

  const admin = createAdminClient();

  if (isCronAuthorized) {
    const { data: workspaces, error } = await admin
      .from("workspaces")
      .select("*");

    if (error) {
      return NextResponse.json({ error: error.message }, { status: 500 });
    }

    const results = [];
    for (const ws of (workspaces ?? []) as Workspace[]) {
      results.push(await runWorkspaceDailyDigest(admin, ws, options));
    }

    return NextResponse.json({ ok: true, results });
  }

  const auth = await requireAdminUser();
  if (!auth.ok) return adminUnauthorizedResponse(auth);

  const workspace = await getOrCreateActiveWorkspace(admin);
  const result = await runWorkspaceDailyDigest(admin, workspace, options);

  return NextResponse.json({ ok: true, result });
}

/**
 * Vercel Cron Per-Minute Scheduler Entrypoint
 * GET /api/cron/daily-digest
 * Evaluates each active brand's `digest_time` in `digest_timezone` (e.g. `12:13` Asia/Kolkata).
 */
export async function GET(request: NextRequest) {
  try {
    const force =
      request.nextUrl.searchParams.get("force") === "1" ||
      request.nextUrl.searchParams.get("force") === "true";

    return await executeDailyDigest(request, {
      respectSchedule: !force,
    });
  } catch (err) {
    return NextResponse.json(
      {
        error:
          err instanceof Error ? err.message : "Failed to run daily digest",
      },
      { status: 500 }
    );
  }
}

/**
 * Manual Dashboard / pg_cron Daily Digest Trigger
 * POST /api/cron/daily-digest
 */
export async function POST(request: NextRequest) {
  try {
    const authHeader = request.headers.get("authorization");
    const cronSecret = process.env.CRON_SECRET;
    const isCronAuthorized = Boolean(
      cronSecret && authHeader === `Bearer ${cronSecret}`
    );

    const body = (await request.json().catch(() => ({}))) as {
      brandFilter?: string;
      clientName?: string;
      respectSchedule?: boolean;
    };

    const digestOptions = {
      respectSchedule:
        typeof body.respectSchedule === "boolean"
          ? body.respectSchedule
          : isCronAuthorized,
      ...(typeof body.brandFilter === "string" && body.brandFilter.trim()
        ? { brandFilter: body.brandFilter.trim() }
        : {}),
      ...(typeof body.clientName === "string" && body.clientName.trim()
        ? { clientName: body.clientName.trim() }
        : {}),
    };

    return await executeDailyDigest(request, digestOptions);
  } catch (err) {
    return NextResponse.json(
      {
        error:
          err instanceof Error ? err.message : "Failed to run daily digest",
      },
      { status: 500 }
    );
  }
}
