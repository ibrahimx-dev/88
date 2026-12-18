import { NextRequest, NextResponse } from "next/server";
import { adminUnauthorizedResponse, requireAdminUser } from "@/lib/auth";
import {
  createAdminClient,
  getOrCreateActiveWorkspace,
} from "@/lib/supabase/admin";
import { syncWorkspaceMetrics } from "@/lib/meta";
import type { Workspace } from "@/lib/types";

/**
 * Sync Instagram Reel Metrics Snapshot
 * POST /api/sync/metrics
 */
export async function POST(request: NextRequest) {
  try {
    const authHeader = request.headers.get("authorization");
    const cronSecret = process.env.CRON_SECRET;
    const isCron = Boolean(cronSecret && authHeader === `Bearer ${cronSecret}`);

    const admin = createAdminClient();

    if (isCron) {
      const { data: workspaces, error } = await admin
        .from("workspaces")
        .select("*");
      if (error) {
        return NextResponse.json({ error: error.message }, { status: 500 });
      }

      const results = [];
      for (const ws of (workspaces ?? []) as Workspace[]) {
        results.push(await syncWorkspaceMetrics(admin, ws));
      }

      return NextResponse.json({ ok: true, results });
    }

    if (!isCron) {
      const auth = await requireAdminUser();
      if (!auth.ok) return adminUnauthorizedResponse(auth);
    }

    const workspace = await getOrCreateActiveWorkspace(admin);
    const result = await syncWorkspaceMetrics(admin, workspace);

    return NextResponse.json({ ok: true, result });
  } catch (err) {
    return NextResponse.json(
      {
        error: err instanceof Error ? err.message : "Failed to sync metrics",
      },
      { status: 500 }
    );
  }
}
