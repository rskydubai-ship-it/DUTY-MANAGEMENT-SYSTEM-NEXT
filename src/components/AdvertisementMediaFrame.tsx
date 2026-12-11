"use client";

import React, { useEffect, useRef, useState } from "react";
import { Film, Image as ImageIcon, Megaphone, Volume2, VolumeX } from "lucide-react";
import type { AdvertisementMediaType } from "@/lib/advertisements";

interface AdvertisementMediaFrameProps {
  imageUrl?: string | null;
  mediaUrl?: string | null;
  mediaType?: AdvertisementMediaType;
  mimeType?: string | null;
  alt: string;
  /**
   * "banner" = Flipkart-style large responsive inline media box on Login/Landing screen.
   * "stage"  = Matching fixed responsive Admin Upload & Preview modal display frame.
   * "thumb"  = Compact Admin directory thumbnail frame.
   */
  variant?: "banner" | "stage" | "thumb";
  isActiveSlide?: boolean;
  isPaused?: boolean;
  videoMuted?: boolean;
  videoLoop?: boolean;
  showVideoControls?: boolean;
  onToggleMute?: () => void;
  onVideoEnded?: () => void;
  onVideoProgress?: (ratio: number) => void;
  onVideoPlaybackFallback?: () => void;
  emptyTitle?: string;
  emptySubtitle?: string;
  badge?: React.ReactNode;
  onMediaClick?: () => void;
  className?: string;
}

/**
 * Universal Image + Video Advertisement Display Frame shared across:
 *   - Flipkart-style Login/Landing Advertisement Media Box (`LoginAdvertisementCarousel`)
 *   - Admin Create/Edit Live Image & Video Preview (`AdminAdsSection`)
 *   - Admin Preview Modal (`AdminAdsSection`)
 *   - Admin Directory Thumbnails (`AdminAdsSection`)
 *
 * Guarantees:
 *   - Identical fixed responsive dimensions across every image & video slide (zero layout shift)
 *   - Original aspect ratio preserved via `object-contain` (never stretched, distorted, or cropped)
 *   - Images: color-matched blurred ambient backdrop fills empty letterbox/pillarbox spaces
 *   - Videos: `autoPlay muted playsInline` for desktop & Android WebView with graceful fallback
 */
export default function AdvertisementMediaFrame({
  imageUrl,
  mediaUrl,
  mediaType = "IMAGE",
  mimeType,
  alt,
  variant = "stage",
  isActiveSlide = true,
  isPaused = false,
  videoMuted = true,
  videoLoop = false,
  showVideoControls = false,
  onToggleMute,
  onVideoEnded,
  onVideoProgress,
  onVideoPlaybackFallback,
  emptyTitle = "No image or video selected yet",
  emptySubtitle = "Supports Images (JPG, JPEG, PNG, WebP) and Videos (MP4, WebM) — auto-fitted without cropping",
  badge,
  onMediaClick,
  className = "",
}: AdvertisementMediaFrameProps) {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const fallbackNotifiedForRef = useRef<string | null>(null);

  const [failedUrl, setFailedUrl] = useState<string | null>(null);
  const src = (mediaUrl || imageUrl || "").trim();
  const isVideo =
    mediaType === "VIDEO" ||
    String(mimeType || "").toLowerCase().startsWith("video/");
  const hasValidMedia = Boolean(src) && failedUrl !== src;

  const sizeClass =
    variant === "banner"
      ? "w-full h-[205px] sm:h-[260px] md:h-[290px] rounded-[1.5rem] sm:rounded-[1.75rem]"
      : variant === "stage"
        ? "w-full h-[205px] sm:h-[245px] rounded-2xl"
        : "w-full md:w-44 h-32 md:h-28 rounded-xl shrink-0";

  // Synchronize video playback strictly with active slide visibility & pause state
  useEffect(() => {
    if (!isVideo || variant === "thumb" || !hasValidMedia) return;
    const el = videoRef.current;
    if (!el) return;

    el.defaultMuted = true;
    el.muted = videoMuted;

    if (!isActiveSlide || isPaused) {
      el.pause();
      if (!isActiveSlide && el.currentTime > 0) {
        try {
          el.currentTime = 0;
        } catch {
          // Ignore seek error before metadata loads
        }
      }
      return;
    }

    if (showVideoControls) {
      // Admin preview modal: start playback nicely without forcing fallback
      el.play().catch(() => {});
      return;
    }

    try {
      if (el.ended) {
        el.currentTime = 0;
      }
    } catch {
      // Ignore
    }

    const playPromise = el.play();
    if (playPromise && typeof playPromise.catch === "function") {
      playPromise.catch(() => {
        // Retry once strictly muted for strict mobile WebView autoplay policies
        el.muted = true;
        el.play().catch(() => {
          if (fallbackNotifiedForRef.current !== src) {
            fallbackNotifiedForRef.current = src;
            onVideoPlaybackFallback?.();
          }
        });
      });
    }
  }, [
    isVideo,
    variant,
    hasValidMedia,
    isActiveSlide,
    isPaused,
    videoMuted,
    showVideoControls,
    src,
    onVideoPlaybackFallback,
  ]);

  const handleVideoError = () => {
    setFailedUrl(src);
    if (fallbackNotifiedForRef.current !== src) {
      fallbackNotifiedForRef.current = src;
      onVideoPlaybackFallback?.();
    }
  };

  return (
    <div
      data-testid={
        variant === "thumb" ? "ad-thumb-frame" : "ad-universal-frame"
      }
      data-media-type={isVideo ? "VIDEO" : "IMAGE"}
      onClick={onMediaClick}
      className={`relative overflow-hidden border border-white/25 ${
        isVideo
          ? "bg-gradient-to-br from-[#060d1f] via-[#0d1c3d] to-[#0a2540]"
          : "bg-gradient-to-br from-slate-200/75 via-blue-100/55 to-cyan-100/55 dark:from-[#071127] dark:via-[#0d1c3d] dark:to-[#0a223a]"
      } flex items-center justify-center ${sizeClass} ${
        onMediaClick ? "cursor-pointer" : ""
      } ${className}`}
    >
      {hasValidMedia ? (
        isVideo ? (
          <>
            {/* Video Presentation — aspect-ratio preserved (object-contain), Android WebView & desktop safe */}
            <video
              ref={videoRef}
              src={src}
              muted={videoMuted}
              playsInline
              autoPlay={variant !== "thumb" && isActiveSlide && !isPaused}
              loop={videoLoop}
              controls={showVideoControls}
              preload={variant === "thumb" ? "metadata" : "auto"}
              onError={handleVideoError}
              onTimeUpdate={(e) => {
                if (!onVideoProgress || !isActiveSlide) return;
                const v = e.currentTarget;
                if (Number.isFinite(v.duration) && v.duration > 0) {
                  onVideoProgress(Math.min(1, Math.max(0, v.currentTime / v.duration)));
                }
              }}
              onEnded={() => {
                if (isActiveSlide && !videoLoop) {
                  onVideoEnded?.();
                }
              }}
              aria-label={alt}
              className={`relative z-[1] w-full h-full object-contain ${
                showVideoControls ? "" : "pointer-events-none select-none"
              }`}
            />

            {/* Subtle Mute/Unmute Toggle on Active Banner Video */}
            {variant === "banner" && onToggleMute && (
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  onToggleMute();
                }}
                aria-label={videoMuted ? "Unmute video" : "Mute video"}
                data-testid="login-ad-mute"
                className="absolute bottom-2.5 right-2.5 z-20 w-8 h-8 rounded-full bg-slate-950/65 hover:bg-slate-950/85 border border-white/25 text-white flex items-center justify-center backdrop-blur-md transition cursor-pointer"
              >
                {videoMuted ? (
                  <VolumeX className="w-3.5 h-3.5" />
                ) : (
                  <Volume2 className="w-3.5 h-3.5" />
                )}
              </button>
            )}

            {variant === "thumb" && (
              <span className="absolute top-1.5 right-1.5 z-[2] px-1.5 py-0.5 rounded-full text-[9px] font-black bg-violet-600/90 text-white border border-white/25 inline-flex items-center gap-1">
                <Film className="w-2.5 h-2.5" />
                <span>VIDEO</span>
              </span>
            )}
          </>
        ) : (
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
              className="absolute inset-0 bg-white/20 dark:bg-[#060d1f]/38 pointer-events-none"
            />

            {/* Primary Foreground Image — strict object-contain, zero stretch, zero crop */}
            <div className="relative z-[1] w-full h-full p-1.5 sm:p-2 flex items-center justify-center">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                src={src}
                alt={alt}
                draggable={false}
                loading="eager"
                decoding="async"
                onError={() => setFailedUrl(src)}
                className="max-w-full max-h-full w-auto h-auto object-contain rounded-xl shadow-[0_8px_24px_-8px_rgba(6,13,31,0.38)] select-none pointer-events-none"
              />
            </div>
          </>
        )
      ) : src && failedUrl === src ? (
        <div className="relative z-[1] flex flex-col items-center justify-center gap-1.5 text-slate-600 dark:text-slate-200 p-4 text-center">
          {isVideo ? (
            <Film className="w-8 h-8 text-cyan-400/90" />
          ) : (
            <Megaphone className="w-8 h-8 text-cyan-500/85" />
          )}
          <span className="text-xs sm:text-sm font-extrabold line-clamp-2">
            {alt}
          </span>
          {isVideo && (
            <span className="text-[10px] text-slate-400">
              Video preview unavailable on this device
            </span>
          )}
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
