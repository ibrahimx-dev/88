import { Suspense } from "react";
import { redirect } from "next/navigation";
import { connection } from "next/server";
import { requireAdminUser } from "@/lib/auth";
import {
  createAdminClient,
  getOrCreateActiveWorkspace,
} from "@/lib/supabase/admin";
import { DashboardShell } from "@/components/dashboard-shell";
import { EnvSetupNotice } from "@/components/env-setup-notice";

async function WorkspaceShell({ children }: { children: React.ReactNode }) {
  // Opt into dynamic rendering so Next.js 16.5 never tries to prerender this
  // subtree — the Supabase auth-js library calls Date.now() during session
  // validation, which the static tracer flags as an unstable value.
  await connection();

  if (
    !process.env.NEXT_PUBLIC_SUPABASE_URL ||
    !process.env.SUPABASE_SERVICE_ROLE_KEY ||
    (!process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY &&
      !process.env.NEXT_PUBLIC_SUPABASE_ANON)
  ) {
    return <EnvSetupNotice />;
  }

  const auth = await requireAdminUser();
  if (!auth.ok) {
    redirect("/login");
  }

  const admin = createAdminClient();
  const workspace = await getOrCreateActiveWorkspace(admin);

  return (
    <DashboardShell
      workspaceName={workspace.name}
      userEmail={auth.user.email ?? undefined}
    >
      {children}
    </DashboardShell>
  );
}

export default function DashboardLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <Suspense
      fallback={
        <div className="min-h-screen flex items-center justify-center bg-slate-50 text-sm text-slate-500">
          Loading 88_Stream workspace...
        </div>
      }
    >
      <WorkspaceShell>{children}</WorkspaceShell>
    </Suspense>
  );
}
