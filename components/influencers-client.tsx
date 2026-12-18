"use client";

import { useState, useEffect, useMemo } from "react";
import { useRouter } from "next/navigation";
import type { InfluencerChannel, SlackChannelOption } from "@/lib/types";
import {
  Plus,
  Pencil,
  Trash2,
  FlaskConical,
  Search,
  Loader2,
  X,
  Hash,
  ExternalLink,
} from "lucide-react";

export function InfluencersClient({
  initialInfluencers,
}: {
  initialInfluencers: InfluencerChannel[];
}) {
  const router = useRouter();
  const [influencers, setInfluencers] =
    useState<InfluencerChannel[]>(initialInfluencers);
  const [channels, setChannels] = useState<SlackChannelOption[]>([]);
  const [channelsError, setChannelsError] = useState<string | null>(null);
  const [loadingChannels, setLoadingChannels] = useState(false);

  // Add/Edit Modal state
  const [modalOpen, setModalOpen] = useState(false);
  const [editing, setEditing] = useState<InfluencerChannel | null>(null);
  const [brandName, setBrandName] = useState("");
  const [handle, setHandle] = useState("");
  const [reelUrl, setReelUrl] = useState("");
  const [igUserId, setIgUserId] = useState("");
  const [campaignTag, setCampaignTag] = useState("");
  const [slackChannelId, setSlackChannelId] = useState("");
  const [slackChannelName, setSlackChannelName] = useState("");
  const [channelSearch, setChannelSearch] = useState("");
  const [manualChannelMode, setManualChannelMode] = useState(false);
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  // Test Ingest Modal state
  const [testOpen, setTestOpen] = useState(false);
  const [testHandle, setTestHandle] = useState("");
  const [testMediaId, setTestMediaId] = useState("");
  const [testPermalink, setTestPermalink] = useState(
    "https://www.instagram.com/reel/C88StreamDemo/"
  );
  const [testThumbnail, setTestThumbnail] = useState(
    "https://images.unsplash.com/photo-1611162617474-5b21e879e113?w=400&q=80"
  );
  const [testCaption, setTestCaption] = useState(
    "Summer launch Reel featuring our new serum! #88_Stream #Skincare"
  );
  const [testTag, setTestTag] = useState("");
  const [testing, setTesting] = useState(false);
  const [testResult, setTestResult] = useState<string | null>(null);

  useEffect(() => {
    setInfluencers(initialInfluencers);
  }, [initialInfluencers]);

  async function loadSlackChannels() {
    setLoadingChannels(true);
    setChannelsError(null);
    try {
      const res = await fetch("/api/slack/channels");
      const data = await res.json();
      if (data.ok && Array.isArray(data.channels)) {
        setChannels(data.channels);
      } else {
        setChannelsError(data.error ?? "Unable to load Slack channels");
      }
    } catch {
      setChannelsError("Failed to fetch Slack channels");
    } finally {
      setLoadingChannels(false);
    }
  }

  function openAddModal() {
    setEditing(null);
    setBrandName("");
    setHandle("");
    setReelUrl("");
    setIgUserId("");
    setCampaignTag("");
    setSlackChannelId("");
    setSlackChannelName("");
    setChannelSearch("");
    setFormError(null);
    setModalOpen(true);
    void loadSlackChannels();
  }

  function openEditModal(inf: InfluencerChannel) {
    setEditing(inf);
    setBrandName(inf.brand_name ?? "");
    setHandle(inf.influencer_handle);
    setReelUrl(inf.reel_url ?? "");
    setIgUserId(inf.instagram_user_id ?? "");
    setCampaignTag(inf.campaign_tag ?? "");
    setSlackChannelId(inf.slack_channel_id);
    setSlackChannelName(inf.slack_channel_name ?? "");
    setChannelSearch("");
    setFormError(null);
    setModalOpen(true);
    void loadSlackChannels();
  }

  function openTestModal() {
    const first = influencers[0];
    setTestHandle(first?.influencer_handle ?? "@creator_demo");
    setTestTag(first?.campaign_tag ?? "");
    setTestMediaId(`ig_demo_${Date.now()}`);
    setTestResult(null);
    setTestOpen(true);
  }

  const filteredChannels = useMemo(() => {
    const q = channelSearch.trim().toLowerCase();
    if (!q) return channels;
    return channels.filter(
      (c) =>
        c.name.toLowerCase().includes(q) || c.id.toLowerCase().includes(q)
    );
  }, [channels, channelSearch]);

  async function handleSaveInfluencer(e: React.FormEvent) {
    e.preventDefault();
    setSaving(true);
    setFormError(null);

    const trimmedBrand = brandName.trim();
    const trimmedReelUrl = reelUrl.trim();

    if (!trimmedBrand) {
      setFormError("Brand / Client Name is required.");
      setSaving(false);
      return;
    }

    if (trimmedReelUrl) {
      try {
        const parsed = new URL(trimmedReelUrl);
        if (
          (parsed.protocol !== "http:" && parsed.protocol !== "https:") ||
          !parsed.hostname.toLowerCase().includes("instagram.com")
        ) {
          setFormError(
            "Instagram Reel Link must be a valid instagram.com URL (e.g. https://www.instagram.com/reel/...)."
          );
          setSaving(false);
          return;
        }
      } catch {
        setFormError(
          "Instagram Reel Link must be a valid URL (e.g. https://www.instagram.com/reel/...)."
        );
        setSaving(false);
        return;
      }
    }

    try {
      const method = editing ? "PATCH" : "POST";
      const payload = {
        ...(editing ? { id: editing.id } : {}),
        brand_name: trimmedBrand,
        influencer_handle: handle,
        reel_url: trimmedReelUrl || null,
        instagram_user_id: igUserId || null,
        campaign_tag: campaignTag || null,
        slack_channel_id: slackChannelId,
        slack_channel_name: slackChannelName || null,
      };

      const res = await fetch("/api/influencers", {
        method,
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const data = await res.json();
      if (!res.ok) {
        setFormError(data.error ?? "Failed to save influencer");
        return;
      }

      setModalOpen(false);
      router.refresh();
    } catch (err) {
      setFormError(err instanceof Error ? err.message : "Network error");
    } finally {
      setSaving(false);
    }
  }

  async function handleToggleActive(inf: InfluencerChannel) {
    const res = await fetch("/api/influencers", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ id: inf.id, is_active: !inf.is_active }),
    });
    if (res.ok) {
      setInfluencers((prev) =>
        prev.map((item) =>
          item.id === inf.id ? { ...item, is_active: !inf.is_active } : item
        )
      );
      router.refresh();
    }
  }

  async function handleDelete(id: string) {
    const res = await fetch(`/api/influencers?id=${encodeURIComponent(id)}`, {
      method: "DELETE",
    });
    if (res.ok) {
      setInfluencers((prev) => prev.filter((item) => item.id !== id));
      router.refresh();
    }
  }

  async function handleTestIngest(e: React.FormEvent) {
    e.preventDefault();
    setTesting(true);
    setTestResult(null);
    try {
      const res = await fetch("/api/webhooks/instagram", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          influencer_handle: testHandle,
          instagram_media_id: testMediaId,
          permalink: testPermalink,
          thumbnail_url: testThumbnail,
          caption: testCaption,
          campaign_tag: testTag || undefined,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setTestResult(`Error: ${data.error ?? "Failed to ingest"}`);
      } else {
        const r = data.results?.[0];
        if (!r) {
          setTestResult("No reel processed.");
        } else if (r.status === "unmatched") {
          setTestResult(
            "Unmatched: No active influencer mapping found for that handle or campaign tag."
          );
        } else if (r.status === "duplicate") {
          setTestResult(
            "Duplicate: A Reel with that instagram_media_id already exists."
          );
        } else if (r.status === "created") {
          setTestResult(
            r.posted_to_slack
              ? "Success! Reel saved and Slack alert card posted."
              : `Reel saved, but Slack post skipped/failed: ${r.slack_error ?? "check settings"}`
          );
          router.refresh();
        } else {
          setTestResult(`Status: ${r.status} (${r.slack_error ?? ""})`);
        }
      }
    } catch (err) {
      setTestResult(err instanceof Error ? err.message : "Network error");
    } finally {
      setTesting(false);
    }
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-slate-900">
            Influencer Routing
          </h1>
          <p className="mt-1 text-sm text-slate-500">
            Map Instagram handles and campaign tags to destination Slack
            channels.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-3">
          <button
            type="button"
            onClick={openTestModal}
            className="inline-flex items-center gap-2 rounded-lg border border-slate-300 bg-white px-4 py-2 text-sm font-medium text-slate-700 shadow-xs hover:bg-slate-50 transition-colors"
          >
            <FlaskConical className="h-4 w-4 text-indigo-600" />
            Test Ingest Reel
          </button>
          <button
            type="button"
            onClick={openAddModal}
            className="inline-flex items-center gap-2 rounded-lg bg-indigo-600 px-4 py-2 text-sm font-semibold text-white shadow-xs hover:bg-indigo-700 transition-colors"
          >
            <Plus className="h-4 w-4" />
            Add Influencer
          </button>
        </div>
      </div>

      {/* Table */}
      <div className="overflow-hidden rounded-xl border border-slate-200 bg-white shadow-xs">
        {influencers.length === 0 ? (
          <div className="px-6 py-12 text-center">
            <p className="text-sm font-semibold text-slate-900">
              No influencer routes configured
            </p>
            <p className="mt-1 text-xs text-slate-500">
              Add your first influencer handle to start routing Reels to Slack.
            </p>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="min-w-full divide-y divide-slate-200 text-sm">
              <thead className="bg-slate-50 text-left text-xs font-semibold uppercase tracking-wide text-slate-500">
                <tr>
                  <th className="px-5 py-3.5">Brand / Client</th>
                  <th className="px-5 py-3.5">Influencer Handle</th>
                  <th className="px-5 py-3.5">Campaign Tag</th>
                  <th className="px-5 py-3.5">Slack Channel</th>
                  <th className="px-5 py-3.5">Status</th>
                  <th className="px-5 py-3.5 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200">
                {influencers.map((inf) => (
                  <tr key={inf.id} className="hover:bg-slate-50/70">
                    <td className="px-5 py-3.5 font-medium text-slate-900">
                      {inf.brand_name ? (
                        <span className="rounded-md bg-indigo-50 px-2 py-0.5 text-xs font-semibold text-indigo-700">
                          {inf.brand_name}
                        </span>
                      ) : (
                        <span className="text-slate-400">—</span>
                      )}
                    </td>
                    <td className="px-5 py-3.5 font-medium text-slate-900">
                      {inf.influencer_handle}
                      {inf.instagram_user_id && (
                        <span className="block text-xs font-normal text-slate-400">
                          IG ID: {inf.instagram_user_id}
                        </span>
                      )}
                      {inf.reel_url && (
                        <a
                          href={inf.reel_url}
                          target="_blank"
                          rel="noreferrer"
                          className="mt-0.5 inline-flex items-center gap-1 text-xs font-normal text-indigo-600 hover:underline"
                        >
                          Tracked Reel
                          <ExternalLink className="h-3 w-3" />
                        </a>
                      )}
                    </td>
                    <td className="px-5 py-3.5 text-slate-600">
                      {inf.campaign_tag ? (
                        <span className="rounded bg-slate-100 px-2 py-0.5 text-xs font-medium text-slate-700">
                          {inf.campaign_tag}
                        </span>
                      ) : (
                        <span className="text-slate-400">—</span>
                      )}
                    </td>
                    <td className="px-5 py-3.5 text-slate-700">
                      <span className="inline-flex items-center gap-1 font-medium">
                        <Hash className="h-3.5 w-3.5 text-slate-400" />
                        {inf.slack_channel_name ?? inf.slack_channel_id}
                      </span>
                    </td>
                    <td className="px-5 py-3.5">
                      <button
                        type="button"
                        onClick={() => handleToggleActive(inf)}
                        className={`inline-flex items-center rounded-full px-2.5 py-0.5 text-xs font-medium transition-colors ${
                          inf.is_active
                            ? "bg-emerald-50 text-emerald-700 ring-1 ring-inset ring-emerald-600/20"
                            : "bg-slate-100 text-slate-500 ring-1 ring-inset ring-slate-300"
                        }`}
                      >
                        {inf.is_active ? "Active" : "Paused"}
                      </button>
                    </td>
                    <td className="px-5 py-3.5 text-right">
                      <div className="inline-flex items-center gap-2">
                        <button
                          type="button"
                          onClick={() => openEditModal(inf)}
                          className="rounded p-1.5 text-slate-500 hover:bg-slate-100 hover:text-slate-900"
                          title="Edit"
                        >
                          <Pencil className="h-4 w-4" />
                        </button>
                        <button
                          type="button"
                          onClick={() => handleDelete(inf.id)}
                          className="rounded p-1.5 text-slate-500 hover:bg-rose-50 hover:text-rose-600"
                          title="Delete"
                        >
                          <Trash2 className="h-4 w-4" />
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Add/Edit Modal */}
      {modalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4">
          <div className="w-full max-w-lg rounded-2xl bg-white p-6 shadow-xl">
            <div className="flex items-center justify-between">
              <h2 className="text-lg font-semibold text-slate-900">
                {editing ? "Edit Influencer Route" : "Add Influencer Route"}
              </h2>
              <button
                type="button"
                onClick={() => setModalOpen(false)}
                className="rounded p-1 text-slate-400 hover:text-slate-600"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <form onSubmit={handleSaveInfluencer} className="mt-5 space-y-4">
              <div>
                <label className="block text-sm font-medium text-slate-700">
                  Brand / Client Name *
                </label>
                <input
                  type="text"
                  required
                  value={brandName}
                  onChange={(e) => setBrandName(e.target.value)}
                  placeholder="Milkymist"
                  className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-gray-900 placeholder:text-gray-400 focus:border-indigo-500 focus:outline-none focus:ring-2 focus:ring-indigo-500/20"
                />
              </div>

              <div>
                <label className="block text-sm font-medium text-slate-700">
                  Instagram Handle *
                </label>
                <input
                  type="text"
                  required
                  value={handle}
                  onChange={(e) => setHandle(e.target.value)}
                  placeholder="@creator_handle"
                  className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-gray-900 placeholder:text-gray-400 focus:border-indigo-500 focus:outline-none focus:ring-2 focus:ring-indigo-500/20"
                />
              </div>

              <div>
                <label className="block text-sm font-medium text-slate-700">
                  Instagram Reel Link (Optional)
                </label>
                <input
                  type="url"
                  value={reelUrl}
                  onChange={(e) => setReelUrl(e.target.value)}
                  placeholder="https://www.instagram.com/reel/..."
                  className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-gray-900 placeholder:text-gray-400 focus:border-indigo-500 focus:outline-none focus:ring-2 focus:ring-indigo-500/20"
                />
              </div>

              <div className="grid gap-4 sm:grid-cols-2">
                <div>
                  <label className="block text-sm font-medium text-slate-700">
                    Campaign Tag (Optional)
                  </label>
                  <input
                    type="text"
                    value={campaignTag}
                    onChange={(e) => setCampaignTag(e.target.value)}
                    placeholder="summer-launch"
                    className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-gray-900 placeholder:text-gray-400 focus:border-indigo-500 focus:outline-none focus:ring-2 focus:ring-indigo-500/20"
                  />
                </div>
                <div>
                  <label className="block text-sm font-medium text-slate-700">
                    Instagram User ID (Optional)
                  </label>
                  <input
                    type="text"
                    value={igUserId}
                    onChange={(e) => setIgUserId(e.target.value)}
                    placeholder="178414..."
                    className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-gray-900 placeholder:text-gray-400 focus:border-indigo-500 focus:outline-none focus:ring-2 focus:ring-indigo-500/20"
                  />
                </div>
              </div>

              <div>
                <div className="flex items-center justify-between">
                  <label className="block text-sm font-medium text-slate-700">
                    Destination Slack Channel *
                  </label>
                  {channels.length > 0 && (
                    <button
                      type="button"
                      onClick={() => setManualChannelMode((v) => !v)}
                      className="text-xs font-medium text-indigo-600 hover:text-indigo-700"
                    >
                      {manualChannelMode
                        ? "Use channel dropdown"
                        : "Enter channel ID manually"}
                    </button>
                  )}
                </div>

                {loadingChannels ? (
                  <p className="mt-2 flex items-center gap-2 text-xs text-slate-500">
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    Loading Slack channels...
                  </p>
                ) : channels.length > 0 && !manualChannelMode ? (
                  <div className="mt-1.5 space-y-2">
                    <div className="relative">
                      <Search className="pointer-events-none absolute left-3 top-2.5 h-4 w-4 text-slate-400" />
                      <input
                        type="text"
                        value={channelSearch}
                        onChange={(e) => setChannelSearch(e.target.value)}
                        placeholder="Search Slack channels..."
                        className="w-full rounded-lg border border-slate-300 bg-white py-2 pl-9 pr-3 text-sm text-gray-900 placeholder:text-gray-400 focus:border-indigo-500 focus:outline-none"
                      />
                    </div>
                    <select
                      required
                      value={slackChannelId}
                      onChange={(e) => {
                        const id = e.target.value;
                        setSlackChannelId(id);
                        const match = channels.find((c) => c.id === id);
                        setSlackChannelName(match?.name ?? "");
                      }}
                      className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-gray-900 placeholder:text-gray-400 focus:border-indigo-500 focus:outline-none"
                    >
                      <option value="">Select a Slack channel...</option>
                      {filteredChannels.map((c) => (
                        <option key={c.id} value={c.id}>
                          {c.is_private ? "🔒 " : "#"}
                          {c.name} ({c.id})
                        </option>
                      ))}
                    </select>
                  </div>
                ) : (
                  <div className="mt-1.5 space-y-2">
                    {channelsError && (
                      <p className="text-xs text-amber-700 bg-amber-50 border border-amber-200 rounded-md px-2.5 py-1.5">
                        {channelsError}. Enter Slack Channel ID manually below.
                      </p>
                    )}
                    <input
                      type="text"
                      required
                      value={slackChannelId}
                      onChange={(e) => setSlackChannelId(e.target.value)}
                      placeholder="C0123456789"
                      className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-gray-900 placeholder:text-gray-400 focus:border-indigo-500 focus:outline-none"
                    />
                    <input
                      type="text"
                      value={slackChannelName}
                      onChange={(e) => setSlackChannelName(e.target.value)}
                      placeholder="Channel display name (e.g. client-acme-reels)"
                      className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-gray-900 placeholder:text-gray-400 focus:border-indigo-500 focus:outline-none"
                    />
                  </div>
                )}
              </div>

              {formError && (
                <div className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">
                  {formError}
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
                  {editing ? "Save Changes" : "Create Route"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Test Ingest Reel Modal */}
      {testOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4">
          <div className="w-full max-w-lg rounded-2xl bg-white p-6 shadow-xl">
            <div className="flex items-center justify-between">
              <h2 className="text-lg font-semibold text-slate-900">
                Test Ingest Reel (Simulate Webhook)
              </h2>
              <button
                type="button"
                onClick={() => setTestOpen(false)}
                className="rounded p-1 text-slate-400 hover:text-slate-600"
              >
                <X className="h-5 w-5" />
              </button>
            </div>
            <p className="mt-1 text-xs text-slate-500">
              Sends a sample payload to{" "}
              <code className="rounded bg-slate-100 px-1 py-0.5">
                POST /api/webhooks/instagram
              </code>{" "}
              to test Slack routing.
            </p>

            <form onSubmit={handleTestIngest} className="mt-4 space-y-3.5">
              <div className="grid gap-3 sm:grid-cols-2">
                <div>
                  <label className="block text-xs font-medium text-slate-700">
                    Influencer Handle
                  </label>
                  <input
                    type="text"
                    required
                    value={testHandle}
                    onChange={(e) => setTestHandle(e.target.value)}
                    className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-gray-900 placeholder:text-gray-400 focus:border-indigo-500 focus:outline-none focus:ring-2 focus:ring-indigo-500/20"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700">
                    Campaign Tag
                  </label>
                  <input
                    type="text"
                    value={testTag}
                    onChange={(e) => setTestTag(e.target.value)}
                    className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-gray-900 placeholder:text-gray-400 focus:border-indigo-500 focus:outline-none focus:ring-2 focus:ring-indigo-500/20"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700">
                  Instagram Media ID (Unique)
                </label>
                <input
                  type="text"
                  required
                  value={testMediaId}
                  onChange={(e) => setTestMediaId(e.target.value)}
                  className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-gray-900 placeholder:text-gray-400 focus:border-indigo-500 focus:outline-none focus:ring-2 focus:ring-indigo-500/20"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700">
                  Permalink URL
                </label>
                <input
                  type="url"
                  value={testPermalink}
                  onChange={(e) => setTestPermalink(e.target.value)}
                  className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-gray-900 placeholder:text-gray-400 focus:border-indigo-500 focus:outline-none focus:ring-2 focus:ring-indigo-500/20"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700">
                  Thumbnail URL
                </label>
                <input
                  type="url"
                  value={testThumbnail}
                  onChange={(e) => setTestThumbnail(e.target.value)}
                  className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-gray-900 placeholder:text-gray-400 focus:border-indigo-500 focus:outline-none focus:ring-2 focus:ring-indigo-500/20"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700">
                  Caption
                </label>
                <textarea
                  rows={2}
                  value={testCaption}
                  onChange={(e) => setTestCaption(e.target.value)}
                  className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-gray-900 placeholder:text-gray-400 focus:border-indigo-500 focus:outline-none focus:ring-2 focus:ring-indigo-500/20"
                />
              </div>

              {testResult && (
                <div className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-xs text-slate-700">
                  {testResult}
                </div>
              )}

              <div className="flex justify-end gap-3 pt-2">
                <button
                  type="button"
                  onClick={() => setTestOpen(false)}
                  className="rounded-lg border border-slate-300 px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50"
                >
                  Close
                </button>
                <button
                  type="submit"
                  disabled={testing}
                  className="inline-flex items-center gap-2 rounded-lg bg-indigo-600 px-4 py-2 text-sm font-semibold text-white hover:bg-indigo-700 disabled:opacity-60"
                >
                  {testing && <Loader2 className="h-4 w-4 animate-spin" />}
                  Send Test Reel
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
