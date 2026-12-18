import type { Metadata, Viewport } from "next";
import Script from "next/script";
import "./globals.css";

// Google Tag Manager container. Set up Google Analytics tags inside GTM.
const GTM_ID = "GTM-WDNPB459";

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
      <body className="min-h-dvh">
        <noscript>
          <iframe
            src={`https://www.googletagmanager.com/ns.html?id=${GTM_ID}`}
            height="0"
            width="0"
            style={{ display: "none", visibility: "hidden" }}
          />
        </noscript>
        {children}
        <Script id="gtm" strategy="afterInteractive">
          {`(function(w,d,s,l,i){w[l]=w[l]||[];w[l].push({'gtm.start':new Date().getTime(),event:'gtm.js'});var f=d.getElementsByTagName(s)[0],j=d.createElement(s),dl=l!='dataLayer'?'&l='+l:'';j.async=true;j.src='https://www.googletagmanager.com/gtm.js?id='+i+dl;f.parentNode.insertBefore(j,f);})(window,document,'script','dataLayer','${GTM_ID}');
window.gtag=window.gtag||function(){window.dataLayer.push(arguments);};`}
        </Script>
      </body>
    </html>
  );
}
