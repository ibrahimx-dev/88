import Link from "next/link";
import { AlertTriangle, Terminal } from "lucide-react";

export function EnvSetupNotice() {
  return (
    <div className="min-h-screen flex items-center justify-center bg-slate-50 px-4">
      <div className="w-full max-w-xl rounded-2xl border border-amber-200 bg-white p-8 shadow-sm">
        <div className="flex items-center gap-3">
          <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-amber-50 text-amber-600">
            <AlertTriangle className="h-5 w-5" />
          </div>
          <div>
            <h1 className="text-lg font-semibold text-slate-900">
              Supabase Configuration Required
            </h1>
            <p className="text-xs text-slate-500">
              88_Stream needs your Supabase environment variables to authenticate
              and load workspace data.
            </p>
          </div>
        </div>

        <ol className="mt-6 space-y-3 text-sm text-slate-700 list-decimal list-inside">
          <li>
            Copy <code className="rounded bg-slate-100 px-1.5 py-0.5 text-xs">.env.example</code>{" "}
            to <code className="rounded bg-slate-100 px-1.5 py-0.5 text-xs">.env.local</code>{" "}
            in the project root.
          </li>
          <li>
            Fill in{" "}
            <code className="rounded bg-slate-100 px-1.5 py-0.5 text-xs">NEXT_PUBLIC_SUPABASE_URL</code>,{" "}
            <code className="rounded bg-slate-100 px-1.5 py-0.5 text-xs">NEXT_PUBLIC_SUPABASE_ANON_KEY</code>, and{" "}
            <code className="rounded bg-slate-100 px-1.5 py-0.5 text-xs">SUPABASE_SERVICE_ROLE_KEY</code>.
          </li>
          <li>
            Run{" "}
            <code className="rounded bg-slate-100 px-1.5 py-0.5 text-xs">supabase/migrations/001_init.sql</code>{" "}
            in your Supabase SQL Editor.
          </li>
          <li>
            Restart <code className="rounded bg-slate-100 px-1.5 py-0.5 text-xs">npm run dev</code>.
          </li>
        </ol>

        <div className="mt-6 rounded-lg bg-slate-900 p-3.5 text-xs text-slate-100 font-mono flex items-center gap-2">
          <Terminal className="h-4 w-4 text-slate-400 shrink-0" />
          <span>cp .env.example .env.local</span>
        </div>

        <div className="mt-6 flex justify-end">
          <Link
            href="/"
            className="rounded-lg border border-slate-300 px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50"
          >
            Back to Home
          </Link>
        </div>
      </div>
    </div>
  );
}
