import { NextResponse } from "next/server";
import { requireAdminUser } from "@/lib/auth";

/**
 * Verifies whether the current Supabase session belongs to the allowed admin.
 * GET /api/auth/session
 */
export async function GET() {
  const auth = await requireAdminUser();
  if (!auth.ok) {
    return NextResponse.json(
      { ok: false, error: auth.error },
      { status: auth.status }
    );
  }

  return NextResponse.json({
    ok: true,
    email: auth.user.email,
  });
}
