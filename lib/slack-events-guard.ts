/**
 * Guards for Slack Events API:
 * - Bot message filtering (prevent self-reply loops)
 * - In-memory TTL deduplication for `event_id` and `channel:ts`
 */

export interface SlackEventPayload {
  type?: string;
  challenge?: string;
  team_id?: string;
  event_id?: string;
  event_time?: number;
  event?: {
    type?: string;
    subtype?: string;
    bot_id?: string;
    user?: string;
    text?: string;
    channel?: string;
    ts?: string;
    thread_ts?: string;
  };
}

const DEFAULT_TTL_MS = 10 * 60 * 1000; // 10 minutes
const MAX_CACHE_SIZE = 2000;

export class SlackEventDeduplicator {
  private seen = new Map<string, number>();
  private readonly ttlMs: number;

  constructor(ttlMs: number = DEFAULT_TTL_MS) {
    this.ttlMs = ttlMs;
  }

  private prune(nowMs: number) {
    if (this.seen.size <= MAX_CACHE_SIZE) {
      return;
    }
    for (const [key, expiresAt] of this.seen.entries()) {
      if (expiresAt <= nowMs) {
        this.seen.delete(key);
      }
    }
    // If still above cap, evict oldest entries
    if (this.seen.size > MAX_CACHE_SIZE) {
      const toDelete = this.seen.size - MAX_CACHE_SIZE;
      let count = 0;
      for (const key of this.seen.keys()) {
        this.seen.delete(key);
        count += 1;
        if (count >= toDelete) break;
      }
    }
  }

  /**
   * Returns true if any of the provided keys has already been seen and not expired.
   * Otherwise records all keys and returns false.
   */
  isDuplicate(keys: Array<string | null | undefined>, nowMs = Date.now()): boolean {
    const validKeys = keys.filter((k): k is string => Boolean(k));
    if (validKeys.length === 0) return false;

    for (const key of validKeys) {
      const exp = this.seen.get(key);
      if (exp !== undefined && exp > nowMs) {
        return true;
      }
    }

    this.prune(nowMs);
    const expiresAt = nowMs + this.ttlMs;
    for (const key of validKeys) {
      this.seen.set(key, expiresAt);
    }
    return false;
  }

  clear() {
    this.seen.clear();
  }
}

export function shouldIgnoreSlackEvent(
  event: SlackEventPayload["event"],
  botUserId?: string | null
): { ignore: boolean; reason?: string } {
  if (!event) {
    return { ignore: true, reason: "missing_event" };
  }

  if (event.type !== "message" && event.type !== "app_mention") {
    return { ignore: true, reason: `unsupported_event_type:${event.type ?? "unknown"}` };
  }

  // Ignore bot messages and message subtypes (edits, deletes, joins, etc.)
  if (event.bot_id) {
    return { ignore: true, reason: "bot_id_present" };
  }

  if (event.type === "message" && event.subtype) {
    return { ignore: true, reason: `message_subtype:${event.subtype}` };
  }

  if (botUserId && event.user && event.user === botUserId) {
    return { ignore: true, reason: "self_user_id" };
  }

  if (!event.channel || !event.text || !event.text.trim()) {
    return { ignore: true, reason: "empty_text_or_channel" };
  }

  return { ignore: false };
}
