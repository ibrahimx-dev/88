import test from "node:test";
import assert from "node:assert/strict";
import {
  buildDailyDigestBlocks,
  deduplicateByPermalink,
  filterTrialReelDuplicates,
  getLast7DaysRangeIst,
  getLastWeekSameWeekdayRangeIst,
  groupAndSortReelsByReach,
  groupReelsByBrand,
  isBrandDigestDue,
  normalizePermalink,
  type BrandDigestItem,
  type DigestTopReel,
} from "../lib/slack.ts";

test("groupAndSortReelsByReach sorts influencers and Reels by highest reach first", () => {
  const reels: DigestTopReel[] = [
    {
      handle: "@low_reach_creator",
      campaignTag: "Milkymist",
      permalink: "https://www.instagram.com/reel/low/",
      views: 1500,
      reach: 900,
      likes: 80,
      comments: 5,
      shares: 3,
      reshares: 1,
    },
    {
      handle: "@multi_reel_creator",
      campaignTag: "Milkymist",
      permalink: "https://www.instagram.com/reel/m1/",
      views: 4000,
      reach: 3200,
      likes: 210,
      comments: 14,
      shares: 19,
      reshares: 4,
    },
    {
      handle: "@top_single_creator",
      campaignTag: "Milkymist",
      permalink: "https://www.instagram.com/reel/top1/",
      views: 18000,
      reach: 12500,
      likes: 950,
      comments: 42,
      shares: 65,
      reshares: null,
    },
    {
      handle: "multi_reel_creator",
      campaignTag: "Milkymist",
      permalink: "https://www.instagram.com/reel/m2/",
      views: 12000,
      reach: 10000,
      likes: 600,
      comments: 30,
      shares: 40,
      reshares: 6,
    },
  ];

  const grouped = groupAndSortReelsByReach(reels);

  assert.equal(grouped.length, 3);
  // #1: @multi_reel_creator (3200 + 10000 = 13200 reach)
  assert.equal(grouped[0].handle, "@multi_reel_creator");
  assert.equal(grouped[0].totalReach, 13200);
  assert.equal(grouped[0].totalReshares, 10);
  assert.equal(grouped[0].reels[0].reach, 10000);
  assert.equal(grouped[0].reels[1].reach, 3200);

  // #2: @top_single_creator (12500 reach, reshares unavailable -> null)
  assert.equal(grouped[1].handle, "@top_single_creator");
  assert.equal(grouped[1].totalReach, 12500);
  assert.equal(grouped[1].totalReshares, null);

  // #3: @low_reach_creator (900 reach)
  assert.equal(grouped[2].handle, "@low_reach_creator");
  assert.equal(grouped[2].totalReach, 900);
});

test("buildDailyDigestBlocks formats Milkymist client heading, metric line, and URLs within Slack limits", () => {
  const topReels: DigestTopReel[] = [
    {
      handle: "@milkymist_star",
      campaignTag: "Milkymist",
      permalink: "https://www.instagram.com/reel/ABC123/",
      views: 25000,
      reach: 19400,
      likes: 1200,
      comments: 85,
      shares: 140,
      reshares: 18,
    },
    {
      handle: "@dairy_lover",
      campaignTag: "Milkymist",
      permalink: "https://www.instagram.com/reel/XYZ789/",
      views: 8000,
      reach: 6200,
      likes: 340,
      comments: 19,
      shares: 22,
      reshares: null,
    },
  ];

  const blocks = buildDailyDigestBlocks({
    workspaceName: "88_Stream Agency",
    clientName: "Milkymist",
    dateLabel: "Dec 9, 2026",
    windowLabel: "Last 7 Days (Dec 2 – Dec 9, 2026)",
    trackedReelsCount: 2,
    totals: {
      views: 33000,
      reach: 25600,
      likes: 1540,
      comments: 104,
      shares: 162,
      reshares: 18,
    },
    deltas: {
      views: 1200,
      reach: 900,
      likes: 45,
      comments: 3,
      shares: 8,
    },
    topReels,
  });

  assert.ok(blocks.length <= 50, "Total blocks must stay <= 50");

  const header = blocks[0] as { type: string; text: { text: string } };
  assert.match(header.text.text, /Milkymist/);

  const context = blocks[1] as {
    type: string;
    elements: Array<{ text: string }>;
  };
  assert.match(context.elements[0].text, /\*Milkymist\*/);
  assert.match(context.elements[0].text, /Last 7 Days/);

  const sectionTexts = blocks
    .filter((b) => b.type === "section" && b.text)
    .map((b) => (b.text as { text: string }).text);

  for (const txt of sectionTexts) {
    assert.ok(txt.length <= 3000, "Section text must stay <= 3000 chars");
  }

  const firstInfluencer = sectionTexts.find((t) =>
    t.includes("*#1 @milkymist_star*")
  );
  assert.ok(firstInfluencer, "Highest reach influencer must be ranked #1");
  assert.match(
    firstInfluencer,
    /Views: \*25,000\* • Likes: \*1,200\* • Comments: \*85\* • Shares: \*140\* • Reshares: \*18\*/
  );
  assert.match(
    firstInfluencer,
    /<https:\/\/www\.instagram\.com\/reel\/ABC123\/\|Watch Reel>/
  );

  const secondInfluencer = sectionTexts.find((t) =>
    t.includes("*#2 @dairy_lover*")
  );
  assert.ok(secondInfluencer, "Second influencer must be ranked #2");
  assert.match(secondInfluencer, /Reshares: \*N\/A\*/);
});

test("buildDailyDigestBlocks caps blocks under 50 even with 60 influencers", () => {
  const manyReels: DigestTopReel[] = Array.from({ length: 60 }, (_, idx) => ({
    handle: `@creator_${idx + 1}`,
    campaignTag: "Milkymist",
    permalink: `https://www.instagram.com/reel/r${idx + 1}/`,
    views: (60 - idx) * 100,
    reach: (60 - idx) * 80,
    likes: 10,
    comments: 2,
    shares: 1,
    reshares: 0,
  }));

  const blocks = buildDailyDigestBlocks({
    workspaceName: "88_Stream Agency",
    clientName: "Milkymist",
    dateLabel: "Dec 9, 2026",
    trackedReelsCount: 60,
    totals: {
      views: 183000,
      reach: 146400,
      likes: 600,
      comments: 120,
      shares: 60,
      reshares: 0,
    },
    deltas: { views: 0, reach: 0, likes: 0, comments: 0, shares: 0 },
    topReels: manyReels,
  });

  assert.ok(blocks.length <= 50, `Expected <= 50 blocks, got ${blocks.length}`);
});

test("groupReelsByBrand groups Reels by Brand / Client Name and sorts each brand by Reach", () => {
  const items: BrandDigestItem[] = [
    {
      brandName: "Milkymist",
      handle: "@creator_two",
      campaignTag: "dairy-launch",
      permalink: "https://www.instagram.com/reel/mm2/",
      views: 5000,
      reach: 3000,
      likes: 200,
      comments: 10,
      shares: 15,
      reshares: 2,
      priorViews: 4000,
      priorReach: 2500,
      priorLikes: 180,
      priorComments: 9,
      priorShares: 12,
    },
    {
      brandName: "milkymist",
      handle: "@creator_one",
      campaignTag: "dairy-launch",
      permalink: "https://www.instagram.com/reel/mm1/",
      views: 15000,
      reach: 12000,
      likes: 700,
      comments: 40,
      shares: 55,
      reshares: 9,
      priorViews: 10000,
      priorReach: 8000,
      priorLikes: 500,
      priorComments: 30,
      priorShares: 40,
    },
    {
      brandName: "OtherBrand",
      handle: "@other_creator",
      campaignTag: null,
      permalink: "https://www.instagram.com/reel/ob1/",
      views: 9000,
      reach: 7000,
      likes: 300,
      comments: 20,
      shares: 10,
      reshares: null,
      priorViews: 8000,
      priorReach: 6000,
      priorLikes: 250,
      priorComments: 15,
      priorShares: 8,
    },
  ];

  const grouped = groupReelsByBrand(items);
  assert.equal(grouped.size, 2);

  const milkymist = grouped.get("Milkymist");
  assert.ok(milkymist);
  assert.equal(milkymist.length, 2);
  assert.equal(milkymist[0].handle, "@creator_one");
  assert.equal(milkymist[0].reach, 12000);
  assert.equal(milkymist[1].handle, "@creator_two");
});

test("getLastWeekSameWeekdayRangeIst computes exact today_ist - 7 days 00:00 to 23:59:59.999 IST", () => {
  // Wednesday Dec 9, 2026 at 01:15 AM IST (= Dec 8, 2026 19:45 UTC)
  const earlyMorningIst = new Date("2026-12-09T01:15:00+05:30");
  const range = getLastWeekSameWeekdayRangeIst(earlyMorningIst);

  assert.equal(range.weekdayLabel, "Wednesday");
  // Exact 7 days ago in IST is Wednesday Dec 2, 2026 00:00:00.000+05:30 -> 2026-12-01T18:30:00.000Z
  assert.equal(range.startIso, "2026-12-01T18:30:00.000Z");
  // End of Dec 2, 2026 IST 23:59:59.999+05:30 -> 2026-12-02T18:29:59.999Z
  assert.equal(range.endIso, "2026-12-02T18:29:59.999Z");
});

test("deduplicateByPermalink keeps highest-views organic Reel when ad variant shares permalink", () => {
  assert.equal(
    normalizePermalink("https://www.instagram.com/reel/ABC123/?igsh=xyz123"),
    "https://www.instagram.com/reel/abc123"
  );

  const items = [
    {
      id: "18116835722143798",
      permalink: "https://www.instagram.com/reel/DR2j3QKj2aK/?igsh=abc",
      views: 168,
      likes: 1,
      reach: 146,
    },
    {
      id: "18065075402543076",
      permalink: "https://www.instagram.com/reel/DR2j3QKj2aK/",
      views: 9370,
      likes: 95,
      reach: 6739,
    },
  ];

  const deduped = deduplicateByPermalink(items, (x) => x.id);
  assert.equal(deduped.length, 1);
  assert.equal(deduped[0].id, "18065075402543076");
  assert.equal(deduped[0].views, 9370);
});

test("buildDailyDigestBlocks replaces numeric reel ID with IST posted date and getLast7DaysRangeIst spans 7 days", () => {
  const now = new Date("2026-12-11T12:00:00+05:30");
  const range = getLast7DaysRangeIst(now);
  assert.match(range.windowLabel, /Last 7 Days \(05 Dec 2026 – 11 Dec 2026 IST\)/);

  const blocks = buildDailyDigestBlocks({
    workspaceName: "88_Stream Workspace",
    clientName: "Milkymist",
    dateLabel: "11 Dec 2026 (IST)",
    windowLabel: range.windowLabel,
    trackedReelsCount: 1,
    totals: {
      views: 17091,
      reach: 12384,
      likes: 157,
      comments: 4,
      shares: 20,
    },
    deltas: { views: 0, reach: 0, likes: 0, comments: 0, shares: 0 },
    topReels: [
      {
        handle: "18195809584398796",
        campaignTag: null,
        permalink: "https://www.instagram.com/reel/DR2j3QKj2aK/",
        publishedAt: "2026-12-08T13:00:00.000Z",
        views: 17091,
        reach: 12384,
        likes: 157,
        comments: 4,
        shares: 20,
      },
    ],
  });

  const sectionTexts = blocks
    .filter((b) => b.type === "section" && b.text)
    .map((b) => (b.text as { text: string }).text);

  const ranked = sectionTexts.find((t) => t.includes("*#1 "));
  assert.ok(ranked);
  assert.ok(!ranked.includes("@18195809584398796"), "Must not show @numeric_id");
  assert.match(ranked, /Posted on 08 Dec 2026/);
  assert.match(ranked, /IST/);
});

test("Friday 11 Dec 2026 IST targets exact Friday 4 Dec 2026 IST and isBrandDigestDue triggers at 12:13 IST", () => {
  const beforeDue = new Date("2026-12-11T12:12:00+05:30");
  const atDue = new Date("2026-12-11T12:13:00+05:30");

  assert.equal(isBrandDigestDue(beforeDue, "12:13", "Asia/Kolkata").due, false);
  assert.equal(isBrandDigestDue(atDue, "12:13", "Asia/Kolkata").due, true);
  assert.equal(
    isBrandDigestDue(atDue, "12:13", "Asia/Kolkata").dateKey,
    "2026-12-11"
  );

  const range = getLastWeekSameWeekdayRangeIst(atDue);
  assert.equal(range.weekdayLabel, "Friday");
  // Friday 4 Dec 2026 00:00:00.000 IST -> 2026-12-03T18:30:00.000Z
  assert.equal(range.startIso, "2026-12-03T18:30:00.000Z");
  // Friday 4 Dec 2026 23:59:59.999 IST -> 2026-12-04T18:29:59.999Z
  assert.equal(range.endIso, "2026-12-04T18:29:59.999Z");
});

test("filterTrialReelDuplicates removes low-engagement Trial Reel duplicate while keeping non-trial Reels", () => {
  const { kept, removedIds } = filterTrialReelDuplicates([
    {
      id: "18116835722143798",
      permalink: "https://www.instagram.com/reel/Trial123/",
      caption: "The world sees the wins. Milky Mist 4-Pack Skyr!",
      timestamp: "2026-12-04T14:46:00.000Z",
      is_shared_to_feed: false,
      views: 168,
      likes: 1,
    },
    {
      id: "18065075402543076",
      permalink: "https://www.instagram.com/reel/Dqh7MSEBrsF/",
      caption: "The world sees the wins. Milky Mist 4-Pack Skyr!",
      timestamp: "2026-12-04T14:42:00.000Z",
      is_shared_to_feed: false,
      views: 9946,
      likes: 96,
    },
  ]);

  assert.equal(kept.length, 1);
  assert.equal(kept[0].id, "18065075402543076");
  assert.deepEqual(removedIds, ["18116835722143798"]);
});
