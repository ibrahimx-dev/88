import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "88_Stream — Influencer Reel Routing & Daily Slack Digest",
  description:
    "Multi-tenant SaaS for marketing agencies to route Instagram Reels to Slack in real time and deliver daily 7:00 PM IST executive digests.",
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html lang="en" className="h-full antialiased">
      <body className="min-h-full flex flex-col bg-slate-50 text-slate-900 font-sans">
        {children}
      </body>
    </html>
  );
}
