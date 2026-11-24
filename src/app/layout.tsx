import type { Metadata, Viewport } from "next";
import Script from "next/script";
import { Montserrat, Inter } from "next/font/google";
import "./globals.css";

const montserrat = Montserrat({
  variable: "--font-montserrat",
  subsets: ["latin"],
  weight: ["700"],
});

const inter = Inter({
  variable: "--font-inter",
  subsets: ["latin"],
  weight: ["400", "500"],
});

export const metadata: Metadata = {
  metadataBase: new URL("https://sandiegohours.com"),
  title: {
    default: "San Diego Happy Hours — Live Map, Times & Drink Deals",
    template: "%s | San Diego Happy Hours",
  },
  description:
    "Find active happy hours across San Diego — North Park, Hillcrest, Little Italy, Gaslamp, Ocean Beach, South Park, Normal Heights, Convoy, and Mission Valley. Filter by day, active now, map view, and cheapest drink and food deals.",
  alternates: {
    canonical: "/",
  },
  openGraph: {
    title: "San Diego Happy Hours — Live Map, Times & Drink Deals",
    description:
      "Browse hundreds of San Diego happy hours by neighborhood, active right now, with map view and cheapest drink & food specials.",
    url: "https://sandiegohours.com",
    siteName: "San Diego Happy Hours",
    locale: "en_US",
    type: "website",
    images: [
      {
        url: "/banner.png",
        alt: "San Diego Happy Hours",
      },
    ],
  },
  twitter: {
    card: "summary_large_image",
    title: "San Diego Happy Hours — Live Map, Times & Drink Deals",
    description:
      "Browse hundreds of San Diego happy hours by neighborhood, active right now, with cheapest drink & food specials.",
    images: ["/banner.png"],
  },
  icons: {
    icon: "/favicon.ico",
  },
};

export const viewport: Viewport = {
  width: 'device-width',
  initialScale: 1,
  maximumScale: 5,
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html
      lang="en"
      className={`${montserrat.variable} ${inter.variable} h-full antialiased`}
    >
      <head>
        <Script
          src="https://www.googletagmanager.com/gtag/js?id=G-ERQFDKTPH3"
          strategy="afterInteractive"
        />
        <Script id="gtag-init" strategy="afterInteractive">
          {`
            window.dataLayer = window.dataLayer || [];
            function gtag(){dataLayer.push(arguments);}
            gtag('js', new Date());
            gtag('config', 'G-ERQFDKTPH3');
          `}
        </Script>
      </head>
      <body className="min-h-full flex flex-col font-inter">{children}</body>
    </html>
  );
}
