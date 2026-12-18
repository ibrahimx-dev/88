# 88_Stream — Influencer Reel Routing & Daily Executive Digest

**88_Stream** (part of the **88** product suite) is a multi-tenant B2B SaaS application built with **Next.js (App Router, TypeScript, Tailwind CSS)** and **Supabase (PostgreSQL, Auth, Row Level Security, `pg_cron`)** for marketing agencies managing influencer Instagram Reels.

## Core Workflows

1. **Real-Time Reel Routing (`/api/webhooks/instagram` & `/api/slack/interactions`)**
   - Ingests new Instagram Reel events from Meta Graph API webhooks or infini8Graph JSON payloads.
   - Deduplicates by `instagram_media_id`, matches the influencer handle, `instagram_user_id`, or `campaign_tag` to a mapped Slack channel, and posts a Slack Block Kit alert card with thumbnail, caption snippet, **Watch Reel** link, and interactive buttons (**Approve Reel**, **Request Edit**, **Assign Task**).
   - Verifies Slack `x-slack-signature` on button clicks, updates `reels.approval_status` in Supabase, and replies in the Slack message thread.

2. **Daily 7:00 PM IST Executive Digest (`/api/sync/metrics` & `/api/cron/daily-digest`)**
   - Scheduled at `30 13 * * *` (13:30 UTC / 7:00 PM IST) via Supabase `pg_cron` + `pg_net`.
   - Syncs `views`, `reach`, `likes`, `comments`, and `shares` from Meta Graph API `v21.0` for Reels published in the last 30 days (with safe `0` fallbacks for missing/delayed metrics).
   - Calculates 24-hour growth deltas against the prior day's snapshot and posts a formatted Slack Block Kit executive summary to `workspace.digest_channel_id`.

---

## Setup Guide

### 1. Environment Variables
Copy `.env.example` to `.env.local` and fill in your credentials:

```bash
cp .env.example .env.local
```

### 2. Supabase Setup
1. Create a new Supabase project and copy your **Project URL**, **Anon Key**, and **Service Role Key** into `.env.local`.
2. Open the **SQL Editor** in Supabase and run [`supabase/migrations/001_init.sql`](supabase/migrations/001_init.sql). This creates `workspaces`, `influencer_channels`, `reels`, and `reel_metrics` with Row Level Security (RLS) policies.
3. Enable the `pg_cron` and `pg_net` extensions under **Database → Extensions**, then run the commented `cron.schedule(...)` block at the bottom of `supabase/migrations/001_init.sql` (replacing `YOUR_APP_URL` and `YOUR_CRON_SECRET`).

### 3. Slack App Configuration
1. Create a Slack App at [api.slack.com/apps](https://api.slack.com/apps).
2. Under **OAuth & Permissions → Bot Token Scopes**, add:
   - `chat:write`
   - `channels:read`
   - `groups:read`
3. Install the app to your workspace and copy the **Bot User OAuth Token** (`xoxb-...`).
4. Under **Basic Information → App Credentials**, copy the **Signing Secret**.
5. Under **Interactivity & Shortcuts**, enable Interactivity and set the **Request URL** to:
   ```
   https://<your-domain>/api/slack/interactions
   ```
6. Invite the bot to any private Slack channels you want to route Reels or digests to (`/invite @YourBotName`).

### 4. Meta Instagram Graph API Setup
1. In the Meta Developer Portal, configure an app with the **Instagram** product and request/grant permissions:
   - `instagram_basic`
   - `instagram_manage_insights`
2. Configure Webhooks for the `instagram` object:
   - **Callback URL**: `https://<your-domain>/api/webhooks/instagram`
   - **Verify Token**: matches `META_VERIFY_TOKEN` in `.env.local`
3. Generate a long-lived access token and paste it into **Dashboard → Integrations & Settings**.

---

## Local Development & Testing

```bash
npm install
npm run dev
```

Open `http://localhost:3000`, sign up for an account, and configure your Slack & Meta tokens under **Integrations & Settings**.

### Test Webhook Verification (`GET /api/webhooks/instagram`)
```bash
curl "http://localhost:3000/api/webhooks/instagram?hub.mode=subscribe&hub.verify_token=YOUR_META_VERIFY_TOKEN&hub.challenge=12345"
```

### Test Reel Ingestion (`POST /api/webhooks/instagram`)
```bash
curl -X POST http://localhost:3000/api/webhooks/instagram \
  -H "Content-Type: application/json" \
  -d '{
    "influencer_handle": "@creator_demo",
    "campaign_tag": "summer-launch",
    "instagram_media_id": "ig_18000000001",
    "permalink": "https://www.instagram.com/reel/C88StreamDemo/",
    "thumbnail_url": "https://images.unsplash.com/photo-1611162617474-5b21e879e113?w=400&q=80",
    "caption": "Summer launch Reel! #88_Stream"
  }'
```

### Test Daily 7:00 PM IST Digest (`POST /api/cron/daily-digest`)
```bash
curl -X POST http://localhost:3000/api/cron/daily-digest \
  -H "Authorization: Bearer YOUR_CRON_SECRET"
```
