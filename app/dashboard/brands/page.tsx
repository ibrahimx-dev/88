import { Suspense } from "react";
import {
  createAdminClient,
  getOrCreateActiveWorkspace,
} from "@/lib/supabase/admin";
import { BrandsManager } from "@/components/brands-manager";
import type { Brand } from "@/lib/types";

async function BrandsContent() {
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
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold tracking-tight text-slate-900">
          Brand Accounts
        </h1>
        <p className="mt-1 text-sm text-slate-500">
          Onboard brand Instagram Business/Creator accounts for automated{" "}
          <code>/media</code> discovery and 7:00 PM IST Slack digests.
        </p>
      </div>
      <BrandsManager initialBrands={brands} />
    </div>
  );
}

export default function BrandsPage() {
  return (
    <Suspense
      fallback={
        <div className="py-12 text-center text-sm text-slate-500">
          Loading brand accounts...
        </div>
      }
    >
      <BrandsContent />
    </Suspense>
  );
}
