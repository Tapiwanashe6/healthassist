import type { Metadata } from "next";
import { Inter } from "next/font/google";
import { Suspense } from "react";
import { NextIntlClientProvider } from "next-intl";
import { getLocale } from "next-intl/server";
import "./globals.css";

const inter = Inter({ subsets: ["latin"], variable: "--font-inter", display: "swap" });

export const metadata: Metadata = {
  title: { default: "HealthAssist AI", template: "%s · HealthAssist AI" },
  description: "AI-assisted pre-consultation and a patient-controlled health record.",
  robots: { index: false, follow: false },
};

/**
 * The locale comes from a cookie, so it is read inside a Suspense boundary
 * (cacheComponents). The static <html> shell defaults to lang="en"; the
 * wrapper below carries the active locale for assistive technology.
 */
export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html lang="en" className={inter.variable}>
      <body>
        <Suspense fallback={null}>
          <LocaleRoot>{children}</LocaleRoot>
        </Suspense>
      </body>
    </html>
  );
}

async function LocaleRoot({ children }: { children: React.ReactNode }) {
  const locale = await getLocale();
  return (
    <NextIntlClientProvider>
      <div lang={locale} className="flex min-h-dvh flex-col">
        {children}
      </div>
    </NextIntlClientProvider>
  );
}
