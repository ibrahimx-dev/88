import { NextRequest, NextResponse } from "next/server";
import { adminUnauthorizedResponse, requireAdminUser } from "@/lib/auth";

function isAllowedImageHost(hostname: string): boolean {
  const host = hostname.toLowerCase();
  return (
    host === "cdninstagram.com" ||
    host.endsWith(".cdninstagram.com") ||
    host === "fbcdn.net" ||
    host.endsWith(".fbcdn.net")
  );
}

/**
 * Server-side image proxy for Instagram / Facebook CDN thumbnails.
 * GET /api/media/thumbnail?url=<encoded_url>
 */
export async function GET(request: NextRequest) {
  const auth = await requireAdminUser();
  if (!auth.ok) return adminUnauthorizedResponse(auth);

  const rawUrl = request.nextUrl.searchParams.get("url");
  if (!rawUrl) {
    return NextResponse.json({ error: "Missing url parameter" }, { status: 400 });
  }

  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    return NextResponse.json({ error: "Invalid url" }, { status: 400 });
  }

  if (
    (parsed.protocol !== "https:" && parsed.protocol !== "http:") ||
    !isAllowedImageHost(parsed.hostname)
  ) {
    return NextResponse.json({ error: "Host not allowed" }, { status: 403 });
  }

  try {
    const upstream = await fetch(parsed.toString(), {
      method: "GET",
      headers: {
        Accept: "image/*,*/*;q=0.8",
      },
      cache: "no-store",
    });

    if (!upstream.ok) {
      return NextResponse.json(
        { error: `Upstream returned ${upstream.status}` },
        { status: 502 }
      );
    }

    const contentType = upstream.headers.get("content-type") || "image/jpeg";
    if (!contentType.toLowerCase().startsWith("image/")) {
      return NextResponse.json(
        { error: "Upstream response is not an image" },
        { status: 415 }
      );
    }

    const bytes = await upstream.arrayBuffer();
    return new NextResponse(bytes, {
      status: 200,
      headers: {
        "Content-Type": contentType,
        "Cache-Control": "public, max-age=3600",
      },
    });
  } catch (err) {
    return NextResponse.json(
      {
        error:
          err instanceof Error ? err.message : "Failed to fetch thumbnail",
      },
      { status: 502 }
    );
  }
}
