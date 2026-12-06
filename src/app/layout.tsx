import type { Metadata } from "next";
import { Inter } from "next/font/google";
import { connection } from "next/server";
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
 * Every page renders per request (D45): the strict CSP's nonce is fresh for
 * each response, and Next adds it to its scripts while rendering. Nothing is
 * prerendered into a shared static shell, which also keeps D16 (no user data
 * in any cache). The <html> element carries the active locale.
 */
export default async function RootLayout({ children }: LayoutProps<"/">) {
  await connection();
  const locale = await getLocale();
  return (
    <html lang={locale} className={inter.variable}>
      <body>
        <NextIntlClientProvider>
          <div className="flex min-h-dvh flex-col">{children}</div>
        </NextIntlClientProvider>
      </body>
    </html>
  );
}
