/**
 * lib/no-post-message.ts
 *
 * Shared helpers for the "no post on this day" Slack message.
 * Used by lib/digest.ts and lib/brand-reel-digest.ts.
 */

/**
 * Returns a human-readable weekday and date string for a calendar date.
 * Builds the label in UTC (noon) so timezone shifts never affect the label —
 * the caller is responsible for passing the correct local calendar date.
 *
 * @example formatCalendarDate(2026, 12, 4) → { weekday: "Friday", date: "4 Dec 2026" }
 */
export function formatCalendarDate(y: number, m: number, d: number) {
  const dt = new Date(Date.UTC(y, m - 1, d, 12));

  const weekday = new Intl.DateTimeFormat("en-GB", {
    timeZone: "UTC",
    weekday: "long",
  }).format(dt);

  const date = new Intl.DateTimeFormat("en-GB", {
    timeZone: "UTC",
    day: "numeric",
    month: "short",
    year: "numeric",
  }).format(dt);

  return { weekday, date }; // e.g. { weekday: "Friday", date: "4 Dec 2026" }
}

/**
 * Returns the approved plain-text sentence for a no-post day.
 * "No post was published by {Brand} last week on {Weekday}, {D Mon YYYY}."
 */
export function buildNoPostText(
  brandName: string,
  weekday: string,
  date: string,
): string {
  return `No post was published by ${brandName} last week on ${weekday}, ${date}.`;
}

/**
 * Returns a Slack { text, blocks } payload for a no-post day.
 * The `text` field is the plain-text fallback for notifications;
 * `blocks` is a two-block Block Kit message (header + section).
 */
export function buildNoPostMessage(
  brandName: string,
  weekday: string,
  date: string,
) {
  const sentence = buildNoPostText(brandName, weekday, date);
  return {
    text: sentence,
    blocks: [
      {
        type: "header",
        text: {
          type: "plain_text",
          // Slack header max is 150 chars; brand names are short but guard anyway.
          text: `📊 Reel stats: ${brandName}`.slice(0, 150),
          emoji: true,
        },
      },
      {
        type: "section",
        text: { type: "mrkdwn", text: `:warning: ${sentence}` },
      },
    ],
  };
}
