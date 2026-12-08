import type { Metadata, Viewport } from "next";
import { Plus_Jakarta_Sans, JetBrains_Mono } from "next/font/google";
import "./globals.css";

const plusJakarta = Plus_Jakarta_Sans({
  subsets: ["latin"],
  variable: "--font-sans",
  display: "swap",
});

const jetbrainsMono = JetBrains_Mono({
  subsets: ["latin"],
  variable: "--font-mono",
  display: "swap",
});

export const metadata: Metadata = {
  title: "DUTY MANAGEMENT SYSTEM",
  description:
    "Enterprise workforce duty punch, shift scheduling, attendance calendar, safety pass, and analytics platform.",
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  maximumScale: 5,
  viewportFit: "cover",
  themeColor: [
    { media: "(prefers-color-scheme: light)", color: "#eaf1fb" },
    { media: "(prefers-color-scheme: dark)", color: "#040916" },
  ],
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en" className="dark" suppressHydrationWarning>
      <body
        className={`${plusJakarta.variable} ${jetbrainsMono.variable} font-sans antialiased dms-ambient-bg text-slate-900 dark:text-slate-100 min-h-[100dvh] relative selection:bg-cyan-500/30 selection:text-cyan-950 dark:selection:text-cyan-100`}
      >
        {/* Subtle GPU-composited spatial aurora orbs for realistic glass refraction */}
        <div className="lg-orb lg-orb-1" aria-hidden="true" />
        <div className="lg-orb lg-orb-2" aria-hidden="true" />
        <div className="lg-orb lg-orb-3" aria-hidden="true" />
        <div className="relative z-10">{children}</div>
      </body>
    </html>
  );
}
