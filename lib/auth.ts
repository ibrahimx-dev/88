import type { User } from "@supabase/supabase-js";
import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";

export function isAllowedAdminEmail(email: string | null | undefined): boolean {
  const adminEmail = process.env.ADMIN_EMAIL?.trim().toLowerCase();
  if (!adminEmail || !email) {
    return false;
  }
  return email.trim().toLowerCase() === adminEmail;
}

export type AdminAuthResult =
  | { ok: true; user: User }
  | { ok: false; status: 401 | 403; error: string };

/**
 * Verifies the current Supabase Auth session and ensures `user.email`
 * strictly matches `process.env.ADMIN_EMAIL`.
 */
export async function requireAdminUser(): Promise<AdminAuthResult> {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) {
    return { ok: false, status: 401, error: "Unauthorized" };
  }

  if (!isAllowedAdminEmail(user.email)) {
    return {
      ok: false,
      status: 403,
      error: "Forbidden: access is restricted to the admin account.",
    };
  }

  return { ok: true, user };
}

export function adminUnauthorizedResponse(auth: {
  status: 401 | 403;
  error: string;
}) {
  return NextResponse.json({ error: auth.error }, { status: auth.status });
}
