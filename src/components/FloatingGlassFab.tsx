"use client";

import React, { useState } from "react";
import {
  Sparkles,
  X,
  Fingerprint,
  Sun,
  Moon,
  Home,
  ShieldCheck,
  LayoutDashboard,
  UserPlus,
  LogOut,
  Share2,
} from "lucide-react";
import type { ScreenType } from "./FloatingNav";

interface FloatingGlassFabProps {
  activeScreen: ScreenType;
  role: "ADMIN" | "EMPLOYEE" | null;
  darkMode: boolean;
  hasBottomNav: boolean;
  onToggleTheme: () => void;
  onNavigate: (screen: ScreenType) => void;
  onShareApp: () => void;
  onLogout: () => void;
}

/**
 * Transparent Expandable 3D Liquid Glass Floating Action Button (FAB)
 * Pure UI quick-action launcher wired strictly to existing navigation & theme handlers.
 */
export default function FloatingGlassFab({
  activeScreen,
  role,
  darkMode,
  hasBottomNav,
  onToggleTheme,
  onNavigate,
  onShareApp,
  onLogout,
}: FloatingGlassFabProps) {
  const [open, setOpen] = useState(false);

  const actions: Array<{
    id: string;
    label: string;
    icon: React.ElementType;
    glow: string;
    onClick: () => void;
  }> = [
    ...(activeScreen !== "PUNCH"
      ? [
          {
            id: "punch",
            label: "Quick Duty Punch",
            icon: Fingerprint,
            glow: "text-cyan-400",
            onClick: () => onNavigate("PUNCH"),
          },
        ]
      : []),
    ...(role === "ADMIN" && activeScreen !== "ADMIN_CONSOLE"
      ? [
          {
            id: "admin",
            label: "Admin Console",
            icon: ShieldCheck,
            glow: "text-violet-400",
            onClick: () => onNavigate("ADMIN_CONSOLE"),
          },
        ]
      : []),
    ...(role && activeScreen !== "EMPLOYEE_PORTAL"
      ? [
          {
            id: "dashboard",
            label: "My Dashboard",
            icon: LayoutDashboard,
            glow: "text-sky-400",
            onClick: () => onNavigate("EMPLOYEE_PORTAL"),
          },
        ]
      : []),
    ...(!role && activeScreen !== "REGISTER"
      ? [
          {
            id: "register",
            label: "Employee Register",
            icon: UserPlus,
            glow: "text-teal-400",
            onClick: () => onNavigate("REGISTER"),
          },
        ]
      : []),
    ...(activeScreen !== "LANDING"
      ? [
          {
            id: "home",
            label: "Home Screen",
            icon: Home,
            glow: "text-blue-400",
            onClick: () => onNavigate("LANDING"),
          },
        ]
      : []),
    {
      id: "share-app",
      label: "Share This App",
      icon: Share2,
      glow: "text-cyan-400",
      onClick: onShareApp,
    },
    {
      id: "theme",
      label: darkMode ? "Crystal Light Mode" : "Midnight Dark Mode",
      icon: darkMode ? Sun : Moon,
      glow: darkMode ? "text-amber-300" : "text-indigo-500",
      onClick: onToggleTheme,
    },
    ...(role
      ? [
          {
            id: "logout",
            label: "Sign Out",
            icon: LogOut,
            glow: "text-rose-400",
            onClick: onLogout,
          },
        ]
      : []),
  ];

  return (
    <>
      {open && (
        <div
          onClick={() => setOpen(false)}
          aria-hidden="true"
          className="fixed inset-0 z-40 bg-slate-950/25 backdrop-blur-[2px]"
        />
      )}

      <div
        className={`fixed right-4 sm:right-6 z-50 flex flex-col items-end gap-2.5 ${
          hasBottomNav ? "bottom-22 sm:bottom-24" : "bottom-5 sm:bottom-7"
        }`}
      >
        {open && (
          <div
            role="menu"
            aria-label="Quick Floating Actions"
            className="lg-fab-menu-enter glass-card lg-holographic-rim rounded-3xl p-2 min-w-[205px] space-y-1"
          >
            {actions.map((item) => {
              const Icon = item.icon;
              return (
                <button
                  key={item.id}
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    setOpen(false);
                    item.onClick();
                  }}
                  className="w-full px-3 py-2.5 rounded-2xl flex items-center gap-3 text-left text-xs font-bold text-slate-800 dark:text-slate-100 hover:bg-white/55 dark:hover:bg-white/10 transition cursor-pointer"
                >
                  <span className="w-8 h-8 rounded-full lg-circle-btn flex items-center justify-center shrink-0">
                    <Icon className={`w-4 h-4 ${item.glow}`} />
                  </span>
                  <span className="truncate">{item.label}</span>
                </button>
              );
            })}
          </div>
        )}

        <button
          type="button"
          onClick={() => setOpen((v) => !v)}
          aria-expanded={open}
          aria-label={open ? "Close quick actions menu" : "Open quick actions menu"}
          className={`w-13 h-13 sm:w-14 sm:h-14 lg-circle-btn flex items-center justify-center cursor-pointer shadow-2xl ${
            open
              ? "ring-2 ring-cyan-400/70 bg-gradient-to-br from-blue-600/80 via-violet-600/80 to-cyan-500/80 text-white"
              : "text-blue-600 dark:text-cyan-300"
          }`}
        >
          <span
            className={`transition-transform duration-300 ${
              open ? "rotate-90" : "rotate-0"
            }`}
          >
            {open ? (
              <X className="w-5 h-5" />
            ) : (
              <Sparkles className="w-5 h-5 lg-icon-glow" />
            )}
          </span>
        </button>
      </div>
    </>
  );
}
