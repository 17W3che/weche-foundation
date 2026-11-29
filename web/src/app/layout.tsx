import type { Metadata } from "next";
import { Fraunces, Inter } from "next/font/google";
import "@/styles/globals.css";

const fraunces = Fraunces({
  variable: "--font-fraunces",
  subsets: ["latin"],
  weight: "600",
});

const inter = Inter({
  variable: "--font-inter",
  subsets: ["latin"],
});

export const metadata: Metadata = {
  title: "Weche Platform",
  description: "Weche Foundation member and committee platform",
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  // Portal mode: `family` by default. Committee routes switch to `committee` later.
  const portal = "family";
  return (
    <html
      lang="en"
      data-portal={portal}
      className={`${fraunces.variable} ${inter.variable} h-full antialiased`}
    >
      <body className="min-h-full flex flex-col">{children}</body>
    </html>
  );
}
