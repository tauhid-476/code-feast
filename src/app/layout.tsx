import type { Metadata } from "next";
import "./globals.css";
import { ThemeProvider } from "@/components/theme-provider";
import { ThemeScript } from "@/components/theme-script";
import { Toaster } from "@/components/ui/sonner";
import { TooltipProvider } from "@/components/legacy-ui/tooltip";

export const metadata: Metadata = {
  metadataBase: new URL("https://code-feast-chi.vercel.app"),
  title: "Code Feast",
  description: "One live contest, one shared clock.",
  openGraph: {
    title: "Code Feast",
    description:
      "Run live DSA contests with pre-warmed E2B sandboxes, hidden test harnesses, and server-owned proctoring.",
    type: "website",
    siteName: "Code Feast",
  },
  twitter: {
    card: "summary_large_image",
    title: "Code Feast",
    description:
      "Run live DSA contests with pre-warmed E2B sandboxes, hidden test harnesses, and server-owned proctoring.",
  },
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html lang="en" suppressHydrationWarning className="h-full antialiased">
      <head>
        <ThemeScript defaultTheme="dark" />
      </head>
      <body className="flex min-h-full flex-col">
        <ThemeProvider defaultTheme="dark">
          <TooltipProvider>{children}</TooltipProvider>
          <Toaster position="top-center" />
        </ThemeProvider>
      </body>
    </html>
  );
}
