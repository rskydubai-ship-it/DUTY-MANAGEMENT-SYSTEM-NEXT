"use client";

import React, { memo } from "react";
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
  | "SALARY_SLIP"
  | "ADMIN_CONSOLE";

interface FloatingNavProps {
  role: "ADMIN" | "EMPLOYEE";
  activeScreen: ScreenType;
  onNavigate: (screen: ScreenType) => void;
  pendingApprovals?: number;
}

function FloatingNav({
  role,
  activeScreen,
  onNavigate,
  pendingApprovals = 0,
}: FloatingNavProps) {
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
        className="pointer-events-auto floating-dock lg-holographic-rim rounded-full px-2 py-1.5 flex items-center gap-1 max-w-md w-full justify-around"
      >
        {items.map((item) => {
          const Icon = item.icon;
          const active =
            activeScreen === item.id ||
            (activeScreen === "SALARY_SLIP" && item.id === "EMPLOYEE_PORTAL");
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => onNavigate(item.id)}
              className={`relative flex-1 min-h-[46px] px-2.5 py-1.5 rounded-full flex flex-col items-center justify-center gap-0.5 transition-all duration-200 cursor-pointer touch-manipulation ${
                active
                  ? "lg-btn lg-btn-electric text-white shadow-lg"
                  : "text-slate-700 dark:text-slate-300 hover:bg-white/45 dark:hover:bg-white/10"
              }`}
            >
              <Icon
                className={`w-4 h-4 shrink-0 ${active ? "lg-icon-glow" : ""}`}
              />
              <span className="text-[10px] font-extrabold tracking-wide leading-none whitespace-nowrap">
                {item.label}
              </span>
              {item.badge > 0 && (
                <span className="absolute -top-0.5 right-2 min-w-[17px] h-[17px] px-1 rounded-full bg-gradient-to-r from-amber-400 to-orange-500 text-slate-950 text-[9px] font-black flex items-center justify-center shadow-md ring-2 ring-white/50 dark:ring-slate-950/70">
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

export default memo(FloatingNav);
