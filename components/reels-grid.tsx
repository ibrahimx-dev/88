"use client";

import { useState, useMemo } from "react";
import { Eye, Heart, MessageCircle, Radio, Share2, Film, ChevronDown, X } from "lucide-react";
import { ReelThumbnail } from "@/components/reel-thumbnail";
import { matchesBrandFilter } from "@/lib/brand-filter";
import type { ApprovalStatus, Brand, Reel, ReelMetric } from "@/lib/types";

// ─── helpers ────────────────────────────────────────────────────────────────

function formatNumber(n: number): string {
  return new Intl.NumberFormat("en-US").format(n);
}

function ApprovalBadge({ status }: { status: ApprovalStatus }) {
  if (status === "approved") {
    return (
      <span className="inline-flex items-center rounded-full bg-emerald-50/95 px-2.5 py-0.5 text-xs font-medium text-emerald-700 shadow-xs ring-1 ring-inset ring-emerald-600/20 backdrop-blur-xs">
        Approved
      </span>
    );
  }
  if (status === "needs_edit") {
    return (
      <span className="inline-flex items-center rounded-full bg-rose-50/95 px-2.5 py-0.5 text-xs font-medium text-rose-700 shadow-xs ring-1 ring-inset ring-rose-600/20 backdrop-blur-xs">
        Needs Edit
      </span>
    );
  }
  return (
    <span className="inline-flex items-center rounded-full bg-amber-50/95 px-2.5 py-0.5 text-xs font-medium text-amber-700 shadow-xs ring-1 ring-inset ring-amber-600/20 backdrop-blur-xs">
      Pending
    </span>
  );
}

// ─── types ───────────────────────────────────────────────────────────────────

export interface ReelEntry {
  reel: Reel & {
    influencer_channels?: {
      influencer_handle?: string;
      campaign_tag?: string | null;
      slack_channel_name?: string | null;
      brand_name?: string | null;
    } | null;
    brand_accounts?: {
      brand_name?: string;
      instagram_handle?: string;
    } | null;
  };
  metric: ReelMetric | null;
  brandAccountId: string | null;
  /** Pre-resolved server-side: brand_accounts.brand_name → reel.brand_name → influencer_channels.brand_name */
  brandName: string | null;
  instagramHandle: string | null;
}

type SortKey =
  | "views_desc"
  | "views_asc"
  | "likes_desc"
  | "likes_asc"
  | "date_desc"
  | "date_asc";

const SORT_OPTIONS: { value: SortKey; label: string }[] = [
  { value: "date_desc",  label: "Date: Newest to Oldest" },
  { value: "views_desc", label: "Views: High to Low" },
  { value: "views_asc",  label: "Views: Low to High" },
  { value: "likes_desc", label: "Likes: High to Low" },
  { value: "likes_asc",  label: "Likes: Low to High" },
  { value: "date_asc",   label: "Date: Oldest to Newest" },
];

// ─── component ───────────────────────────────────────────────────────────────

interface ReelsGridProps {
  entries: ReelEntry[];
  brands: Pick<Brand, "id" | "brand_name" | "instagram_handle">[];
}

export function ReelsGrid({ entries, brands }: ReelsGridProps) {
  const [brandFilter, setBrandFilter] = useState<string>("all");
  const [sortKey, setSortKey] = useState<SortKey>("date_desc");

  const selectedBrand = useMemo(
    () =>
      brandFilter === "all"
        ? null
        : brands.find((b) => b.id === brandFilter) ?? null,
    [brands, brandFilter]
  );

  const filtered = useMemo(() => {
    if (brandFilter === "all" || !selectedBrand) return entries;
    return entries.filter((e) =>
      matchesBrandFilter(
        {
          brandAccountId: e.brandAccountId ?? e.reel.brand_account_id ?? null,
          brandName: e.brandName,
          instagramHandle: e.instagramHandle,
        },
        selectedBrand
      )
    );
  }, [entries, brandFilter, selectedBrand]);

  const kpiCards = useMemo(() => {
    let views = 0;
    let reach = 0;
    let likes = 0;
    let shares = 0;
    let comments = 0;

    for (const { metric } of filtered) {
      if (!metric) continue;
      views += Number(metric.views ?? 0);
      reach += Number(metric.reach ?? 0);
      likes += Number(metric.likes ?? 0);
      shares += Number(metric.shares ?? 0);
      comments += Number(metric.comments ?? 0);
    }

    return [
      { label: "Total Views", value: views, icon: Eye },
      { label: "Total Reach", value: reach, icon: Radio },
      { label: "Total Likes", value: likes, icon: Heart },
      { label: "Total Shares", value: shares, icon: Share2 },
      { label: "Total Comments", value: comments, icon: MessageCircle },
    ];
  }, [filtered]);

  const sorted = useMemo(() => {
    return [...filtered].sort((a, b) => {
      const aViews  = Number(a.metric?.views  ?? 0);
      const bViews  = Number(b.metric?.views  ?? 0);
      const aLikes  = Number(a.metric?.likes  ?? 0);
      const bLikes  = Number(b.metric?.likes  ?? 0);
      const aDate   = new Date(a.reel.published_at).getTime();
      const bDate   = new Date(b.reel.published_at).getTime();

      switch (sortKey) {
        case "views_desc": return bViews - aViews;
        case "views_asc":  return aViews - bViews;
        case "likes_desc": return bLikes - aLikes;
        case "likes_asc":  return aLikes - bLikes;
        case "date_asc":   return aDate  - bDate;
        case "date_desc":
        default:           return bDate  - aDate;
      }
    });
  }, [filtered, sortKey]);

  const activeBrandLabel = selectedBrand?.brand_name ?? null;

  function resetFilters() {
    setBrandFilter("all");
    setSortKey("date_desc");
  }

  return (
    <div className="space-y-8">
      {/* ── KPI summary cards (reflect active brand filter) ── */}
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
      {/* ── header row ── */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h2 className="text-base font-semibold text-slate-900">
            Recent Tracked Reels
          </h2>
          <p className="text-xs text-slate-500">
            Click Approve or Request Edit in Slack to update status in real time.
          </p>
        </div>

        {/* ── controls ── */}
        <div className="flex flex-wrap items-center gap-2">
          {/* Brand filter */}
          {brands.length > 0 && (
            <div className="relative">
              <ChevronDown className="pointer-events-none absolute right-2.5 top-2 h-4 w-4 text-slate-400" />
              <select
                value={brandFilter}
                onChange={(e) => setBrandFilter(e.target.value)}
                className="h-8 appearance-none rounded-lg border border-slate-300 bg-white pl-3 pr-8 text-xs font-medium text-slate-700 shadow-xs focus:border-indigo-500 focus:outline-none focus:ring-2 focus:ring-indigo-500/20"
              >
                <option value="all">All Brands</option>
                {brands.map((b) => (
                  <option key={b.id} value={b.id}>
                    {b.brand_name}
                  </option>
                ))}
              </select>
            </div>
          )}

          {/* Sort */}
          <div className="relative">
            <ChevronDown className="pointer-events-none absolute right-2.5 top-2 h-4 w-4 text-slate-400" />
            <select
              value={sortKey}
              onChange={(e) => setSortKey(e.target.value as SortKey)}
              className="h-8 appearance-none rounded-lg border border-slate-300 bg-white pl-3 pr-8 text-xs font-medium text-slate-700 shadow-xs focus:border-indigo-500 focus:outline-none focus:ring-2 focus:ring-indigo-500/20"
            >
              {SORT_OPTIONS.map((opt) => (
                <option key={opt.value} value={opt.value}>
                  {opt.label}
                </option>
              ))}
            </select>
          </div>

          {/* Result count + reset */}
          <span className="text-xs text-slate-500 whitespace-nowrap">
            {brandFilter !== "all"
              ? `${sorted.length} Reel${sorted.length !== 1 ? "s" : ""}`
              : `${entries.length} Reel${entries.length !== 1 ? "s" : ""}`}
          </span>

          {(brandFilter !== "all" || sortKey !== "date_desc") && (
            <button
              type="button"
              onClick={resetFilters}
              title="Reset filters"
              className="inline-flex items-center gap-1 rounded-full border border-slate-200 bg-white px-2.5 py-0.5 text-xs font-medium text-slate-500 hover:border-slate-300 hover:text-slate-700 transition-colors"
            >
              <X className="h-3 w-3" />
              Reset
            </button>
          )}
        </div>
      </div>

      {/* ── empty state ── */}
      {sorted.length === 0 ? (
        <div className="flex flex-col items-center justify-center rounded-xl border border-slate-200 bg-white px-6 py-14 text-center shadow-xs">
          <Film className="h-10 w-10 text-slate-300" />
          {entries.length === 0 ? (
            <>
              <h3 className="mt-3 text-sm font-semibold text-slate-900">
                No Reels ingested yet
              </h3>
              <p className="mt-1 max-w-sm text-xs text-slate-500">
                Add an influencer channel mapping and use &ldquo;Test Ingest
                Reel&rdquo; on the Influencer Routing page to simulate a webhook.
              </p>
            </>
          ) : (
            <>
              <h3 className="mt-3 text-sm font-semibold text-slate-900">
                No Reels match
                {activeBrandLabel ? ` "${activeBrandLabel}"` : ""}
              </h3>
              <p className="mt-1 max-w-sm text-xs text-slate-500">
                Try a different brand or sort order.
              </p>
              <button
                type="button"
                onClick={resetFilters}
                className="mt-4 rounded-lg bg-indigo-600 px-4 py-2 text-xs font-semibold text-white hover:bg-indigo-700"
              >
                Show all Reels
              </button>
            </>
          )}
        </div>
      ) : (
        /* ── grid ── */
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
          {sorted.map(({ reel, metric, brandName }) => {
            const ch = reel.influencer_channels;
            const ba = reel.brand_accounts;
            const displayHandle =
              ch?.influencer_handle ??
              ba?.instagram_handle ??
              reel.instagram_media_id;

            return (
              <article
                key={reel.id}
                className="group flex flex-col overflow-hidden rounded-xl border border-slate-200 bg-white shadow-sm transition hover:shadow-md"
              >
                <ReelThumbnail
                  thumbnailUrl={reel.thumbnail_url}
                  permalink={reel.permalink}
                  caption={reel.caption}
                  statusBadge={
                    <ApprovalBadge status={reel.approval_status as ApprovalStatus} />
                  }
                />

                <div className="p-3.5 flex flex-1 flex-col justify-between gap-2">
                  {/* Brand chip */}
                  {brandName && (
                    <span className="inline-flex self-start items-center rounded-full bg-indigo-50 px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-indigo-600">
                      {brandName}
                    </span>
                  )}

                  <p className="line-clamp-2 text-xs text-slate-700">
                    {reel.caption || "No caption"}
                  </p>

                  <div className="flex items-center justify-between gap-2 text-[11px] text-slate-400">
                    <span className="truncate font-mono" title={displayHandle}>
                      {reel.instagram_media_id}
                    </span>
                    <span className="shrink-0">
                      {new Intl.DateTimeFormat("en-IN", {
                        timeZone: "Asia/Kolkata",
                        dateStyle: "medium",
                        timeStyle: "short",
                      }).format(new Date(reel.published_at))}{" "}
                      IST
                    </span>
                  </div>
                </div>

                <div className="flex items-center justify-between gap-2 border-t border-slate-100 px-3.5 py-2.5 text-xs font-medium text-slate-700">
                  <span className="inline-flex items-center gap-1" title="Views">
                    <Eye className="h-3.5 w-3.5 text-indigo-600" />
                    {formatNumber(Number(metric?.views ?? 0))}
                  </span>
                  <span className="inline-flex items-center gap-1" title="Reach">
                    <Radio className="h-3.5 w-3.5 text-indigo-600" />
                    {formatNumber(Number(metric?.reach ?? 0))}
                  </span>
                  <span className="inline-flex items-center gap-1" title="Likes">
                    <Heart className="h-3.5 w-3.5 text-indigo-600" />
                    {formatNumber(Number(metric?.likes ?? 0))}
                  </span>
                  <span className="inline-flex items-center gap-1" title="Comments">
                    <MessageCircle className="h-3.5 w-3.5 text-indigo-600" />
                    {formatNumber(Number(metric?.comments ?? 0))}
                  </span>
                  <span className="inline-flex items-center gap-1" title="Shares">
                    <Share2 className="h-3.5 w-3.5 text-indigo-600" />
                    {formatNumber(Number(metric?.shares ?? 0))}
                  </span>
                </div>
              </article>
            );
          })}
        </div>
      )}
      </section>
    </div>
  );
}
