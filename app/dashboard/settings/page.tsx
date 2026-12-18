import { Suspense } from "react";
import {
  createAdminClient,
  getOrCreateActiveWorkspace,
} from "@/lib/supabase/admin";
import { SettingsClient } from "@/components/settings-client";
import { BrandsManager } from "@/components/brands-manager";
import type { Brand } from "@/lib/types";

async function SettingsContent() {
  const supabase = createAdminClient();
  const workspace = await getOrCreateActiveWorkspace(supabase);

  const { data: brandRows } = await supabase
    .from("brand_accounts")
    .select("*")
    .eq("workspace_id", workspace.id)
    .order("created_at", { ascending: false });

  const brands: Brand[] = (brandRows ?? []).map((row) => {
    const { meta_access_token, ...rest } = row as Record<string, unknown>;
    return {
      ...(rest as Omit<Brand, "has_meta_token">),
      has_meta_token: Boolean(meta_access_token),
    };
  });

  return (
    <div className="space-y-8">
      <SettingsClient initialWorkspace={workspace} />
      <BrandsManager initialBrands={brands} />
    </div>
  );
}

export default function SettingsPage() {
  return (
    <Suspense
      fallback={
        <div className="py-12 text-center text-sm text-slate-500">
          Loading workspace settings...
        </div>
      }
    >
      <SettingsContent />
    </Suspense>
  );
}
