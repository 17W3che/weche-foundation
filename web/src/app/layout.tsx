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

/** Reads the weche_text cookie before paint (it is not a secret) so the chosen text size applies on every page without making them dynamic. */
const TEXT_SIZE_SCRIPT = `try{var m=document.cookie.match(/(?:^|; )weche_text=(standard|large|extra_large)/);if(m)document.documentElement.setAttribute('data-text-size',m[1])}catch(e){}`;

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html
      lang="en"
      suppressHydrationWarning
      data-portal="family" // default for the document; each portal layout sets its own on a wrapper
      className={`${fraunces.variable} ${inter.variable} h-full antialiased`}
    >
      <head>
        <script dangerouslySetInnerHTML={{ __html: TEXT_SIZE_SCRIPT }} />
      </head>
      <body className="min-h-full flex flex-col">{children}</body>
    </html>
  );
}
