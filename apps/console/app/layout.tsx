import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: { default: "SpecCore", template: "%s | SpecCore" },
  description: "Operator console for SpecCore: products, customers, usage and payments.",
  robots: { index: false, follow: false },
};

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
