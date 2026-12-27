import type { Metadata, Viewport } from "next";
import "./globals.css";
import { Providers } from "@/lib/providers";
import { APP_NAME, SITE_URL, TAGLINE } from "@/lib/config";
import { SwRegister } from "@/components/common/sw-register";

export const metadata: Metadata = {
  metadataBase: new URL(SITE_URL),
  title: { default: `${APP_NAME} — ${TAGLINE}`, template: `%s · ${APP_NAME}` },
  description: "Chaska is a food delivery platform built around your craving and your budget. Smart budget meals, group orders, FoodCoins rewards and an AI food assistant.",
  applicationName: APP_NAME,
  manifest: "/manifest.webmanifest",
  keywords: ["food delivery", "budget meals", "group order", "Indore", "biryani", "thali", "FoodCoins"],
  openGraph: { type: "website", siteName: APP_NAME, title: `${APP_NAME} — ${TAGLINE}`, description: "Order what you crave, within the budget you set. See the total payable before you commit.", url: SITE_URL, locale: "en_IN" },
  twitter: { card: "summary_large_image", title: `${APP_NAME} — ${TAGLINE}`, description: "Smart budget meals, group orders and rewards." },
  appleWebApp: { capable: true, title: APP_NAME, statusBarStyle: "default" },
  formatDetection: { telephone: false },
  icons: { icon: [{ url: "/icon.svg", type: "image/svg+xml" }, { url: "/icons/icon-192.png", sizes: "192x192", type: "image/png" }], apple: [{ url: "/icons/apple-touch-icon.png", sizes: "180x180" }] },
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
  themeColor: [
    { media: "(prefers-color-scheme: light)", color: "#5b2a9e" },
    { media: "(prefers-color-scheme: dark)", color: "#14101c" },
  ],
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en-IN" suppressHydrationWarning>
      <body>
        <Providers>{children}</Providers>
        <SwRegister />
      </body>
    </html>
  );
}
