import { type NextRequest, NextResponse } from "next/server";
import { runBrandReelDigests } from "@/lib/brand-reel-digest";

export const maxDuration = 60;

function isAuthorized(req: NextRequest): boolean {
  const secret = process.env.CRON_SECRET;
  return !!secret && req.headers.get("authorization") === `Bearer ${secret}`;
}

async function handle(req: NextRequest) {
  if (!isAuthorized(req)) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const force   = req.nextUrl.searchParams.get("force")    === "1";
  const brandId = req.nextUrl.searchParams.get("brand_id") ?? undefined;

  try {
    const result = await runBrandReelDigests({ force, brandId });
    return NextResponse.json(result);
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Internal error" },
      { status: 500 }
    );
  }
}

// Vercel cron sends GET; manual / test triggers may use POST.
export const GET  = handle;
export const POST = handle;
