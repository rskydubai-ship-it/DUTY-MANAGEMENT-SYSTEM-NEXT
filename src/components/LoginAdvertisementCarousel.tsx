"use client";

import React, {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { createPortal } from "react-dom";
import { ChevronLeft, ChevronRight, Megaphone, X } from "lucide-react";
import AdvertisementMediaFrame from "@/components/AdvertisementMediaFrame";
import type {
  AdvertisementPlaybackMode,
  PublicAdvertisementItem,
} from "@/lib/advertisements";

interface LoginAdvertisementCarouselProps {
  ads: PublicAdvertisementItem[];
  playbackMode: AdvertisementPlaybackMode;
  onDismiss: () => void;
}

const SLIDE_TRANSITION_MS = 520;
const CLOSE_ANIMATION_MS = 320;
const SWIPE_THRESHOLD_PX = 40;

export default function LoginAdvertisementCarousel({
  ads,
  playbackMode,
  onDismiss,
}: LoginAdvertisementCarouselProps) {
  const count = ads.length;
  const isMulti = count > 1;
  const isLoop = playbackMode === "LOOP";
  const useClones = isMulti && isLoop;

  // In LOOP mode (multi-ad): [lastClone, ...ads, firstClone] for seamless infinite forward wrap.
  // In NO_LOOP mode: [...ads] without wrap-around so it plays once (1..N) then auto-closes.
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

  // Derive active logical index (0 .. count-1) cleanly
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

  // Lock background viewport scroll while full-screen overlay is displayed
  useEffect(() => {
    if (count === 0 || typeof document === "undefined") return;
    const prevHtmlOverflow = document.documentElement.style.overflow;
    const prevBodyOverflow = document.body.style.overflow;
    document.documentElement.style.overflow = "hidden";
    document.body.style.overflow = "hidden";
    return () => {
      document.documentElement.style.overflow = prevHtmlOverflow;
      document.body.style.overflow = prevBodyOverflow;
    };
  }, [count]);

  // Escape key closes full-screen overlay cleanly
  useEffect(() => {
    if (count === 0) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        triggerClose();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [count, triggerClose]);

  // Re-normalize track position if count or loop mode changes
  useEffect(() => {
    const id = setTimeout(() => {
      setInstantJump(true);
      setTrackIndex(useClones ? 1 : 0);
      setDragOffsetPx(0);
      rafRef.current = requestAnimationFrame(() => {
        setInstantJump(false);
      });
    }, 0);
    return () => clearTimeout(id);
  }, [count, useClones]);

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

  // Seamless 0ms snap from leading/trailing clone back to real slide index (LOOP mode only)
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

  // Fallback snap timer if transitionend doesn't fire (reduced motion / background tab)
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
      if (!useClones) {
        // NO_LOOP: never wrap back to first ad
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
      setInstantJump(false);
      setTrackIndex(useClones ? clamped + 1 : clamped);
      setTimerResetNonce((n) => n + 1);
    },
    [count, isMulti, isClosing, useClones]
  );

  // Per-advertisement independent display duration timer:
  //   - LOOP:    multi-ad repeats 1 -> 2 -> ... -> N -> 1 continuously until user closes;
  //              single-ad stays open until user closes.
  //   - NO_LOOP: plays 1 -> 2 -> ... -> N once, then auto-closes after final ad finishes.
  useEffect(() => {
    if (!currentAd || isDragging || isClosing || isPageHidden) {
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
      if (isLoop) {
        goNext(false);
      } else if (activeIndex < count - 1) {
        goNext(false);
      } else {
        // NO_LOOP final slide completed -> auto-close full-screen overlay cleanly
        triggerClose();
      }
    }, delayMs);

    return () => {
      if (slideTimerRef.current !== null) {
        clearTimeout(slideTimerRef.current);
        slideTimerRef.current = null;
      }
    };
  }, [
    isLoop,
    isMulti,
    count,
    currentAd,
    activeIndex,
    isDragging,
    isClosing,
    isPageHidden,
    timerResetNonce,
    goNext,
    triggerClose,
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

  // Unified smooth swipe handlers (Android WebView touch, mobile browsers, desktop pointer drag)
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

  // TouchEvent fallback for older Android WebViews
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

  if (count === 0 || !currentAd || typeof document === "undefined") {
    return null;
  }

  const showProgressBar = !isClosing && (isMulti || !isLoop);
  const canGoPrev = isLoop || activeIndex > 0;
  const canGoNext = isLoop || activeIndex < count - 1;

  return createPortal(
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Featured Advertisements"
      data-testid="login-ad-carousel"
      data-fullscreen="true"
      data-playback-mode={playbackMode}
      data-active-index={activeIndex}
      data-active-ad-id={currentAd.id}
      data-total-slides={count}
      className={`fixed inset-0 z-[220] w-screen h-[100dvh] min-h-[100dvh] overflow-hidden flex flex-col dms-ambient-bg ${
        isClosing ? "lg-ad-slide-up" : "lg-ad-slide-down"
      }`}
    >
      {/* Top Animated Per-Slide Progress Bar */}
      {showProgressBar && (
        <div className="w-full h-1.5 bg-slate-900/12 dark:bg-white/12 overflow-hidden shrink-0">
          <div
            key={`timer-${currentAd.id}-${activeIndex}-${playbackMode}-${timerResetNonce}`}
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

      {/* Full-Screen Top Header Bar with Clearly Visible Close (X) Button */}
      <div className="shrink-0 px-4 sm:px-6 pt-3 sm:pt-4 pb-2 safe-top flex items-center justify-between gap-3">
        <div className="flex items-center gap-2 min-w-0">
          <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-[11px] font-black uppercase tracking-wider glass-card border border-cyan-400/40 text-blue-800 dark:text-cyan-200 shrink-0">
            <Megaphone className="w-3.5 h-3.5 text-cyan-500" />
            <span>Featured</span>
          </span>
          {isMulti && (
            <span
              data-testid="login-ad-counter"
              className="px-2.5 py-1 rounded-full glass-card text-[11px] font-mono font-extrabold text-slate-700 dark:text-slate-200"
            >
              {activeIndex + 1} / {count}
            </span>
          )}
        </div>

        <button
          type="button"
          onClick={triggerClose}
          aria-label="Close advertisement"
          data-testid="login-ad-close"
          className="w-10 h-10 rounded-full lg-circle-btn flex items-center justify-center text-slate-800 dark:text-white hover:text-rose-500 dark:hover:text-rose-300 cursor-pointer shrink-0 shadow-lg"
        >
          <X className="w-5 h-5" />
        </button>
      </div>

      {/* Full-Screen Horizontal Sliding Carousel Viewport */}
      <div
        className={`relative flex-1 min-h-0 w-full overflow-hidden touch-pan-y select-none ${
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
          className="flex h-full w-full will-change-transform"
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
                aria-hidden={isClone || (isMulti && slidePos !== trackIndex)}
                className="w-full min-w-full h-full shrink-0 px-3 sm:px-10 py-1 sm:py-3 flex flex-col items-center justify-center gap-3"
              >
                {/* Large Centered Responsive Universal Advertisement Frame */}
                <div className="w-full max-w-5xl flex-1 min-h-0">
                  <AdvertisementMediaFrame
                    imageUrl={ad.imageUrl}
                    alt={ad.title}
                    variant="fullscreen"
                    onMediaClick={handleOptionalDestination}
                    className="shadow-[0_24px_60px_-16px_rgba(6,13,31,0.42)]"
                  />
                </div>

                {/* Title & Description Only (No VIEW Button) */}
                {(ad.title || ad.description) && (
                  <div className="shrink-0 w-full max-w-2xl min-h-[3.25rem] text-center px-3 py-1">
                    {ad.title && (
                      <h2 className="text-base sm:text-xl font-black tracking-tight text-slate-900 dark:text-white leading-snug line-clamp-1">
                        {ad.title}
                      </h2>
                    )}
                    {ad.description && (
                      <p className="text-xs sm:text-sm text-slate-600 dark:text-slate-300/90 leading-snug mt-0.5 line-clamp-2">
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
            <div className="absolute left-2.5 sm:left-5 top-1/2 -translate-y-1/2 z-10">
              <button
                type="button"
                disabled={!canGoPrev}
                onClick={() => goPrev(true)}
                aria-label="Previous advertisement"
                data-testid="login-ad-prev"
                className="w-10 h-10 rounded-full lg-circle-btn flex items-center justify-center text-slate-800 dark:text-white opacity-90 hover:opacity-100 cursor-pointer disabled:opacity-30 disabled:cursor-not-allowed"
              >
                <ChevronLeft className="w-5 h-5" />
              </button>
            </div>
            <div className="absolute right-2.5 sm:right-5 top-1/2 -translate-y-1/2 z-10">
              <button
                type="button"
                disabled={!canGoNext}
                onClick={() => goNext(true)}
                aria-label="Next advertisement"
                data-testid="login-ad-next"
                className="w-10 h-10 rounded-full lg-circle-btn flex items-center justify-center text-slate-800 dark:text-white opacity-90 hover:opacity-100 cursor-pointer disabled:opacity-30 disabled:cursor-not-allowed"
              >
                <ChevronRight className="w-5 h-5" />
              </button>
            </div>
          </>
        )}
      </div>

      {/* Bottom Navigation Dots Strip (Multi-Ad Only) */}
      {isMulti && (
        <div
          role="tablist"
          aria-label="Advertisement slides"
          className="shrink-0 px-4 pt-1 pb-4 sm:pb-5 safe-bottom flex items-center justify-center gap-2"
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
                className={`h-2.5 rounded-full transition-all duration-300 cursor-pointer ${
                  isCurrent
                    ? "w-7 bg-gradient-to-r from-blue-500 via-cyan-400 to-violet-500 shadow-[0_0_12px_rgba(6,182,212,0.7)]"
                    : "w-2.5 bg-slate-400/55 dark:bg-white/28 hover:bg-cyan-400/75"
                }`}
              />
            );
          })}
        </div>
      )}
    </div>,
    document.body
  );
}
