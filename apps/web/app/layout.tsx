import type { Metadata, Viewport } from "next";
import type { ReactNode } from "react";
import "@fontsource/sora/600.css";
import "@fontsource/inter/400.css";
import "@fontsource/inter/500.css";
import "@fontsource/inter/600.css";
import "@fontsource/jetbrains-mono/400.css";
import "./globals.css";
import { WalletProvider } from "@/components/WalletProvider";
import { MerchantWake } from "@/components/MerchantWake";

export const metadata: Metadata = {
  // Absolute OG/canonical URLs in production; override per deployment.
  metadataBase: new URL(
    process.env.NEXT_PUBLIC_SITE_URL ?? "https://shadowpass.govmind.xyz",
  ),
  title: "ShadowPass — Pay for any API. Leave no trail.",
  description:
    "Anonymous pay-per-request for AI agents and APIs on Stellar: prepaid zero-knowledge tickets, a custom x402 shadow-pass scheme, and batched on-chain settlement. Testnet demo by GovMind.",
  manifest: "/manifest.webmanifest",
  icons: {
    icon: [
      { url: "/icons/icon-192.png", sizes: "192x192", type: "image/png" },
      { url: "/icons/icon-512.png", sizes: "512x512", type: "image/png" },
    ],
    apple: [{ url: "/icons/apple-touch-icon.png", sizes: "180x180", type: "image/png" }],
  },
  openGraph: {
    title: "ShadowPass — Pay for any API. Leave no trail.",
    description:
      "Anonymous pay-per-request for AI agents and APIs on Stellar testnet, with prepaid zero-knowledge tickets.",
    type: "website",
    images: [{ url: "/og.png", width: 1200, height: 630, alt: "ShadowPass" }],
  },
  twitter: { card: "summary_large_image", images: ["/og.png"] },
};

export const viewport: Viewport = { themeColor: "#09090F" };

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en">
      <body>
        <MerchantWake />
        <WalletProvider>{children}</WalletProvider>
      </body>
    </html>
  );
}
