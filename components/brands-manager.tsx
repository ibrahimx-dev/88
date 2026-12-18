"use client";

import { useState, useEffect } from "react";
import { useRouter } from "next/navigation";
import type { Brand, SlackChannelOption } from "@/lib/types";
import {
  Plus,
  Pencil,
  Trash2,
  Loader2,
  X,
  Building2,
  Hash,
  Clock,
  CheckCircle2,
} from "lucide-react";

export function BrandsManager({ initialBrands }: { initialBrands: Brand[] }) {
  const router = useRouter();
  const [brands, setBrands] = useState<Brand[]>(initialBrands);
  const [channels, setChannels] = useState<SlackChannelOption[]>([]);
  const [modalOpen, setModalOpen] = useState(false);
  const [editingBrand, setEditingBrand] = useState<Brand | null>(null);

  const [brandName, setBrandName] = useState("");
  const [igHandle, setIgHandle] = useState("");
  const [igUserId, setIgUserId] = useState("");
  const [metaToken, setMetaToken] = useState("");
  const [slackChannelId, setSlackChannelId] = useState("");
  const [slackChannelName, setSlackChannelName] = useState("");
  const [manualChannel, setManualChannel] = useState(false);
  const [digestTime, setDigestTime] = useState("19:00");
  const [digestTimezone, setDigestTimezone] = useState("Asia/Kolkata");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [bannerWarning, setBannerWarning] = useState<string | null>(null);

  useEffect(() => {
    setBrands(initialBrands);
  }, [initialBrands]);

  async function loadChannels() {
    try {
      const res = await fetch("/api/slack/channels");
      const data = await res.json();
      if (data.ok && Array.isArray(data.channels)) {
        setChannels(data.channels);
      }
    } catch {
      // Manual channel entry remains available
    }
  }

  function openAddModal() {
    setEditingBrand(null);
    setBrandName("");
    setIgHandle("");
    setIgUserId("");
    setMetaToken("");
    setSlackChannelId("");
    setSlackChannelName("");
    setDigestTime("19:00");
    setDigestTimezone("Asia/Kolkata");
    setError(null);
    setModalOpen(true);
    void loadChannels();
  }

  function openEditModal(brand: Brand) {
    setEditingBrand(brand);
    setBrandName(brand.brand_name);
    setIgHandle(brand.instagram_handle);
    setIgUserId(brand.instagram_user_id);
    setMetaToken("");
    setSlackChannelId(brand.slack_channel_id);
    setSlackChannelName(brand.slack_channel_name ?? "");
    setDigestTime(brand.digest_time || "19:00");
    setDigestTimezone(brand.digest_timezone || "Asia/Kolkata");
    setError(null);
    setModalOpen(true);
    void loadChannels();
  }

  async function handleCreateBrand(e: React.FormEvent) {
    e.preventDefault();
    setSaving(true);
    setError(null);

    try {
      const method = editingBrand ? "PATCH" : "POST";
      const res = await fetch("/api/brands", {
        method,
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          ...(editingBrand ? { id: editingBrand.id } : {}),
          brand_name: brandName,
          instagram_handle: igHandle,
          instagram_user_id: igUserId,
          meta_access_token: metaToken || undefined,
          slack_channel_id: slackChannelId,
          slack_channel_name: slackChannelName || undefined,
          digest_time: digestTime || "19:00",
          digest_timezone: digestTimezone || "Asia/Kolkata",
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error ?? "Failed to save brand");
        return;
      }

      if (editingBrand) {
        setBrands((prev) =>
          prev.map((b) =>
            b.id === editingBrand.id ? (data.brand as Brand) : b
          )
        );
      } else {
        setBrands((prev) => [data.brand as Brand, ...prev]);
      }
      setBannerWarning(
        typeof data.warning === "string" ? data.warning : null
      );
      setModalOpen(false);
      router.refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Network error");
    } finally {
      setSaving(false);
    }
  }

  async function handleToggleActive(brand: Brand) {
    const res = await fetch("/api/brands", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ id: brand.id, is_active: !brand.is_active }),
    });
    if (res.ok) {
      setBrands((prev) =>
        prev.map((b) =>
          b.id === brand.id ? { ...b, is_active: !brand.is_active } : b
        )
      );
    }
  }

  async function handleDelete(id: string) {
    const res = await fetch(`/api/brands?id=${encodeURIComponent(id)}`, {
      method: "DELETE",
    });
    if (res.ok) {
      setBrands((prev) => prev.filter((b) => b.id !== id));
    }
  }

  return (
    <section className="rounded-xl border border-slate-200 bg-white p-6 shadow-xs space-y-4 max-w-3xl">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h2 className="text-base font-semibold text-slate-900">
            Brand Instagram Accounts (Automated Monitoring)
          </h2>
          <p className="text-xs text-slate-500">
            Onboard brand Instagram Business/Creator accounts for automatic{" "}
            <code>/media</code> discovery and 7:00 PM IST Slack digests.
          </p>
        </div>
        <button
          type="button"
          onClick={openAddModal}
          className="inline-flex items-center gap-1.5 rounded-lg bg-indigo-600 px-3.5 py-2 text-xs font-semibold text-white hover:bg-indigo-700"
        >
          <Plus className="h-3.5 w-3.5" />
          Add Brand Account
        </button>
      </div>

      {bannerWarning && (
        <div className="rounded-lg border border-amber-200 bg-amber-50 px-3.5 py-2.5 text-xs text-amber-800">
          {bannerWarning}
        </div>
      )}

      {brands.length === 0 ? (
        <div className="rounded-lg border border-dashed border-slate-200 px-4 py-8 text-center">
          <Building2 className="mx-auto h-7 w-7 text-slate-300" />
          <p className="mt-2 text-sm font-medium text-slate-800">
            No brand Instagram accounts onboarded yet
          </p>
          <p className="mt-1 text-xs text-slate-500">
            Add a brand (e.g. Milky Mist) with its numeric Instagram User ID and
            long-lived Meta token to auto-sync Reels.
          </p>
        </div>
      ) : (
        <div className="divide-y divide-slate-200 rounded-lg border border-slate-200">
          {brands.map((brand) => (
            <div
              key={brand.id}
              className="flex flex-col gap-3 p-4 sm:flex-row sm:items-center sm:justify-between"
            >
              <div className="space-y-1">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-sm font-semibold text-slate-900">
                    {brand.brand_name}
                  </span>
                  <span className="text-xs font-medium text-indigo-700 bg-indigo-50 px-2 py-0.5 rounded">
                    {brand.instagram_handle}
                  </span>
                  {brand.has_meta_token && (
                    <span className="inline-flex items-center gap-1 text-[11px] text-emerald-700 bg-emerald-50 px-2 py-0.5 rounded">
                      <CheckCircle2 className="h-3 w-3" />
                      Token Saved
                    </span>
                  )}
                </div>
                <div className="flex flex-wrap items-center gap-3 text-xs text-slate-500">
                  <span>IG User ID: {brand.instagram_user_id}</span>
                  <span className="inline-flex items-center gap-1">
                    <Hash className="h-3 w-3" />
                    {brand.slack_channel_name ?? brand.slack_channel_id}
                  </span>
                  <span className="inline-flex items-center gap-1">
                    <Clock className="h-3 w-3" />
                    {brand.digest_time} ({brand.digest_timezone})
                  </span>
                </div>
              </div>

              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => handleToggleActive(brand)}
                  className={`rounded-full px-2.5 py-0.5 text-xs font-medium ${
                    brand.is_active
                      ? "bg-emerald-50 text-emerald-700 ring-1 ring-inset ring-emerald-600/20"
                      : "bg-slate-100 text-slate-500 ring-1 ring-inset ring-slate-300"
                  }`}
                >
                  {brand.is_active ? "Active" : "Paused"}
                </button>
                <button
                  type="button"
                  onClick={() => openEditModal(brand)}
                  className="rounded p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700"
                  title="Edit brand / token"
                >
                  <Pencil className="h-4 w-4" />
                </button>
                <button
                  type="button"
                  onClick={() => handleDelete(brand.id)}
                  className="rounded p-1.5 text-slate-400 hover:bg-rose-50 hover:text-rose-600"
                  title="Delete brand"
                >
                  <Trash2 className="h-4 w-4" />
                </button>
              </div>
            </div>
          ))}
        </div>
      )}

      {modalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4">
          <div className="w-full max-w-lg rounded-2xl bg-white p-6 shadow-xl">
            <div className="flex items-center justify-between">
              <h3 className="text-lg font-semibold text-slate-900">
                {editingBrand
                  ? `Edit ${editingBrand.brand_name}`
                  : "Onboard Brand Instagram Account"}
              </h3>
              <button
                type="button"
                onClick={() => setModalOpen(false)}
                className="rounded p-1 text-slate-400 hover:text-slate-600"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <form onSubmit={handleCreateBrand} className="mt-4 space-y-3.5">
              <div className="grid gap-3 sm:grid-cols-2">
                <div>
                  <label className="block text-xs font-medium text-slate-700">
                    Brand / Client Name *
                  </label>
                  <input
                    type="text"
                    required
                    value={brandName}
                    onChange={(e) => setBrandName(e.target.value)}
                    placeholder="Milkymist"
                    className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-gray-900 placeholder:text-gray-400 focus:border-indigo-500 focus:outline-none"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700">
                    Instagram Handle *
                  </label>
                  <input
                    type="text"
                    required
                    value={igHandle}
                    onChange={(e) => setIgHandle(e.target.value)}
                    placeholder="@milkymist"
                    className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-gray-900 placeholder:text-gray-400 focus:border-indigo-500 focus:outline-none"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700">
                  Numeric Instagram User ID *
                </label>
                <input
                  type="text"
                  required
                  value={igUserId}
                  onChange={(e) => setIgUserId(e.target.value)}
                  placeholder="17841400000000000"
                  className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm font-mono text-gray-900 placeholder:text-gray-400 focus:border-indigo-500 focus:outline-none"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700">
                  Meta 60-Day Long-Lived Access Token (Optional if set globally)
                </label>
                <input
                  type="password"
                  value={metaToken}
                  onChange={(e) => setMetaToken(e.target.value)}
                  placeholder="EAAG..."
                  className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm font-mono text-gray-900 placeholder:text-gray-400 focus:border-indigo-500 focus:outline-none"
                />
              </div>

              <div>
                <div className="flex items-center justify-between">
                  <label className="block text-xs font-medium text-slate-700">
                    Slack Digest Channel *
                  </label>
                  {channels.length > 0 && (
                    <button
                      type="button"
                      onClick={() => setManualChannel((v) => !v)}
                      className="text-xs font-medium text-indigo-600 hover:text-indigo-700"
                    >
                      {manualChannel ? "Use dropdown" : "Enter ID manually"}
                    </button>
                  )}
                </div>

                {channels.length > 0 && !manualChannel ? (
                  <select
                    required
                    value={slackChannelId}
                    onChange={(e) => {
                      const id = e.target.value;
                      setSlackChannelId(id);
                      const match = channels.find((c) => c.id === id);
                      setSlackChannelName(match?.name ?? "");
                    }}
                    className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-gray-900 focus:border-indigo-500 focus:outline-none"
                  >
                    <option value="">Select Slack channel...</option>
                    {channels.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.is_private ? "🔒 " : "#"}
                        {c.name} ({c.id})
                      </option>
                    ))}
                  </select>
                ) : (
                  <input
                    type="text"
                    required
                    value={slackChannelId}
                    onChange={(e) => setSlackChannelId(e.target.value)}
                    placeholder="C092G1BE7LG"
                    className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm font-mono text-gray-900 placeholder:text-gray-400 focus:border-indigo-500 focus:outline-none"
                  />
                )}
              </div>

              <div className="grid gap-3 sm:grid-cols-2">
                <div>
                  <label className="block text-xs font-medium text-slate-700">
                    Digest Time (IST)
                  </label>
                  <input
                    type="time"
                    value={digestTime}
                    onChange={(e) => setDigestTime(e.target.value)}
                    className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm font-mono text-gray-900 focus:border-indigo-500 focus:outline-none"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700">
                    Timezone
                  </label>
                  <input
                    type="text"
                    value={digestTimezone}
                    onChange={(e) => setDigestTimezone(e.target.value)}
                    className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-gray-900 focus:border-indigo-500 focus:outline-none"
                  />
                </div>
              </div>

              {error && (
                <div className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-700">
                  {error}
                </div>
              )}

              <div className="flex justify-end gap-3 pt-2">
                <button
                  type="button"
                  onClick={() => setModalOpen(false)}
                  className="rounded-lg border border-slate-300 px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={saving}
                  className="inline-flex items-center gap-2 rounded-lg bg-indigo-600 px-4 py-2 text-sm font-semibold text-white hover:bg-indigo-700 disabled:opacity-60"
                >
                  {saving && <Loader2 className="h-4 w-4 animate-spin" />}
                  Save Brand
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </section>
  );
}
