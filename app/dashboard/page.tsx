import { Suspense } from "react";
import Link from "next/link";
import { connection } from "next/server";
import {
  createAdminClient,
  getOrCreateActiveWorkspace,
} from "@/lib/supabase/admin";
import { OverviewActions } from "@/components/overview-actions";
import { ReelsGrid } from "@/components/reels-grid";
import { filterTrialReelDuplicates } from "@/lib/slack";
import type { Brand, MetricTotals, ReelMetric } from "@/lib/types";
import type { ReelEntry } from "@/components/reels-grid";
import {
  Eye,
  Heart,
  MessageCircle,
  Radio,
  Share2,
  Film,
} from "lucide-react";

function formatNumber(n: number): string {
  return new Intl.NumberFormat("en-US").format(n);
}

async function OverviewContent() {
  await connection();
  const supabase = createAdminClient();
  const workspace = await getOrCreateActiveWorkspace(supabase);

  // ── fetch brands for filter dropdown & per-brand reel queries ────────────
  let brands: Pick<Brand, "id" | "brand_name" | "instagram_handle">[] = [];
  try {
    const { data: brandRows } = await supabase
      .from("brand_accounts")
      .select("id, brand_name, instagram_handle")
      .eq("workspace_id", workspace.id)
      .eq("is_active", true)
      .order("brand_name", { ascending: true });
    brands = (brandRows ?? []) as Pick<
      Brand,
      "id" | "brand_name" | "instagram_handle"
    >[];
  } catch {
    // brand_accounts table may not exist in older migrations — degrade silently
    brands = [];
  }

  // ── fetch reels ──────────────────────────────────────────────────────────
  // Query up to 100 Reels *per active brand* (plus unlinked legacy rows) so one
  // high-volume brand never pushes another brand's Reels out of a global limit(100).
  // Three-level fallback handles environments where PostgREST schema cache
  // hasn't refreshed after a migration:
  //   Level 1: full join including brand_accounts and influencer_channels.brand_name
  //   Level 2: drop brand_accounts (migration 005 not cached)
  //   Level 3: drop brand_name from influencer_channels (migration 004 not cached)
  const level1Probe = await supabase
    .from("reels")
    .select(
      "*, influencer_channels(influencer_handle, campaign_tag, slack_channel_name, brand_name), brand_accounts(brand_name, instagram_handle)"
    )
    .eq("workspace_id", workspace.id)
    .order("published_at", { ascending: false })
    .limit(brands.length > 0 ? 1 : 500);

  type ReelRow = NonNullable<typeof level1Probe.data>[number];
  let reels: ReelRow[] | null = null;

  if (!level1Probe.error) {
    if (brands.length > 0) {
      const perBrandResults = await Promise.all([
        ...brands.map((b) =>
          supabase
            .from("reels")
            .select(
              "*, influencer_channels(influencer_handle, campaign_tag, slack_channel_name, brand_name), brand_accounts(brand_name, instagram_handle)"
            )
            .eq("workspace_id", workspace.id)
            .eq("brand_account_id", b.id)
            .order("published_at", { ascending: false })
            .limit(100)
        ),
        supabase
          .from("reels")
          .select(
            "*, influencer_channels(influencer_handle, campaign_tag, slack_channel_name, brand_name), brand_accounts(brand_name, instagram_handle)"
          )
          .eq("workspace_id", workspace.id)
          .is("brand_account_id", null)
          .order("published_at", { ascending: false })
          .limit(100),
      ]);

      const byId = new Map<string, ReelRow>();
      for (const res of perBrandResults) {
        for (const row of res.data ?? []) {
          byId.set(row.id, row);
        }
      }
      reels = Array.from(byId.values()).sort(
        (a, b) =>
          new Date(b.published_at).getTime() -
          new Date(a.published_at).getTime()
      );
    } else {
      reels = level1Probe.data;
    }
  } else {
    // Level 2: brand_accounts column missing from schema cache
    const reelsLevel2 = await supabase
      .from("reels")
      .select(
        "*, influencer_channels(influencer_handle, campaign_tag, slack_channel_name, brand_name)"
      )
      .eq("workspace_id", workspace.id)
      .order("published_at", { ascending: false })
      .limit(500);

    if (!reelsLevel2.error) {
      reels = reelsLevel2.data;
    } else {
      // Level 3: brand_name column on influencer_channels missing from schema cache
      const reelsLevel3 = await supabase
        .from("reels")
        .select(
          "*, influencer_channels(influencer_handle, campaign_tag, slack_channel_name)"
        )
        .eq("workspace_id", workspace.id)
        .order("published_at", { ascending: false })
        .limit(500);

      reels = reelsLevel3.data ?? null;
    }
  }

  // ── filter out trial reels (is_shared_to_feed === false) ─────────────────
  const reelList = (reels ?? []).filter(
    (r) =>
      (r as { is_shared_to_feed?: boolean | null }).is_shared_to_feed !== false
  );
  const reelIds = reelList.map((r) => r.id);

  // ── fetch latest metric per reel ─────────────────────────────────────────
  const latestMetricByReel = new Map<string, ReelMetric>();

  if (reelIds.length > 0) {
    const latestResults = await Promise.all(
      reelIds.map(async (reelId) => {
        const { data } = await supabase
          .from("reel_metrics")
          .select("*")
          .eq("reel_id", reelId)
          .order("recorded_at", { ascending: false })
          .limit(1)
          .maybeSingle();
        return { reelId, metric: data as ReelMetric | null };
      })
    );

    for (const item of latestResults) {
      if (item.metric) {
        latestMetricByReel.set(item.reelId, item.metric);
      }
    }
  }

  // ── deduplicate trial vs feed reels ──────────────────────────────────────
  const { kept: dedupedEntries } = filterTrialReelDuplicates(
    reelList.map((r) => {
      const m = latestMetricByReel.get(r.id);
      return {
        id: r.instagram_media_id,
        reel: r,
        permalink: r.permalink,
        caption: r.caption,
        timestamp: r.published_at,
        is_shared_to_feed:
          (r as { is_shared_to_feed?: boolean | null }).is_shared_to_feed ??
          null,
        views: Number(m?.views ?? 0),
        likes: Number(m?.likes ?? 0),
      };
    })
  );
  const dedupedReels = dedupedEntries.map((entry) => entry.reel);

  // ── KPI totals (used for empty state when dedupedReels.length === 0) ─────
  const totals: MetricTotals = {
    views: 0,
    reach: 0,
    likes: 0,
    comments: 0,
    shares: 0,
  };

  for (const r of dedupedReels) {
    const m = latestMetricByReel.get(r.id);
    if (!m) continue;
    totals.views    += Number(m.views    ?? 0);
    totals.reach    += Number(m.reach    ?? 0);
    totals.likes    += Number(m.likes    ?? 0);
    totals.comments += Number(m.comments ?? 0);
    totals.shares   += Number(m.shares   ?? 0);
  }

  const kpiCards = [
    { label: "Total Views",    value: totals.views,    icon: Eye },
    { label: "Total Reach",    value: totals.reach,    icon: Radio },
    { label: "Total Likes",    value: totals.likes,    icon: Heart },
    { label: "Total Shares",   value: totals.shares,   icon: Share2 },
    { label: "Total Comments", value: totals.comments, icon: MessageCircle },
  ];

  // ── build ReelEntry array for the client grid ─────────────────────────────
  // Resolve brand name server-side from all available sources so the client
  // component receives a single normalised string — no re-derivation needed.
  //
  // Priority:
  //   1. brand_accounts join  (reel has brand_account_id → brand_accounts.brand_name)
  //   2. reel.brand_name      (denormalised text column written by discoverBrandReels)
  //   3. influencer_channels.brand_name  (set when configuring the influencer route)
  const reelEntries: ReelEntry[] = dedupedReels.map((reel) => {
    const rawBa = (reel as Record<string, unknown>).brand_accounts as
      | { brand_name?: string; instagram_handle?: string }
      | Array<{ brand_name?: string; instagram_handle?: string }>
      | null
      | undefined;
    const ba = Array.isArray(rawBa) ? rawBa[0] : rawBa;

    const rawCh = (reel as Record<string, unknown>).influencer_channels as
      | { brand_name?: string | null; influencer_handle?: string | null }
      | Array<{ brand_name?: string | null; influencer_handle?: string | null }>
      | null
      | undefined;
    const ch = Array.isArray(rawCh) ? rawCh[0] : rawCh;

    const resolvedBrandName: string | null =
      ba?.brand_name?.trim() ||
      (reel as { brand_name?: string | null }).brand_name?.trim() ||
      ch?.brand_name?.trim() ||
      null;

    const resolvedHandle =
      (ba?.instagram_handle || ch?.influencer_handle || "")
        .replace(/^@/, "")
        .trim()
        .toLowerCase() || null;

    return {
      reel: reel as ReelEntry["reel"],
      metric: latestMetricByReel.get(reel.id) ?? null,
      brandAccountId:
        (reel as { brand_account_id?: string | null }).brand_account_id ??
        null,
      brandName: resolvedBrandName,
      instagramHandle: resolvedHandle,
    };
  });

  return (
    <div className="space-y-8">
      {/* ── page header ── */}
      <div className="flex flex-col gap-4 lg:flex-row lg:items-center lg:justify-between">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-slate-900">
            Agency Overview
          </h1>
          <p className="mt-1 text-sm text-slate-500">
            Real-time Instagram Reel performance and Slack approval status for{" "}
            <span className="font-medium text-slate-700">{workspace.name}</span>.
          </p>
        </div>
        <OverviewActions />
      </div>

      {/* ── KPI summary cards + Reels grid ── */}
      {dedupedReels.length === 0 ? (
        <>
          <div className="grid grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-5">
            {kpiCards.map((card) => {
              const Icon = card.icon;
              return (
                <div
                  key={card.label}
                  className="rounded-xl border border-slate-200 bg-white p-5 shadow-xs"
                >
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-medium uppercase tracking-wide text-slate-500">
                      {card.label}
                    </span>
                    <Icon className="h-4 w-4 text-indigo-600" />
                  </div>
                  <p className="mt-2.5 text-2xl font-bold text-slate-900">
                    {formatNumber(card.value)}
                  </p>
                </div>
              );
            })}
          </div>
          <section className="space-y-4">
            <div>
              <h2 className="text-base font-semibold text-slate-900">
                Recent Tracked Reels
              </h2>
              <p className="text-xs text-slate-500">
                Click Approve or Request Edit in Slack to update status in real time.
              </p>
            </div>
            <div className="flex flex-col items-center justify-center rounded-xl border border-slate-200 bg-white px-6 py-14 text-center shadow-xs">
              <Film className="h-10 w-10 text-slate-300" />
              <h3 className="mt-3 text-sm font-semibold text-slate-900">
                No Reels ingested yet
              </h3>
              <p className="mt-1 max-w-sm text-xs text-slate-500">
                Add an influencer channel mapping and use &ldquo;Test Ingest
                Reel&rdquo; on the Influencer Routing page to simulate a webhook.
              </p>
              <Link
                href="/dashboard/influencers"
                className="mt-4 rounded-lg bg-indigo-600 px-4 py-2 text-xs font-semibold text-white hover:bg-indigo-700"
              >
                Configure Influencer Routing
              </Link>
            </div>
          </section>
        </>
      ) : (
        <ReelsGrid entries={reelEntries} brands={brands} />
      )}

      {/* ── manage influencers link ── */}
      <div className="flex justify-end">
        <Link
          href="/dashboard/influencers"
          className="text-sm font-medium text-indigo-600 hover:text-indigo-700"
        >
          Manage Influencers &rarr;
        </Link>
      </div>
    </div>
  );
}

export default function DashboardOverviewPage() {
  return (
    <Suspense
      fallback={
        <div className="py-12 text-center text-sm text-slate-500">
          Loading overview metrics...
        </div>
      }
    >
      <OverviewContent />
    </Suspense>
  );
}
