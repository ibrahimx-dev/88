"use client";

import { useState, useEffect } from "react";
import { useRouter } from "next/navigation";
import type { SlackChannelOption, Workspace } from "@/lib/types";
import { CheckCircle2, Loader2, RefreshCw, Save, AlertCircle } from "lucide-react";

function utcToIst24(utcTime: string): string {
  const match = /^(\d{1,2}):(\d{2})$/.exec(utcTime.trim());
  if (!match) return "19:00";
  const utcHours = Number(match[1]);
  const utcMinutes = Number(match[2]);
  if (utcHours > 23 || utcMinutes > 59) return "19:00";
  const totalIstMinutes = (utcHours * 60 + utcMinutes + 330) % (24 * 60);
  const istHours = Math.floor(totalIstMinutes / 60);
  const istMinutes = totalIstMinutes % 60;
  return `${String(istHours).padStart(2, "0")}:${String(istMinutes).padStart(2, "0")}`;
}

function ist24ToUtc(istTime: string): string {
  const match = /^(\d{1,2}):(\d{2})$/.exec(istTime.trim());
  if (!match) return "13:30";
  const istHours = Number(match[1]);
  const istMinutes = Number(match[2]);
  if (istHours > 23 || istMinutes > 59) return "13:30";
  const totalUtcMinutes =
    (istHours * 60 + istMinutes - 330 + 24 * 60) % (24 * 60);
  const utcHours = Math.floor(totalUtcMinutes / 60);
  const utcMinutes = totalUtcMinutes % 60;
  return `${String(utcHours).padStart(2, "0")}:${String(utcMinutes).padStart(2, "0")}`;
}

function formatIstDisplay(istTime: string): string {
  const match = /^(\d{1,2}):(\d{2})$/.exec(istTime.trim());
  if (!match) return "Invalid time";
  const hours24 = Number(match[1]);
  const minutes = Number(match[2]);
  if (hours24 > 23 || minutes > 59) return "Invalid time";
  const hhmm = `${String(hours24).padStart(2, "0")}:${String(minutes).padStart(2, "0")}`;
  const period = hours24 >= 12 ? "PM" : "AM";
  const hours12 = hours24 % 12 === 0 ? 12 : hours24 % 12;
  return `${hhmm} (${hours12}:${String(minutes).padStart(2, "0")} ${period} IST)`;
}

export function SettingsClient({
  initialWorkspace,
}: {
  initialWorkspace: Workspace;
}) {
  const router = useRouter();
  const [name, setName] = useState(initialWorkspace.name);
  const [slackBotToken, setSlackBotToken] = useState(
    initialWorkspace.slack_bot_token ?? ""
  );
  const [slackSigningSecret, setSlackSigningSecret] = useState(
    initialWorkspace.slack_signing_secret ?? ""
  );
  const [digestChannelId, setDigestChannelId] = useState(
    initialWorkspace.digest_channel_id ?? ""
  );
  const [digestTimeIst, setDigestTimeIst] = useState(
    utcToIst24(initialWorkspace.digest_time_utc || "13:30")
  );
  const [metaAccessToken, setMetaAccessToken] = useState(
    initialWorkspace.meta_access_token ?? ""
  );

  const [channels, setChannels] = useState<SlackChannelOption[]>([]);
  const [loadingChannels, setLoadingChannels] = useState(false);

  const [saving, setSaving] = useState(false);
  const [saveMessage, setSaveMessage] = useState<{
    type: "success" | "error";
    text: string;
  } | null>(null);

  const [testingSlack, setTestingSlack] = useState(false);
  const [slackTestStatus, setSlackTestStatus] = useState<{
    ok: boolean;
    text: string;
  } | null>(null);

  async function fetchChannels() {
    setLoadingChannels(true);
    try {
      const res = await fetch("/api/slack/channels");
      const data = await res.json();
      if (data.ok && Array.isArray(data.channels)) {
        setChannels(data.channels);
      }
    } finally {
      setLoadingChannels(false);
    }
  }

  useEffect(() => {
    if (initialWorkspace.slack_bot_token) {
      void fetchChannels();
    }
  }, [initialWorkspace.slack_bot_token]);

  async function handleTestSlack() {
    setTestingSlack(true);
    setSlackTestStatus(null);
    try {
      const res = await fetch("/api/slack/test", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ slack_bot_token: slackBotToken }),
      });
      const data = await res.json();
      if (data.ok) {
        setSlackTestStatus({
          ok: true,
          text: `Connected to Slack workspace "${data.team}" as @${data.user}.`,
        });
        void fetchChannels();
      } else {
        setSlackTestStatus({
          ok: false,
          text: `Slack auth.test failed: ${data.error ?? "invalid token"}`,
        });
      }
    } catch (err) {
      setSlackTestStatus({
        ok: false,
        text: err instanceof Error ? err.message : "Network error",
      });
    } finally {
      setTestingSlack(false);
    }
  }

  async function handleSave(e: React.FormEvent) {
    e.preventDefault();
    setSaving(true);
    setSaveMessage(null);

    try {
      const res = await fetch("/api/workspace", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name,
          slack_bot_token: slackBotToken || null,
          slack_signing_secret: slackSigningSecret || null,
          digest_channel_id: digestChannelId || null,
          digest_time_utc: ist24ToUtc(digestTimeIst),
          meta_access_token: metaAccessToken || null,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setSaveMessage({
          type: "error",
          text: data.error ?? "Failed to save settings",
        });
        return;
      }
      setSaveMessage({
        type: "success",
        text: data.warning
          ? data.warning
          : "Workspace integration settings saved.",
      });
      router.refresh();
      if (slackBotToken) {
        void fetchChannels();
      }
    } catch (err) {
      setSaveMessage({
        type: "error",
        text: err instanceof Error ? err.message : "Network error",
      });
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="space-y-6 max-w-3xl">
      <div>
        <h1 className="text-2xl font-bold tracking-tight text-slate-900">
          Integrations &amp; Settings
        </h1>
        <p className="mt-1 text-sm text-slate-500">
          Connect your Slack App and Meta Instagram Graph API credentials for
          real-time Reel routing and the 7:00 PM IST digest.
        </p>
      </div>

      <form onSubmit={handleSave} className="space-y-6">
        {/* Workspace Info */}
        <section className="rounded-xl border border-slate-200 bg-white p-6 shadow-xs space-y-4">
          <h2 className="text-base font-semibold text-slate-900">
            Workspace Profile
          </h2>
          <div>
            <label className="block text-sm font-medium text-slate-700">
              Agency / Workspace Name
            </label>
            <input
              type="text"
              required
              value={name}
              onChange={(e) => setName(e.target.value)}
              className="mt-1.5 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-gray-900 placeholder:text-gray-400 focus:border-indigo-500 focus:outline-none focus:ring-2 focus:ring-indigo-500/20"
            />
          </div>
        </section>

        {/* Slack Configuration */}
        <section className="rounded-xl border border-slate-200 bg-white p-6 shadow-xs space-y-4">
          <div className="flex items-center justify-between">
            <h2 className="text-base font-semibold text-slate-900">
              Slack Integration
            </h2>
            <button
              type="button"
              onClick={handleTestSlack}
              disabled={testingSlack || !slackBotToken}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50"
            >
              {testingSlack ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <CheckCircle2 className="h-3.5 w-3.5 text-indigo-600" />
              )}
              Test Slack Connection (auth.test)
            </button>
          </div>

          {slackTestStatus && (
            <div
              className={`flex items-center gap-2 rounded-lg border px-3 py-2 text-xs ${
                slackTestStatus.ok
                  ? "border-emerald-200 bg-emerald-50 text-emerald-800"
                  : "border-rose-200 bg-rose-50 text-rose-700"
              }`}
            >
              {slackTestStatus.ok ? (
                <CheckCircle2 className="h-4 w-4 shrink-0" />
              ) : (
                <AlertCircle className="h-4 w-4 shrink-0" />
              )}
              {slackTestStatus.text}
            </div>
          )}

          <div>
            <label className="block text-sm font-medium text-slate-700">
              Slack Bot User OAuth Token
            </label>
            <input
              type="password"
              value={slackBotToken}
              onChange={(e) => setSlackBotToken(e.target.value)}
              placeholder="xoxb-..."
              className="mt-1.5 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm font-mono text-gray-900 placeholder:text-gray-400 focus:border-indigo-500 focus:outline-none focus:ring-2 focus:ring-indigo-500/20"
            />
            <p className="mt-1 text-xs text-slate-500">
              Required bot scopes: <code>chat:write</code>,{" "}
              <code>channels:read</code>, <code>groups:read</code>.
            </p>
          </div>

          <div>
            <label className="block text-sm font-medium text-slate-700">
              Slack Signing Secret
            </label>
            <input
              type="password"
              value={slackSigningSecret}
              onChange={(e) => setSlackSigningSecret(e.target.value)}
              placeholder="32-char hex signing secret"
              className="mt-1.5 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm font-mono text-gray-900 placeholder:text-gray-400 focus:border-indigo-500 focus:outline-none focus:ring-2 focus:ring-indigo-500/20"
            />
            <p className="mt-1 text-xs text-slate-500">
              Used to verify interactive button clicks at{" "}
              <code>/api/slack/interactions</code>.
            </p>
          </div>

          <div className="grid gap-4 sm:grid-cols-2">
            <div>
              <div className="flex items-center justify-between">
                <label className="block text-sm font-medium text-slate-700">
                  Executive Digest Slack Channel
                </label>
                <button
                  type="button"
                  onClick={fetchChannels}
                  disabled={loadingChannels}
                  className="inline-flex items-center gap-1 text-xs text-indigo-600 hover:text-indigo-700"
                >
                  <RefreshCw
                    className={`h-3 w-3 ${loadingChannels ? "animate-spin" : ""}`}
                  />
                  Refresh
                </button>
              </div>
              {channels.length > 0 ? (
                <select
                  value={digestChannelId}
                  onChange={(e) => setDigestChannelId(e.target.value)}
                  className="mt-1.5 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-gray-900 placeholder:text-gray-400 focus:border-indigo-500 focus:outline-none"
                >
                  <option value="">Select digest channel...</option>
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
                  value={digestChannelId}
                  onChange={(e) => setDigestChannelId(e.target.value)}
                  placeholder="C0123456789"
                  className="mt-1.5 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm font-mono text-gray-900 placeholder:text-gray-400 focus:border-indigo-500 focus:outline-none"
                />
              )}
            </div>

            <div>
              <label className="block text-sm font-medium text-slate-700">
                Daily Digest Time (IST)
              </label>
              <input
                type="time"
                value={digestTimeIst}
                onChange={(e) => setDigestTimeIst(e.target.value)}
                className="mt-1.5 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm font-mono text-gray-900 placeholder:text-gray-400 focus:border-indigo-500 focus:outline-none"
              />
              <p className="mt-1 text-xs text-slate-500">
                Scheduled for{" "}
                <span className="font-medium text-slate-700">
                  {formatIstDisplay(digestTimeIst)}
                </span>{" "}
                (Default: 19:00 / 7:00 PM IST).
              </p>
            </div>
          </div>
        </section>

        {/* Meta Graph API */}
        <section className="rounded-xl border border-slate-200 bg-white p-6 shadow-xs space-y-4">
          <h2 className="text-base font-semibold text-slate-900">
            Meta Instagram Graph API
          </h2>
          <div>
            <label className="block text-sm font-medium text-slate-700">
              Meta Long-Lived Access Token
            </label>
            <input
              type="password"
              value={metaAccessToken}
              onChange={(e) => setMetaAccessToken(e.target.value)}
              placeholder="EAAG..."
              className="mt-1.5 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm font-mono text-gray-900 placeholder:text-gray-400 focus:border-indigo-500 focus:outline-none focus:ring-2 focus:ring-indigo-500/20"
            />
            <p className="mt-1 text-xs text-slate-500">
              Requires <code>instagram_basic</code> and{" "}
              <code>instagram_manage_insights</code> permissions.
            </p>
          </div>
        </section>

        {saveMessage && (
          <div
            className={`rounded-lg border px-4 py-3 text-sm ${
              saveMessage.type === "success"
                ? "border-emerald-200 bg-emerald-50 text-emerald-800"
                : "border-rose-200 bg-rose-50 text-rose-700"
            }`}
          >
            {saveMessage.text}
          </div>
        )}

        <div className="flex justify-end">
          <button
            type="submit"
            disabled={saving}
            className="inline-flex items-center gap-2 rounded-lg bg-indigo-600 px-5 py-2.5 text-sm font-semibold text-white shadow-xs hover:bg-indigo-700 disabled:opacity-60 transition-colors"
          >
            {saving ? (
              <Loader2 className="h-4 w-4 animate-spin" />
            ) : (
              <Save className="h-4 w-4" />
            )}
            Save Settings
          </button>
        </div>
      </form>
    </div>
  );
}
