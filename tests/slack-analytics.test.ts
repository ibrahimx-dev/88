import test from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import {
  parseSlackAnalyticsMessage,
  resolveTimePeriodRange,
  type WorkspaceEntities,
} from "../lib/slack-analytics-parser.ts";
import {
  SlackEventDeduplicator,
  shouldIgnoreSlackEvent,
} from "../lib/slack-events-guard.ts";
import { verifySlackSignature } from "../lib/slack.ts";

const sampleEntities: WorkspaceEntities = {
  brands: [
    {
      id: "brand-1",
      brand_name: "Milky Mist",
      instagram_handle: "milkymistindia",
    },
  ],
  influencers: [
    {
      id: "inf-1",
      influencer_handle: "sathiya_official",
      display_name: "Sathiya",
      campaign_tag: "Milkymist",
      brand_name: "Milky Mist",
    },
  ],
  campaigns: [
    {
      id: "camp-1",
      name: "Summer Dairy",
      slug: "summer-dairy",
      campaign_tag: "Milkymist",
    },
  ],
};

// Fixed reference timestamp: 2026-12-18T12:00:00Z (17:30 IST on 2026-12-18)
const FIXED_NOW = new Date("2026-12-18T12:00:00.000Z");

test("1. Parses 'Show Sathiya's Reel reach for last month.'", () => {
  const parsed = parseSlackAnalyticsMessage(
    "Show Sathiya's Reel reach for last month.",
    sampleEntities,
    { now: FIXED_NOW, timeZone: "Asia/Kolkata" }
  );

  assert.equal(parsed.queryType, "summary");
  assert.equal(parsed.influencer?.id, "inf-1");
  assert.deepEqual(parsed.metrics, ["reach"]);
  assert.equal(parsed.dateRange.label, "Last Month");
});

test("2. Parses 'How many views did Sathiya get this week?'", () => {
  const parsed = parseSlackAnalyticsMessage(
    "How many views did Sathiya get this week?",
    sampleEntities,
    { now: FIXED_NOW, timeZone: "Asia/Kolkata" }
  );

  assert.equal(parsed.queryType, "summary");
  assert.equal(parsed.influencer?.id, "inf-1");
  assert.deepEqual(parsed.metrics, ["views"]);
  assert.equal(parsed.dateRange.label, "This Week");
});

test("3. Parses 'Show total likes and comments for Milky Mist.'", () => {
  const parsed = parseSlackAnalyticsMessage(
    "Show total likes and comments for Milky Mist.",
    sampleEntities,
    { now: FIXED_NOW, timeZone: "Asia/Kolkata" }
  );

  assert.equal(parsed.queryType, "summary");
  assert.equal(parsed.brand?.id, "brand-1");
  assert.deepEqual(parsed.metrics, ["likes", "comments"]);
});

test("4. Parses 'Which influencer got the highest reach this month?'", () => {
  const parsed = parseSlackAnalyticsMessage(
    "Which influencer got the highest reach this month?",
    sampleEntities,
    { now: FIXED_NOW, timeZone: "Asia/Kolkata" }
  );

  assert.equal(parsed.queryType, "top_influencer");
  assert.equal(parsed.primaryMetric, "reach");
  assert.equal(parsed.dateRange.label, "This Month");
});

test("5. Parses 'Show the top 5 Reels by views.' (with bot mention)", () => {
  const parsed = parseSlackAnalyticsMessage(
    "<@U0123ABCD> Show the top 5 Reels by views.",
    sampleEntities,
    { now: FIXED_NOW, timeZone: "Asia/Kolkata" }
  );

  assert.equal(parsed.queryType, "top_reels");
  assert.equal(parsed.limit, 5);
  assert.equal(parsed.primaryMetric, "views");
});

test("6. Parses 'Compare Sathiya's reach this month and last month.'", () => {
  const parsed = parseSlackAnalyticsMessage(
    "Compare Sathiya's reach this month and last month.",
    sampleEntities,
    { now: FIXED_NOW, timeZone: "Asia/Kolkata" }
  );

  assert.equal(parsed.queryType, "comparison");
  assert.equal(parsed.influencer?.id, "inf-1");
  assert.equal(parsed.primaryMetric, "reach");
  assert.equal(parsed.dateRange.label, "This Month");
  assert.equal(parsed.comparisonRange?.label, "Last Month");
});

test("7. Parses 'Show the lowest-performing Reels this week.'", () => {
  const parsed = parseSlackAnalyticsMessage(
    "Show the lowest-performing Reels this week.",
    sampleEntities,
    { now: FIXED_NOW, timeZone: "Asia/Kolkata" }
  );

  assert.equal(parsed.queryType, "lowest_reels");
  assert.equal(parsed.dateRange.label, "This Week");
});

test("8. Unclear message returns 'unknown' instead of guessing", () => {
  const parsed = parseSlackAnalyticsMessage(
    "Hey team, good morning!",
    sampleEntities,
    { now: FIXED_NOW, timeZone: "Asia/Kolkata" }
  );

  assert.equal(parsed.queryType, "unknown");
});

test("9. Date-range parser handles IST boundaries for today, yesterday, last 7 days, last month", () => {
  const today = resolveTimePeriodRange({ kind: "today" }, FIXED_NOW, "Asia/Kolkata");
  assert.equal(today.startIso, "2026-12-17T18:30:00.000Z"); // 2026-12-18 00:00 IST
  assert.equal(today.endIso, "2026-12-18T18:29:59.999Z");

  const yesterday = resolveTimePeriodRange(
    { kind: "yesterday" },
    FIXED_NOW,
    "Asia/Kolkata"
  );
  assert.equal(yesterday.startIso, "2026-12-16T18:30:00.000Z");
  assert.equal(yesterday.endIso, "2026-12-17T18:29:59.999Z");

  const lastMonth = resolveTimePeriodRange(
    { kind: "last_month" },
    FIXED_NOW,
    "Asia/Kolkata"
  );
  assert.equal(lastMonth.startIso, "2026-10-31T18:30:00.000Z"); // 2026-11-01 00:00 IST
  assert.equal(lastMonth.endIso, "2026-11-30T18:29:59.999Z");
});

test("10. Slack signature verification accepts valid signatures and rejects invalid/expired ones", () => {
  const secret = "test_signing_secret_123";
  const rawBody = JSON.stringify({ type: "url_verification", challenge: "abc" });
  const nowSec = String(Math.floor(Date.now() / 1000));
  const hmac = crypto
    .createHmac("sha256", secret)
    .update(`v0:${nowSec}:${rawBody}`, "utf8")
    .digest("hex");
  const validSig = `v0=${hmac}`;

  assert.equal(
    verifySlackSignature({
      rawBody,
      timestamp: nowSec,
      signature: validSig,
      signingSecret: secret,
    }),
    true
  );

  assert.equal(
    verifySlackSignature({
      rawBody,
      timestamp: nowSec,
      signature: "v0=0000000000000000000000000000000000000000000000000000000000000000",
      signingSecret: secret,
    }),
    false
  );

  const expiredSec = String(Math.floor(Date.now() / 1000) - 600);
  assert.equal(
    verifySlackSignature({
      rawBody,
      timestamp: expiredSec,
      signature: validSig,
      signingSecret: secret,
    }),
    false
  );
});

test("11. Duplicate event prevention and bot message filtering", () => {
  const dedupe = new SlackEventDeduplicator(60_000);
  assert.equal(dedupe.isDuplicate(["event:Ev1", "msg:C1:123.45"]), false);
  // Same event_id -> duplicate
  assert.equal(dedupe.isDuplicate(["event:Ev1", "msg:C1:123.45"]), true);
  // Different event_id (e.g. app_mention vs message) but same channel:ts -> duplicate
  assert.equal(dedupe.isDuplicate(["event:Ev2", "msg:C1:123.45"]), true);

  // Bot message ignored
  assert.equal(
    shouldIgnoreSlackEvent({
      type: "message",
      bot_id: "B123",
      channel: "C1",
      text: "hello",
    }).ignore,
    true
  );

  // Bot user ID ignored
  assert.equal(
    shouldIgnoreSlackEvent(
      {
        type: "message",
        user: "U_BOT",
        channel: "C1",
        text: "hello",
      },
      "U_BOT"
    ).ignore,
    true
  );

  // Normal channel message & app_mention allowed
  assert.equal(
    shouldIgnoreSlackEvent({
      type: "message",
      user: "U_USER",
      channel: "C1",
      text: "Show Sathiya's Reel reach for last month.",
    }).ignore,
    false
  );
  assert.equal(
    shouldIgnoreSlackEvent({
      type: "app_mention",
      user: "U_USER",
      channel: "C1",
      text: "<@U_BOT> Show the top 5 Reels by views.",
    }).ignore,
    false
  );
});
