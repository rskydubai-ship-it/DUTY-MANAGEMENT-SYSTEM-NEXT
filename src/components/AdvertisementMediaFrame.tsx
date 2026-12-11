"use client";

import React, { useState } from "react";
import { Image as ImageIcon, Megaphone } from "lucide-react";

interface AdvertisementMediaFrameProps {
  imageUrl?: string | null;
  alt: string;
  /**
   * "stage" = Universal fixed responsive Login Carousel & Admin Preview frame (1:1 identical).
   * "thumb" = Compact Admin directory thumbnail frame.
   */
  variant?: "stage" | "thumb";
  emptyTitle?: string;
  emptySubtitle?: string;
  badge?: React.ReactNode;
  className?: string;
}

/**
 * Single universal advertisement display frame shared by:
 *   - Login Screen Animated Sliding Carousel (`LoginAdvertisementCarousel`)
 *   - Admin Create/Edit Live Preview (`AdminAdsSection`)
 *   - Admin Login Popup Preview Modal (`AdminAdsSection`)
 *   - Admin Advertisement List Thumbnails (`AdminAdsSection`)
 *
 * Guarantees:
 *   - Identical fixed responsive dimensions for every advertisement (zero layout shift)
 *   - Original aspect ratio preserved via `object-contain` (never stretched or cropped)
 *   - Subtle blurred ambient echo of the image fills any empty letterbox/pillarbox space
 *     with matching colors blended into the Liquid Glass theme
 */
export default function AdvertisementMediaFrame({
  imageUrl,
  alt,
  variant = "stage",
  emptyTitle = "No image selected yet",
  emptySubtitle = "Any JPG, JPEG, PNG, or WebP fits automatically without cropping",
  badge,
  className = "",
}: AdvertisementMediaFrameProps) {
  const [failedUrl, setFailedUrl] = useState<string | null>(null);
  const src = (imageUrl || "").trim();
  const hasValidImage = Boolean(src) && failedUrl !== src;

  const sizeClass =
    variant === "stage"
      ? "w-full h-40 sm:h-48 rounded-2xl"
      : "w-full md:w-44 h-32 md:h-28 rounded-xl shrink-0";

  return (
    <div
      data-testid={variant === "stage" ? "ad-universal-frame" : "ad-thumb-frame"}
      className={`relative overflow-hidden border border-white/25 bg-gradient-to-br from-slate-200/70 via-blue-100/50 to-cyan-100/50 dark:from-[#071127] dark:via-[#0d1c3d] dark:to-[#0a223a] flex items-center justify-center ${sizeClass} ${className}`}
    >
      {hasValidImage ? (
        <>
          {/* Matching Ambient Backdrop — fills empty letterbox/pillarbox space harmoniously */}
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src={src}
            alt=""
            aria-hidden="true"
            draggable={false}
            loading="eager"
            decoding="async"
            className="absolute inset-0 w-full h-full object-cover scale-125 blur-2xl opacity-45 dark:opacity-50 saturate-150 pointer-events-none select-none"
          />
          <div
            aria-hidden="true"
            className="absolute inset-0 bg-white/25 dark:bg-[#060d1f]/40 pointer-events-none"
          />

          {/* Primary Foreground Image — strict object-contain, zero stretch, zero crop */}
          <div className="relative z-[1] w-full h-full p-1.5 flex items-center justify-center">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src={src}
              alt={alt}
              draggable={false}
              loading="eager"
              decoding="async"
              onError={() => setFailedUrl(src)}
              className="max-w-full max-h-full w-auto h-auto object-contain rounded-xl shadow-[0_6px_18px_-6px_rgba(6,13,31,0.35)] select-none pointer-events-none"
            />
          </div>
        </>
      ) : src && failedUrl === src ? (
        <div className="relative z-[1] flex flex-col items-center justify-center gap-1.5 text-slate-500 dark:text-slate-300/85 p-3 text-center">
          <Megaphone className="w-7 h-7 text-cyan-500/80" />
          <span className="text-xs font-extrabold line-clamp-2">{alt}</span>
        </div>
      ) : (
        <div className="relative z-[1] text-center p-4 space-y-1.5 text-slate-500 dark:text-slate-400">
          <ImageIcon className="w-7 h-7 mx-auto opacity-65" />
          <p className="text-xs font-bold">{emptyTitle}</p>
          {variant === "stage" && (
            <p className="text-[10px] opacity-85">{emptySubtitle}</p>
          )}
        </div>
      )}

      {badge}
    </div>
  );
}
