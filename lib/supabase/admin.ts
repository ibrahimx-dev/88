import { createClient as createSupabaseClient } from "@supabase/supabase-js";
import type { SupabaseClient, User } from "@supabase/supabase-js";
import type { Workspace } from "@/lib/types";

export function createAdminClient() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY;

  if (!url || !serviceRoleKey) {
    throw new Error(
      "Missing NEXT_PUBLIC_SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY"
    );
  }

  return createSupabaseClient(url, serviceRoleKey, {
    db: {
      schema: "stream88",
    },
    auth: {
      autoRefreshToken: false,
      persistSession: false,
    },
  });
}

/**
 * Fetches the active default workspace (no-auth mode), creating one if none exists.
 */
export async function getOrCreateActiveWorkspace(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  adminSupabase: SupabaseClient<any, any, any> = createAdminClient()
): Promise<Workspace> {
  let existing: unknown = null;
  let selectError: { message: string } | null = null;

  for (let attempt = 0; attempt < 3; attempt++) {
    const res = await adminSupabase
      .from("workspaces")
      .select("*")
      .order("created_at", { ascending: true })
      .limit(1)
      .maybeSingle();

    if (!res.error) {
      existing = res.data;
      selectError = null;
      break;
    }

    selectError = res.error;
    if (res.error.message.includes("fetch failed") && attempt < 2) {
      await new Promise((r) => setTimeout(r, 250 * (attempt + 1)));
      continue;
    }
    break;
  }

  if (selectError) {
    throw new Error(
      `Failed to load workspace: ${selectError.message}. Check your internet/VPN connection to Supabase.`
    );
  }

  if (existing) {
    return existing as Workspace;
  }

  const { data: created, error: insertError } = await adminSupabase
    .from("workspaces")
    .insert({
      owner_id: null,
      name: "88_Stream Workspace",
      digest_time_utc: "13:30",
    })
    .select("*")
    .single();

  if (insertError || !created) {
    throw new Error(
      `Failed to initialize workspace: ${insertError?.message ?? "unknown error"}`
    );
  }

  return created as Workspace;
}

/**
 * Fetches the authenticated user's primary workspace, creating a default one
 * on first login (kept for when authentication is re-enabled).
 */
export async function getOrCreateWorkspaceForUser(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  supabase: SupabaseClient<any, any, any>,
  user: User
): Promise<Workspace> {
  const { data: existing, error: selectError } = await supabase
    .from("workspaces")
    .select("*")
    .eq("owner_id", user.id)
    .order("created_at", { ascending: true })
    .limit(1)
    .maybeSingle();

  if (selectError) {
    throw new Error(`Failed to load workspace: ${selectError.message}`);
  }

  if (existing) {
    return existing as Workspace;
  }

  const defaultName = user.email
    ? `${user.email.split("@")[0]}'s Agency`
    : "88_Stream Workspace";

  const { data: created, error: insertError } = await supabase
    .from("workspaces")
    .insert({
      owner_id: user.id,
      name: defaultName,
      digest_time_utc: "13:30",
    })
    .select("*")
    .single();

  if (insertError || !created) {
    throw new Error(
      `Failed to initialize workspace: ${insertError?.message ?? "unknown error"}`
    );
  }

  return created as Workspace;
}
