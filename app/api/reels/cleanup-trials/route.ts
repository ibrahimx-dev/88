import { NextResponse } from "next/server";
import { adminUnauthorizedResponse, requireAdminUser } from "@/lib/auth";
import {
  createAdminClient,
  getOrCreateActiveWorkspace,
} from "@/lib/supabase/admin";
import { syncWorkspaceMetrics } from "@/lib/meta";

/**
 * Cleans up existing Trial Reels (`is_shared_to_feed === false`) from `stream88.reels`
 * by running a fresh Meta Graph API discovery & cleanup pass across active brands.
 * POST /api/reels/cleanup-trials
 */
export async function POST() {
  try {
    const auth = await requireAdminUser();
    if (!auth.ok) return adminUnauthorizedResponse(auth);

    const admin = createAdminClient();
    const workspace = await getOrCreateActiveWorkspace(admin);
    const result = await syncWorkspaceMetrics(admin, workspace);

    return NextResponse.json({
      ok: true,
      deletedTrialCount: result.deletedTrialCount,
      discoveredCount: result.discoveredCount,
      syncedCount: result.syncedCount,
      warnings: result.warnings,
    });
  } catch (err) {
    return NextResponse.json(
      {
        error:
          err instanceof Error ? err.message : "Failed to clean up Trial Reels",
      },
      { status: 500 }
    );
  }
}
