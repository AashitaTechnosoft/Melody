import type { Metadata, Viewport } from "next";
import { Inter } from "next/font/google";
import { themeScript } from "@/lib/theme";
import { installCaptureScript } from "@/lib/installScript";
import { PwaSetup } from "@/components/pwa/PwaSetup";
import { ClickMusic } from "@/components/ClickMusic";
import { SignInPopup } from "@/components/auth/SignInPopup";
import { LangProvider } from "@/lib/i18n";
import { langWaitScript } from "@/lib/words";
import "./globals.css";

const body = Inter({ variable: "--font-body", subsets: ["latin"] });

export const metadata: Metadata = {
  title: {
    default: "Melody · Sing any song, or make your own",
    template: "%s · Melody",
  },
  description:
    "Search any song and sing along while your pitch is tracked, or turn a thought into a song sung in your own voice.",
  applicationName: "Melody by Aashita",
  keywords: ["AI song", "duet", "karaoke", "vocal coach", "pitch", "singing"],
  // Added to the iPhone Home Screen, it opens full screen like an app (the web app manifest is app/manifest.ts).
  appleWebApp: { capable: true, title: "Melody", statusBarStyle: "default" },
  icons: { apple: [{ url: "/icons/apple-touch-icon.png", sizes: "180x180", type: "image/png" }] },
  formatDetection: { telephone: false },
  // Next writes only the newer mobile-web-app-capable; iOS before 16.4 needs this one to open full screen.
  other: { "apple-mobile-web-app-capable": "yes" },
};

// Keep in sync with --sm-bg in globals.css and applyTheme() in ThemeToggle.tsx.
export const viewport: Viewport = {
  themeColor: "#FFFFFF",
  colorScheme: "light",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html
      lang="hi"
      data-theme="light"
      suppressHydrationWarning
      className={`${body.variable} h-full antialiased`}
    >
      <head>
        {/* Applies a saved dark/light choice before first paint; light is the default. */}
        <script dangerouslySetInnerHTML={{ __html: themeScript }} />
        {/* Keeps Chrome's install offer, which can come before the page is ready to show a button for it. */}
        <script dangerouslySetInnerHTML={{ __html: installCaptureScript }} />
        {/* A saved language other than Hindi: the page waits for it rather than showing Hindi first. */}
        <script dangerouslySetInnerHTML={{ __html: langWaitScript }} />
      </head>
      <body className="min-h-full bg-bg text-fg">
        <LangProvider>
          {children}
          <SignInPopup />
          <PwaSetup />
          <ClickMusic />
        </LangProvider>
      </body>
    </html>
  );
}
