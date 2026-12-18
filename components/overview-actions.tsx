"use client";

import { useState, useEffect, useRef, useCallback } from "react";
import { useRouter } from "next/navigation";
import { Loader2, RefreshCw, Send } from "lucide-react";

const FOCUS_COOLDOWN_MS = 15_000;
const POLL_INTERVAL_MS = 30_000;

export function OverviewActions() {
  const router = useRouter();
  const [syncing, setSyncing] = useState(false);
  const [sendingDigest, setSendingDigest] = useState(false);
  const [secondsAgo, setSecondsAgo] = useState(0);
  const [feedback, setFeedback] = useState<{
    type: "success" | "error";
    text: string;
    warnings?: string[];
  } | null>(null);

  const inFlightRef = useRef(false);
  const lastRunRef = useRef(0);
  // Mutable ref for last-synced wall-clock time — never read during render,
  // only inside effects/handlers, so Next.js prerender never sees Date.now().
  const lastSyncedAtRef = useRef(0);

  const runSilentSync = useCallback(async () => {
    if (inFlightRef.current) return;
    inFlightRef.current = true;
    lastRunRef.current = Date.now();
    try {
      const res = await fetch("/api/sync/metrics", { method: "POST" });
      if (res.ok) {
        lastSyncedAtRef.current = Date.now();
        setSecondsAgo(0);
        router.refresh();
      }
    } catch {
      // Silent background sync ignores transient network errors
    } finally {
      inFlightRef.current = false;
    }
  }, [router]);

  // Mount-only: seed the ref and start the seconds-ago counter.
  // Date.now() lives only inside this effect — never in the render phase.
  useEffect(() => {
    lastSyncedAtRef.current = Date.now();
    const tick = setInterval(() => {
      setSecondsAgo(
        Math.max(0, Math.floor((Date.now() - lastSyncedAtRef.current) / 1000))
      );
    }, 1000);
    return () => clearInterval(tick);
  }, []);

  useEffect(() => {
    function handleFocusOrVisible() {
      if (
        typeof document !== "undefined" &&
        document.visibilityState !== "visible"
      ) {
        return;
      }
      if (Date.now() - lastRunRef.current >= FOCUS_COOLDOWN_MS) {
        void runSilentSync();
      }
    }

    window.addEventListener("focus", handleFocusOrVisible);
    document.addEventListener("visibilitychange", handleFocusOrVisible);

    const poll = setInterval(() => {
      if (
        typeof document !== "undefined" &&
        document.visibilityState === "visible"
      ) {
        void runSilentSync();
      }
    }, POLL_INTERVAL_MS);

    return () => {
      window.removeEventListener("focus", handleFocusOrVisible);
      document.removeEventListener("visibilitychange", handleFocusOrVisible);
      clearInterval(poll);
    };
  }, [runSilentSync]);

  async function handleSyncMetrics() {
    setSyncing(true);
    setFeedback(null);
    inFlightRef.current = true;
    lastRunRef.current = Date.now();
    try {
      const res = await fetch("/api/sync/metrics", { method: "POST" });
      const data = await res.json();
      if (!res.ok || !data.ok) {
        setFeedback({
          type: "error",
          text: data.error ?? "Failed to sync metrics",
        });
      } else {
        const discovered = data.result?.discoveredCount ?? 0;
        const count = data.result?.syncedCount ?? 0;
        const warnings = Array.isArray(data.result?.warnings)
          ? (data.result.warnings as string[]).filter((w) =>
              w.startsWith("Brand ")
            )
          : [];
        lastSyncedAtRef.current = Date.now();
        setSecondsAgo(0);
        setFeedback({
          type: "success",
          text: `Discovered ${discovered} Reel(s) and synced metrics for ${count} Reel(s).`,
          ...(warnings.length > 0 ? { warnings } : {}),
        });
        router.refresh();
      }
    } catch (err) {
      setFeedback({
        type: "error",
        text: err instanceof Error ? err.message : "Network error",
      });
    } finally {
      inFlightRef.current = false;
      setSyncing(false);
    }
  }

  async function handleSendDigest() {
    setSendingDigest(true);
    setFeedback(null);
    try {
      const res = await fetch("/api/cron/daily-digest", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({}),
      });
      const data = await res.json();
      if (!res.ok || !data.ok) {
        setFeedback({
          type: "error",
          text: data.error ?? "Failed to send digest",
        });
      } else if (data.result?.postedToSlack) {
        setFeedback({
          type: "success",
          text: `Digest posted to Slack for ${data.result.targetDateIst ?? "last week"} (${data.result.syncedCount} Reel(s) synced).`,
        });
        router.refresh();
      } else if (data.result?.skippedReason) {
        setFeedback({
          type: "success",
          text: data.result.skippedReason,
        });
        router.refresh();
      } else {
        setFeedback({
          type: "error",
          text:
            data.result?.slackError ??
            data.result?.error ??
            "Slack digest was not posted. Check that SLACK_BOT_TOKEN is set and the brand's Slack channel is configured.",
        });
      }
    } catch (err) {
      setFeedback({
        type: "error",
        text: err instanceof Error ? err.message : "Network error",
      });
    } finally {
      setSendingDigest(false);
    }
  }

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-3">
        <span className="inline-flex items-center gap-1.5 rounded-full border border-emerald-200 bg-emerald-50 px-2.5 py-1 text-xs font-medium text-emerald-700">
          <span className="h-2 w-2 rounded-full bg-emerald-500 animate-pulse" />
          Live &bull; Updated {secondsAgo}s ago
        </span>

        <button
          type="button"
          onClick={handleSyncMetrics}
          disabled={syncing || sendingDigest}
          className="inline-flex items-center gap-2 rounded-lg border border-slate-300 bg-white px-4 py-2 text-sm font-medium text-slate-700 shadow-xs hover:bg-slate-50 disabled:opacity-60 transition-colors"
        >
          {syncing ? (
            <Loader2 className="h-4 w-4 animate-spin" />
          ) : (
            <RefreshCw className="h-4 w-4" />
          )}
          Sync Metrics Now
        </button>

        <button
          type="button"
          onClick={handleSendDigest}
          disabled={syncing || sendingDigest}
          className="inline-flex items-center gap-2 rounded-lg bg-indigo-600 px-4 py-2 text-sm font-semibold text-white shadow-xs hover:bg-indigo-700 disabled:opacity-60 transition-colors"
        >
          {sendingDigest ? (
            <Loader2 className="h-4 w-4 animate-spin" />
          ) : (
            <Send className="h-4 w-4" />
          )}
          Send 7:00 PM Digest Now (Test)
        </button>
      </div>

      {feedback && (
        <div
          className={`rounded-lg border px-3.5 py-2.5 text-sm ${
            feedback.type === "success"
              ? "border-emerald-200 bg-emerald-50 text-emerald-800"
              : "border-red-200 bg-red-50 text-red-700"
          }`}
        >
          <p>{feedback.text}</p>
          {feedback.warnings && feedback.warnings.length > 0 && (
            <ul className="mt-1.5 list-disc list-inside space-y-0.5 text-xs text-amber-800">
              {feedback.warnings.map((w, idx) => (
                <li key={idx}>{w}</li>
              ))}
            </ul>
          )}
        </div>
      )}
    </div>
  );
}
