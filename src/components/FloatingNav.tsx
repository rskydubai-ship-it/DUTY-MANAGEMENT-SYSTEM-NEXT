"use client";

import React from "react";
import {
  LayoutDashboard,
  Fingerprint,
  UserPlus,
  ShieldCheck,
  User,
} from "lucide-react";

export type ScreenType =
  | "LANDING"
  | "PUNCH"
  | "EMPLOYEE_LOGIN"
  | "ADMIN_LOGIN"
  | "REGISTER"
  | "EMPLOYEE_PORTAL"
  | "ADMIN_CONSOLE";

interface FloatingNavProps {
  role: "ADMIN" | "EMPLOYEE";
  activeScreen: ScreenType;
  onNavigate: (screen: ScreenType) => void;
  pendingApprovals?: number;
}

export default function FloatingNav({
  role,
  activeScreen,
  onNavigate,
  pendingApprovals = 0,
}: FloatingNavProps) {
  // Admin Bottom Navigation strictly provides:
  // 1. DASHBOARD (opens administrator's personal employee dashboard)
  // 2. DUTY PUNCH
  // 3. REGISTER
  // Plus a clean pill shortcut back to Admin Console so management controls remain one tap away.
  const items =
    role === "ADMIN"
      ? [
          {
            id: "EMPLOYEE_PORTAL" as ScreenType,
            label: "DASHBOARD",
            icon: LayoutDashboard,
            badge: 0,
          },
          {
            id: "PUNCH" as ScreenType,
            label: "DUTY PUNCH",
            icon: Fingerprint,
            badge: 0,
          },
          {
            id: "REGISTER" as ScreenType,
            label: "REGISTER",
            icon: UserPlus,
            badge: 0,
          },
          {
            id: "ADMIN_CONSOLE" as ScreenType,
            label: "ADMIN",
            icon: ShieldCheck,
            badge: pendingApprovals,
          },
        ]
      : [
          {
            id: "EMPLOYEE_PORTAL" as ScreenType,
            label: "DASHBOARD",
            icon: User,
            badge: 0,
          },
          {
            id: "PUNCH" as ScreenType,
            label: "DUTY PUNCH",
            icon: Fingerprint,
            badge: 0,
          },
        ];

  return (
    <div className="fixed bottom-0 inset-x-0 z-50 pointer-events-none safe-bottom px-3 sm:px-6 flex justify-center">
      <nav
        aria-label="Floating Bottom Navigation"
        className="pointer-events-auto floating-dock rounded-full px-2 py-1.5 flex items-center gap-1 max-w-md w-full justify-around"
      >
        {items.map((item) => {
          const Icon = item.icon;
          const active = activeScreen === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => onNavigate(item.id)}
              className={`relative flex-1 min-h-[44px] px-2.5 py-1.5 rounded-full flex flex-col items-center justify-center gap-0.5 transition-all cursor-pointer touch-manipulation ${
                active
                  ? "bg-gradient-to-r from-sky-500 to-indigo-600 text-white shadow-md"
                  : "text-slate-600 dark:text-slate-300 hover:bg-slate-200/60 dark:hover:bg-slate-800/70"
              }`}
            >
              <Icon className="w-4 h-4 shrink-0" />
              <span className="text-[10px] font-bold tracking-wide leading-none whitespace-nowrap">
                {item.label}
              </span>
              {item.badge > 0 && (
                <span className="absolute -top-0.5 right-2 min-w-[16px] h-4 px-1 rounded-full bg-amber-500 text-slate-950 text-[9px] font-extrabold flex items-center justify-center shadow">
                  {item.badge > 99 ? "99+" : item.badge}
                </span>
              )}
            </button>
          );
        })}
      </nav>
    </div>
  );
}
