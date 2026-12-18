"use client";

import { useState } from "react";
import { ExternalLink, Film } from "lucide-react";

export function ReelThumbnail({
  thumbnailUrl,
  permalink,
  caption,
  statusBadge,
}: {
  thumbnailUrl: string | null;
  permalink: string | null;
  caption: string | null;
  statusBadge?: React.ReactNode;
}) {
  const [failed, setFailed] = useState(false);

  const proxiedSrc = thumbnailUrl
    ? `/api/media/thumbnail?url=${encodeURIComponent(thumbnailUrl)}`
    : null;

  return (
    <div className="relative h-48 w-full overflow-hidden bg-slate-100">
      {proxiedSrc && !failed ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img
          src={proxiedSrc}
          alt={caption || "Reel thumbnail"}
          referrerPolicy="no-referrer"
          onError={() => setFailed(true)}
          className="h-full w-full object-cover transition duration-300 group-hover:scale-105"
        />
      ) : (
        <div className="flex h-full w-full items-center justify-center text-slate-300">
          <Film className="h-10 w-10" />
        </div>
      )}

      {statusBadge && (
        <div className="absolute top-3 right-3 z-10">{statusBadge}</div>
      )}

      {permalink && (
        <a
          href={permalink}
          target="_blank"
          rel="noreferrer"
          className="absolute bottom-3 right-3 z-10 inline-flex items-center gap-1 rounded-full bg-slate-900/75 px-2.5 py-1 text-xs font-medium text-white backdrop-blur-xs transition hover:bg-slate-900"
        >
          Watch Reel
          <ExternalLink className="h-3 w-3" />
        </a>
      )}
    </div>
  );
}
