"use client";

import React, {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import {
  ChevronLeft,
  ChevronRight,
  ExternalLink,
  Megaphone,
  X,
} from "lucide-react";
import LiquidGlassCard from "@/components/LiquidGlassCard";
import type { PublicAdvertisementItem } from "@/lib/advertisements";

interface LoginAdvertisementCarouselProps {
  ads: PublicAdvertisementItem[];
  onDismiss: () => void;
  maxWidthClass?: string;
}

const SLIDE_TRANSITION_MS = 520;
const CLOSE_ANIMATION_MS = 320;
const SWIPE_THRESHOLD_PX = 40;

export default function LoginAdvertisementCarousel({
  ads,
  onDismiss,
  maxWidthClass = "max-w-md",
}: LoginAdvertisementCarouselProps) {
  const count = ads.length;
  const isMulti = count > 1;

  // For multi-ad endless horizontal loop: [lastClone, ...ads, firstClone]
  // Index 1 corresponds to ads[0]; index count corresponds to ads[count - 1].
  const trackSlides = useMemo(() => {
    if (count === 0) return [];
    if (count === 1) return [ads[0]];
    return [ads[count - 1], ...ads, ads[0]];
  }, [ads, count]);

  const [trackIndex, setTrackIndex] = useState<number>(() => (isMulti ? 1 : 0));
  const [instantJump, setInstantJump] = useState<boolean>(false);
  const [dragOffsetPx, setDragOffsetPx] = useState<number>(0);
  const [isDragging, setIsDragging] = useState<boolean>(false);
  const [isClosing, setIsClosing] = useState<boolean>(false);
  const [isPageHidden, setIsPageHidden] = useState<boolean>(false);
  const [timerResetNonce, setTimerResetNonce] = useState<number>(0);
  const [failedImages, setFailedImages] = useState<Record<number, boolean>>({});

  const slideTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const snapTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const closeTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const rafRef = useRef<number | null>(null);
  const touchStateRef = useRef<{
    startX: number;
    startY: number;
    lockedAxis: "none" | "x" | "y";
    active: boolean;
  }>({ startX: 0, startY: 0, lockedAxis: "none", active: false });

  // Derive active logical index (0 .. count-1) cleanly even during clone transition
  const activeIndex = useMemo(() => {
    if (count <= 1) return 0;
    if (trackIndex <= 0) return count - 1;
    if (trackIndex >= count + 1) return 0;
    return trackIndex - 1;
  }, [count, trackIndex]);

  const currentAd = ads[activeIndex] || ads[0] || null;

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

  // Re-normalize track position if the number of active ads changes dynamically
  useEffect(() => {
    const id = setTimeout(() => {
      setInstantJump(true);
      setTrackIndex(count > 1 ? 1 : 0);
      setDragOffsetPx(0);
      rafRef.current = requestAnimationFrame(() => {
        setInstantJump(false);
      });
    }, 0);
    return () => clearTimeout(id);
  }, [count]);

  // Pause carousel safely when browser tab / Android WebView is backgrounded
  useEffect(() => {
    const handleVisibility = () => {
      setIsPageHidden(document.hidden);
    };
    document.addEventListener("visibilitychange", handleVisibility);
    return () => {
      document.removeEventListener("visibilitychange", handleVisibility);
    };
  }, []);

  // Cleanup all timers & animation frames on unmount
  useEffect(() => {
    return () => {
      clearTimers();
      if (closeTimerRef.current !== null) {
        clearTimeout(closeTimerRef.current);
        closeTimerRef.current = null;
      }
    };
  }, [clearTimers]);

  // Seamless snap from leading/trailing clone back to real slide index (0ms, invisible)
  const completeBoundarySnap = useCallback(
    (idx: number) => {
      if (!isMulti) return;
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
    [count, isMulti]
  );

  // Fallback snap timer in case transitionend doesn't fire (e.g. reduced motion)
  useEffect(() => {
    if (!isMulti) return;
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
  }, [trackIndex, count, isMulti, completeBoundarySnap]);

  const goNext = useCallback(
    (manual = false) => {
      if (!isMulti || isClosing) return;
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
    [count, isMulti, isClosing]
  );

  const goPrev = useCallback(
    (manual = false) => {
      if (!isMulti || isClosing) return;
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
    [count, isMulti, isClosing]
  );

  const goToIndex = useCallback(
    (targetLogicalIdx: number) => {
      if (!isMulti || isClosing) return;
      const clamped = Math.max(0, Math.min(count - 1, targetLogicalIdx));
      setInstantJump(false);
      setTrackIndex(clamped + 1);
      setTimerResetNonce((n) => n + 1);
    },
    [count, isMulti, isClosing]
  );

  // Per-advertisement independent display duration timer (resets on slide change or manual nav)
  useEffect(() => {
    if (!isMulti || !currentAd || isDragging || isClosing || isPageHidden) {
      return;
    }

    const durationSeconds = Math.max(1, currentAd.displayDurationSeconds || 2);
    const delayMs = durationSeconds * 1000;

    if (slideTimerRef.current !== null) {
      clearTimeout(slideTimerRef.current);
    }

    slideTimerRef.current = setTimeout(() => {
      slideTimerRef.current = null;
      goNext(false);
    }, delayMs);

    return () => {
      if (slideTimerRef.current !== null) {
        clearTimeout(slideTimerRef.current);
        slideTimerRef.current = null;
      }
    };
  }, [
    isMulti,
    currentAd,
    activeIndex,
    isDragging,
    isClosing,
    isPageHidden,
    timerResetNonce,
    goNext,
  ]);

  const handleTrackTransitionEnd = (
    e: React.TransitionEvent<HTMLDivElement>
  ) => {
    if (e.target !== e.currentTarget || e.propertyName !== "transform") return;
    if (trackIndex === 0 || trackIndex === count + 1) {
      if (snapTimerRef.current !== null) {
        clearTimeout(snapTimerRef.current);
        snapTimerRef.current = null;
      }
      completeBoundarySnap(trackIndex);
    }
  };

  // Smooth mobile touch swipe handlers (vertical scroll never blocked)
  const handleTouchStart = (e: React.TouchEvent<HTMLDivElement>) => {
    if (!isMulti || isClosing || e.touches.length !== 1) return;
    const t = e.touches[0];
    touchStateRef.current = {
      startX: t.clientX,
      startY: t.clientY,
      lockedAxis: "none",
      active: true,
    };
  };

  const handleTouchMove = (e: React.TouchEvent<HTMLDivElement>) => {
    const st = touchStateRef.current;
    if (!st.active || !isMulti || e.touches.length !== 1) return;
    const t = e.touches[0];
    const dx = t.clientX - st.startX;
    const dy = t.clientY - st.startY;

    if (st.lockedAxis === "none") {
      if (Math.abs(dx) > 10 && Math.abs(dx) > Math.abs(dy)) {
        st.lockedAxis = "x";
        setIsDragging(true);
      } else if (Math.abs(dy) > 10) {
        st.lockedAxis = "y";
        return;
      } else {
        return;
      }
    }

    if (st.lockedAxis === "x") {
      setDragOffsetPx(dx);
    }
  };

  const finishTouch = () => {
    const st = touchStateRef.current;
    if (!st.active) return;
    st.active = false;
    const offset = dragOffsetPx;
    setIsDragging(false);
    setDragOffsetPx(0);

    if (st.lockedAxis === "x") {
      if (offset <= -SWIPE_THRESHOLD_PX) {
        goNext(true);
      } else if (offset >= SWIPE_THRESHOLD_PX) {
        goPrev(true);
      } else {
        // Minor swipe canceled -> reset current ad timer cleanly
        setTimerResetNonce((n) => n + 1);
      }
    }
    st.lockedAxis = "none";
  };

  const handleDismissClick = () => {
    if (isClosing) return;
    clearTimers();
    setIsClosing(true);
    closeTimerRef.current = setTimeout(() => {
      closeTimerRef.current = null;
      onDismiss();
    }, CLOSE_ANIMATION_MS);
  };

  if (count === 0 || !currentAd) {
    return null;
  }

  return (
    <section
      aria-label="Featured Announcements"
      data-testid="login-ad-carousel"
      data-active-index={activeIndex}
      data-active-ad-id={currentAd.id}
      data-total-slides={count}
      className={`w-full ${maxWidthClass} mx-auto mb-4 ${
        isClosing ? "lg-ad-slide-up" : "lg-ad-slide-down"
      }`}
    >
      <LiquidGlassCard
        holographic
        className="rounded-[1.75rem] overflow-hidden border border-cyan-400/35"
      >
        {/* Top Animated Slide Timer Bar (Multi-Ad Only) */}
        {isMulti && !isClosing && (
          <div className="w-full h-1 bg-slate-900/10 dark:bg-white/10 overflow-hidden">
            <div
              key={`timer-${currentAd.id}-${activeIndex}-${timerResetNonce}`}
              className="h-full w-full bg-gradient-to-r from-blue-500 via-cyan-400 to-violet-500 lg-ad-timer-bar"
              style={{
                animationDuration: `${Math.max(
                  1,
                  currentAd.displayDurationSeconds || 2
                )}s`,
                animationPlayState:
                  isDragging || isPageHidden ? "paused" : "running",
              }}
            />
          </div>
        )}

        {/* Compact Header Strip with Close (X) Button */}
        <div className="px-4 pt-3 pb-2 flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0">
            <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[10px] font-black uppercase tracking-wider bg-gradient-to-r from-blue-600/20 via-violet-500/20 to-cyan-500/20 border border-cyan-400/35 text-blue-800 dark:text-cyan-200 shrink-0">
              <Megaphone className="w-3 h-3 text-cyan-500" />
              <span>Featured</span>
            </span>
            {isMulti && (
              <span
                data-testid="login-ad-counter"
                className="text-[10px] font-mono font-bold text-slate-500 dark:text-slate-300/80"
              >
                {activeIndex + 1} / {count}
              </span>
            )}
          </div>

          <button
            type="button"
            onClick={handleDismissClick}
            aria-label="Close advertisement popup"
            data-testid="login-ad-close"
            className="w-7 h-7 rounded-full lg-circle-btn flex items-center justify-center text-slate-600 dark:text-slate-200 hover:text-rose-500 dark:hover:text-rose-300 cursor-pointer shrink-0"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>

        {/* Horizontal Sliding Viewport */}
        <div
          className="relative overflow-hidden touch-pan-y"
          onTouchStart={handleTouchStart}
          onTouchMove={handleTouchMove}
          onTouchEnd={finishTouch}
          onTouchCancel={finishTouch}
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
                isMulti && (slidePos === 0 || slidePos === trackSlides.length - 1);
              const imgFailed = Boolean(failedImages[ad.id]);

              return (
                <div
                  key={`${ad.id}-${slidePos}`}
                  aria-hidden={isClone || (isMulti && slidePos !== trackIndex)}
                  className="w-full min-w-full shrink-0 px-4 pb-3 space-y-2.5"
                >
                  {/* Aspect-Ratio-Preserving Image Frame (No Cropping / No Layout Shift) */}
                  <div className="relative w-full h-36 sm:h-44 rounded-2xl overflow-hidden bg-slate-950/10 dark:bg-slate-950/40 border border-white/25 flex items-center justify-center p-1.5">
                    {!imgFailed && ad.imageUrl ? (
                      /* eslint-disable-next-line @next/next/no-img-element */
                      <img
                        src={ad.imageUrl}
                        alt={ad.title}
                        draggable={false}
                        loading="eager"
                        decoding="async"
                        onError={() =>
                          setFailedImages((prev) => ({
                            ...prev,
                            [ad.id]: true,
                          }))
                        }
                        className="max-w-full max-h-full w-auto h-auto object-contain rounded-xl select-none pointer-events-none"
                      />
                    ) : (
                      <div className="flex flex-col items-center justify-center gap-1.5 text-slate-500 dark:text-slate-300/80 p-3 text-center">
                        <Megaphone className="w-7 h-7 text-cyan-400/80" />
                        <span className="text-xs font-extrabold">{ad.title}</span>
                      </div>
                    )}
                  </div>

                  {/* Advertisement Copy & Optional Link */}
                  <div className="flex items-start justify-between gap-2.5">
                    <div className="min-w-0 flex-1">
                      <h3 className="text-sm font-black tracking-tight text-slate-900 dark:text-white leading-snug line-clamp-1">
                        {ad.title}
                      </h3>
                      {ad.description && (
                        <p className="text-[11px] sm:text-xs text-slate-600 dark:text-slate-300/85 leading-snug mt-0.5 line-clamp-2">
                          {ad.description}
                        </p>
                      )}
                    </div>

                    {ad.destinationUrl && (
                      <a
                        href={ad.destinationUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="px-3 py-1.5 rounded-xl lg-btn lg-btn-electric text-[11px] font-extrabold inline-flex items-center gap-1 shrink-0 cursor-pointer"
                      >
                        <span>View</span>
                        <ExternalLink className="w-3 h-3" />
                      </a>
                    )}
                  </div>
                </div>
              );
            })}
          </div>

          {/* Left / Right Manual Navigation Arrows (Multi-Ad Only) */}
          {isMulti && (
            <>
              <button
                type="button"
                onClick={() => goPrev(true)}
                aria-label="Previous advertisement"
                data-testid="login-ad-prev"
                className="absolute left-2 top-[4.25rem] sm:top-[5.25rem] -translate-y-1/2 w-8 h-8 rounded-full lg-circle-btn flex items-center justify-center text-slate-700 dark:text-white opacity-85 hover:opacity-100 cursor-pointer z-10"
              >
                <ChevronLeft className="w-4 h-4" />
              </button>
              <button
                type="button"
                onClick={() => goNext(true)}
                aria-label="Next advertisement"
                data-testid="login-ad-next"
                className="absolute right-2 top-[4.25rem] sm:top-[5.25rem] -translate-y-1/2 w-8 h-8 rounded-full lg-circle-btn flex items-center justify-center text-slate-700 dark:text-white opacity-85 hover:opacity-100 cursor-pointer z-10"
              >
                <ChevronRight className="w-4 h-4" />
              </button>
            </>
          )}
        </div>

        {/* Navigation Dots Indicator (Multi-Ad Only) */}
        {isMulti && (
          <div
            role="tablist"
            aria-label="Advertisement slides"
            className="px-4 pb-3 pt-0.5 flex items-center justify-center gap-1.5"
          >
            {ads.map((ad, idx) => {
              const isCurrent = idx === activeIndex;
              return (
                <button
                  key={ad.id}
                  type="button"
                  role="tab"
                  aria-selected={isCurrent}
                  aria-label={`View advertisement ${idx + 1}: ${ad.title}`}
                  data-testid={`login-ad-dot-${idx}`}
                  onClick={() => goToIndex(idx)}
                  className={`h-2 rounded-full transition-all duration-300 cursor-pointer ${
                    isCurrent
                      ? "w-6 bg-gradient-to-r from-blue-500 via-cyan-400 to-violet-500 shadow-[0_0_10px_rgba(6,182,212,0.65)]"
                      : "w-2 bg-slate-400/50 dark:bg-white/25 hover:bg-cyan-400/70"
                  }`}
                />
              );
            })}
          </div>
        )}
      </LiquidGlassCard>
    </section>
  );
}
