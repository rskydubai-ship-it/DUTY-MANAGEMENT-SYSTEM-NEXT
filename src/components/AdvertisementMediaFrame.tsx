"use client";

import React, { useState } from "react";
import { Image as ImageIcon, Megaphone } from "lucide-react";

interface AdvertisementMediaFrameProps {
  imageUrl?: string | null;
  alt: string;
  /**
   * "fullscreen" = Large centered responsive full-screen Login Advertisement display frame.
   * "stage"      = Universal fixed responsive Admin Preview & Upload frame.
   * "thumb"      = Compact Admin directory thumbnail frame.
   */
  variant?: "fullscreen" | "stage" | "thumb";
  emptyTitle?: string;
  emptySubtitle?: string;
  badge?: React.ReactNode;
  onMediaClick?: () => void;
  className?: string;
}

/**
 * Single universal advertisement display frame shared by:
 *   - Full-Screen Login Advertisement Carousel (`LoginAdvertisementCarousel`)
 *   - Admin Create/Edit Live Preview (`AdminAdsSection`)
 *   - Admin Login Popup Preview Modal (`AdminAdsSection`)
 *   - Admin Advertisement List Thumbnails (`AdminAdsSection`)
 *
 * Guarantees:
 *   - Identical fixed responsive dimensions across every advertisement slide (zero layout shift)
 *   - Original aspect ratio preserved via `object-contain` (never stretched, distorted, or cropped)
 *   - Matching blurred ambient echo fills empty letterbox/pillarbox space smoothly
 */
export default function AdvertisementMediaFrame({
  imageUrl,
  alt,
  variant = "stage",
  emptyTitle = "No image selected yet",
  emptySubtitle = "Any JPG, JPEG, PNG, or WebP fits automatically without cropping",
  badge,
  onMediaClick,
  className = "",
}: AdvertisementMediaFrameProps) {
  const [failedUrl, setFailedUrl] = useState<string | null>(null);
  const src = (imageUrl || "").trim();
  const hasValidImage = Boolean(src) && failedUrl !== src;

  const sizeClass =
    variant === "fullscreen"
      ? "w-full h-full rounded-2xl sm:rounded-3xl"
      : variant === "stage"
        ? "w-full h-40 sm:h-48 rounded-2xl"
        : "w-full md:w-44 h-32 md:h-28 rounded-xl shrink-0";

  const innerPaddingClass =
    variant === "fullscreen" ? "p-2.5 sm:p-5" : "p-1.5";

  return (
    <div
      data-testid={
        variant === "thumb" ? "ad-thumb-frame" : "ad-universal-frame"
      }
      onClick={onMediaClick}
      className={`relative overflow-hidden border border-white/25 bg-gradient-to-br from-slate-200/75 via-blue-100/55 to-cyan-100/55 dark:from-[#071127] dark:via-[#0d1c3d] dark:to-[#0a223a] flex items-center justify-center ${sizeClass} ${
        onMediaClick ? "cursor-pointer" : ""
      } ${className}`}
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
            className="absolute inset-0 bg-white/25 dark:bg-[#060d1f]/42 pointer-events-none"
          />

          {/* Primary Foreground Image — strict object-contain, zero stretch, zero crop */}
          <div
            className={`relative z-[1] w-full h-full ${innerPaddingClass} flex items-center justify-center`}
          >
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src={src}
              alt={alt}
              draggable={false}
              loading="eager"
              decoding="async"
              onError={() => setFailedUrl(src)}
              className="max-w-full max-h-full w-auto h-auto object-contain rounded-xl sm:rounded-2xl shadow-[0_12px_32px_-8px_rgba(6,13,31,0.42)] select-none pointer-events-none"
            />
          </div>
        </>
      ) : src && failedUrl === src ? (
        <div className="relative z-[1] flex flex-col items-center justify-center gap-1.5 text-slate-500 dark:text-slate-300/85 p-3 text-center">
          <Megaphone className="w-8 h-8 text-cyan-500/80" />
          <span className="text-sm font-extrabold line-clamp-2">{alt}</span>
        </div>
      ) : (
        <div className="relative z-[1] text-center p-4 space-y-1.5 text-slate-500 dark:text-slate-400">
          <ImageIcon className="w-7 h-7 mx-auto opacity-65" />
          <p className="text-xs font-bold">{emptyTitle}</p>
          {variant !== "thumb" && (
            <p className="text-[10px] opacity-85">{emptySubtitle}</p>
          )}
        </div>
      )}

      {badge}
    </div>
  );
}
