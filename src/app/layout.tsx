import type { Metadata, Viewport } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "Meme Pay",
  description: "Pay with any Solana token. Merchants receive exact USDC.",
  icons: {
    icon: [{ url: "/logo-192.png", type: "image/png", sizes: "192x192" }],
    apple: "/apple-touch-icon.png",
  },
  openGraph: { title: "Meme Pay", description: "Pay with any Solana token. Merchants receive exact USDC.", images: ["/logo.png"] },
  twitter: { card: "summary", images: ["/logo.png"] },
  ...(process.env.APP_URL ? { metadataBase: new URL(process.env.APP_URL) } : {}),
};

export const viewport: Viewport = { width: "device-width", initialScale: 1, themeColor: "#7c3aed" };

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body className="min-h-dvh">{children}</body>
    </html>
  );
}
