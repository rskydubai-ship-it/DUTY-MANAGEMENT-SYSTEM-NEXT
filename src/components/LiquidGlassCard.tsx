"use client";

import React, { useRef, useState } from "react";

interface LiquidGlassCardProps extends React.HTMLAttributes<HTMLDivElement> {
  interactive?: boolean;
  holographic?: boolean;
  tilt?: boolean;
  children: React.ReactNode;
}

/**
 * Reusable 3D Liquid Glass surface with optional pointer-driven 3D tilt and
 * specular light tracking. Automatically degrades cleanly on touch devices and
 * honors `prefers-reduced-motion: reduce`.
 */
export default function LiquidGlassCard({
  interactive = false,
  holographic = true,
  tilt = false,
  className = "",
  style,
  children,
  onMouseMove,
  onMouseLeave,
  ...rest
}: LiquidGlassCardProps) {
  const ref = useRef<HTMLDivElement | null>(null);
  const [tiltTransform, setTiltTransform] = useState<string>("");

  const handleMove = (e: React.MouseEvent<HTMLDivElement>) => {
    onMouseMove?.(e);
    if (!tilt || !ref.current) return;
    if (
      typeof window !== "undefined" &&
      (window.matchMedia("(prefers-reduced-motion: reduce)").matches ||
        window.matchMedia("(hover: none)").matches)
    ) {
      return;
    }
    const rect = ref.current.getBoundingClientRect();
    const px = (e.clientX - rect.left) / rect.width;
    const py = (e.clientY - rect.top) / rect.height;
    ref.current.style.setProperty("--mx", `${(px * 100).toFixed(1)}%`);
    ref.current.style.setProperty("--my", `${(py * 100).toFixed(1)}%`);
    const rx = (0.5 - py) * 6; // subtle max +/- 3deg tilt
    const ry = (px - 0.5) * 6;
    setTiltTransform(
      `perspective(950px) rotateX(${rx.toFixed(2)}deg) rotateY(${ry.toFixed(2)}deg) translateY(-2px)`
    );
  };

  const handleLeave = (e: React.MouseEvent<HTMLDivElement>) => {
    onMouseLeave?.(e);
    if (tilt) setTiltTransform("");
  };

  return (
    <div
      ref={ref}
      onMouseMove={handleMove}
      onMouseLeave={handleLeave}
      style={{
        ...style,
        ...(tiltTransform ? { transform: tiltTransform } : {}),
      }}
      className={[
        "glass-card",
        holographic ? "lg-holographic-rim" : "",
        interactive ? "lg-card-interactive" : "",
        className,
      ]
        .filter(Boolean)
        .join(" ")}
      {...rest}
    >
      {children}
    </div>
  );
}
