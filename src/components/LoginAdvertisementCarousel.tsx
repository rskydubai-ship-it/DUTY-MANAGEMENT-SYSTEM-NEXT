"use client";

import React, {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { ChevronLeft, ChevronRight, X } from "lucide-react";
import AdvertisementMediaFrame from "@/components/AdvertisementMediaFrame";
import type {
  AdvertisementPlaybackMode,
  PublicAdvertisementItem,
} from "@/lib/advertisements";

interface LoginAdvertisementCarouselProps {
  ads: PublicAdvertisementItem[];
  playbackMode: AdvertisementPlaybackMode;
  onDismiss: () => void;
  maxWidthClass?: string;
}

const SLIDE_TRANSITION_MS = 480;
const CLOSE_ANIMATION_MS = 300;
const SWIPE_THRESHOLD_PX = 40;

/**
 * Flipkart-Style Prominent Responsive Advertisement Media Box.
 *
 * Renders inline inside the existing application layout (NEVER full-screen `fixed inset-0`),
 * keeping Duty Management System branding, the Duty Punch button, and Login controls
 * visible and directly accessible below the advertisement.
 *
 * Supports mixed Images (JPG/JPEG/PNG/WebP) and Videos (MP4/WebM):
 *   - Images advance after their configured `displayDurationSeconds`
 *   - Videos play completely (`onEnded`) before advancing, never cut off early
 *   - LOOP: repeats 1 -> 2 -> ... -> N -> 1 continuously until manually closed
 *   - NO_LOOP: plays 1 -> 2 -> ... -> N once, then cleanly closes after final ad finishes
 */
export default function LoginAdvertisementCarousel({
  ads,
  playbackMode,
  onDismiss,
  maxWidthClass = "max-w-2xl",
}: LoginAdvertisementCarouselProps) {
  const count = ads.length;
  const isMulti = count > 1;
  const isLoop = playbackMode === "LOOP";
  const useClones = isMulti && isLoop;

  const trackSlides = useMemo(() => {
    if (count === 0) return [];
    if (useClones) {
      return [ads[count - 1], ...ads, ads[0]];
    }
    return [...ads];
  }, [ads, count, useClones]);

  const [trackIndex, setTrackIndex] = useState<number>(() =>
    useClones ? 1 : 0
  );
  const [instantJump, setInstantJump] = useState<boolean>(false);
  const [dragOffsetPx, setDragOffsetPx] = useState<number>(0);
  const [isDragging, setIsDragging] = useState<boolean>(false);
  const [isClosing, setIsClosing] = useState<boolean>(false);
  const [isPageHidden, setIsPageHidden] = useState<boolean>(false);
  const [videoMuted, setVideoMuted] = useState<boolean>(true);
  const [videoProgressRatio, setVideoProgressRatio] = useState<number>(0);
  const [videoFallbackAdIds, setVideoFallbackAdIds] = useState<
    Record<number, boolean>
  >({});
  const [timerResetNonce, setTimerResetNonce] = useState<number>(0);

  const slideTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const snapTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const closeTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const rafRef = useRef<number | null>(null);
  const didSwipeDragRef = useRef<boolean>(false);
  const swipeStateRef = useRef<{
    pointerId: number | null;
    startX: number;
    startY: number;
    lastDx: number;
    lockedAxis: "none" | "x" | "y";
    active: boolean;
  }>({
    pointerId: null,
    startX: 0,
    startY: 0,
    lastDx: 0,
    lockedAxis: "none",
    active: false,
  });

  const activeIndex = useMemo(() => {
    if (count <= 1) return 0;
    if (useClones) {
      if (trackIndex <= 0) return count - 1;
      if (trackIndex >= count + 1) return 0;
      return trackIndex - 1;
    }
    return Math.max(0, Math.min(count - 1, trackIndex));
  }, [count, trackIndex, useClones]);

  const currentAd = ads[activeIndex] || ads[0] || null;
  const currentIsVideo =
    currentAd?.mediaType === "VIDEO" && !videoFallbackAdIds[currentAd.id];

  const clearTimers = useCallback(() => {
    if (slideTimerRef.current !== null) {
      clearTimeout(slideTimerRef.current);
      slideTimerRef.current = null;
    }
    if (snapTimerRef.current !== null) {
      clearTimeout(snapTimerRef.current);
      snapTimerRef.current = null;
    }
    if (rafRef.current !== null) {
      cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }
  }, []);

  const triggerClose = useCallback(() => {
    setIsClosing((already) => {
      if (already) return true;
      clearTimers();
      closeTimerRef.current = setTimeout(() => {
        closeTimerRef.current = null;
        onDismiss();
      }, CLOSE_ANIMATION_MS);
      return true;
    });
  }, [clearTimers, onDismiss]);

  useEffect(() => {
    const id = setTimeout(() => {
      setInstantJump(true);
      setTrackIndex(useClones ? 1 : 0);
      setDragOffsetPx(0);
      setVideoProgressRatio(0);
      rafRef.current = requestAnimationFrame(() => {
        setInstantJump(false);
      });
    }, 0);
    return () => clearTimeout(id);
  }, [count, useClones]);

  useEffect(() => {
    const handleVisibility = () => {
      setIsPageHidden(document.hidden);
    };
    document.addEventListener("visibilitychange", handleVisibility);
    return () => {
      document.removeEventListener("visibilitychange", handleVisibility);
    };
  }, []);

  useEffect(() => {
    return () => {
      clearTimers();
      if (closeTimerRef.current !== null) {
        clearTimeout(closeTimerRef.current);
        closeTimerRef.current = null;
      }
    };
  }, [clearTimers]);

  const completeBoundarySnap = useCallback(
    (idx: number) => {
      if (!useClones) return;
      if (idx === count + 1 || idx === 0) {
        const realIdx = idx === count + 1 ? 1 : count;
        setInstantJump(true);
        setTrackIndex(realIdx);
        if (rafRef.current !== null) cancelAnimationFrame(rafRef.current);
        rafRef.current = requestAnimationFrame(() => {
          rafRef.current = requestAnimationFrame(() => {
            setInstantJump(false);
          });
        });
      }
    },
    [count, useClones]
  );

  useEffect(() => {
    if (!useClones) return;
    if (trackIndex === 0 || trackIndex === count + 1) {
      if (snapTimerRef.current !== null) clearTimeout(snapTimerRef.current);
      snapTimerRef.current = setTimeout(() => {
        snapTimerRef.current = null;
        completeBoundarySnap(trackIndex);
      }, SLIDE_TRANSITION_MS + 70);
      return () => {
        if (snapTimerRef.current !== null) {
          clearTimeout(snapTimerRef.current);
          snapTimerRef.current = null;
        }
      };
    }
  }, [trackIndex, count, useClones, completeBoundarySnap]);

  const goNext = useCallback(
    (manual = false) => {
      if (!isMulti || isClosing) return;
      setVideoProgressRatio(0);
      if (!useClones) {
        setInstantJump(false);
        setTrackIndex((prev) => Math.min(count - 1, prev + 1));
        if (manual) setTimerResetNonce((n) => n + 1);
        return;
      }
      setInstantJump(false);
      setTrackIndex((prev) => {
        if (prev >= count + 1) return 2;
        if (prev <= 0) return count;
        return prev + 1;
      });
      if (manual) {
        setTimerResetNonce((n) => n + 1);
      }
    },
    [count, isMulti, isClosing, useClones]
  );

  const goPrev = useCallback(
    (manual = false) => {
      if (!isMulti || isClosing) return;
      setVideoProgressRatio(0);
      if (!useClones) {
        setInstantJump(false);
        setTrackIndex((prev) => Math.max(0, prev - 1));
        if (manual) setTimerResetNonce((n) => n + 1);
        return;
      }
      setInstantJump(false);
      setTrackIndex((prev) => {
        if (prev <= 0) return count - 1;
        if (prev >= count + 1) return count;
        return prev - 1;
      });
      if (manual) {
        setTimerResetNonce((n) => n + 1);
      }
    },
    [count, isMulti, isClosing, useClones]
  );

  const goToIndex = useCallback(
    (targetLogicalIdx: number) => {
      if (!isMulti || isClosing) return;
      const clamped = Math.max(0, Math.min(count - 1, targetLogicalIdx));
      setVideoProgressRatio(0);
      setInstantJump(false);
      setTrackIndex(useClones ? clamped + 1 : clamped);
      setTimerResetNonce((n) => n + 1);
    },
    [count, isMulti, isClosing, useClones]
  );

  const advanceAfterSlideComplete = useCallback(() => {
    if (isClosing) return;
    if (isLoop) {
      if (isMulti) {
        goNext(false);
      }
    } else if (activeIndex < count - 1) {
      goNext(false);
    } else {
      // NO_LOOP final slide finished -> smoothly close advertisement section
      triggerClose();
    }
  }, [isClosing, isLoop, isMulti, activeIndex, count, goNext, triggerClose]);

  // Display duration timer for IMAGE ads (and fallback for unplayable videos).
  // Active playable VIDEO ads NEVER get cut off by image duration; they advance on `onVideoEnded`.
  useEffect(() => {
    if (!currentAd || isDragging || isClosing || isPageHidden) {
      return;
    }
    if (currentIsVideo) {
      return;
    }
    if (isLoop && !isMulti) {
      return;
    }

    const durationSeconds = Math.max(1, currentAd.displayDurationSeconds || 2);
    const delayMs = durationSeconds * 1000;

    if (slideTimerRef.current !== null) {
      clearTimeout(slideTimerRef.current);
    }

    slideTimerRef.current = setTimeout(() => {
      slideTimerRef.current = null;
      advanceAfterSlideComplete();
    }, delayMs);

    return () => {
      if (slideTimerRef.current !== null) {
        clearTimeout(slideTimerRef.current);
        slideTimerRef.current = null;
      }
    };
  }, [
    currentAd,
    currentIsVideo,
    isDragging,
    isClosing,
    isPageHidden,
    isLoop,
    isMulti,
    activeIndex,
    timerResetNonce,
    advanceAfterSlideComplete,
  ]);

  const handleTrackTransitionEnd = (
    e: React.TransitionEvent<HTMLDivElement>
  ) => {
    if (e.target !== e.currentTarget || e.propertyName !== "transform") return;
    if (useClones && (trackIndex === 0 || trackIndex === count + 1)) {
      if (snapTimerRef.current !== null) {
        clearTimeout(snapTimerRef.current);
        snapTimerRef.current = null;
      }
      completeBoundarySnap(trackIndex);
    }
  };

  // Unified pointer + touch swipe handlers
  const beginSwipe = (
    clientX: number,
    clientY: number,
    pointerId: number | null
  ) => {
    if (!isMulti || isClosing) return;
    didSwipeDragRef.current = false;
    swipeStateRef.current = {
      pointerId,
      startX: clientX,
      startY: clientY,
      lastDx: 0,
      lockedAxis: "none",
      active: true,
    };
  };

  const moveSwipe = (clientX: number, clientY: number) => {
    const st = swipeStateRef.current;
    if (!st.active || !isMulti) return;
    const dx = clientX - st.startX;
    const dy = clientY - st.startY;

    if (st.lockedAxis === "none") {
      if (Math.abs(dx) > 10 && Math.abs(dx) > Math.abs(dy)) {
        st.lockedAxis = "x";
        didSwipeDragRef.current = true;
        setIsDragging(true);
      } else if (Math.abs(dy) > 10) {
        st.lockedAxis = "y";
        return;
      } else {
        return;
      }
    }

    if (st.lockedAxis === "x") {
      st.lastDx = dx;
      setDragOffsetPx(dx);
    }
  };

  const endSwipe = () => {
    const st = swipeStateRef.current;
    if (!st.active) return;
    const offset = st.lastDx;
    const axis = st.lockedAxis;
    st.active = false;
    st.pointerId = null;
    st.lastDx = 0;
    st.lockedAxis = "none";
    setIsDragging(false);
    setDragOffsetPx(0);

    if (axis === "x") {
      if (offset <= -SWIPE_THRESHOLD_PX) {
        if (isLoop || activeIndex < count - 1) {
          goNext(true);
        } else {
          setTimerResetNonce((n) => n + 1);
        }
      } else if (offset >= SWIPE_THRESHOLD_PX) {
        if (isLoop || activeIndex > 0) {
          goPrev(true);
        } else {
          setTimerResetNonce((n) => n + 1);
        }
      } else {
        setTimerResetNonce((n) => n + 1);
      }
    }
  };

  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!isMulti || isClosing) return;
    if (e.pointerType === "mouse" && e.button !== 0) return;
    const target = e.target as HTMLElement | null;
    if (target?.closest("button, a")) return;
    beginSwipe(e.clientX, e.clientY, e.pointerId);
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      // Ignore capture errors on synthetic pointer events
    }
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const st = swipeStateRef.current;
    if (!st.active || (st.pointerId !== null && st.pointerId !== e.pointerId)) {
      return;
    }
    moveSwipe(e.clientX, e.clientY);
  };

  const handlePointerUpOrCancel = (e: React.PointerEvent<HTMLDivElement>) => {
    const st = swipeStateRef.current;
    if (!st.active || (st.pointerId !== null && st.pointerId !== e.pointerId)) {
      return;
    }
    try {
      if (e.currentTarget.hasPointerCapture?.(e.pointerId)) {
        e.currentTarget.releasePointerCapture(e.pointerId);
      }
    } catch {
      // Ignore
    }
    endSwipe();
  };

  const handleTouchStart = (e: React.TouchEvent<HTMLDivElement>) => {
    if (swipeStateRef.current.active) return;
    if (!e.touches || e.touches.length !== 1) return;
    const target = e.target as HTMLElement | null;
    if (target?.closest("button, a")) return;
    beginSwipe(e.touches[0].clientX, e.touches[0].clientY, null);
  };

  const handleTouchMove = (e: React.TouchEvent<HTMLDivElement>) => {
    if (
      !swipeStateRef.current.active ||
      swipeStateRef.current.pointerId !== null
    ) {
      return;
    }
    if (!e.touches || e.touches.length !== 1) return;
    moveSwipe(e.touches[0].clientX, e.touches[0].clientY);
  };

  const handleTouchEnd = () => {
    if (
      !swipeStateRef.current.active ||
      swipeStateRef.current.pointerId !== null
    ) {
      return;
    }
    endSwipe();
  };

  if (count === 0 || !currentAd) {
    return null;
  }

  const canGoPrev = isLoop || activeIndex > 0;
  const canGoNext = isLoop || activeIndex < count - 1;

  return (
    <section
      aria-label="Featured Advertisements"
      data-testid="login-ad-carousel"
      data-layout="inline-banner"
      data-playback-mode={playbackMode}
      data-active-index={activeIndex}
      data-active-ad-id={currentAd.id}
      data-active-media-type={currentAd.mediaType}
      data-total-slides={count}
      className={`w-full ${maxWidthClass} mx-auto mb-4 space-y-2.5 ${
        isClosing ? "lg-ad-slide-up" : "lg-ad-slide-down"
      }`}
    >
      {/* Flipkart-Style Large Full-Width Liquid Glass Promotional Media Box */}
      <div className="relative glass-card lg-holographic-rim rounded-[1.5rem] sm:rounded-[1.75rem] overflow-hidden border border-cyan-400/35 shadow-[0_18px_46px_-16px_rgba(11,22,48,0.28)]">
        {/* Compact Close (X) Button inside Advertisement Box */}
        <button
          type="button"
          onClick={triggerClose}
          aria-label="Close advertisement"
          data-testid="login-ad-close"
          className="absolute top-2.5 right-2.5 z-20 w-8 h-8 rounded-full bg-slate-950/60 hover:bg-rose-600/90 border border-white/30 text-white flex items-center justify-center backdrop-blur-md transition cursor-pointer shadow-md"
        >
          <X className="w-4 h-4" />
        </button>

        {/* Horizontal Sliding Viewport */}
        <div
          className={`relative overflow-hidden touch-pan-y select-none ${
            isMulti ? "cursor-grab active:cursor-grabbing" : ""
          }`}
          onPointerDown={handlePointerDown}
          onPointerMove={handlePointerMove}
          onPointerUp={handlePointerUpOrCancel}
          onPointerCancel={handlePointerUpOrCancel}
          onTouchStart={handleTouchStart}
          onTouchMove={handleTouchMove}
          onTouchEnd={handleTouchEnd}
          onTouchCancel={handleTouchEnd}
        >
          <div
            data-testid="login-ad-track"
            onTransitionEnd={handleTrackTransitionEnd}
            className="flex w-full will-change-transform"
            style={{
              transform: `translate3d(calc(-${trackIndex * 100}% + ${dragOffsetPx}px), 0, 0)`,
              transition:
                isDragging || instantJump
                  ? "none"
                  : `transform ${SLIDE_TRANSITION_MS}ms cubic-bezier(0.22, 1, 0.36, 1)`,
            }}
          >
            {trackSlides.map((ad, slidePos) => {
              const isClone =
                useClones &&
                (slidePos === 0 || slidePos === trackSlides.length - 1);
              const isCurrentSlide = isMulti
                ? !isClone && slidePos === trackIndex
                : slidePos === 0;

              const handleOptionalDestination = ad.destinationUrl
                ? () => {
                    if (didSwipeDragRef.current) return;
                    window.open(
                      ad.destinationUrl!,
                      "_blank",
                      "noopener,noreferrer"
                    );
                  }
                : undefined;

              return (
                <div
                  key={`${ad.id}-${slidePos}`}
                  aria-hidden={!isCurrentSlide}
                  className="w-full min-w-full shrink-0"
                >
                  <AdvertisementMediaFrame
                    mediaUrl={ad.mediaUrl || ad.imageUrl}
                    mediaType={ad.mediaType}
                    mimeType={ad.mimeType}
                    alt={ad.title}
                    variant="banner"
                    isActiveSlide={isCurrentSlide}
                    isPaused={isDragging || isClosing || isPageHidden}
                    videoMuted={videoMuted}
                    videoLoop={isLoop && count === 1}
                    onToggleMute={() => setVideoMuted((m) => !m)}
                    onVideoProgress={(ratio) => {
                      if (isCurrentSlide) setVideoProgressRatio(ratio);
                    }}
                    onVideoEnded={() => {
                      if (isCurrentSlide) {
                        advanceAfterSlideComplete();
                      }
                    }}
                    onVideoPlaybackFallback={() => {
                      setVideoFallbackAdIds((prev) =>
                        prev[ad.id] ? prev : { ...prev, [ad.id]: true }
                      );
                    }}
                    onMediaClick={handleOptionalDestination}
                    className="border-0 rounded-none"
                  />

                  {/* Clean Compact Caption Strip (Title & Description Only — No VIEW Button) */}
                  {(ad.title || ad.description) && (
                    <div className="px-4 py-2.5 min-h-[3rem] bg-white/65 dark:bg-[#071127]/75 backdrop-blur-md border-t border-white/25 flex flex-col justify-center">
                      {ad.title && (
                        <h3 className="text-xs sm:text-sm font-black tracking-tight text-slate-900 dark:text-white leading-snug line-clamp-1">
                          {ad.title}
                        </h3>
                      )}
                      {ad.description && (
                        <p className="text-[11px] text-slate-600 dark:text-slate-300/85 leading-snug mt-0.5 line-clamp-1">
                          {ad.description}
                        </p>
                      )}
                    </div>
                  )}
                </div>
              );
            })}
          </div>

          {/* Left / Right Navigation Arrows (Multi-Ad Only) */}
          {isMulti && (
            <>
              <div className="absolute left-2 sm:left-3 top-[102px] sm:top-[130px] md:top-[145px] -translate-y-1/2 z-10">
                <button
                  type="button"
                  disabled={!canGoPrev}
                  onClick={() => goPrev(true)}
                  aria-label="Previous advertisement"
                  data-testid="login-ad-prev"
                  className="w-8 h-8 rounded-full lg-circle-btn flex items-center justify-center text-slate-800 dark:text-white opacity-85 hover:opacity-100 cursor-pointer disabled:opacity-30 disabled:cursor-not-allowed"
                >
                  <ChevronLeft className="w-4 h-4" />
                </button>
              </div>
              <div className="absolute right-2 sm:right-3 top-[102px] sm:top-[130px] md:top-[145px] -translate-y-1/2 z-10">
                <button
                  type="button"
                  disabled={!canGoNext}
                  onClick={() => goNext(true)}
                  aria-label="Next advertisement"
                  data-testid="login-ad-next"
                  className="w-8 h-8 rounded-full lg-circle-btn flex items-center justify-center text-slate-800 dark:text-white opacity-85 hover:opacity-100 cursor-pointer disabled:opacity-30 disabled:cursor-not-allowed"
                >
                  <ChevronRight className="w-4 h-4" />
                </button>
              </div>
            </>
          )}
        </div>
      </div>

      {/* Flipkart-Style Sleek Pill Pagination Bar Below the Media Box */}
      {isMulti && (
        <div
          role="tablist"
          aria-label="Advertisement slides"
          className="flex items-center justify-center gap-1.5"
        >
          {ads.map((ad, idx) => {
            const isCurrent = idx === activeIndex;
            return (
              <button
                key={ad.id}
                type="button"
                role="tab"
                aria-selected={isCurrent}
                aria-label={`Advertisement ${idx + 1}: ${ad.title}`}
                data-testid={`login-ad-dot-${idx}`}
                onClick={() => goToIndex(idx)}
                className={`relative h-1.5 rounded-full overflow-hidden transition-all duration-300 cursor-pointer ${
                  isCurrent
                    ? "w-8 bg-slate-400/35 dark:bg-white/20"
                    : "w-2 bg-slate-400/50 dark:bg-white/25 hover:bg-cyan-400/70"
                }`}
              >
                {isCurrent &&
                  !isClosing &&
                  (currentIsVideo ? (
                    <span
                      className="absolute inset-y-0 left-0 bg-gradient-to-r from-blue-600 via-cyan-500 to-violet-500 rounded-full transition-[width] duration-150"
                      style={{
                        width: `${Math.round(videoProgressRatio * 100)}%`,
                      }}
                    />
                  ) : (
                    <span
                      key={`pill-${currentAd.id}-${activeIndex}-${playbackMode}-${timerResetNonce}`}
                      className="absolute inset-0 bg-gradient-to-r from-blue-600 via-cyan-500 to-violet-500 rounded-full lg-ad-timer-bar"
                      style={{
                        animationDuration: `${Math.max(
                          1,
                          currentAd.displayDurationSeconds || 2
                        )}s`,
                        animationPlayState:
                          isDragging || isPageHidden ? "paused" : "running",
                      }}
                    />
                  ))}
              </button>
            );
          })}
        </div>
      )}
    </section>
  );
}
